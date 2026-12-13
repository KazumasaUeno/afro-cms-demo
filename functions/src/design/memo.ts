/**
 * saveDesignMemo（onCall。デザインのスタッフメモ。docs/apps/afro-cms の FEAT-008 design memo）
 * 入力 {projectId, baseEditSeq, variant: 'minimal'|'creative'|'premium', text} → {editSeq}
 * - 文書 projects/{pid}/design/memo = {schemaVersion:1, notes:{variant: text}, editSeq, updatedAt}。**お客様が読める**ので uid・名前を入れない
 * - text はサーバーで trim。空 = その案のキーを消す。2000 文字（コードポイント）超は too-long。制御文字（\n \t 以外）・双方向制御・ゼロ幅は invalid
 * - 認可は saveDesignAnswers と同じ（admin・担当の社内開発者。協力会社・お客様・archived は不可）。**デザインの状態は問わない**（依頼中・承認済みでも書ける＝方針 A）
 * - 同じ TX で追記専用の記録 designMemoEvents/e{editSeq}-{TX 時刻 ms}（手で memo を消して editSeq が 1 から戻っても id が衝突しない。誰が・いつ・どの案を・状態と版。本文は入れない）を create()
 * - ログと HttpsError の details は種別だけ（本文を出さない＝DS-22）。AI へは送らない（designPayload は design/memo を読まない）
 */
import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import {
  accountRef, assertInHouseDesignEditor, conflict, designMemoEventRef, failureFields, invalid, isObj, memoRef, projectIdOf, projectRef,
  seqOf, strictInput, tokenEmail, type DesignDeps,
} from './common';

export const MEMO_VARIANTS = ['minimal', 'creative', 'premium'] as const;
export type MemoVariant = (typeof MEMO_VARIANTS)[number];
export const MEMO_MAX_CHARS = 2000;
export interface SaveDesignMemoOutput { editSeq: number }

const INPUT_KEYS = ['projectId', 'baseEditSeq', 'variant', 'text'] as const;
// 制御文字（\n \t 以外）・DEL・C1・双方向制御（U+202A-202E, U+2066-2069）・ゼロ幅/方向マーク（U+200B-200F）
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u2028\u2029\u061C\u180E]/;

/** 入力の検査（DB を読まない）。text は trim 済みを返す */
export function parseSaveDesignMemo(data: unknown): { projectId: string; baseEditSeq: number; variant: MemoVariant; text: string } {
  const d = strictInput(data, INPUT_KEYS, INPUT_KEYS);
  const projectId = projectIdOf(d);
  const baseEditSeq = seqOf(d, 'baseEditSeq');
  const variant = d.variant;
  if (typeof variant !== 'string' || !(MEMO_VARIANTS as readonly string[]).includes(variant)) throw invalid({ field: 'variant', code: 'shape' });
  if (typeof d.text !== 'string') throw invalid({ field: 'text', code: 'shape' });
  const text = d.text.trim();
  if (BAD_CHARS.test(text)) throw invalid({ field: 'text', code: 'invalid' });
  if ([...text].length > MEMO_MAX_CHARS) throw invalid({ field: 'text', code: 'too-long' });
  return { projectId, baseEditSeq, variant: variant as MemoVariant, text };
}

export async function handleSaveDesignMemo(req: { auth?: AuthLike | null; data: unknown }, deps: DesignDeps): Promise<SaveDesignMemoOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.memo' };
  let input: ReturnType<typeof parseSaveDesignMemo>;
  try {
    input = parseSaveDesignMemo(req.data);
  } catch (e) {
    deps.log.info('design.memo', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId, baseEditSeq, variant, text } = input;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  try {
    const editSeq = await db.runTransaction(async (tx) => {
      const [pSnap, mSnap, accSnap] = await Promise.all([
        tx.get(projectRef(db, projectId)), tx.get(memoRef(db, projectId)), tx.get(accountRef(db, caller.uid)),
      ]);
      const { p, actor } = assertInHouseDesignEditor(caller, email, pSnap, accSnap); // 協力会社は不可（SO-D4・NC-SO-6。コメントの「協力会社は不可」を実装に合わせた）
      const cur = mSnap.exists ? (mSnap.data() ?? {}) : {};
      const curSeq = mSnap.exists && typeof cur.editSeq === 'number' ? cur.editSeq : 0;
      if (curSeq !== baseEditSeq) throw conflict();
      const ts = Timestamp.fromMillis(deps.now());
      const next = baseEditSeq + 1;
      const notes: Record<string, string> = {};
      const prev = isObj(cur.notes) ? cur.notes : {};
      for (const v of MEMO_VARIANTS) if (typeof prev[v] === 'string' && prev[v] !== '') notes[v] = prev[v] as string;
      if (text === '') delete notes[variant]; else notes[variant] = text;
      // 文書は丸ごと書く（uid・名前を入れない＝お客様が読める）
      tx.set(mSnap.ref, { schemaVersion: 1, notes, editSeq: next, updatedAt: ts });
      // 記録は追記のみ（create。同じ editSeq は二度作れない）。本文は入れない
      const st = p.design?.status;
      const rev = p.design?.revision;
      tx.create(designMemoEventRef(db, projectId, next, ts.toMillis()), {
        schemaVersion: 1, kind: 'design-memo-saved', variant, editSeq: next,
        status: typeof st === 'string' ? st : 'none', revision: typeof rev === 'number' ? rev : 0,
        byUid: actor.uid, ...(actor.name ? { byName: actor.name } : {}), at: ts,
      });
      return next;
    });
    deps.log.info('design.memo', { ...base, status: 'saved', projectId, uid: caller.uid, variant, editSeq, durationMs: deps.now() - started });
    return { editSeq };
  } catch (e) {
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.memo', {
      ...base, status: 'rejected', projectId, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not save');
  }
}
