/** 診断の callable・worker の共通部品（LIVE_STAGES_5_8_DATA.md §2.13・§2.14・§7）。入力は厳格・失敗は種別だけ（入力の値・本文を details に入れない） */
import type { DocumentReference, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { usageDocId } from '../ai/quota';
import type { PlanCaller, PlanFailCode } from './plan';

export const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const DIAGNOSIS_ID_RE = /^d\d{1,3}-\d{1,2}$/;
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const projectRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}`);
export const diagAiRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}/aiDrafts/diagnosis`);
export const diagnosisRef = (db: Firestore, pid: string, id: string) => db.doc(`projects/${pid}/diagnoses/${id}`);
export const reportRef = (db: Firestore, pid: string, id: string) => db.doc(`projects/${pid}/reports/${id}`);
export const targetRef = (db: Firestore, pid: string) => db.doc(`publishTargets/${pid}`);
/** 全体の月の上限 50 回（専用の文書。aiUsage とは別。文書 ID は aiUsage と同じ yyyymm） */
export const diagUsageRef = (db: Firestore, day: string) => db.doc(`aiDiagnosisUsage/${usageDocId(day)}`);

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export function badInput(field: string): HttpsError {
  return new HttpsError('invalid-argument', 'invalid', { field, code: 'shape' });
}
/** 未知キー・必須の欠けは invalid-argument（キー名は details に出さない） */
export function strictKeys(data: unknown, allowed: readonly string[], required: readonly string[]): Obj {
  if (!isObj(data) || !Object.keys(data).every((k) => allowed.includes(k)) || !required.every((k) => k in data)) throw badInput('input');
  return data;
}
export function projectIdOf(d: Obj): string {
  if (typeof d.projectId !== 'string' || !PROJECT_ID_RE.test(d.projectId)) throw badInput('projectId');
  return d.projectId;
}

/** 呼び出し者の有効性（TX で読んだ accounts に当てる。role が一致し active） */
export function callerFor(uid: string, role: string, acc: DocumentSnapshot): PlanCaller {
  const a = acc.data();
  return { uid, role, active: acc.exists && !!a && a.status === 'active' && a.role === role };
}
/** 担当の判定（memberUids。呼び出し者が担当ならその uid、でなければ undefined） */
export function assigneeOf(p: Obj | undefined, uid: string): string | undefined {
  return Array.isArray(p?.memberUids) && (p?.memberUids as unknown[]).includes(uid) ? uid : undefined;
}

export const PLAN_HTTP: Record<PlanFailCode, () => HttpsError> = {
  forbidden: () => new HttpsError('permission-denied', 'not allowed'),
  'bad-request-id': () => badInput('requestId'),
  'not-operation': () => new HttpsError('failed-precondition', 'not-operation', { reason: 'not-operation' }),
  'no-site-url': () => new HttpsError('failed-precondition', 'no-site-url', { reason: 'no-site-url' }),
  'job-running': () => new HttpsError('failed-precondition', 'job-running', { reason: 'job-running' }),
  'cycle-cap': () => new HttpsError('resource-exhausted', 'quota-cycle'),
  'global-cap': () => new HttpsError('resource-exhausted', 'quota-global-month'),
};

export type { DocumentReference };
