/**
 * CMS の画面用の純関数（React・firebase を import しない。単体テストが直接読む。proxyApproval.ts と同じ流儀）。
 * allowedCmsActions はサーバーの権限表（REQ §4.2・functions/src/cms/transition.ts）と同じ。出し分けの補助で、境界はサーバー
 */
import { cleanProxyNote, validateProxyNote } from './proxyApproval';

export interface CmsActionCtx { role: 'admin' | 'developer' | 'client'; assigned?: boolean; stage: string; archived: boolean; status: string; hasPublished: boolean; isTop: boolean }

const OPERATION_STAGES = ['operation', 'improvement'];
const PUBLIC_ACTIONS = ['approvePublish', 'reject', 'publish', 'schedule', 'cancelSchedule', 'unpublish'];

/** いまの状態で出せる操作（出さないものは押せない）。公開系は運用・改善で archived でないときだけ */
export function allowedCmsActions(c: CmsActionCtx): string[] {
  if (c.archived || !OPERATION_STAGES.includes(c.stage)) return [];
  if (c.role === 'developer' && !c.assigned) return [];
  const a: string[] = [];
  const s = c.status;
  if (s === 'draft') a.push('requestReview');
  if (s === 'review') a.push('withdrawReview');
  a.push('restore');
  if (c.role !== 'developer') {
    if (s === 'review') a.push('approvePublish', 'reject');
    if (s === 'draft' || s === 'review') a.push('publish', 'schedule');
    if (s === 'scheduled') a.push('cancelSchedule');
    if (c.hasPublished) a.push('unpublish');
  }
  if (!c.hasPublished && !c.isTop) a.push('delete');
  return a;
}

export const isPublicAction = (action: string): boolean => PUBLIC_ACTIONS.includes(action);

/** 承認は「画面で見ていた版」だけ（AC-O06）。今の値で上書きしない */
export function approveArgs(meta: { editSeq: number }, draftHash: string): { editSeq: number; draftHash: string } {
  if (!draftHash) throw new Error('draftHash required');
  return { editSeq: meta.editSeq, draftHash };
}

/** 代理（管理者）の引数。note は整えて 1〜200 字（空は throw） */
export function proxyArgs(note: string): { proxy: true; note: string } {
  const n = cleanProxyNote(note);
  const err = validateProxyNote(n);
  if (err) throw new Error(err);
  return { proxy: true, note: n };
}

/** 保存の再送判定用 ID。同じ操作の再送では呼び出し側が同じ値を使う */
export function newRequestId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** サーバーの page 文書（cmsPages/{id}）の status。サーバーが書く値（draft・review・scheduled・published）だけ。それ以外は draft */
export const PAGE_STATUSES = ['draft', 'review', 'scheduled', 'published'] as const;
export const pageStatusOf = (v: unknown): (typeof PAGE_STATUSES)[number] => ((PAGE_STATUSES as readonly unknown[]).includes(v) ? (v as (typeof PAGE_STATUSES)[number]) : 'draft');
/** サーバーの page 文書の type（page・news）。一覧の種類の絞り込み（CmsEditorView）はこの値で行う */
export const pageTypeOf = (v: unknown): 'page' | 'news' => (v === 'news' ? 'news' : 'page');

/** 公開承認の「承認待ち」: サーバーが requestReview で書く status（review）のページを、古い順に（LivePublishApprovalsPage） */
export function reviewWaiting<T extends { status: string; updatedAt: string }>(pages: T[]): T[] {
  return pages.filter((p) => p.status === 'review').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}
