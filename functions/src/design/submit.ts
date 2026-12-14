/**
 * submitDesign（onCall。LIVE_DESIGN_DATA §2.1・§2.4・§2.5・§3.1・§3.2、LIVE_DESIGN_IMPL_PLAN §3・§4 U-F1）。
 * 入力 {projectId, expectRevision, baseAnswersSeq, copy:'ai'|'rule'} → {revision, contentHash}
 * - 1 TX で: 版 designVersions/r{N} を create（不変）＋承認記録 approvals/design-r{N}-submit を create＋要約を requested
 * - N は TX 内で読んだ要約の revision + 1（サーバーが決める。expectRevision は一致の検査だけ）。N ≦ 50
 * - 版の中身はサーバーが記録から組む（E-2。クライアントから本文・色・ページを受け取らない）
 * - 前提: 認可・archived・要件定義書 approved（承認の写しあり）・サイトマップ approved（版あり・ハッシュ一致）・AI 実行中でない・
 *   要約 status ∈ {none, draft}・A の回答がそろう（details.count）・baseAnswersSeq == editSeq・expectRevision == revision・
 *   copy 'ai' は internal.aiCopy があり basis が今と同じ（違えば ai-copy-stale）
 * - 冪等: 同じ依頼の 2 回目（要約 requested・revision == expectRevision+1・editSeq 同じ・記録から組み直したハッシュが版・要約と同じ・
 *   承認記録の actorUid・copySource が同じ）は何も書かずに同じ結果を返し WARN `design.submit.duplicate`（sec r3 LOW）
 * - actor* はトークン（uid・email）と TX で読んだ accounts（name・role）から
 */
import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { jobRunning } from '../ai/request';
import { expectedRevisionBase } from '../ai/shared/studioRefine';
import { designAMissing } from '../ai/shared/designRules';
import { DesignVersionError, type DesignCopy, type DesignCopySource, type DesignVersionBasis } from '../ai/shared/designVersion';
import type { AnswerValue } from '../ai/shared/types';
import { contentHashOf as sitemapContentHashOf } from '../sitemap/version';
import {
  accountRef, approvalRef, approvedRequirements, approvedSitemap, assertInHouseDesignEditor, conflict, designAiDraftRef, designApprovalId,
  DESIGN_MAX_REVISION, failureFields, internalRef, invalid, isObj, nextDesignRevision, precondition, projectIdOf, projectRef, recordMatches,
  requirementsRef, sameDesignBasis, seqOf, sitemapVersionRef, strictInput, summaryStatus, summaryUpdate, tokenEmail, versionRef, type DesignDeps,
} from './common';
import { buildDesignVersion } from './version';
import { studioAiCustomerEnabled } from '../studioAi/flags';

export interface SubmitDesignOutput { revision: number; contentHash: string }
/** deps.flags は design/index.ts が呼び出しごとに読む（STUDIO_AI_MODE）。無ければ on でない扱い（旧方式のまま動く） */
export type SubmitDesignDeps = DesignDeps & { flags?: { mode?: unknown } };

const INPUT_KEYS = ['projectId', 'expectRevision', 'baseAnswersSeq', 'copy'] as const;

export function parseSubmitDesign(data: unknown): { projectId: string; expectRevision: number; baseAnswersSeq: number; copy: DesignCopySource } {
  const d = strictInput(data, INPUT_KEYS, INPUT_KEYS);
  const projectId = projectIdOf(d);
  const expectRevision = seqOf(d, 'expectRevision');
  const baseAnswersSeq = seqOf(d, 'baseAnswersSeq');
  if (d.copy !== 'ai' && d.copy !== 'rule') throw invalid({ field: 'copy', code: 'shape' });
  return { projectId, expectRevision, baseAnswersSeq, copy: d.copy };
}

