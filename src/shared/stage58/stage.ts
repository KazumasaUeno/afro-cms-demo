// 段階 5〜8 の導出（U-0S。AC-Q03・Q10・Q17・I02）。保存しない値（stage・progress・next・pending）はここで導く。段階 release（6）は経由しない
import { buildSummaryOf, operationSummaryOf, qualitySummaryOf } from './summary';
import { APPROVAL_ACTIONS, type ApprovalAction, type OperationSummary, type StageInput, type StageResult } from './types';

/**
 * デザイン承認済みから先の段階。
 * - build 未承認: build 60（依頼中は pending 1）／ 無ければ従来どおりトップデザイン承認済み（52）
 * - build 承認済み: quality 64。品質チェックの依頼中・下書きは 64+round(30*done/total)（全項目済み 94）
 * - quality 完了: operation 88（release は同じ TX で飛ばす）。診断が 1 件以上（基本診断だけでも）なら improvement 100
 */
export function stageOf(p: StageInput): StageResult {
  const q = p.quality;
  const b = p.build;
  if (q?.status === 'completed') {
    const op = p.operation;
    if ((op?.diagnosis?.count ?? 0) >= 1) return { stage: 'improvement', progress: 100, next: '改善の提案を確認する', pending: op?.reviewCount ?? 0 };
    return { stage: 'operation', progress: 88, next: 'ページ・お知らせを更新する', pending: op?.reviewCount ?? 0 };
  }
  if (b?.status === 'approved') {
    if (q && (q.status === 'draft' || q.status === 'requested')) {
      const ratio = q.total > 0 ? Math.min(1, Math.max(0, q.done / q.total)) : 0;
      const progress = 64 + Math.round(30 * ratio);
      // DATA §4: 依頼中で全項目済み → お客様の検収待ち（pending 1）／ 依頼中で未完 → こちらが進める（pending 0）／ 下書き → 依頼する（pending 0）
      if (q.status === 'requested') {
        return q.total > 0 && q.done >= q.total
          ? { stage: 'quality', progress, next: 'お客様の品質チェックの完了（納品検収）を待つ', pending: 1 }
          : { stage: 'quality', progress, next: `品質チェック（${q.total}問）を進める`, pending: 0 };
      }
      return { stage: 'quality', progress, next: '品質チェックを依頼する', pending: 0 };
    }
    return { stage: 'quality', progress: 64, next: '品質チェックを依頼する', pending: 0 };
  }
  if (b?.status === 'requested') return { stage: 'build', progress: 60, next: 'お客様の制作の完了の承認を待つ', pending: 1 };
  if (b?.status === 'declared') return { stage: 'build', progress: 60, next: '制作の完了の承認を依頼する', pending: 0 };
  return { stage: 'build', progress: 52, next: 'トップデザイン 承認済み', pending: 0 };
}

/**
 * 案件文書（生の値でも要約でもよい）→ 制作の完了以降の段階。要件・デザインが承認済みで build / quality / operation のどれかがあるときだけ stageOf（無ければ null）。
 * build / quality / operation は壊れた値に強い要約（*SummaryOf）へ通してから使う。クライアント（src/live/model.ts）とサーバー（functions/src/cms/common.ts）が同じ判定を使う
 */
export function laterStageOf(p: { requirements?: unknown; design?: unknown; build?: unknown; quality?: unknown; operation?: unknown }): StageResult | null {
  const approved = (x: unknown): boolean => (x as { status?: unknown } | null | undefined)?.status === 'approved';
  if (!approved(p.requirements) || !approved(p.design)) return null;
  const build = buildSummaryOf(p.build);
  const quality = qualitySummaryOf(p.quality);
  const operation = operationSummaryOf(p.operation);
  if (!build && !quality && !operation) return null;
  return stageOf({ design: p.design as StageInput['design'], build, quality, operation });
}

function id(prefix: 'build' | 'quality', revision: number, action: string): string {
  if (!Number.isInteger(revision) || revision < 1) throw new Error(`invalid revision: ${revision}`);
  if (!APPROVAL_ACTIONS.includes(action as ApprovalAction)) throw new Error(`invalid action: ${action}`);
  return `${prefix}-r${revision}-${action}`;
}
/** approvals/{id}: build-r{N}-{action} */
export const buildApprovalId = (revision: number, action: string): string => id('build', revision, action);
/** approvals/{id}: quality-r{N}-{action} */
export const qualityApprovalId = (revision: number, action: string): string => id('quality', revision, action);

/**
 * 品質チェック完了と同じ TX で書く operation の初期値。
 * 保存するときの acceptedAt は Timestamp（DATA §2.3。callable は Timestamp を渡す）。読むときは必ず operationSummaryOf を通す（ISO 文字列にそろう）
 */
export function operationInitOf<T = string>(acceptedAt: T): Omit<OperationSummary, 'acceptedAt'> & { acceptedAt: T } {
  return { acceptedAt, reviewCount: 0, diagnosis: { count: 0 } };
}
