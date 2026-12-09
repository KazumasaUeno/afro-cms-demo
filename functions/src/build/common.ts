/**
 * 制作の完了（build）・品質チェック（quality）の callable の共通部品（LIVE_STAGES_5_8_DATA §2.1・§2.2・§2.5・§3.1）。
 * 認可・入力検査・失敗の形は design/common.ts を再利用する（同じ型。actor*・side・actorRole・proxy はサーバーが決める＝X03）。
 * 承認記録（approvals）は追記のみ: このディレクトリに approvals・cmsEvents への set/update/delete の経路は無い（ST-15 ①）
 */
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { sha256Hex } from '../shared/quality/registry';
import type { DesignProject } from '../design/common';

export {
  accountRef, approvalRef, assertDesignEditor, assertProjectClient, assertProxyAdmin, conflict, failureFields, invalid, isObj,
  projectIdOf, projectRef, recordMatches, seqOf, strictInput, tokenEmail, type Actor, type DesignDeps as StageDeps, type Obj,
} from '../design/common';
export { noteOf } from '../design/transition';

export type StageReason =
  | 'archived' | 'state' | 'design-not-approved' | 'build-not-approved' | 'quality-started' | 'revision-limit' | 'checklist-missing'
  | 'checklist-mismatch' | 'not-requested' | 'completed' | 'incomplete';

export const precondition = (reason: StageReason, count?: number) =>
  new HttpsError('failed-precondition', reason, { reason, ...(count !== undefined ? { count } : {}) });

/** 版の上限（DATA §2.1・§2.2。revision ≦ 50） */
export const STAGE_MAX_REVISION = 50;

export interface BuildSummaryDoc {
  status?: unknown;
  revision?: unknown;
  stagingUrl?: unknown;
  urlSeq?: unknown;
  declaredBy?: unknown;
  approvedRevision?: unknown;
  approvalId?: unknown;
}
export interface QualitySummaryDoc {
  status?: unknown;
  revision?: unknown;
  checklistVersion?: unknown;
  total?: unknown;
  done?: unknown;
  approvalId?: unknown;
}
export interface StageProject extends DesignProject {
  build?: BuildSummaryDoc | null;
  quality?: QualitySummaryDoc | null;
}

export const designApproved = (p: StageProject): boolean => p.design?.status === 'approved';
export const buildApproved = (p: StageProject): boolean => p.build?.status === 'approved';

/* ---------- 記録の連鎖（ST-15 ②） ---------- */

const millisOf = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis: () => number }).toMillis();
  return 0;
};

/** キー順に依存しない文字列化（Timestamp はミリ秒、undefined は除く） */
function stable(v: unknown): string {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') return JSON.stringify(Number.isFinite(v) ? v : null);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return String(millisOf(v));
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return 'null';
}

/**
 * 同じ案件の直前の build / quality 記録の内容 hash（無ければ null）。TX の読み取りとして呼ぶ（書き込みの前）。
 * 単一フィールドの `in` だけで引き、並べ替えはメモリで行う（複合 Index を要求しない）
 */
export async function prevHashOf(tx: Transaction, db: Firestore, projectId: string): Promise<string | null> {
  const snap = await tx.get(db.collection(`projects/${projectId}/approvals`).where('kind', 'in', ['build', 'quality']));
  let best: { id: string; at: number; data: Record<string, unknown> } | null = null;
  for (const d of snap.docs) {
    const data = d.data();
    const at = millisOf(data.at);
    if (!best || at > best.at || (at === best.at && d.id > best.id)) best = { id: d.id, at, data };
  }
  return best ? sha256Hex(stable({ id: best.id, ...best.data })) : null;
}