export async function handleSubmitDesign(req: { auth?: AuthLike | null; data: unknown }, deps: SubmitDesignDeps): Promise<SubmitDesignOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.submit' };
  let input: ReturnType<typeof parseSubmitDesign>;
  try {
    input = parseSubmitDesign(req.data);
  } catch (e) {
    deps.log.info('design.submit', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId, expectRevision, baseAnswersSeq, copy } = input;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  let duplicate = false;
  try {
    const out = await db.runTransaction(async (tx): Promise<SubmitDesignOutput> => {
      duplicate = false;
      const [pSnap, rSnap, iSnap, aiSnap, accSnap] = await Promise.all([
        tx.get(projectRef(db, projectId)), tx.get(requirementsRef(db, projectId)), tx.get(internalRef(db, projectId)),
        tx.get(designAiDraftRef(db, projectId)), tx.get(accountRef(db, caller.uid)),
      ]);
      const { p, actor } = assertInHouseDesignEditor(caller, email, pSnap, accSnap); // 協力会社の依頼は不可（P-8・SO-SEC-17。他の拒否と同じ文言）
      // STUDIO_AI_MODE=on では依頼の口は submitStudioDesign だけ（P-3・SO-D3）。権限の確認の後に返す（担当外の人にスイッチの状態を教えない）。取り下げ・承認は mode を見ない
      if (studioAiCustomerEnabled(deps.flags)) throw new HttpsError('failed-precondition', 'legacy-flow', { reason: 'legacy-flow' });
      const st = summaryStatus(p);
      const b = p.design ?? {};
      const curRev = st === 'none' ? 0 : b.revision;
      if (typeof curRev !== 'number' || !Number.isInteger(curRev) || st === 'invalid') throw precondition('state');
      const r = rSnap.exists ? (rSnap.data() ?? {}) : {};
      const editSeq = rSnap.exists && typeof r.editSeq === 'number' ? r.editSeq : 0;

      // 同じ依頼の 2 回目（応答が届かず押し直した等。CR-4）: 版を作り直さず、要約・版・記録の contentHash と人・文言の出どころの一致だけで判定する
      // （依頼後にサイト名・色が変わっても、AI 実行中・文言の鮮度が変わっても、同じ依頼なら同じ結果を返す）。何も書かない
      // P-7: 再承認の版の番号（design.refine.revision）を越えた番号でも再送と分かる式
      if (st === 'requested' && curRev === expectedRevisionBase(p.design, expectRevision) + 1 && editSeq === baseAnswersSeq) {
        const [vSnap, recSnap] = await Promise.all([
          tx.get(versionRef(db, projectId, curRev)), tx.get(approvalRef(db, projectId, designApprovalId(curRev, 'submit'))),
        ]);
        const contentHash = b.contentHash;
        const v = vSnap.data();
        const same = typeof contentHash === 'string' && contentHash !== '' && vSnap.exists && !!v && v.revision === curRev && v.contentHash === contentHash
          && recordMatches(recSnap.data(), { kind: 'design', action: 'submit', revision: curRev, actorUid: actor.uid, contentHash, copySource: copy });
        if (!same) throw precondition('state');
        duplicate = true;
        return { revision: curRev, contentHash };
      }

      const reqOk = approvedRequirements(p);
      if (!reqOk) throw precondition('req-not-approved');
      const smOk = approvedSitemap(p);
      if (!smOk) throw precondition('sitemap-not-approved');
      if (aiSnap.exists && jobRunning(aiSnap.data()?.job, deps.now())) throw precondition('job-running');
      if (st !== 'none' && st !== 'draft') throw precondition('state');
      if (curRev !== expectRevision || editSeq !== baseAnswersSeq) throw conflict();
      const missing = designAMissing((isObj(r.answers) ? r.answers : {}) as Record<string, AnswerValue>);
      if (missing.length > 0) throw precondition('answers-missing', missing.length);
      const revision = nextDesignRevision(p.design); // P-7: max(design.revision, design.refine.revision) + 1
      if (revision > DESIGN_MAX_REVISION) throw precondition('revision-limit');

      // 承認の写し（hearing）と承認済みサイトマップの版。TX の中で読む（書き込みより前）
      const reads = [tx.get(approvalRef(db, projectId, reqOk.approvalId)), tx.get(sitemapVersionRef(db, projectId, smOk.revision))] as const;
      const [aprSnap, smvSnap] = await Promise.all(reads);
      const apr = aprSnap.data();
      if (!aprSnap.exists || !apr || apr.kind !== 'requirements' || apr.action !== 'approve' || apr.revision !== reqOk.revision) throw precondition('req-not-approved');
      const smv = smvSnap.data();
      if (!smvSnap.exists || !smv || smv.contentHash !== smOk.contentHash || sitemapContentHashOf(smv) !== smOk.contentHash) {
        throw precondition('sitemap-not-approved');
      }

      const basis: DesignVersionBasis = {
        sitemapRevision: smOk.revision, sitemapContentHash: smOk.contentHash, reqRevision: reqOk.revision, answersSeq: editSeq,
      };
      const internal = iSnap.exists ? (iSnap.data() ?? {}) : {};
      let aiCopy: DesignCopy | undefined;
      if (copy === 'ai') {
        if (!isObj(internal.aiCopy) || !sameDesignBasis(internal.basis, basis)) throw precondition('ai-copy-stale');
        aiCopy = internal.aiCopy as unknown as DesignCopy;
        if (typeof internal.aiRequestId === 'string') basis.aiRequestId = internal.aiRequestId;
        if (typeof internal.promptVersion === 'string') basis.promptVersion = internal.promptVersion;
      }
      const built = await buildDesignVersion({
        projectId, project: p, hearing: apr.answers, designAnswers: r.answers, sitemapAfter: smv.after,
        copySource: copy, aiCopy, basis, revision,
      });
      const { contentHash } = built;

      const ts = Timestamp.fromMillis(deps.now());
      tx.create(versionRef(db, projectId, revision), { ...built.doc, contentHash, submittedAt: ts, submittedBy: actor.uid });
      tx.create(approvalRef(db, projectId, designApprovalId(revision, 'submit')), {
        schemaVersion: 1, kind: 'design', action: 'submit', revision, side: 'afro',
        actorUid: actor.uid, actorName: actor.name, actorEmail: actor.email, at: ts, actorRole: actor.role,
        contentHash, copySource: copy, sitemapRevision: smOk.revision,
      });
      // 前回の承認の印（approvedRevision・selected 等）は残す（お客様の「調整中（前回承認版）」）
      tx.update(pSnap.ref, summaryUpdate('submit', {
        status: 'requested', revision, requestedAt: ts, contentHash, sitemapRevision: smOk.revision,
      }, ts, actor.uid));
      return { revision, contentHash };
    });
    if (duplicate) {
      deps.log.warn('design.submit.duplicate', { ...base, status: 'duplicate', projectId, uid: caller.uid, revision: out.revision, durationMs: deps.now() - started });
    } else {
      deps.log.info('design.submit', { ...base, status: 'submitted', projectId, uid: caller.uid, revision: out.revision, copy, durationMs: deps.now() - started });
    }
    return out;
  } catch (raw) {
    // 版文書・承認記録の create が既存とぶつかった（要約と食い違う状態）→ state。版の形が不正 → invalid-argument（field は固定）
    const code = errorCodeOf(raw);
    const e = code === '6' || code === 'already-exists'
      ? precondition('state')
      : raw instanceof DesignVersionError ? invalid({ field: 'version', code: 'shape' }) : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.submit', {
      ...base, status: 'rejected', projectId, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not submit');
  }
}
