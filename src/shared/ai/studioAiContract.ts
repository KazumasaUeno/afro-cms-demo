/**
 * デザインスタジオ AI の callable 契約・定数（DATA_STUDIO_AI_DESIGN §2・§5・§7・§9・§11）。純粋な型・定数だけ。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す
 */
import type { StudioAiVariantId } from './studioAiVariants';

export const STUDIO_AI_COLLECTIONS = {
  /** targets（印）・style（案の型）・lock */
  meta: 'studioAi', targetLog: 'studioAiTargetLog', pages: 'studioAiPages', runs: 'studioAiRuns', reservations: 'studioAiReservations', usage: 'studioUsage',
} as const;

/** 案件の削除（purgeStudioAiProject）が消す projects/{pid} 直下のコレクション。デプロイの関門が lib の値と照合する（新しいコレクションを足して削除漏れにしない） */
export const STUDIO_AI_PROJECT_COLLECTIONS = ['studioAi', 'studioAiTargetLog', 'studioAiPages', 'studioAiRuns'] as const;

export const STUDIO_CAPS = {
  /** 1 run の円の上限 */
  runJpy: 1_000,
  /** 管理者 1 人あたり 1 時間の開始回数（取得・送信の前に数える） */
  startsPerHour: 10,
  /** Stitch の月の単位の天井（present と共有） */
  stitchMonthUnits: 300,
  /** 案件ごとの同時実行の lock の長さ（ミリ秒） */
  lockMs: 900_000,
  /** 印の 1 回の変更の最大件数・overrides の最大件数（SITEMAP_LIMITS.pages と同じ値） */
  maxChanges: 60,
} as const;

export const STUDIO_AI_TASK_FUNCTION = 'studioAiTask';
export const STUDIO_AI_REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

export type StudioAiReason =
  | 'feature-disabled' | 'archived' | 'sitemap-not-approved' | 'page-not-found' | 'page-not-target' | 'page-running' | 'project-busy'
  | 'basis-changed' | 'nothing-to-retry' | 'rate-limited' | 'cap-stitch-month' | 'cost-params-invalid' | 'conflict' | 'unavailable'
  /** SO-SEC-20: 制作の依頼中・承認済み（要約の status が requested / approved）は、生成・作り直し・ページ削除をしない */
  | 'design-locked';

export interface StudioAiStatusInput { projectId: string }
export interface StudioAiStatusOutput {
  /** 段階 1 の値かつ許可リストの案件 */
  enabled: boolean;
  /** enabled かつ admin かつ archived でない */
  canGenerate: boolean;
  /** enabled かつ（admin か社内の担当開発者）かつ archived でない */
  canEditTargets: boolean;
  /** この案件の今月の円（予約中を含む）。admin だけ（他は null） */
  monthJpy: number | null;
  /** Stitch の今月の単位（admin だけ。他・無効は null） */
  stitch: { month: string; total: number; studio: number; ceiling: number; remaining: number } | null;
}
export interface SaveStudioAiTargetsInput { projectId: string; expectSeq: number; changes: { pageKey: string; on: boolean | null }[] }
export interface SaveStudioAiTargetsOutput { seq: number }
export interface StartStudioAiRunInput {
  projectId: string; pageKey: string; requestId: string; scope: 'all' | 'failed';
  expect: { sitemapRevision: number; styleVersion: number | null };
}
export interface StartStudioAiRunOutput { runId: string; reused: boolean; variants: StudioAiVariantId[] }
export interface DeleteStudioAiPageInput { projectId: string; pageKey: string }
export interface DeleteStudioAiPageOutput { runs: number }
export interface ResetStudioAiStyleInput { projectId: string; expectVersion: number }
export interface ResetStudioAiStyleOutput { version: number }
export interface PurgeStudioAiProjectInput { projectId: string; confirm: string }
export interface PurgeStudioAiProjectOutput { collections: number }

export type StudioAiStage = 'brief' | 'variant';
export interface StudioAiTaskPayload { pid: string; runId: string; stage: StudioAiStage; variant: StudioAiVariantId | ''; attempt: number }
/** Cloud Tasks のタスク id の元（sha256 は呼ぶ側） */
export const studioTaskKey = (p: StudioAiTaskPayload): string => `studio:${p.pid}:${p.runId}:${p.stage}:${p.variant}:${p.attempt}`;
