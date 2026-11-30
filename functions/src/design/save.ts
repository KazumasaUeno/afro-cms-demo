/**
 * saveDesignAnswers（onCall。LIVE_DESIGN_DATA §2.2・§3.1・§3.2、LIVE_DESIGN_IMPL_PLAN §3・§4 U-F1・Q-17・Q-19・Q-20）。
 * 入力 {projectId, baseEditSeq, answers} → {editSeq}
 * - answers は丸ごと置換（キーを消す＝回答を消す）。検査は共用の validateDesignAnswers だけ（Q-19）
 * - `baseEditSeq == design/requirements.editSeq`（文書なし＝0）のときだけ書き、editSeq+1（違えば aborted: conflict。X-5）
 * - answerMeta はサーバーが決める: 変わった質問だけ {at: TX の時刻, byUid: caller}、消した質問は meta も消す。savedByName は accounts.name
 * - 前提（TX 内のスナップショット）: 認可（admin・担当の開発者）・archived・要約 status ∈ {none, draft}。
 *   要件定義書の状態と AI 実行中は問わない（DATA §3.1。worker が editSeq で反映を止める）
 * - 受けない: savedByName・answerMeta・editSeq ほか未知キー（invalid-argument）。ログと details は種別だけ（DS-22）
 */
import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { validateDesignAnswers } from '../ai/shared/designAnswers';
import {
  accountRef, assertDesignEditor, conflict, failureFields, isObj, precondition, projectIdOf, projectRef, requirementsRef,
  seqOf, strictInput, summaryStatus, tokenEmail, type DesignDeps,
} from './common';

export interface SaveDesignAnswersOutput { editSeq: number }
export interface DesignAnswerMeta { at: unknown; byUid: string }

const INPUT_KEYS = ['projectId', 'baseEditSeq', 'answers'] as const;

/** 入力の検査（DB を読まない）。不正は invalid-argument（answers は {field:'answers', code:'invalid', count}） */
export function parseSaveDesignAnswers(data: unknown): { projectId: string; baseEditSeq: number; answers: Record<string, string> } {
  const d = strictInput(data, INPUT_KEYS, INPUT_KEYS);
  const projectId = projectIdOf(d);
  const baseEditSeq = seqOf(d, 'baseEditSeq');
  const v = validateDesignAnswers(d.answers);
  // count は不正なキー・値の数（invalid() は指摘の件数にするので、ここは直接組む。値・キー名は入れない）
  if (!v.ok) throw new HttpsError('invalid-argument', 'invalid', { field: 'answers', code: 'invalid', count: v.count });
  return { projectId, baseEditSeq, answers: v.answers };
}

/** 保存前と比べて、変わった質問だけ meta を新しくする。キーは常に answers のキーと同じ（消した質問の meta は落ちる） */
export function nextAnswerMeta(
  prevAnswers: unknown, prevMeta: unknown, answers: Record<string, string>, at: unknown, byUid: string,
): Record<string, DesignAnswerMeta> {
  const pa = isObj(prevAnswers) ? prevAnswers : {};
  const pm = isObj(prevMeta) ? prevMeta : {};
  const out: Record<string, DesignAnswerMeta> = {};
  for (const [qid, value] of Object.entries(answers)) {
    const old = pm[qid];
    out[qid] = pa[qid] === value && isObj(old) && typeof old.byUid === 'string' ? { at: old.at, byUid: old.byUid } : { at, byUid };
  }
  return out;
}

export async function handleSaveDesignAnswers(req: { auth?: AuthLike | null; data: unknown }, deps: DesignDeps): Promise<SaveDesignAnswersOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.answers' };
  let input: ReturnType<typeof parseSaveDesignAnswers>;
  try {
    input = parseSaveDesignAnswers(req.data);
  } catch (e) {
    deps.log.info('design.answers', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId, baseEditSeq, answers } = input;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  try {
    const editSeq = await db.runTransaction(async (tx) => {
      const [pSnap, rSnap, accSnap] = await Promise.all([
        tx.get(projectRef(db, projectId)), tx.get(requirementsRef(db, projectId)), tx.get(accountRef(db, caller.uid)),
      ]);
      const { p, actor } = assertDesignEditor(caller, email, pSnap, accSnap);
      const st = summaryStatus(p);
      if (st !== 'none' && st !== 'draft') throw precondition('state');
      const cur = rSnap.exists ? (rSnap.data() ?? {}) : {};
      // 文書はあるが editSeq が無い・数でない → 0 とみなす（永久に conflict にしない。designTask の読み方と同じ。CR-7）
      const curSeq = rSnap.exists && typeof cur.editSeq === 'number' ? cur.editSeq : 0;
      if (curSeq !== baseEditSeq) throw conflict();
      const ts = Timestamp.fromMillis(deps.now());
      const next = baseEditSeq + 1;
      // 文書は丸ごと書く（answers・answerMeta の古いキーを残さない）
      tx.set(rSnap.ref, {
        schemaVersion: 1,
        answers,
        answerMeta: nextAnswerMeta(cur.answers, cur.answerMeta, answers, ts, actor.uid),
        editSeq: next,
        savedByName: actor.name,
        updatedAt: ts, updatedBy: actor.uid,
      });
      return next;
    });
    deps.log.info('design.answers', { ...base, status: 'saved', projectId, uid: caller.uid, editSeq, durationMs: deps.now() - started });
    return { editSeq };
  } catch (e) {
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.answers', {
      ...base, status: 'rejected', projectId, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not save');
  }
}
