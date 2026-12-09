/**
 * shareDiagnosis・createFollowUpProject（onCall。LIVE_STAGES_5_8_DATA.md §7.4・§7.5、NC-D2・AC-I10・UK-1・ST-17）。admin・担当の開発者だけ。
 * - shareDiagnosis: 「お客様に公開」。ボタン（この callable）を通ったときだけ reports/{id} に allowlist の写しを作る（自動掲載しない）。同じ診断の 2 回目は何もしない
 * - createFollowUpProject: 選んだ所見だけを projects/{pid}/followUps/{id} の社内の下書きにする。**新しい案件は作らない**（UK-1）
 */
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { sha256Hex } from '../ai/shared/answersHash';
import { errorCodeOf, type AiLogger } from '../ai/log';
import { assigneeOf, badInput, callerFor, DIAGNOSIS_ID_RE, diagnosisRef, projectIdOf, projectRef, reportRef, strictKeys } from './common';
import { buildFollowUpDraft } from './followUp';
import { buildReportCopy, canShareDiagnosis } from './report';

/** mode: readDiagnosisMode。'on' のときだけ AI の所見をお客様向けの写しへ入れる（internal・off は基本チェックだけ） */
export interface DiagnosisDeps { db: Firestore; now: () => number; log: AiLogger; mode: () => string }

async function access(deps: DiagnosisDeps, auth: AuthLike | null | undefined, projectId: string, diagnosisId: string, event: string) {
  const caller = await resolveCaller(deps.db, auth);
  const accSnap = await deps.db.doc(`accounts/${caller.uid}`).get();
  const [pSnap, dSnap] = await Promise.all([projectRef(deps.db, projectId).get(), diagnosisRef(deps.db, projectId, diagnosisId).get()]);
  const p = pSnap.data();
  if (!pSnap.exists || !p || !canShareDiagnosis(callerFor(caller.uid, caller.role, accSnap), { assigneeUid: assigneeOf(p, caller.uid) })) {
    deps.log.info(event, { event, status: 'rejected', projectId, uid: caller.uid, errorCode: 'permission-denied' });
    throw new HttpsError('permission-denied', 'not allowed');
  }
  if (p.archived === true) throw new HttpsError('failed-precondition', 'archived', { reason: 'archived' });
  if (!dSnap.exists) throw new HttpsError('not-found', 'diagnosis-not-found');
  return { caller, diagnosis: dSnap.data() as Record<string, unknown> };
}

export async function handleShareDiagnosis(req: { auth?: AuthLike | null; data: unknown }, deps: DiagnosisDeps): Promise<{ state: 'shared' | 'already' }> {
  const d = strictKeys(req.data, ['projectId', 'diagnosisId'], ['projectId', 'diagnosisId']);
  const projectId = projectIdOf(d);
  if (typeof d.diagnosisId !== 'string' || !DIAGNOSIS_ID_RE.test(d.diagnosisId)) throw badInput('diagnosisId');
  const diagnosisId = d.diagnosisId;
  const { caller } = await access(deps, req.auth, projectId, diagnosisId, 'diagnosis.share');
  // 共有した時点の mode で決める（internal の試験結果をお客様へ出さない）。AI を外した共有は warn で残す
  const includeAi = deps.mode() === 'on';
  if (!includeAi) deps.log.warn('diagnosis.share', { event: 'diagnosis.share', status: 'ai_stripped', projectId, diagnosisId, uid: caller.uid });
  try {
    const state = await deps.db.runTransaction(async (tx) => {
      const [dSnap, rSnap] = await Promise.all([tx.get(diagnosisRef(deps.db, projectId, diagnosisId)), tx.get(reportRef(deps.db, projectId, diagnosisId))]);
      if (!dSnap.exists) throw new HttpsError('not-found', 'diagnosis-not-found');
      if (rSnap.exists || dSnap.data()?.shared === true) return 'already' as const;
      const sharedAt = Timestamp.fromMillis(deps.now());
      tx.create(reportRef(deps.db, projectId, diagnosisId), buildReportCopy(dSnap.data(), { sharedAt, includeAi }));
      tx.update(diagnosisRef(deps.db, projectId, diagnosisId), { shared: true, sharedAt, sharedBy: caller.uid });
      return 'shared' as const;
    });
    // 2 回目以降（握り潰し）は warn で残す
    deps.log[state === 'already' ? 'warn' : 'info']('diagnosis.share', { event: 'diagnosis.share', status: state, projectId, diagnosisId, uid: caller.uid });
    return { state };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    deps.log.error('diagnosis.share', { event: 'diagnosis.share', status: 'error', projectId, errorCode: errorCodeOf(e) });
    throw new HttpsError('internal', 'could not share');
  }
}

export async function handleCreateFollowUp(req: { auth?: AuthLike | null; data: unknown }, deps: DiagnosisDeps): Promise<{ followUpId: string; state: 'created' | 'reused' }> {
  const d = strictKeys(req.data, ['projectId', 'diagnosisId', 'findingIds'], ['projectId', 'diagnosisId', 'findingIds']);
  const projectId = projectIdOf(d);
  if (typeof d.diagnosisId !== 'string' || !DIAGNOSIS_ID_RE.test(d.diagnosisId)) throw badInput('diagnosisId');
  const { caller, diagnosis } = await access(deps, req.auth, projectId, d.diagnosisId, 'diagnosis.followup');
  let draft;
  try {
    draft = buildFollowUpDraft({ diagnosis, findingIds: d.findingIds, byUid: caller.uid, now: new Date(deps.now()) });
  } catch {
    throw badInput('findingIds');
  }
  // 同じ診断・同じ所見の選択は同じ ID（押し直しで増やさない）
  const followUpId = `${draft.diagnosisId}-${(await sha256Hex(draft.findings.map((f) => f.id).sort().join(','))).slice(0, 12)}`;
  const ref = deps.db.doc(`projects/${projectId}/followUps/${followUpId}`);
  const state = await deps.db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return 'reused' as const;
    tx.create(ref, { ...draft, createdAt: Timestamp.fromMillis(deps.now()) });
    return 'created' as const;
  });
  deps.log[state === 'reused' ? 'warn' : 'info']('diagnosis.followup', { event: 'diagnosis.followup', status: state, projectId, diagnosisId: draft.diagnosisId, uid: caller.uid, count: draft.findings.length });
  return { followUpId, state };
}
