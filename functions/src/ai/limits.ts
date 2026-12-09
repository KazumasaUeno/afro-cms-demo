/**
 * AI 下書きの上限と時間の定数（実装計画 L-d: 上限値はここ 1 箇所。変更はユーザー確認）。
 * - 回数（Q-2 の推奨案。ユーザー承認 2026-11-20）: 案件 5 回/日・20 回/月、利用者 10 回/日、全体 200 回/月。全体の日次上限は持たない（L-d）
 * - 日付は JST（quota.ts）
 */
export const AI_QUOTA = {
  projectPerDay: 5,
  projectPerMonth: 20,
  userPerDay: 10,
  globalPerMonth: 200,
} as const;

/** callable が付ける lease（設計 §2.1: now + 630 秒）と、worker の開始時に延ばす長さ（540 + 30 秒） */
export const AI_LEASE = {
  requestSeconds: 630,
  workerSeconds: 540 + 30,
} as const;

/** worker（onTaskDispatched）の設定（設計 §2.2） */
export const AI_WORKER = {
  timeoutSeconds: 540,
  memory: '512MiB',
  maxInstances: 2,
  maxConcurrentDispatches: 2,
  /** Cloud Tasks がワーカーの応答を待つ時間（timeoutSeconds 以上） */
  dispatchDeadlineSeconds: 600,
} as const;

/** サイト取得の上限（設計 §3） */
export const SITE_LIMITS = {
  connectMs: 5_000,
  totalMs: 10_000,
  /** 展開後のバイト数（gzip bomb 対策。受信した生のバイト数も同じ上限） */
  maxBytes: 2 * 1024 * 1024,
  maxRedirects: 3,
  /** AI へ渡す本文の最大文字数 */
  maxTextChars: 12_000,
  maxNavLinks: 50,
  userAgent: 'AfroCMS-SiteCheck/1.0',
} as const;

/**
 * 基本チェックの合格の目安 [TARGET: 根拠のない目安。お客様へは「基本チェック m/n 項目」としてだけ出す]
 */
export const SITE_CHECK_THRESHOLDS = {
  titleMin: 10,
  titleMax: 60,
  /** alt の無い画像の割合（%）の上限 */
  altMissingMaxPercent: 10,
  pageMaxBytes: 1_000_000,
  responseMaxMs: 1_500,
} as const;

/**
 * 出力トークンの上限（max_tokens）を提案の版ごとに（REQUIREMENTS_DOC_TEMPLATE.md §4.2）。
 * v2 は DEFAULT_AI_CONFIG.maxTokens と同じ 12,000（変えない）。v3 はひな型の項目の文が増えるので 24,000（設計の最悪の見込み）。
 * 上げ下げは費用の上限に効く（1 回の最悪 = 出力 24,000 × 出力単価。pricing.json）。変更はユーザー確認
 */
export const AI_MAX_TOKENS = {
  v2: 12_000,
  v3: 24_000,
  /** サイトマップの AI 下書き（LIVE_SITEMAP_AI.md §5・IMPL_PLAN P-9。最悪 1 回 約 $0.12。評価（L-5）の p99 で見直す。上げるならユーザー確認） */
  sitemap: 8_000,
  /** デザインの AI 文言（LIVE_DESIGN_AI.md §2・§5。最悪 1 回 約 $0.088。評価（§6）の p99 が 5,000 を超えたら見直しを提案。上げるならユーザー確認） */
  design: 6_000,
} as const;

/**
 * サイトマップの AI 下書きの回数の上限（ユーザー決定 OQ-N3 2026-11-28）: 案件 5/日・20/月・利用者 10/日は要件定義書と**別枠**（値は同じ）。
 * 全体 200 回/月は AI_QUOTA.globalPerMonth を**共用**（aiUsage.count。ここには持たない）
 */
export const AI_QUOTA_SITEMAP = {
  projectPerDay: 5,
  projectPerMonth: 20,
  userPerDay: 10,
} as const;

/**
 * デザインの AI 文言の回数の上限（LIVE_DESIGN_IMPL_PLAN §4 U-F2・DS-18）: 案件 5/日・20/月・利用者 10/日は要件定義書・サイトマップと**別枠**（値は同じ）。
 * 全体 200 回/月は AI_QUOTA.globalPerMonth を**共用**（aiUsage.count。ここには持たない）
 */
