// 段階 5〜8 の共用の型（U-0S。docs/design/LIVE_STAGES_5_8_DATA.md）。写し先（functions/src/shared/stage58/）でも解決できるよう、この dir の外を import しない
export type BuildStatus = 'declared' | 'requested' | 'approved';
export type QualityStatus = 'draft' | 'requested' | 'completed';

/** projects/{pid}.build の要約（状態の正） */
export interface BuildSummary { status: BuildStatus; revision?: number }
/** projects/{pid}.quality の要約。done/total は項目の達成数 */
export interface QualitySummary { status: QualityStatus; revision?: number; done: number; total: number }
/** projects/{pid}.operation（品質チェック完了と同じ TX で作る） */
export interface OperationSummary {
  acceptedAt?: string;
  siteLaunchedAt?: string;
  reviewCount: number;
  diagnosis: { count: number; lastCycle?: number };
}

export type ApprovalAction = 'submit' | 'approve' | 'withdraw' | 'reopen';
export const APPROVAL_ACTIONS: readonly ApprovalAction[] = ['submit', 'approve', 'withdraw', 'reopen'];

export interface StageInput {
  design?: { status: string } | null;
  build?: BuildSummary | null;
  quality?: QualitySummary | null;
  operation?: OperationSummary | null;
}
export interface StageResult { stage: 'build' | 'quality' | 'operation' | 'improvement'; progress: number; next: string; pending: number }
