import { BACKEND_AWS } from '@/aws/config';
import { awsCreateFollowUp, awsRequestDiagnosis, awsShareDiagnosis, subscribeApiList } from '@/aws/data/diagnosis';
import { collection, limit, onSnapshot, orderBy, query, type Unsubscribe } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, db, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';
import { deepIso } from './model';

/**
 * live の診断（改善）の通信口（LIVE_STAGES_5_8_DATA §7）。画面は持たない（配線だけ）。
 * - 書き込みはすべて callable（requestDiagnosis・shareDiagnosis・createFollowUpProject）。診断・報告の文書はクライアントから書けない
 * - 読み取り: お客様は projects/{pid}/reports（共有した写しだけ）、admin・担当の開発者は projects/{pid}/diagnoses（社内の全体）。Rules が正
 * - 接続先は aiDraftPort.ts と同じ（エミュレータは 127.0.0.1:5001）。Timestamp は ISO 文字列にして返す
 */

const CALL_TIMEOUT_MS = 60_000;
/** 一覧の上限（回ごとに最大 3 件。余裕を持たせた固定値） */
export const DIAGNOSIS_LIST_LIMIT = 30;

let functions: Functions | null = null;
function fns(): Functions {
  if (!functions) {
    functions = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  }
  return functions;
}

export interface DiagnosisCheck { id: string; ok: boolean | null; display: string }
export interface DiagnosisFinding { id: string; title: string; detail: string; priority?: string; categoryId?: string }
export interface DiagnosisProposal { id?: string; title: string; detail: string; categoryId?: string; priority?: string; effort?: string }
export interface DiagnosisAi {
  score: number | null;
  categories: { name: string; label?: string; score: number | null }[];
  findings: DiagnosisFinding[];
  proposals: DiagnosisProposal[];
  summary?: string;
  catalogVersion?: string;
}
/** お客様に見せる写し（reports/{id}）。ai は共有時の mode が 'on' のときだけ入る */
export interface DiagnosisReport {
  id: string;
  cycle: number | null;
  seq: number | null;
  at?: string;
  sharedAt?: string;
  checks: DiagnosisCheck[];
  basic?: { passed: number | null; total: number | null };
  catalogVersion?: string;
  ai?: DiagnosisAi;
}
/** 社内の診断（diagnoses/{id}）。費用・モデル等は社内向けにだけ持つ（お客様の画面へ出さない） */
export interface DiagnosisRecord extends DiagnosisReport {
  shared?: boolean;
  sharedBy?: string;
  costMicroUsd?: number;
  model?: string;
  promptVersion?: string;
  aiSkipped?: string;
  byName?: string;
}

export type DiagnosisRequestResult = { state: 'queued' | 'running' | 'reused'; requestId: string };
export type DiagnosisShareResult = { state: 'shared' | 'already' };
export type FollowUpResult = { followUpId: string; state: 'created' | 'reused' };

/** 診断の実行を依頼する（admin・担当の開発者。requestId は押下ごとの UUID v4。同じ requestId の再送は積み直さない） */
export async function requestDiagnosis(projectId: string, requestId: string): Promise<DiagnosisRequestResult> {
  if (BACKEND_AWS) return awsRequestDiagnosis(projectId, requestId);
  const call = httpsCallable<{ projectId: string; requestId: string }, DiagnosisRequestResult>(fns(), 'requestDiagnosis', { timeout: CALL_TIMEOUT_MS });
  return (await call({ projectId, requestId })).data;
}
/** 「お客様に公開」（診断 1 件の写しを reports へ作る。2 回目は already） */
export async function shareDiagnosis(projectId: string, diagnosisId: string): Promise<DiagnosisShareResult> {
  if (BACKEND_AWS) return awsShareDiagnosis(projectId, diagnosisId);
  const call = httpsCallable<{ projectId: string; diagnosisId: string }, DiagnosisShareResult>(fns(), 'shareDiagnosis', { timeout: CALL_TIMEOUT_MS });
  return (await call({ projectId, diagnosisId })).data;
}
/** 選んだ所見から社内の改善の下書き（followUps）を作る。新しい案件は作らない */
export async function createFollowUp(projectId: string, diagnosisId: string, findingIds: string[]): Promise<FollowUpResult> {
  if (BACKEND_AWS) return awsCreateFollowUp(projectId, diagnosisId, findingIds);
  const call = httpsCallable<{ projectId: string; diagnosisId: string; findingIds: string[] }, FollowUpResult>(fns(), 'createFollowUpProject', { timeout: CALL_TIMEOUT_MS });
  return (await call({ projectId, diagnosisId, findingIds })).data;
}

/** お客様向け: 共有された報告の購読（新しい順） */
export function subscribeReports(projectId: string, next: (reports: DiagnosisReport[]) => void, fail: (e: Error) => void): Unsubscribe {
  if (BACKEND_AWS) return subscribeApiList(`/projects/${encodeURIComponent(projectId)}/reports`, `${projectId}:reports`, (xs) => xs as unknown as DiagnosisReport[], next, fail);
  const q = query(collection(db, 'projects', projectId, 'reports'), orderBy('sharedAt', 'desc'), limit(DIAGNOSIS_LIST_LIMIT));
  return onSnapshot(q, (s) => next(s.docs.map((d) => ({ ...(deepIso(d.data({ serverTimestamps: 'estimate' })) as Omit<DiagnosisReport, 'id'>), id: d.id }))), fail);
}
/** admin・担当の開発者向け: 社内の診断の購読（新しい順） */
export function subscribeDiagnoses(projectId: string, next: (items: DiagnosisRecord[]) => void, fail: (e: Error) => void): Unsubscribe {
  if (BACKEND_AWS) return subscribeApiList(`/projects/${encodeURIComponent(projectId)}/diagnoses`, `${projectId}:diagnoses`, (xs) => xs as unknown as DiagnosisRecord[], next, fail);
  const q = query(collection(db, 'projects', projectId, 'diagnoses'), orderBy('at', 'desc'), limit(DIAGNOSIS_LIST_LIMIT));
  return onSnapshot(q, (s) => next(s.docs.map((d) => ({ ...(deepIso(d.data({ serverTimestamps: 'estimate' })) as Omit<DiagnosisRecord, 'id'>), id: d.id }))), fail);
}