export const AI_QUOTA_DESIGN = {
  projectPerDay: 5,
  projectPerMonth: 20,
  userPerDay: 10,
} as const;

/**
 * 診断（改善）の AI の回数の上限（LIVE_STAGES_5_8_DATA.md §2.14・§7.3・NC-4。ユーザー決定 2026-12-09）: 案件あたり 4 か月（1 回）に 3 回・全体 月 50 回（専用の文書 aiDiagnosisUsage）。
 * userPerDay は共用の aiUsage.byUid の鍵 "diagnosis:{day}:{uid}" の上限（暴走の守り。要件定義書・サイトマップ・デザインと同じ値）。全体の月の共用枠（AI_QUOTA.globalPerMonth）にも数える
 */
export const AI_QUOTA_DIAGNOSIS = {
  perCycle: 3,
  globalPerMonth: 50,
  userPerDay: 10,
} as const;

/** 診断だけの月の費用の上限（マイクロドル。$8 [TARGET]。他の AI を締め出さない。aiDiagnosisUsage.costMicroUsd で止める。変更はユーザー確認） */
export const AI_DIAGNOSIS_MONTHLY_COST_MICRO_USD = 8_000_000;

/** サイトマップの AI へ送る量と出力の上限（LIVE_SITEMAP_AI.md §1.1・§3.2 [TARGET]。ページ数は SITEMAP_LIMITS.aiPages と同じ 30） */
export const SITEMAP_AI_LIMITS = {
  /** 改善後のページ（トップを含む） */
  afterPages: 30,
  /** 要件定義書から送る文字の合計 */
  requirementsChars: 8_000,
  /** 回答 1 問あたりの文字 */
  answerChars: 1_000,
  /** 現行サイトのナビ（件） */
  navItems: 50,
  summary: 300,
  reason: 140,
  issue: 140,
  openQuestions: 5,
  openQuestion: 200,
} as const;

/**
 * デザインの AI 文言へ送る量と出力の欄の上限（LIVE_DESIGN_AI.md §1.1・§3.2 [TARGET]・[ASSUMPTION] ui-ux-designer の確定で差し替え）。
 * 長さはすべて UTF-16 単位（cutUnits）。ページ数・ページ名・理由はサイトマップの上限と同じ
 */
export const DESIGN_AI_LIMITS = {
  /** 入力: 要件定義書から送る文字の合計・回答 1 問・サイトマップのページ数・ページ名・理由 */
  requirementsChars: 4_000,
  answerChars: 600,
  sitemapPages: 30,
  label: 24,
  reason: 140,
  siteName: 60,
  industry: 60,
  /** 出力（§3.2） */
  eyebrow: 32,
  headlineLine: 16,
  headlineLines: 3,
  sub: 90,
  cta: 14,
  displayWord: 10,
  strip: 60,
  highlightTitle: 12,
  highlightText: 60,
  itemNote: 24,
  pageLead: 70,
  blockTitle: 16,
  blockText: 70,
  /** 欄の数（slots の上限） */
  highlights: 3,
  items: 3,
  blocks: 3,
  /** 規則の値で補った欄がこの割合を超えたら schema の失敗（§3.3 ④ [TARGET]） */
  maxRuleFillRatio: 0.5,
} as const;

/**
 * AI 下書きの生出力の期限削除（purgeAiDraftOutputs。docs/design/AI_DRAFT_PURGE.md §6 [TARGET]・S-5。実測で見直す）。
 * 毎日 03:30 JST・1 回 100 件 × 10 ページ（残りは翌日。超えたら WARN）・書き込みの並列 10・Scheduler の再試行は 1 回（翌日の実行が本当の再試行）
 */
export const AI_PURGE = {
  schedule: '30 3 * * *',
  timeZone: 'Asia/Tokyo',
  pageSize: 100,
  maxPages: 10,
  concurrency: 10,
  memory: '256MiB',
  timeoutSeconds: 300,
  maxInstances: 1,
  retryCount: 1,
  minBackoffSeconds: 600,
} as const;
