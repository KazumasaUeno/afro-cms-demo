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
  accountRef, approvalRef, assertDesignEditor, assertProjectClient, assertProxyAdmin, conflict, designRefinePending, failureFields, invalid, isObj,
  projectIdOf, projectRef, recordMatches, seqOf, strictInput, tokenEmail, type Actor, type DesignDeps as StageDeps, type Obj,
} from '../design/common';
export { noteOf } from '../design/transition';

export type StageReason =
  | 'archived' | 'state' | 'design-not-approved' | 'build-not-approved' | 'quality-started' | 'revision-limit' | 'checklist-missing'
  | 'checklist-mismatch' | 'not-requested' | 'completed' | 'incomplete' | 'design-refine-pending';

export const precondition = (reason: StageReason, count?: number) =>
  new HttpsError('failed-precondition', reason, { reason, ...(count !== undefined ? { count } : {}) });

/** 版の上限（DATA §2.1・§2.2。revision ≦ 50） */
export const STAGE_MAX_REVISION = 50;
/** 承認後の URL の変更（build-u{seq}）の上限。記録の数に上限を持たせる */
export const STAGE_MAX_URL_CHANGES = 50;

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

/**
 * 承認の連鎖記録（approvals の prevHash）の正規化 hash 入力。正本（[DECISION] lead 2026-12-09 F2）。
 * キー順に依存せず、undefined は除く。Timestamp は ISO 文字列へ正規化してから文字列化する
 * （＝ ISO 文字列で持つ同じ時刻と同じ結果。checksHash の `at` が ISO 文字列である仕様と揃える）。
 */
export function stable(v: unknown): string {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') return JSON.stringify(Number.isFinite(v) ? v : null);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return JSON.stringify(new Date(millisOf(v)).toISOString());
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return 'null';
}

export interface ChainLink { prevHash: string | null; prevId: string | null; chainSeq: number }

const linkOf = (id: string, data: Record<string, unknown>): ChainLink => ({
  prevHash: sha256Hex(stable({ id, ...data })),
  prevId: id,
  chainSeq: (typeof data.chainSeq === 'number' ? data.chainSeq : 0) + 1,
});

/**
 * 同じ案件の直前の build / quality 記録への連鎖（ST-15 ②）。TX の読み取りとして呼ぶ（書き込みの前）。
 * - 記録には prevHash（直前の記録の内容 hash）・prevId（その記録の ID）・chainSeq（連鎖の通し番号。1 始まり）を入れる。
 *   直前の記録は chainSeq の最大で決める（同じミリ秒の記録どうしでも、ID の文字列順に頼らない。TX の中で読むので番号は重複しない）
 * - 読み取りは chainSeq の降順 1 件だけ（単一フィールドの Index。kind で絞らない: chainSeq を持つのは build / quality の記録だけ）
 * - chainSeq を持つ記録がまだ無い案件（連鎖の番号を入れる前の記録だけ）は、kind で引いた中の at 最大を直前とする（移行用。1 回だけ）
 * - hash は記録の全項目（ID を含む）をキー順に依存しない形で文字列化した sha256（Timestamp はミリ秒、undefined は除く）
 */
export async function chainLinkOf(tx: Transaction, db: Firestore, projectId: string): Promise<ChainLink> {
  const col = db.collection(`projects/${projectId}/approvals`);
  const head = await tx.get(col.orderBy('chainSeq', 'desc').limit(1));
  if (!head.empty) return linkOf(head.docs[0].id, head.docs[0].data());
  const snap = await tx.get(col.where('kind', 'in', ['build', 'quality']));
  let best: { id: string; at: number; data: Record<string, unknown> } | null = null;
  for (const d of snap.docs) {
    const data = d.data();
    const at = millisOf(data.at);
    if (!best || at > best.at || (at === best.at && d.id > best.id)) best = { id: d.id, at, data };
  }
  return best ? linkOf(best.id, best.data) : { prevHash: null, prevId: null, chainSeq: 1 };
}
