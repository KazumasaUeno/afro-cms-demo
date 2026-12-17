/**
 * ライブ営業プレゼン（/present。URL → ヒアリング → Stitch 3 案 → Before/After → PDF）の契約（PRESENT_LIVE_PLAN §2〜§6、§8 U1）。
 * 純粋な型・定数・関数だけ（Firestore・Node・ブラウザの API を使わない）。画面（U6・U7）と functions（U2〜U5）が同じものを import する。
 * - 上限の値（RUN / MONTH / STITCH / 回数）を変えるのはユーザー確認事項（§5）。円換算・Stitch 単価・TTL は functions の params（ここに既定値を置かない）
 * - Firestore の Timestamp はここでは型に持ち込まない（時刻は epoch ミリ秒の number。repository 層で変換する）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */

// ---------------------------------------------------------------------------
// 上限・時間・大きさ（§5・AC1・AC10・AC12・AC14・§4）
// ---------------------------------------------------------------------------

/** 費用と回数の上限（D-3・AC10・AC12。変更はユーザー確認） */
export const PRESENT_CAPS = {
  /** 1 回のライブ提案（run）の上限（円）。0.66.0: device=both で スマホ 3 案の Stitch が増えるため 1,000 → 2,000（ユーザー承認）。12-15 ユーザー決定で上限なし */
  runJpy: Number.POSITIVE_INFINITY,
  /** 月（JST）の上限（円）。12-15 ユーザー決定で上限なし（Infinity＝比較で拒否しない。使った額は presentUsage に記録し続ける） */
  monthJpy: Number.POSITIVE_INFINITY,
  /** 月の Stitch 呼び出し回数（1 単位 = generate 1 回 または poll / list 1 回）。12-15 ユーザー決定で上限なし */
  stitchMonthUnits: Number.POSITIVE_INFINITY,
  /** startPresentRun の回数（1 時間・管理者 1 人あたり） */
  startsPerHour: 20,
} as const;

/** 時間の上限（AC1・AC14。ミリ秒） */
export const PRESENT_TIMEOUTS = {
  /** サイト取得の全体の締め切り（ページ + CSS を並行で）。2026-12-16: 15 秒 → 18 秒（画像の配信が遅いサイトの写真を落とさないため。displayMs 20 秒の内側） */
  siteFetchMs: 18_000,
  /** 送信から「現在のページ」表示まで [TARGET]（書き込み・snapshot を含む） */
  displayMs: 20_000,
  /** 1 案の Stitch 予算（生成 + poll + 取得 + DESIGN でないときの作り直し 1 回）。live run 2026-12-02: generate 1 回 83〜116 秒 → 作り直し込みで 300 秒。
   * 0.63.1（2026-12-08）: 本番 7 日の成功 42 件で最大 297 秒、300 秒の ai-timeout（step poll）が 12-03・12-08 に各 1 件 → 480 秒（worker 720 s の内側）。
   * 0.66.2（2026-12-15）: 18:24 以降 6 案すべて 480 秒の ai-timeout（Stitch 上には画面ができていた）→ 900 秒（worker 1140 s の内側）。
   * 0.66.3（同日）: ユーザー指示「30 分」。task queue の timeout・dispatchDeadline の上限 1800 s の内側で最大の 1,560 秒（26 分） */
  stitchPerVariantMs: 1_560_000,
} as const;

/**
 * lease の長さ（AC20。ミリ秒）[TARGET: 根拠は §3 の worker 720 s と Stitch 480 s（live run 2026-12-02 で 180 → 300、0.63.1 本番の ai-timeout で 300 → 480）。実測で見直す]。
 * lease を過ぎた段は sweep / retry で failed（lease-expired）にし、open の予約を spent に変える
 */
export const PRESENT_LEASE_MS = {
  analyze: 120_000,
  brief: 180_000,
  /** Stitch 1560 s + Claude チェック + 書き込み（worker 1740 s 以内。0.66.3: 1020 → 1680 s） */
  variant: 1_680_000,
} as const;

/** 保持（AC8）。実際の時間は params PRESENT_RUN_TTL_HOURS（既定値をコードに置かない。'none'＝期限なし＝expireAt を書かない・0.68.0）。ここは許す範囲と推奨だけ */
export const PRESENT_TTL_HOURS = { min: 1, max: 72, recommended: 48 } as const;

/** 案の数（AC3） */
export const PRESENT_VARIANT_COUNT = 3;
export const PRESENT_VARIANT_INDEXES = [0, 1, 2] as const;
export type PresentVariantIndex = (typeof PRESENT_VARIANT_INDEXES)[number];

/** 文字数の上限（AC2・§3） */
export const PRESENT_TEXT_LIMITS = {
  /** ヒアリングの自由記述（1 問あたり。trim 後） */
  answerFreeText: 300,
  /** Claude へ送る outline 本文 */
  outlineChars: 12_000,
  /** Stitch へ送る outline の一部 */
  stitchOutlineChars: 6_000,
  /** Claude チェックへ送る 1 案の見える文字 */
  checkVisibleChars: 4_000,
  /** 「今のページの気づき」の件数 */
  insightsMin: 3,
  insightsMax: 5,
} as const;

/** 保存の大きさ（§4。バイト） */
export const PRESENT_SIZE_LIMITS = {
  /** Firestore 1 文書に入れる塊（1 MiB 未満に余裕を持たせる） */
  chunkBytes: 900 * 1024,
  /** Before の HTML 全体（超えたら画像を後ろから外し、それでも超えたら outline カードにする）。
   * 0.57.3: 1.5 MB → 4 MB（CSS・画像を全部 data: / <style> に埋め込むため）。書き込みは chunkUtf8 で ≤chunkBytes の塊を複数文書へ（request.ts）、画面は presentApi.loadBefore が順に連結する */
  beforeTotalBytes: 4 * 1024 * 1024,
  /** 1 案の HTML（超えたらスクリーンショットだけ） */
  variantHtmlBytes: 300 * 1024,
  /** スクリーンショット 1 枚 */
  imageBytes: 4 * 1024 * 1024,
  /** 取り込む CSS の本数（0.57.3: 別ホスト・@import（1 段）を含めて 15。5 → 15） */
  cssFiles: 15,
  /** 取り込む CSS の合計（安全化の後の文字数で数える。超えた分の stylesheet は文書の後ろから外す） */
  cssTotalBytes: 1.5 * 1024 * 1024,
} as const;

/** 「最近のライブ提案」の件数（AC9）と startPresentRun の sweep の件数（§4） */
export const PRESENT_RECENT_LIMIT = 5;
export const PRESENT_SWEEP_LIMIT = 20;
/** 0.68.0 「最近のライブ提案」の 1 ページの件数（期限なしで全部残すため、全件取得せず「もっと見る」で続きを読む） */
export const PRESENT_RECENT_PAGE = 20;

// ---------------------------------------------------------------------------
// コレクション（§4。名前は他の機能と衝突しないよう present 接頭辞）
// ---------------------------------------------------------------------------

export const PRESENT_COLLECTIONS = {
  runs: 'presentRuns',
  parts: 'presentParts',
  variants: 'presentVariants',
  blobs: 'presentBlobs',
  reservations: 'presentReservations',
  usage: 'presentUsage',
} as const;

/** TTL policy（expireAt）が ACTIVE でなければ mode on にしない collection group（§4。deploy guard が数える。5 件） */
export const PRESENT_TTL_GROUPS = [
  PRESENT_COLLECTIONS.runs,
  PRESENT_COLLECTIONS.parts,
  PRESENT_COLLECTIONS.variants,
  PRESENT_COLLECTIONS.blobs,
  PRESENT_COLLECTIONS.reservations,
] as const;

/** TTL の対象のフィールド名 */
export const PRESENT_TTL_FIELD = 'expireAt';
/** presentParts の Before の文書 ID（塊が複数なら `before-{n}`） */
export const PRESENT_BEFORE_PART_ID = 'before';

export const presentRunPath = (runId: string): string => `${PRESENT_COLLECTIONS.runs}/${runId}`;
export const presentVariantPath = (runId: string, i: PresentVariantIndex): string => `${presentRunPath(runId)}/${PRESENT_COLLECTIONS.variants}/${i}`;
export const presentBlobPath = (runId: string, i: PresentVariantIndex, n: number): string => `${presentRunPath(runId)}/${PRESENT_COLLECTIONS.blobs}/${i}-${n}`;
/**
 * 0.66.0: スマホ案（brief.device が 'both' のときだけ作る）。PC 案と同じ presentVariants の中に `m{i}`、画像は presentBlobs の `m{i}-{n}`。
 * ID が数字でないので PC 案の読み取り（0〜2）とは混ざらない
 */
export const presentMobileId = (i: PresentVariantIndex): string => `m${i}`;
/**
 * 0.66.0: presentVariants の文書 ID の見分け（コレクションを丸ごと読む側は必ずこれで分ける。m{i} を PC 案に混ぜない）。
 * PC 案 '0'〜'2' → { kind: 'desktop', index }・スマホ案 'm0'〜'm2' → { kind: 'mobile', index }・それ以外 null
 */
export function presentVariantDocKind(id: string): { kind: 'desktop' | 'mobile'; index: PresentVariantIndex } | null {
  const m = /^(m?)([0-2])$/.exec(id);
  if (!m) return null;
  return { kind: m[1] ? 'mobile' : 'desktop', index: Number(m[2]) as PresentVariantIndex };
}
export const presentMobilePath = (runId: string, i: PresentVariantIndex): string => `${presentRunPath(runId)}/${PRESENT_COLLECTIONS.variants}/${presentMobileId(i)}`;
export const presentMobileBlobPath = (runId: string, i: PresentVariantIndex, n: number): string => `${presentRunPath(runId)}/${PRESENT_COLLECTIONS.blobs}/${presentMobileId(i)}-${n}`;
export const presentReservationPath = (runId: string, callKey: string): string => `${presentRunPath(runId)}/${PRESENT_COLLECTIONS.reservations}/${callKey}`;
export const presentUsagePath = (monthKey: string): string => `${PRESENT_COLLECTIONS.usage}/${monthKey}`;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** presentUsage の文書 ID（JST の月 'yyyymm'）。予約はこの値を持ち、精算も同じ月へ（§5） */
export function presentMonthKey(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 7).replace('-', '');
}

/** 回数制限の鍵（JST の 'yyyy-mm-ddThh:{uid}'。presentUsage.startsByUidHour の鍵） */
export function presentHourKey(ms: number, uid: string): string {
  return `${new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 13)}:${uid}`;
}

// ---------------------------------------------------------------------------
// 状態（§3・§4・AC14・AC20）
// ---------------------------------------------------------------------------

export const PRESENT_RUN_STATES = ['fetched', 'hearing', 'generating', 'ready', 'failed', 'deleting'] as const;
export type PresentRunState = (typeof PRESENT_RUN_STATES)[number];

/** 進み具合の段（AC3 の 要件整理 / 案1〜3 / AIチェック）。failed のときはどの段で止まったか */
export const PRESENT_STAGES = ['fetch', 'analyze', 'brief', 'variants'] as const;
export type PresentStage = (typeof PRESENT_STAGES)[number];

export const PRESENT_VARIANT_STATUSES = ['queued', 'generating', 'checking', 'ready', 'failed'] as const;
export type PresentVariantStatus = (typeof PRESENT_VARIANT_STATUSES)[number];

/** 1 案の Claude チェックの状態（AC4。失敗しても案は隠さない） */
export const PRESENT_CHECK_STATUSES = ['pending', 'ok', 'failed'] as const;
export type PresentCheckStatus = (typeof PRESENT_CHECK_STATUSES)[number];

/** 予約（§5）: open = 呼ぶ前に確保 ／ settled = 実費で精算 ／ charged = 最悪値で計上（送信後の失敗・削除・lease 切れ）。送信前の失敗は文書を消して戻す */
export const PRESENT_RESERVATION_STATES = ['open', 'settled', 'charged'] as const;
export type PresentReservationState = (typeof PRESENT_RESERVATION_STATES)[number];

/** worker が書いてよいか（§4: run があり deleting でなく、実行権が一致）。ledger.reserve も同じ前提で拒否する（R2 LOW (a)） */
export function presentWritable(run: { state: PresentRunState; execToken?: string | null } | null | undefined, execToken?: string): boolean {
  if (!run || run.state === 'deleting') return false;
  return execToken === undefined || run.execToken === execToken;
}

// ---------------------------------------------------------------------------
// エラーの種別と日本語の文言（AC13〜AC20。ログ・応答に出すのは種別のコードだけ）
// ---------------------------------------------------------------------------

export const PRESENT_ERROR_CODES = [
  // URL・サイト取得（AC13。AI を呼ばない・費用なし・URL の段に留まる）
  'url-invalid',
  'url-blocked',
  'url-unreachable',
  'url-timeout',
  'url-not-html',
  'url-too-large',
  'url-too-many-redirects',
  // 上限（AC10・AC12・AC15）
  'cap-run',
  'cap-month',
  'cap-stitch-month',
  'rate-limited',
  // 認可・前提（AC16・AC19）
  'permission-denied',
  'feature-disabled',
  'not-found',
  'deleting',
  'bad-request',
  'bad-answers',
  'bad-state',
  // 2026-12-08: デザイン案を作った後に違う回答を送った（作り直さない。ユーザー決定。古い画面の bad-state と分ける）
  'answers-locked',
  // 生成（AC14・AC20）
  'analyze-failed',
  'brief-failed',
  'stitch-failed',
  'check-failed',
  // 0.61.0 アートディレクション（run を失敗にしない。ログと予約の閉じ方だけに使い、画面には出ない）
  'art-failed',
  'art-too-large',
  'ai-timeout',
  'lease-expired',
  'unavailable',
  'internal',
  // 画面だけ（AC17・AC18）
  'offline',
  'pdf-failed',
  // 0.63.0 新設: 参考サイトが 1 件も読めなかった（AI を呼ばない・費用なし・①に留まる。isPresentStartStepError）
  'refs-unreachable',
] as const;
export type PresentErrorCode = (typeof PRESENT_ERROR_CODES)[number];

export const PRESENT_ERROR_MESSAGES: Record<PresentErrorCode, string> = {
  'url-invalid': 'URLの形式を確認してください（https:// から始まるページのURL）',
  'url-blocked': 'このURLは取得できません。公開されているページのURLを入力してください',
  'url-unreachable': 'ページに接続できませんでした。URLを確認するか、「URLなしで進める」を選んでください',
  'url-timeout': 'ページの読み込みに時間がかかりすぎました。もう一度試すか、「URLなしで進める」を選んでください',
  'url-not-html': 'このURLはWebページではないようです。ページのURLを入力してください',
  'url-too-large': 'ページが大きすぎるため読み込めませんでした。別のページか「URLなしで進める」を選んでください',
  'url-too-many-redirects': '転送が多すぎるため読み込めませんでした。転送先のURLを直接入力してください',
  'cap-run': '今回のAI利用上限に達しました',
  'cap-month': '今月のAI利用上限に達しました',
  'cap-stitch-month': '今月のデザインAIの利用回数の上限に達しました',
  'rate-limited': '短い時間に何度も開始されたため、しばらく待ってからもう一度お試しください',
  'permission-denied': 'この操作は管理者だけが行えます',
  'feature-disabled': 'ライブ提案は現在使えません',
  'not-found': 'この提案は見つかりません（削除されたか、保存期間を過ぎました）',
  deleting: 'この提案は削除中です',
  'bad-request': '入力内容を確認してください',
  'bad-answers': 'ヒアリングの回答を確認してください',
  'bad-state': '画面が古くなっています。表示を更新してください',
  'answers-locked': 'デザイン案を作り始めたあとは回答を変えられません。新しいライブ提案から始めてください。',
  'analyze-failed': '今のページの分析ができませんでした（デザインの作成は続けられます）',
  'brief-failed': '要件の整理に失敗しました。もう一度お試しください',
  'stitch-failed': 'デザイン案を作れませんでした。もう一度お試しください',
  'check-failed': 'AIチェックができませんでした（デザイン案はそのまま見られます）',
  'art-failed': 'デザインの方向づけができませんでした（デザイン案はそのまま作れます）',
  'art-too-large': 'デザインの方向づけの入力が大きすぎました（デザイン案はそのまま作れます）',
  'ai-timeout': 'AIの応答に時間がかかりすぎました。もう一度お試しください',
  'lease-expired': '処理が止まったため中断しました。もう一度お試しください',
  unavailable: '一時的に混み合っています。しばらく待ってからもう一度お試しください',
  internal: 'エラーが発生しました。もう一度お試しください',
  offline: '通信が切れました。再接続すると続きから表示します',
  'pdf-failed': 'PDFを作れませんでした。もう一度お試しください',
  'refs-unreachable': '参考サイトを読み込めませんでした。URL を確認するか、別のサイトを入れてください',
};

export const isPresentErrorCode = (v: unknown): v is PresentErrorCode => typeof v === 'string' && (PRESENT_ERROR_CODES as readonly string[]).includes(v);

/** 種別のコードから日本語の文言（知らない値は internal の文言。サーバの文言・例外メッセージを画面へ出さない） */
export function presentErrorMessage(code: unknown): string {
  return PRESENT_ERROR_MESSAGES[isPresentErrorCode(code) ? code : 'internal'];
}

/** URL の段に留まるエラー（AC13）か */
export const isPresentUrlError = (code: PresentErrorCode): boolean => code.startsWith('url-');
/** 0.63.0: ①（開始の段）に留まるエラー（URL の段のエラー＋新設の refs-unreachable） */
export const isPresentStartStepError = (code: PresentErrorCode): boolean => isPresentUrlError(code) || code === 'refs-unreachable';
/** 上限のエラー（AC15。生成ボタンを止める。結果と PDF は使える） */
export const isPresentCapError = (code: PresentErrorCode): boolean => code === 'cap-run' || code === 'cap-month' || code === 'cap-stitch-month';

/**
 * 既存のサイト取得の種別（functions/src/ai/site/checks.ts siteErrorCode の 'site-…'）を present の種別へ（U2 が使う）。
 * 非 HTML は fetch に種別が無いので U2 が url-not-html を直接返す
 */
export function presentSiteErrorCode(siteCode: string): PresentErrorCode {
  if (siteCode.startsWith('site-url-')) return siteCode === 'site-url-invalid-url' ? 'url-invalid' : 'url-blocked';
  switch (siteCode) {
    case 'site-blocked-address':
    case 'site-blocked-name':
      return 'url-blocked';
    case 'site-timeout':
      return 'url-timeout';
    case 'site-too-large':
      return 'url-too-large';
    case 'site-too-many-redirects':
      return 'url-too-many-redirects';
    case 'site-bad-redirect':
      return 'url-blocked';
    case 'site-bad-encoding':
      return 'url-not-html';
    default:
      return 'url-unreachable';
  }
}

// ---------------------------------------------------------------------------
// ヒアリング（§6・AC2。要件 5 問 + デザイン 5 問。チップ + 任意の自由記述 ≤300 字）
// ---------------------------------------------------------------------------

export type PresentQuestionGroup = 'requirements' | 'design';
export interface PresentOption {
  id: string;
  label: string;
}
export interface PresentQuestion {
  id: string;
  group: PresentQuestionGroup;
  text: string;
  /** single = 1 つ ／ multi = maxSelect まで ／ text = チップなし（自由記述だけ） */
  kind: 'single' | 'multi' | 'text';
  options: PresentOption[];
  maxSelect: number;
  /** チップを 1 つ以上選ぶ必要があるか（text 問は false） */
  required: boolean;
  /** 自由記述の欄の案内（D2 は色） */
  freeTextHint: string;
}

const opt = (id: string, label: string): PresentOption => ({ id, label });

/** [DECISION backend-engineer U1] R3・R5 のチップは §6 に無いので仮置き（文言は product-manager が直してよい。id と構造は変えない） */
export const PRESENT_QUESTIONS: PresentQuestion[] = [
  {
    id: 'r1-action', group: 'requirements', kind: 'single', required: true, maxSelect: 1,
    text: 'このページで一番増やしたい行動は？',
    options: [opt('apply', '応募'), opt('contact', '問い合わせ'), opt('reserve', '予約'), opt('brochure', '資料請求'), opt('other', 'その他')],
    freeTextHint: '補足があれば',
  },
  {
    id: 'r2-pain', group: 'requirements', kind: 'multi', required: true, maxSelect: 5,
    text: '今のページの困りごとは？',
    options: [opt('hard-to-find', '探しにくい'), opt('mobile', 'スマホで見づらい'), opt('dated', '古く見える'), opt('few-actions', '行動が少ない'), opt('other', 'その他')],
    freeTextHint: '具体的に困っていること',
  },
  {
    id: 'r3-audience', group: 'requirements', kind: 'single', required: true, maxSelect: 1,
    text: '一番見てほしい人は？',
    options: [opt('job-seeker', '求職者'), opt('consumer', '個人のお客様'), opt('business', '法人のお客様'), opt('local', '地域の方'), opt('other', 'その他')],
    freeTextHint: '年代・立場など',
  },
  {
    id: 'r4-keep', group: 'requirements', kind: 'text', required: false, maxSelect: 0,
    text: '必ず残す・載せたい情報は？',
    options: [],
    freeTextHint: '例：募集要項、アクセス、実績',
  },
  {
    id: 'r5-timing', group: 'requirements', kind: 'single', required: true, maxSelect: 1,
    text: '公開したい時期・優先したいことは？',
    options: [opt('asap', 'できるだけ早く'), opt('within-3m', '3か月以内'), opt('within-6m', '半年以内'), opt('undecided', '未定')],
    freeTextHint: '優先したいこと',
  },
  {
    id: 'd1-impression', group: 'design', kind: 'multi', required: true, maxSelect: 3,
    text: '与えたい印象は？（3つまで）',
    options: [opt('trust', '信頼'), opt('warm', 'あたたかい'), opt('bright', '明るい'), opt('modern', '先進的'), opt('elegant', '上品'), opt('friendly', '親しみ')],
    freeTextHint: '補足があれば',
  },
  {
    id: 'd2-color', group: 'design', kind: 'single', required: true, maxSelect: 1,
    text: '今の色を残しますか？',
    options: [opt('keep', '残す'), opt('change', '変えてよい')],
    freeTextHint: '使いたい色（例：#1E88E5、明るい緑）',
  },
  {
    id: 'd3-imagery', group: 'design', kind: 'single', required: true, maxSelect: 1,
    text: '写真・イラストは？',
    options: [opt('photo', '実写中心'), opt('illustration', 'イラスト中心'), opt('minimal', '少なめ')],
    freeTextHint: '補足があれば',
  },
  {
    id: 'd4-density', group: 'design', kind: 'single', required: true, maxSelect: 1,
    text: '文字量は？',
    options: [opt('rich', 'しっかり読ませる'), opt('glance', 'ひと目で伝える')],
    freeTextHint: '補足があれば',
  },
  {
    id: 'd5-device', group: 'design', kind: 'single', required: true, maxSelect: 1,
    text: '重視する画面は？',
    options: [opt('mobile', 'スマホ'), opt('pc', 'PC'), opt('both', '両方')],
    freeTextHint: '補足があれば',
  },
];

// ---------------------------------------------------------------------------
// 0.63.0 新設サイト（PLAN_0.63.0_NEW_SITE §4.1。run の kind。無い＝renewal）
// ---------------------------------------------------------------------------

export type PresentRunKind = 'renewal' | 'new';
/** run の kind（無い・知らない値は renewal＝0.63.0 より前の run と同じ） */
export const presentRunKind = (run: object | null | undefined): PresentRunKind => ((run as { kind?: unknown } | null | undefined)?.kind === 'new' ? 'new' : 'renewal');

/**
 * 新設のヒアリング（AC7）。質問 ID・順番・選択の数は同じ。r2 の文言と選択肢・d2 の文言と選択肢の文言だけ違う
 * （[DECISION backend-engineer 0.63.0] r2 の問いの文・r2 の freeTextHint は仮置き。文言は product-manager が直してよい。id と構造は変えない）
 */
const NEW_SITE_QUESTION_PATCH: Readonly<Record<string, Pick<PresentQuestion, 'text' | 'options' | 'freeTextHint'>>> = {
  'r1-action': {
    text: '新しいサイトで一番増やしたい行動は？',
    options: [opt('apply', '応募'), opt('contact', '問い合わせ'), opt('reserve', '予約'), opt('brochure', '資料請求'), opt('other', 'その他')],
    freeTextHint: '補足があれば',
  },
  'r2-pain': {
    text: '新しいサイトで実現したいことは？',
    options: [opt('awareness', '知ってもらいたい'), opt('more-actions', '応募・問い合わせを増やしたい'), opt('trust', '信頼を伝えたい'), opt('mobile', 'スマホで見やすく'), opt('other', 'その他')],
    freeTextHint: '具体的に実現したいこと',
  },
  'd2-color': {
    text: '参考サイトの色に寄せますか？',
    options: [opt('keep', '寄せる'), opt('change', '新しく決める')],
    freeTextHint: '使いたい色（例：#1E88E5、明るい緑）',
  },
};
const PRESENT_QUESTIONS_NEW: PresentQuestion[] = PRESENT_QUESTIONS.map((q) => (NEW_SITE_QUESTION_PATCH[q.id] ? { ...q, ...NEW_SITE_QUESTION_PATCH[q.id] } : q));

/** d2 の補足（新設で参考サイトの色が 1 件も取れなかった run＝newSite.styleFound が false のとき、d2 の下に出す） */
export const PRESENT_D2_NO_STYLE_NOTE = '参考サイトから色を読み取れなかったため、寄せる場合は落ち着いた配色になります';

/** kind の設問（renewal は PRESENT_QUESTIONS そのもの＝同じ参照）。検査・ブリーフ・PDF・画面のすべてでこれを使う */
export function presentQuestionsFor(kind: PresentRunKind): PresentQuestion[] {
  return kind === 'new' ? PRESENT_QUESTIONS_NEW : PRESENT_QUESTIONS;
}

export interface PresentAnswer {
  /** 選んだチップの id（PRESENT_QUESTIONS の options の順に並べ直す） */
  choices: string[];
  /** 自由記述（trim 後。空なら持たない） */
  text?: string;
}
export type PresentAnswers = Record<string, PresentAnswer>;

export type ValidateAnswersResult =
  | { ok: true; answers: PresentAnswers }
  /** qid は最初に見つかった問題の問い（形が違うときは null）。文言は PRESENT_ERROR_MESSAGES['bad-answers'] */
  | { ok: false; code: 'bad-answers'; qid: string | null; reason: 'shape' | 'unknown-question' | 'required' | 'unknown-choice' | 'too-many' | 'duplicate' | 'text-too-long' | 'control-char' };

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F‪-‮⁦-⁩]/;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/**
 * ヒアリングの回答の検査（submitPresentHearing と画面が同じ関数を使う。純粋関数）。
 * 知らない問い・知らないチップ・選びすぎ・重複・必須の未選択・自由記述 300 字超（trim 後）・制御文字（改行は可）を拒否する。
 * 通ったものは正規化して返す（チップは定義の順・自由記述は trim・空は落とす・未回答の任意問は落とす）
 */
export function validateAnswers(raw: unknown, kind: PresentRunKind = 'renewal'): ValidateAnswersResult {
  const fail = (qid: string | null, reason: Extract<ValidateAnswersResult, { ok: false }>['reason']): ValidateAnswersResult => ({ ok: false, code: 'bad-answers', qid, reason });
  if (!isPlainObject(raw)) return fail(null, 'shape');
  // 0.63.0: kind の設問で検査する（新設は r2 の選択肢が違う）
  const questions = presentQuestionsFor(kind);
  const known = new Map(questions.map((q) => [q.id, q]));
  for (const k of Object.keys(raw)) if (!known.has(k)) return fail(k, 'unknown-question');
  const out: PresentAnswers = {};
  for (const q of questions) {
    const v = raw[q.id];
    if (v === undefined) {
      if (q.required) return fail(q.id, 'required');
      continue;
    }
    if (!isPlainObject(v)) return fail(q.id, 'shape');
    for (const k of Object.keys(v)) if (k !== 'choices' && k !== 'text') return fail(q.id, 'shape');
    const choices = v.choices ?? [];
    if (!Array.isArray(choices) || choices.some((c) => typeof c !== 'string')) return fail(q.id, 'shape');
    if (v.text !== undefined && typeof v.text !== 'string') return fail(q.id, 'shape');
    const ids = q.options.map((o) => o.id);
    if (choices.some((c) => !ids.includes(c as string))) return fail(q.id, 'unknown-choice');
    if (new Set(choices).size !== choices.length) return fail(q.id, 'duplicate');
    if (choices.length > q.maxSelect) return fail(q.id, 'too-many');
    if (q.required && choices.length === 0) return fail(q.id, 'required');
    const text = typeof v.text === 'string' ? v.text.trim() : '';
    if (text.length > PRESENT_TEXT_LIMITS.answerFreeText) return fail(q.id, 'text-too-long');
    if (CONTROL.test(text)) return fail(q.id, 'control-char');
    if (choices.length === 0 && !text) continue;
    out[q.id] = { choices: ids.filter((id) => choices.includes(id)), ...(text ? { text } : {}) };
  }
  return { ok: true, answers: out };
}

/** 回答を 1 行の表示にする（PDF のヒアリング要約・確認用。チップの label を「、」でつなぎ、自由記述を後ろに） */
export function presentAnswerText(q: PresentQuestion, a: PresentAnswer | undefined): string {
  if (!a) return '';
  const labels = a.choices.map((c) => q.options.find((o) => o.id === c)?.label ?? '').filter(Boolean).join('、');
  return [labels, a.text ?? ''].filter(Boolean).join('：');
}

// ---------------------------------------------------------------------------
// AI の結果の形（U3 が schema で検査してから書く。AC2・AC4）
// ---------------------------------------------------------------------------

/** サイトから取り出したもの（§3。送る前に redactText 済み） */
export interface PresentOutline {
  title: string;
  headings: string[];
  nav: string[];
  body: string;
}

/** Claude の要件整理（brief）。Stitch へ送るのはこの検査済みフィールドだけ（§3・§7） */
export interface PresentBrief {
  summary: string;
  goal: string;
  audience: string;
  mustKeep: string[];
  impressions: string[];
  colorPolicy: 'keep' | 'change';
  /** '#RRGGBB' か null */
  brandColor: string | null;
  imagery: 'photo' | 'illustration' | 'minimal';
  density: 'rich' | 'glance';
  device: 'mobile' | 'pc' | 'both';
  sections: string[];
  /** 3 案それぞれの方向性（案1〜3） */
  directions: [string, string, string];
  /**
   * 2026-12-15（BRF-001@1.3.0・BRF-NEW-001@1.2.0）: 3 案それぞれ「なぜこのデザインにしたか」（色・書体・配置の意図）。2026-12-16（BRF-001@1.4.0）: 3〜5 文・各 200〜280 字（ルール層で ≤320 字）。これより前の run は 1〜2 文（≤160 字）のままで足りる。
   * 画面の「AI デザイナー」の吹き出しと PDF に出す。これより前の run には無い（画面は吹き出しを出さない。PDF は directions だけ）。Stitch・check・art には送らない
   */
  rationales?: [string, string, string];
  /**
   * 方式C（PRESENT_DESIGN_STRATEGY=angles）: 3 案を「訴求の切り口」で分ける。案ごとの主役・言葉・構成・書体・地の色・ボタンの文言。
   * あるときは prompts.ts が役割（resemble/middle/bold）と明るさの固定の代わりにこれで指示文を組む。無い run は今までどおり
   */
  angles?: [PresentAngle, PresentAngle, PresentAngle];
}

/** 方式C の 1 案の切り口（brief の angles。文字はルール層で長さを切る） */
export interface PresentAngle {
  /** 切り口の名前（例: 職種と働き方からすぐ探す） */
  name: string;
  /** ファーストビューの主役（何を一番に見せるか） */
  heroSubject: string;
  /** ファーストビューの見出し（日本語・入力にある事実だけ） */
  message: string;
  /** セクションの順（上から） */
  sectionOrder: string[];
  /** ファーストビューの組み方 */
  firstView: string;
  /** ページ全体の組み方 */
  layout: string;
  typeface: PresentAngleTypeface;
  /** 地の色の使い方（どの色を広い面に使うか） */
  ground: string;
  /** 主ボタンの文言（日本語・短く） */
  cta: string;
  photos: 'many' | 'some' | 'few';
  /** この案でやらないこと */
  avoid: string[];
  /** オープニングの型（切り口・雰囲気で AI が選ぶ。無い・3 案とも同じ → 案の番号で決める） */
  opening?: PresentOpening;
  /** 業種・切り口にちなんだ背景の題材（英語の一般名詞。例: soft shadows of eyeglasses）。画像生成の背景に使う */
  motif?: string;
  /** 動く背景（コードの型。ファーストビューの奥に重ねる） */
  bgMotion?: PresentBgMotion;
}

/** 方式C の動く背景（SVG・CSS だけ。費用なし）: circuit＝線の上を点が走る（未来的・技術）／geometric＝幾何学の線がゆっくり動く（知的・建築・デザイン）／glow＝やわらかい光がゆっくり漂う（やさしさ・美容・暮らし）／none */
export const PRESENT_BG_MOTIONS = ['none', 'circuit', 'geometric', 'glow'] as const;
export type PresentBgMotion = (typeof PRESENT_BG_MOTIONS)[number];

/** 方式C のオープニング（CSS だけ）: wipe＝色の幕が上へ（きびきび・実用）／iris＝中心から円で開く（親しみ・楽しさ）／fade＝ロゴと線のあとゆっくり消える（上品・信頼） */
export const PRESENT_OPENINGS = ['wipe', 'iris', 'fade'] as const;
export type PresentOpening = (typeof PRESENT_OPENINGS)[number];

export const PRESENT_ANGLE_TYPEFACES = ['gothic', 'serif', 'rounded'] as const;
export type PresentAngleTypeface = (typeof PRESENT_ANGLE_TYPEFACES)[number];

/** 1 案の Claude チェック（AC4: 要件の反映 ○/△・気になる点・入力に無い数字や連絡先） */
export interface PresentCheck {
  reflects: 'ok' | 'partial';
  concerns: string[];
  unknownFacts: string[];
}

// ---------------------------------------------------------------------------
// 文書の形（§4。時刻は epoch ミリ秒。全文書に by と expireAt）
// ---------------------------------------------------------------------------

export interface PresentRunDoc {
  by: string;
  requestId: string;
  createdAt: number;
  expireAt: number;
  state: PresentRunState;
  stage: PresentStage;
  gen: number;
  errorCode: PresentErrorCode | null;
  /** 表示用のホスト名（AI へは送らない）。URL なしで進めたときは null */
  targetHost: string | null;
  outline: PresentOutline | null;
  insights: string[] | null;
  /** analyze の状態（AC2。失敗してもヒアリングは続けられる） */
  insightsStatus: 'pending' | 'ok' | 'failed';
  answers: PresentAnswers | null;
  brief: PresentBrief | null;
  spentJpy: number;
  reservedJpy: number;
  execToken: string | null;
  leaseUntil: number | null;
  /**
   * 0.58.0: Before の画像の目録（役割・寸法だけ。画像そのものは presentParts の Before HTML の中・各 <img> に data-pid）。
   * 0.58.0 より前の run と、Before HTML が無い run には無い（undefined / null → After はスクリーンショット表示）
   */
  beforeImages?: PresentBeforeImage[] | null;
  /**
   * 0.59.0: 今のサイトの色と書体の種類（CSS の宣言から規則で取った値だけ。取れなければ null）。
   * 0.59.0 より前の run には無い（undefined）。null・undefined・primary が null のとき: 案1 = 落ち着いた固定の行（calm, neutral palette）／
   * 案2 = 0.58.0 までの行（brandColor → Primary brand color、無ければ colorPolicy keep → calm・change → fresh）／案3 は今の色を使わないので変わらない。
   * bg は入れ物（#container 等）の背景 → body の背景の順。@media print / prefers-color-scheme の中の色は数えない（PLAN_0.59.0 §5.2）。読む側は必ず isPresentSiteStyle を通す
   */
  siteStyle?: PresentSiteStyle | null;
  /**
   * 0.61.0: 3 案分のアートディレクション（brief の段で 1 回だけ作る。retry('variants') は呼び直さずこれを使う）。
   * 0.61.0 より前の run には無い（undefined）。失敗・フラグ off は null。読む側は必ず isPresentArtDirection を通す
   */
  artDirection?: PresentArtDirection | null;
  /** 0.63.0: 無い＝renewal（読む側は presentRunKind を通す） */
  kind?: PresentRunKind;
  /**
   * 0.63.0: 新設の入力（kind が 'new' の run だけ）。参考サイトの文章・見出し・画像は持たない（色と書体の種類は siteStyle の方）。
   * info は redactText 後の追加情報（正はここだけ。outline には入れない）
   */
  newSite?: PresentNewSiteDoc | null;
  /**
   * 1208 U4: ヒアリングで担当者が選んだ主の色とスタイルの補足（submit の design。styleNote は redactText 済み）。
   * 無い＝design なしで送った run・それより前の run（読む側は必ず isPresentDesignPickDoc を通す）。retry('variants') もこれを使う
   */
  designPick?: PresentDesignPickDoc | null;
  /** 1211 U2: AgentBase アバターの紐づけ（setPresentAvatar だけが書く。無い＝紐づけなし。読む側は avatarIdOf を通す） */
  avatar?: SiteAvatarLink | null;
  /** 0.66.0: 自由設計の自由記述（submit の freeDesign を redactText したもの。空なら書かない。retry もこれを読む。読む側は presentFreeDesignOf を通す） */
  freeDesign?: string;
  /** 0.66.0: 自由設計の写真の目録（setPresentPhoto だけが書く。画像は presentParts/photo-{slot}。読む側は isPresentPhotoMetas を通す） */
  photos?: PresentPhotoMeta[];
}

export interface PresentVariantDoc {
  by: string;
  expireAt: number;
  index: PresentVariantIndex;
  status: PresentVariantStatus;
  attempt: number;
  errorCode: PresentErrorCode | null;
  execToken: string | null;
  leaseUntil: number | null;
  /** 安全化 + CSP meta 済みの HTML（300 KB 超なら null でスクリーンショットだけ） */
  html: string | null;
  checkStatus: PresentCheckStatus;
  check: PresentCheck | null;
  /** スクリーンショット（本体は presentBlobs/{i}-{n} の塊） */
  screenshot: { mime: PresentImageMime; bytes: number; chunks: number } | null;
  /**
   * 0.58.0: After 用の HTML（script なし・静的 CSS・PRESENT_AFTER_CSP の meta・画像枠に data-pimg / data-pbg）。画像は入っていない（ID だけ）。
   * 作れなかった・300 KB 超・0.58.0 より前の案は無い（undefined / null → スクリーンショット表示）
   */
  afterHtml?: string | null;
}

/**
 * 0.66.0: スマホ案 presentVariants/m{i}（brief.device が 'both' のときだけ）。Claude チェックは無い。
 * run の ready は PC 案だけで決まる（スマホ案は run が ready のあとも生成中・失敗のことがある）
 */
export interface PresentMobileDoc {
  by: string;
  expireAt: number;
  index: PresentVariantIndex;
  status: PresentVariantStatus;
  attempt: number;
  errorCode: PresentErrorCode | null;
  execToken: string | null;
  leaseUntil: number | null;
  /** 安全化 + CSP meta 済みの HTML（300 KB 超なら null でスクリーンショットだけ） */
  html: string | null;
  /** After 用の HTML（PC 案と同じ作り方。作れなければ null） */
  afterHtml: string | null;
  /** スクリーンショット（本体は presentBlobs/m{i}-{n} の塊） */
  screenshot: { mime: PresentImageMime; bytes: number; chunks: number } | null;
}

/** 0.66.0: スマホ案を作るか（brief.device が 'both' のときだけ。'mobile' / 'pc' は今までどおり 3 案だけ） */
export const presentWantsMobile = (brief: Pick<PresentBrief, 'device'> | null | undefined): boolean => brief?.device === 'both';

export interface PresentReservationDoc {
  by: string;
  expireAt: number;
  /** 予約した時点の JST の月（精算もこの月へ） */
  monthKey: string;
  worstJpy: number;
  stitchUnits: number;
  state: PresentReservationState;
  actualJpy: number | null;
}

/** presentUsage/{yyyymm}（数値だけ。消さない） */
export interface PresentUsageDoc {
  spentJpy: number;
  reservedJpy: number;
  stitchUnits: number;
  runs: number;
  byDay: Record<string, number>;
  startsByUidHour: Record<string, number>;
}

export const PRESENT_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type PresentImageMime = (typeof PRESENT_IMAGE_MIMES)[number];

/** 先頭のバイトで画像の種類を判定（§7。サーバと画面の両方で使う。合わなければ null） */
export function sniffImageMime(b: Uint8Array): PresentImageMime | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

// ---------------------------------------------------------------------------
// After に今のサイトの画像を使う（0.58.0。docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md）
// サーバー（functions）が役割の判定と枠への割り当てを行い、画面は ID を Before の data URL に置き換えるだけ。
// 画像そのものは外部 AI へ送らない（Stitch へは presentImageSummary の件数だけ）。
// 0.70.0 注記: 例外は PRESENT_DESIGN_PROVIDER=image2html のみ。お客様の写真（setPresentPhoto）と今のサイトのロゴ・主な写真（最大 7 枚）を Gemini へ送る（法務 AI-SCOPE: present-image2html）
// ---------------------------------------------------------------------------

export const PRESENT_IMAGE_ROLES = ['logo', 'photo', 'illustration', 'skip'] as const;
export type PresentImageRole = (typeof PRESENT_IMAGE_ROLES)[number];

/** Before の 1 枚（run.beforeImages。id は Before HTML の <img data-pid="id"> と同じ。w・h は画素、bytes は data URL の文字数） */
export interface PresentBeforeImage {
  id: number;
  role: PresentImageRole;
  w: number;
  h: number;
  bytes: number;
  /** 方式C: JPEG の画像（写真らしい。全面の背景の枠には JPEG だけを入れる＝画面のキャプチャ・図を背景にしない）。無い＝不明 */
  jpeg?: true;
  /** 方式C: マスコット・キャラクターらしい（alt・class・id・ファイル名の手がかり。オープニングに出す）。無い＝不明 */
  mascot?: true;
  /** 方式C: ロゴの色の明るさ（透過の上の線が白っぽい＝light。オープニングの幕の色を決める）。無い＝不明（dark 扱い） */
  tone?: 'light' | 'dark';
}

/** After の HTML に使う属性名（完全一致でだけ扱う。サーバーは付ける前に、元からある同名の属性を全部消す） */
export const PRESENT_AFTER_ATTRS = { pid: 'data-pid', pimg: 'data-pimg', pbg: 'data-pbg' } as const;

/**
 * 0.69.0 image2html（デザイン画像 → HTML）の印。
 * - crop: サーバーがデザイン画像から切り出した AI の写真を `<img data-i2h-crop src="data:image/webp;…">` で埋め込む印（afterHtml.ts はこの印と有効な data:image の src があるときだけ src を残す＝枠にしない）
 * - photo: HTML を書く AI が「お客様の写真 N（N = slot）」を指す印 `<img data-i2h-photo="N">`（afterHtml.ts が data-pimg（= 9000 + N）に直す。画像そのものは画面が差し替える）
 */
export const PRESENT_I2H_ATTRS = { crop: 'data-i2h-crop', photo: 'data-i2h-photo' } as const;

/** 画像の枠の仮の src（画面が Before の data URL に置き換える。置き換えられない枠はこのまま＝何も出ない） */
export const PRESENT_AFTER_PLACEHOLDER_SRC = 'data:,';

/** After の iframe の CSP（Before と同じ。script なし・外部通信なし・画像とフォントは data: だけ） */
export const PRESENT_AFTER_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'";

/** After の上限 */
export const PRESENT_AFTER_LIMITS = {
  /** run.beforeImages の件数（BEFORE_IMAGE_LIMITS.maxImages と同じ） */
  maxImages: 20,
  /** 差し替えに使う 1 枚の画素数（超えたら使わない。S8: 画面でも確かめる） */
  maxPixels: 8_000_000,
  /** 写真 1 枚を枠に使う回数の上限 */
  photoUses: 2,
  /** 画面で組み立てる srcdoc 全体（超えたら残りの枠はプレースホルダー） */
  srcdocBytes: 12 * 1024 * 1024,
  /** tailwind.config（S4） */
  configBytes: 16 * 1024,
  configDepth: 4,
  configKeys: 200,
  configStringChars: 200,
  /** Tailwind に渡すクラスの候補数と、出力の CSS（S3） */
  classCandidates: 1_500,
  cssBytes: 200 * 1024,
  /** 静的 CSS を作る締め切り（ミリ秒） */
  cssTimeoutMs: 10_000,
} as const;

/** tailwind.config のキーに使える文字（S4） */
export const PRESENT_AFTER_CONFIG_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** After に入れてよい data URL（png・jpeg・webp の base64 だけ。svg・gif・http は不可） */
const AFTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const isPresentAfterDataUrl = (v: unknown): v is string => typeof v === 'string' && v.length <= PRESENT_AFTER_LIMITS.srcdocBytes && AFTER_DATA_URL_RE.test(v);

/** run.beforeImages の形の検査（画面は Firestore から読んだ値を信用しない。形が違えば差し替えない） */
export function isPresentBeforeImages(v: unknown): v is PresentBeforeImage[] {
  if (!Array.isArray(v) || v.length > PRESENT_AFTER_LIMITS.maxImages) return false;
  const ids = new Set<number>();
  for (const x of v) {
    if (typeof x !== 'object' || x === null) return false;
    const o = x as Record<string, unknown>;
    if (!isNonNegInt(o.id) || ids.has(o.id) || !(PRESENT_IMAGE_ROLES as readonly unknown[]).includes(o.role)) return false;
    if (!isNonNegInt(o.w) || !isNonNegInt(o.h) || !isNonNegInt(o.bytes)) return false;
    ids.add(o.id);
  }
  return true;
}

/** 差し替えに使ってよい ID（role が skip でない・寸法が分かる・画素の上限以内。L5/S8: サーバーと画面の両方で使う） */
export function presentUsableImageIds(images: readonly PresentBeforeImage[] | null | undefined): Set<number> {
  const out = new Set<number>();
  for (const i of images ?? []) {
    if (i.role !== 'skip' && i.w > 0 && i.h > 0 && i.w * i.h <= PRESENT_AFTER_LIMITS.maxPixels) out.add(i.id);
  }
  return out;
}

/** Stitch へ送る画像の要約（S6: 件数だけ。画像・alt・URL・寸法の生値は持たない） */
export interface PresentImageSummary {
  logo: 0 | 1;
  photos: { landscape: number; portrait: number; square: number };
  illustrations: number;
}

/** 横長（≥1.2）・縦長（≤0.83）・それ以外は正方形 */
export function presentImageSummary(images: readonly PresentBeforeImage[] | null | undefined): PresentImageSummary {
  const usable = presentUsableImageIds(images);
  const used = (images ?? []).filter((i) => usable.has(i.id));
  const photos = { landscape: 0, portrait: 0, square: 0 };
  for (const p of used.filter((i) => i.role === 'photo')) {
    const ar = p.w / p.h;
    photos[ar >= 1.2 ? 'landscape' : ar <= 0.83 ? 'portrait' : 'square']++;
  }
  return { logo: used.some((i) => i.role === 'logo') ? 1 : 0, photos, illustrations: used.filter((i) => i.role === 'illustration').length };
}

// ---------------------------------------------------------------------------
// 0.59.0 今のサイトの面影（docs/design/PLAN_0.59.0_RESEMBLANCE.md §5.7）。案の役割・動きの強さ・今のサイトの色と書体の種類
// ---------------------------------------------------------------------------

/** 案の役割（index 0/1/2。コードで固定し、brief の directions はニュアンスだけ。§5.1） */
export const PRESENT_VARIANT_ROLES = ['resemble', 'middle', 'bold'] as const;
export type PresentVariantRole = (typeof PRESENT_VARIANT_ROLES)[number];
export const presentVariantRole = (index: PresentVariantIndex): PresentVariantRole => PRESENT_VARIANT_ROLES[index];

/** After に付けるコード所有の動きの強さ（none = 付けない。PDF 等の静止画も none。§5.4） */
export type PresentMotionLevel = 'none' | 'subtle' | 'lively';
/** 案1（今の面影）は控えめ、案2・案3 はふつう */
export const presentMotionLevel = (index: PresentVariantIndex): PresentMotionLevel => (index === 0 ? 'subtle' : 'lively');

/** 書体の種類（書体名は持たない・送らない。Plan Review r1 F4） */
export const PRESENT_FONT_KINDS = ['sans', 'serif', 'rounded'] as const;
export type PresentFontKind = (typeof PRESENT_FONT_KINDS)[number];

/**
 * 今のサイトの CSS の宣言から規則で取った色と書体の種類（画像からは取らない。[DECISION SE 2026-12-04]）。
 * 色は大文字の #RRGGBB か null。Stitch へ送るのは案1・案2 だけ（§5.1・§10）
 */
export interface PresentSiteStyle {
  bg: string | null;
  text: string | null;
  primary: string | null;
  accent: string | null;
  fontKind: PresentFontKind | null;
}

/** 色の形（大文字・前後固定。型ガードと、プロンプトを組む直前の 2 か所で使う。SE C4） */
export const PRESENT_SITE_STYLE_HEX_RE = /^#[0-9A-F]{6}$/;

/** 抽出と送信の上限（SE C1・C2） */
export const PRESENT_SITE_STYLE_LIMITS = {
  /** 抽出のループの締め切り（ミリ秒。ループの中で now() を見る） */
  deadlineMs: 50,
  /** 読む style 属性の数（先頭から） */
  styleAttrs: 2_000,
  /** <current_sections> に入れる見出しの件数と 1 件の文字数 */
  headingsMax: 10,
  headingChars: 24,
} as const;

const SITE_STYLE_KEYS = ['bg', 'text', 'primary', 'accent', 'fontKind'] as const;

/** run.siteStyle の検査（キーはちょうど 5 つ・色は大文字 #RRGGBB か null・fontKind は固定語か null） */
export function isPresentSiteStyle(v: unknown): v is PresentSiteStyle {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== SITE_STYLE_KEYS.length || !SITE_STYLE_KEYS.every((k) => Object.prototype.hasOwnProperty.call(o, k))) return false;
  for (const k of ['bg', 'text', 'primary', 'accent'] as const) {
    const c = o[k];
    if (c !== null && !(typeof c === 'string' && PRESENT_SITE_STYLE_HEX_RE.test(c))) return false;
  }
  return o.fontKind === null || (PRESENT_FONT_KINDS as readonly unknown[]).includes(o.fontKind);
}

// ---------------------------------------------------------------------------
// 0.60.0 After の演出パック（docs/design/PLAN_0.60.0_WOW.md §5.1）。案3 の性格・パックの鍵・マスコット
// 性格は保存しない・BRF に聞かない（r1 F1）。brief の語から毎回 choosePresentPersona で決める（決定的）
// ---------------------------------------------------------------------------

/** 案3 の性格（Stitch の Mood 行と After のパックの両方がこの答えを使う） */
export const PRESENT_PERSONAS = ['dynamic', 'storybook', 'natural', 'luxe'] as const;
export type PresentPersona = (typeof PRESENT_PERSONAS)[number];
export const isPresentPersona = (v: unknown): v is PresentPersona => (PRESENT_PERSONAS as readonly unknown[]).includes(v);

/** 語 → 性格（impressions は重み 2、audience・goal・summary は 1。部分一致） */
export const PRESENT_PERSONA_KEYWORDS: Readonly<Record<PresentPersona, readonly string[]>> = Object.freeze({
  storybook: ['あたたか', '温か', 'やさし', '優し', '親しみ', 'かわい', '可愛', 'ほっと', '楽し', '遊び', '子ども', '子供', 'こども', '保育', '幼稚園', '絵本', 'キッズ', 'ファミリー', '家族'],
  natural: ['自然', 'ナチュラル', 'さわやか', '爽やか', '清潔', '透明感', '健康', '安心', '信頼', '誠実', 'シンプル', 'オーガニック', '緑', '医療', '介護', '福祉'],
  luxe: ['高級', '上質', '洗練', 'エレガント', 'プレミアム', '格式', '品格', '本格', 'ラグジュアリー', 'ブランド', 'ホテル', 'ブライダル'],
  dynamic: ['元気', '活気', 'エネルギッシュ', '挑戦', 'スピード', '革新', 'スポーツ', '勢い', '大胆', '情熱', 'ワクワク', '最先端', 'IT', 'ベンチャー'],
});

/** 同点のときの順（迷ったら控えめな方へ） */
const PERSONA_TIE_ORDER: readonly PresentPersona[] = ['natural', 'storybook', 'luxe', 'dynamic'];

export interface PresentPersonaChoice {
  persona: PresentPersona;
  /** keywords = 語で決まった／default = 語が無く natural */
  source: 'keywords' | 'default';
  score: Record<PresentPersona, number>;
}

/** brief の語から案3 の性格を決める（純粋関数・決定的）。語が無ければ natural */
export function choosePresentPersona(brief: Pick<PresentBrief, 'impressions' | 'audience' | 'goal' | 'summary'> | null | undefined): PresentPersonaChoice {
  const score: Record<PresentPersona, number> = { dynamic: 0, storybook: 0, natural: 0, luxe: 0 };
  const scan = (text: unknown, w: number) => {
    if (typeof text !== 'string') return;
    for (const p of PRESENT_PERSONAS) for (const k of PRESENT_PERSONA_KEYWORDS[p]) if (text.includes(k)) score[p] += w;
  };
  const impressions: unknown = brief?.impressions;
  if (Array.isArray(impressions)) for (const i of impressions) scan(i, 2);
  scan(brief?.audience, 1);
  scan(brief?.goal, 1);
  scan(brief?.summary, 1);
  const best = PERSONA_TIE_ORDER.reduce((a, b) => (score[b] > score[a] ? b : a));
  return score[best] > 0 ? { persona: best, source: 'keywords', score } : { persona: 'natural', source: 'default', score };
}

/**
 * 1208 回答の反映（STC-001@1.7.0）: d1（与えたい印象）のチップ → 案3 の性格。AI の brief の語に頼らない（「明るい」「先進的」「上品」は語の判定で natural に落ちていた）。
 * [DECISION ai-engineer 1208 SAFE ASSUMPTION] bright・modern → dynamic ／ elegant → luxe ／ warm・friendly → storybook ／ trust → natural。product-manager が直してよい
 */
export const PRESENT_IMPRESSION_PERSONA: Readonly<Record<string, PresentPersona>> = Object.freeze({
  trust: 'natural',
  warm: 'storybook',
  friendly: 'storybook',
  bright: 'dynamic',
  modern: 'dynamic',
  elegant: 'luxe',
});

/**
 * 回答の性格の同点の順。natural（trust だけ）は「ほかに印象の指定が無いとき」だけ選ぶ（trust＋elegant → luxe・trust＋warm → storybook。
 * 指定した印象が案3 に効くように）。具体の性格どうしの同点は落ち着いた方（luxe → storybook → dynamic）
 */
const PRESENT_ANSWER_PERSONA_ORDER: readonly PresentPersona[] = ['luxe', 'storybook', 'dynamic', 'natural'];

/** d1 のチップから性格（数の多い方。同点は PRESENT_ANSWER_PERSONA_ORDER）。d1 が無い・知らないチップだけなら null（呼ぶ側が choosePresentPersona(brief) へ） */
export function presentAnswerPersona(answers: PresentAnswers | null | undefined): PresentPersona | null {
  const choices: unknown = answers?.['d1-impression']?.choices;
  if (!Array.isArray(choices)) return null;
  const score: Record<PresentPersona, number> = { dynamic: 0, storybook: 0, natural: 0, luxe: 0 };
  let any = false;
  for (const c of choices) {
    const p = typeof c === 'string' && Object.prototype.hasOwnProperty.call(PRESENT_IMPRESSION_PERSONA, c) ? PRESENT_IMPRESSION_PERSONA[c] : null;
    if (p) {
      score[p] += 1;
      any = true;
    }
  }
  if (!any) return null;
  return PRESENT_ANSWER_PERSONA_ORDER.reduce((a, b) => (score[b] > score[a] ? b : a));
}

/**
 * 案3 の性格の唯一の決め方（1208 lead M1）: 回答の d1 のチップ（presentAnswerPersona）→ 無ければ brief の語（choosePresentPersona）。
 * Stitch の Mood 行・After のパック・アートディレクション（ART-001 と知識パックの選択）がすべてこれを使う。answers が null なら従来と同じ答え
 */
export function resolvePresentPersona(brief: Pick<PresentBrief, 'impressions' | 'audience' | 'goal' | 'summary'> | null | undefined, answers: PresentAnswers | null | undefined): PresentPersona {
  return (answers ? presentAnswerPersona(answers) : null) ?? choosePresentPersona(brief).persona;
}

/** d1 で性格を決めたチップ（選んだチップのうち、性格に対応する最初のもの＝定義の順）。書体と角の丸みはこのチップの行だけが決める（1208 lead M3） */
export function presentLeadImpression(answers: PresentAnswers | null | undefined, persona: PresentPersona): string | null {
  const choices: unknown = answers?.['d1-impression']?.choices;
  if (!Array.isArray(choices)) return null;
  const order = PRESENT_IMPRESSION_ORDER.filter((id) => choices.includes(id));
  return order.find((id) => PRESENT_IMPRESSION_PERSONA[id] === persona) ?? order[0] ?? null;
}
/** d1 の選択肢の定義の順（PRESENT_QUESTIONS が正） */
const PRESENT_IMPRESSION_ORDER: readonly string[] = (PRESENT_QUESTIONS.find((q) => q.id === 'd1-impression')?.options ?? []).map((o) => o.id);

/** 性格 → After のパック（luxe のパックは 12-08 には作らない → natural。§5.1 DECISION） */
export const PRESENT_PERSONA_PACK: Readonly<Record<PresentPersona, 'dynamic' | 'storybook' | 'natural'>> = Object.freeze({
  dynamic: 'dynamic',
  storybook: 'storybook',
  natural: 'natural',
  luxe: 'natural',
});

export const PRESENT_AFTER_PACK_KEYS = ['v1', 'v2', 'v3-dynamic', 'v3-storybook', 'v3-natural'] as const;
export type PresentAfterPackKey = (typeof PRESENT_AFTER_PACK_KEYS)[number];

/** 案の番号と性格 → パックの鍵（案1 = 上品・案2 = ポップ・案3 = 性格） */
export function presentAfterPackKey(index: PresentVariantIndex, persona: PresentPersona): PresentAfterPackKey {
  if (index === 0) return 'v1';
  if (index === 1) return 'v2';
  return `v3-${PRESENT_PERSONA_PACK[persona]}`;
}

/**
 * 1209 U7: 各パックが表す印象（d1 のチップ）。案1・案2 の飾りを回答で選ぶときの点数に使う。
 * [DECISION ai-engineer 1209 SAFE ASSUMPTION] v1＝上品・信頼 ／ v3-natural＝信頼・上品・あたたかい（静かで明るい）／ v3-storybook＝あたたかい・親しみ ／
 * v2＝親しみ・明るい・あたたかい（ポップ）／ v3-dynamic＝明るい・先進的。product-manager が直してよい
 */
export const PRESENT_AFTER_PACK_IMPRESSIONS: Readonly<Record<PresentAfterPackKey, readonly string[]>> = Object.freeze({
  v1: Object.freeze(['trust', 'elegant']),
  'v3-natural': Object.freeze(['trust', 'elegant', 'warm']),
  'v3-storybook': Object.freeze(['warm', 'friendly']),
  v2: Object.freeze(['friendly', 'bright', 'warm']),
  'v3-dynamic': Object.freeze(['bright', 'modern']),
});
/** 飾りの強さの順（控えめ → 強い）。案1 の同点の順 */
export const PRESENT_AFTER_PACK_INTENSITY: readonly PresentAfterPackKey[] = Object.freeze(['v1', 'v3-natural', 'v3-storybook', 'v2', 'v3-dynamic'] as const);
/**
 * 案2（暗い地）に使ってよいパック＝section・カードの地を塗らないものだけ（v3-* は section・カードを塗る。守りが pageIsDark だけになり、
 * 色が読めないと暗い地に明るい面を塗って文字が読めなくなる＝0.61.0 S3-v3 と同じ型。1209 U7 review Major）
 */
export const PRESENT_AFTER_NON_PAINTING_PACKS: readonly PresentAfterPackKey[] = Object.freeze(['v1', 'v2'] as const);
/** 上品・信頼を選んだら、案1・案2 は静かなパック（v1・v3-natural）だけ（ポップ・絵本・ダイナミックを出さない＝印象と食い違わない） */
const PRESENT_CALM_IMPRESSIONS: readonly string[] = ['trust', 'elegant'];
const PRESENT_CALM_PACKS: readonly PresentAfterPackKey[] = ['v1', 'v3-natural'];

/**
 * 1209 U7: 回答の d1 のチップ → 案1・案2 の飾りのパック（純粋関数・決定的）。d1 が無い・知らないチップだけなら null（呼ぶ側は presentAfterPackKey＝従来どおり）。
 * - 案2: 塗らないパック（v1・v2）だけ。上品・信頼を選んだら v1、それ以外は v2（従来の案2）
 * - 案1（明るい地）: 静かなパック（上品・信頼のとき）または全パックから、案2 と案3 のパックを除いて、選んだチップに合う数の多い順（同点は控えめな順）。
 *   案3 を除くと候補が無いときだけ案3 と同じパック（上品・信頼だけで案3 が natural のとき）
 */
export function presentAnswerAfterPackKeys(answers: PresentAnswers | null | undefined): { v1: PresentAfterPackKey; v2: PresentAfterPackKey } | null {
  const persona = presentAnswerPersona(answers);
  if (persona === null) return null;
  const raw: unknown = answers?.['d1-impression']?.choices;
  const chips = (Array.isArray(raw) ? raw : []).filter(
    (c): c is string => typeof c === 'string' && Object.prototype.hasOwnProperty.call(PRESENT_IMPRESSION_PERSONA, c),
  );
  const k3 = presentAfterPackKey(2, persona);
  const calm = chips.some((c) => PRESENT_CALM_IMPRESSIONS.includes(c));
  const v2: PresentAfterPackKey = calm ? 'v1' : 'v2';
  const allowed = PRESENT_AFTER_PACK_INTENSITY.filter((k) => k !== v2 && (!calm || PRESENT_CALM_PACKS.includes(k)));
  const rank = (k: PresentAfterPackKey) => PRESENT_AFTER_PACK_INTENSITY.indexOf(k);
  const score = (k: PresentAfterPackKey) => PRESENT_AFTER_PACK_IMPRESSIONS[k].filter((t) => chips.includes(t)).length;
  const order = (ks: PresentAfterPackKey[]) => ks.sort((a, b) => score(b) - score(a) || rank(a) - rank(b));
  const v1 = order(allowed.filter((k) => k !== k3))[0] ?? order(allowed)[0];
  return { v1, v2 };
}

/** マスコット = 使えるイラストのうち面積最大、飾り = 2 番目（同面積は id の小さい方）。photoPicker と飾りの両方が使う */
export function presentMascotPick(images: readonly PresentBeforeImage[] | null | undefined): { mascotId: number | null; decoId: number | null } {
  const usable = presentUsableImageIds(images);
  const ill = (images ?? []).filter((i) => usable.has(i.id) && i.role === 'illustration').sort((a, b) => b.w * b.h - a.w * a.h || a.id - b.id);
  return { mascotId: ill[0]?.id ?? null, decoId: ill[1]?.id ?? null };
}

// ---------------------------------------------------------------------------
// 0.61.0 アートディレクション（docs/design/PLAN_0.61.0_ART_DIRECTION.md §5.1）。brief の後に Claude を 1 回呼び、3 案分の指示を run に保存する。
// 失敗・形違い・フラグ off は null（= 0.60.0 の経路）。画面には出さない
// ---------------------------------------------------------------------------

/** first view の型（layouts.md first-view の 4 型 ＋ 今のまま） */
export const PRESENT_HERO_PATTERNS = ['keep-current', 'full-bleed-photo', 'split', 'editorial-type', 'mosaic'] as const;
export type PresentHeroPattern = (typeof PRESENT_HERO_PATTERNS)[number];

/** 文字の大きさの比（principles.md type-scale） */
export const PRESENT_TYPE_SCALES = ['1.2', '1.25', '1.333', '1.5'] as const;
export type PresentTypeScale = (typeof PRESENT_TYPE_SCALES)[number];

/** 送る量・出力の字数・時間・保存の大きさの上限（K・P・T が共有する） */
export const PRESENT_ART_LIMITS = {
  /** 知識パックの合計（text.length。1 字 = 1 トークンで最悪値を数える） */
  knowledgeChars: 12_000,
  /** briefForPrompt の JSON */
  briefJsonChars: 4_000,
  /** siteSummaryForArt の JSON */
  siteJsonChars: 1_500,
  maxTokens: 2_500,
  timeoutMs: 60_000,
  /** brief 成功後・ディレクションの段の前に leaseUntil を now + この値へ */
  leaseRenewMs: 90_000,
  concept: 120,
  typography: 120,
  colorUse: 160,
  imagery: 160,
  sectionRhythm: 200,
  avoidItems: 3,
  avoidChars: 60,
  refsItems: 6,
  refChars: 60,
  /** STC-001@1.4.0 の Art direction 節 */
  stitchBlockChars: 1_200,
  /** run.artDirection を JSON にしたときのバイト数 */
  savedBytes: 6_144,
} as const;

/** 1 案分のディレクション（英語。ルール層で検査・補正済み。空にされた項目は ''） */
export interface PresentArtVariant {
  concept: string;
  hero: PresentHeroPattern;
  typeScale: PresentTypeScale;
  typography: string;
  colorUse: string;
  imagery: string;
  sectionRhythm: string;
  avoid: string[];
  /** 根拠の知識の `[id#key]`（評価用。Stitch へは送らない） */
  refs: string[];
}

/** run.artDirection（≤ PRESENT_ART_LIMITS.savedBytes）。古い run には無い */
export interface PresentArtDirection {
  variants: [PresentArtVariant, PresentArtVariant, PresentArtVariant];
  /** PRM-PRES-ART-001@x.y.z */
  promptVersion: string;
  pack: {
    /** 選ばれた `id@version` の一覧 */
    ids: string[];
    /** `kp-` ＋ sha256 の先頭 12 桁 */
    hash: string;
    droppedSections: number;
    /** 選ばれた業種の key（0〜2） */
    industries: string[];
  };
  persona: PresentPersona;
  /** 3 案の文字の項目 typography・colorUse・imagery・sectionRhythm のうち空のものの数（ルール層が空にした分と Claude が元から空で返した分の合計。concept・avoid は数えない。ルール層の空にした数そのものではない） */
  blanked: number;
}

const ART_VARIANT_KEYS = ['concept', 'hero', 'typeScale', 'typography', 'colorUse', 'imagery', 'sectionRhythm', 'avoid', 'refs'] as const;
const ART_DIRECTION_KEYS = ['variants', 'promptVersion', 'pack', 'persona', 'blanked'] as const;
const ART_PACK_KEYS = ['ids', 'hash', 'droppedSections', 'industries'] as const;
const ART_PACK_HASH_RE = /^kp-[0-9a-f]{12}$/;
/** pack の一覧の件数の上限（形の検査だけ。選び方の上限ではない） */
const ART_PACK_IDS_MAX = 64;
const ART_PACK_ID_CHARS = 80;

const hasExactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(o, k));
};
const isShortText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isTextList = (v: unknown, maxItems: number, maxChars: number): v is string[] =>
  Array.isArray(v) && v.length <= maxItems && v.every((s) => isShortText(s, maxChars));

function isPresentArtVariant(v: unknown): v is PresentArtVariant {
  if (!isPlainObject(v) || !hasExactKeys(v, ART_VARIANT_KEYS)) return false;
  const L = PRESENT_ART_LIMITS;
  return (
    isShortText(v.concept, L.concept) && v.concept.trim().length > 0 &&
    (PRESENT_HERO_PATTERNS as readonly unknown[]).includes(v.hero) &&
    (PRESENT_TYPE_SCALES as readonly unknown[]).includes(v.typeScale) &&
    isShortText(v.typography, L.typography) &&
    isShortText(v.colorUse, L.colorUse) &&
    isShortText(v.imagery, L.imagery) &&
    isShortText(v.sectionRhythm, L.sectionRhythm) &&
    isTextList(v.avoid, L.avoidItems, L.avoidChars) &&
    isTextList(v.refs, L.refsItems, L.refChars)
  );
}

/** run.artDirection の検査（形が違えば呼ぶ側は null 扱い＝0.60.0 の経路。大きさ ≤ savedBytes は保存する側が見る） */
export function isPresentArtDirection(v: unknown): v is PresentArtDirection {
  if (!isPlainObject(v) || !hasExactKeys(v, ART_DIRECTION_KEYS)) return false;
  if (!Array.isArray(v.variants) || v.variants.length !== PRESENT_VARIANT_COUNT || !v.variants.every(isPresentArtVariant)) return false;
  if (!(typeof v.promptVersion === 'string' && v.promptVersion.length > 0 && v.promptVersion.length <= 64)) return false;
  if (!isPresentPersona(v.persona) || !isNonNegInt(v.blanked)) return false;
  const pack = v.pack;
  if (!isPlainObject(pack) || !hasExactKeys(pack, ART_PACK_KEYS)) return false;
  return (
    isTextList(pack.ids, ART_PACK_IDS_MAX, ART_PACK_ID_CHARS) &&
    typeof pack.hash === 'string' && ART_PACK_HASH_RE.test(pack.hash) &&
    isNonNegInt(pack.droppedSections) &&
    isTextList(pack.industries, 2, ART_PACK_ID_CHARS)
  );
}

// ---------------------------------------------------------------------------
// callable の入出力（§3・§8 U5）。エラーは HttpsError の details に { code: PresentErrorCode, cost? }
// ---------------------------------------------------------------------------

/** requestId・runId に使える文字（Firestore の ID と task 鍵に安全な範囲） */
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const isPresentId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

// ---- 0.63.0 新設サイトの入力（PLAN_0.63.0_NEW_SITE §4.1・AC2〜AC4。画面とサーバーが同じ validateNewSiteInput を使う） ----

/**
 * 新しく選べるサイトの種類（2026-12-15 ユーザー決定: コーポレート／採用／製品・サービス・ブランド／IR／その他 の 5 つ）。
 * 'brand'・'store' は 0.63.0〜12-15 の旧い種類（保存済みの run を読むためだけに残す。新しい入力では受け付けない）
 */
export const PRESENT_SITE_TYPES = ['corporate', 'recruit', 'product', 'ir', 'other'] as const;
export const PRESENT_LEGACY_SITE_TYPES = ['brand', 'store'] as const;
/** 新しい入力で選べる種類 */
export type PresentNewSiteType = (typeof PRESENT_SITE_TYPES)[number];
/** 保存済みの run が持ちうる種類（旧い種類を含む） */
export type PresentSiteType = PresentNewSiteType | (typeof PRESENT_LEGACY_SITE_TYPES)[number];
export const PRESENT_SITE_TYPE_LABELS: Readonly<Record<PresentSiteType, string>> = Object.freeze({
  corporate: 'コーポレート',
  recruit: '採用',
  product: '製品・サービス・ブランド',
  ir: 'IR',
  other: 'その他',
  brand: 'ブランド・会社紹介',
  store: '店舗・施設',
});
/** 保存済みの値を読むとき（旧い種類も true） */
export const isPresentSiteType = (v: unknown): v is PresentSiteType =>
  (PRESENT_SITE_TYPES as readonly unknown[]).includes(v) || (PRESENT_LEGACY_SITE_TYPES as readonly unknown[]).includes(v);
/** 新しい入力の検査（5 つだけ） */
export const isPresentNewSiteType = (v: unknown): v is PresentNewSiteType => (PRESENT_SITE_TYPES as readonly unknown[]).includes(v);

/** 参考サイト 3 件（2026-12-08 ユーザー指示: 新設は 3 つ選ぶ）・追加情報 trim 後 20〜4,000 コードポイント・URL 1 件 2,048 字 */
export const PRESENT_NEW_SITE_LIMITS = { refsMin: 3, refsMax: 3, infoMin: 20, infoMax: 4000, urlMax: 2048 } as const;

/** 追加情報の入力欄の下の注意書き（AC4） */
export const PRESENT_NEW_SITE_INFO_NOTICE = '入力した内容は提案の作成のため AI（Anthropic・Google）へ送られます。個人の氏名・電話番号・メールアドレスや社外秘の情報は入れないでください';

export interface PresentNewSiteInput {
  siteType: PresentNewSiteType;
  /** 参考サイトの URL（validateNewSiteInput の後は new URL() の href・重複なし） */
  references: string[];
  /** 追加情報（validateNewSiteInput の後は改行を \n にそろえて trim 済み） */
  info: string;
}

/** run に保存する参考サイト（url は origin + pathname だけ。query・fragment・userinfo は落とす） */
export interface PresentNewSiteReference {
  host: string;
  url: string;
  /** 読めたか（色が取れたかではない） */
  ok: boolean;
}
export interface PresentNewSiteDoc {
  siteType: PresentSiteType;
  /** redactText 後の追加情報（Claude の brief と check の照合にだけ使う。Stitch へ原文は送らない） */
  info: string;
  references: PresentNewSiteReference[];
  /** 参考サイトから主色が取れたか（false なら run.siteStyle は null） */
  styleFound: boolean;
}

export type ValidateNewSiteResult =
  | { ok: true; value: PresentNewSiteInput }
  | { ok: false; reason: 'shape' | 'site-type' | 'refs-count' | 'url-invalid' | 'url-duplicate' | 'info-length' | 'control-char' };

/** 参考 URL の保存形（origin + pathname）。http(s) でなければ null */
export function presentReferenceUrl(href: string): { host: string; url: string } | null {
  try {
    const u = new URL(href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return { host: u.hostname, url: `${u.origin}${u.pathname}` };
  } catch {
    return null;
  }
}

/**
 * 新設の入力の検査と正規化（純粋関数）。
 * - siteType は PRESENT_SITE_TYPES のどれか（旧い 'brand'・'store' は拒否。2026-12-15）
 * - references は 3 件ちょうど。trim 後 2,048 字以内・new URL() で読める・http(s) だけ・href で重複不可（大文字のホスト・末尾 / の有無は href で同じになる）
 * - info は改行（\r\n・\r）を \n に、タブを空白にそろえてから trim。20〜4,000 コードポイント。それ以外の制御文字・双方向制御は拒否
 *   （[DECISION backend-engineer 0.63.0] 貼り付けの \r\n とタブは拒否せずそろえる＝Excel・Word からの貼り付けで止めない）
 * - 知らないキーは拒否
 */
/** 追加情報だけで追加で拒否する見えない文字（ゼロ幅・方向制御・行/段落区切り・BOM。0.63.0 SEC L-1。回答の CONTROL は変えない） */
const NEW_SITE_INVISIBLE = /[\u200B-\u200F\u061C\u2028\u2029\uFEFF]/;

export function validateNewSiteInput(v: unknown): ValidateNewSiteResult {
  const fail = (reason: Extract<ValidateNewSiteResult, { ok: false }>['reason']): ValidateNewSiteResult => ({ ok: false, reason });
  if (!isPlainObject(v)) return fail('shape');
  if (Object.keys(v).some((k) => k !== 'siteType' && k !== 'references' && k !== 'info')) return fail('shape');
  if (!isPresentNewSiteType(v.siteType)) return fail('site-type');
  if (!Array.isArray(v.references) || v.references.some((r) => typeof r !== 'string')) return fail('shape');
  if (typeof v.info !== 'string') return fail('shape');
  const { refsMin, refsMax, infoMin, infoMax, urlMax } = PRESENT_NEW_SITE_LIMITS;
  const refs = (v.references as string[]).map((r) => r.trim());
  if (refs.length < refsMin || refs.length > refsMax) return fail('refs-count');
  const references: string[] = [];
  for (const r of refs) {
    if (r.length === 0 || r.length > urlMax) return fail('url-invalid');
    let href: string;
    try {
      const u = new URL(r);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return fail('url-invalid');
      // 認証情報・ポート指定は受け付けない（取得側 parseSiteUrl でも拒否されるが、送る前に止める。0.63.0 SEC L-3）
      if (u.username || u.password || u.port) return fail('url-invalid');
      href = u.href;
    } catch {
      return fail('url-invalid');
    }
    if (href.length > urlMax) return fail('url-invalid');
    if (references.includes(href)) return fail('url-duplicate');
    references.push(href);
  }
  const info = v.info.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  if (CONTROL.test(info) || NEW_SITE_INVISIBLE.test(info)) return fail('control-char');
  const cps = [...info].length;
  if (cps < infoMin || cps > infoMax) return fail('info-length');
  return { ok: true, value: { siteType: v.siteType, references, info } };
}

export interface StartPresentRunInput {
  /** 押下ごとの ID（同じ requestId ⇒ 同じ run・費用は 1 回） */
  requestId: string;
  /** null = 「URLなしで進める」（Before は outline カード）／新設（newSite あり）も null */
  url: string | null;
  /** 0.63.0 新設（あるときは url === null。中身の検査は startPresentRun が validateNewSiteInput で行う） */
  newSite?: PresentNewSiteInput;
}
export interface StartPresentRunOutput {
  runId: string;
  state: PresentRunState;
  /** false = 同じ requestId の既存 run を返した */
  created: boolean;
}

/**
 * 1208 U4: ヒアリング d2 の「主の色」と「スタイルの補足」（担当者がその場で選ぶ。無い＝今まで通り）。
 * primaryColor: 大文字の #RRGGBB か null（「指定なし」）。styleNote: 案1 だけに使う見た目の好み（≤80 字・1 行）
 */
export interface PresentDesignPick {
  primaryColor: string | null;
  styleNote?: string;
}
/** run に保存する形（styleNote は redactText 済み。無ければ null。書くのは functions だけ） */
export interface PresentDesignPickDoc {
  primaryColor: string | null;
  styleNote: string | null;
}
export const PRESENT_DESIGN_LIMITS = { styleNoteMax: 80 } as const;

export type ValidatePresentDesignResult =
  | { ok: true; value: PresentDesignPick }
  | { ok: false; reason: 'shape' | 'unknown-key' | 'color' | 'note-type' | 'note-too-long' | 'control-char' };

/**
 * 1208 U4（SE LOW-1）: 見えない・書式の文字（\p{Cc} 制御・\p{Cf} 書式＝U+00AD・U+180E・U+200B-200F・U+2060-2064・bidi・U+FEFF など、
 * 異体字セレクタ FE00-FE0F と E0100-E01EF、TAG 文字 U+E0000-E007F の全域、行・段落の区切り U+2028/2029）。
 * TAG 文字は見えないまま ASCII の指示を運べる（smuggling）ので、補足では拒否し、指示文へ入れる直前（functions cleanText）では消す
 */
export const PRESENT_INVISIBLE_CHAR_RE = /[\p{Cc}\p{Cf}\uFE00-\uFE0F\u2028\u2029\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/u;
/** 上と同じ文字から、タブ・改行（\t \n \r）を除いたもの（g。消す用。改行の扱いは呼ぶ側の空白の正規化に任せる） */
export const PRESENT_INVISIBLE_CHAR_STRIP_RE = /(?![\t\n\r])[\p{Cc}\p{Cf}\uFE00-\uFE0F\u2028\u2029\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

/**
 * design の検査（画面と callable が同じ関数を使う）。色は toUpperCase してから /^#[0-9A-F]{6}$/。
 * 補足は改行・制御文字・見えない文字（PRESENT_INVISIBLE_CHAR_RE）を拒否 → NFKC → もう一度拒否 → trim → ≤80 字。空なら styleNote を持たない。
 * 返す styleNote は NFKC 済み（長さの検査は NFKC の後。「㈱」のように NFKC で伸びる文字があるため）
 */
export function validatePresentDesign(v: unknown): ValidatePresentDesignResult {
  if (!isPlainObject(v)) return { ok: false, reason: 'shape' };
  if (Object.keys(v).some((k) => k !== 'primaryColor' && k !== 'styleNote') || !('primaryColor' in v)) return { ok: false, reason: 'unknown-key' };
  let primaryColor: string | null = null;
  if (v.primaryColor !== null) {
    if (typeof v.primaryColor !== 'string') return { ok: false, reason: 'color' };
    const up = v.primaryColor.toUpperCase();
    if (!PRESENT_SITE_STYLE_HEX_RE.test(up)) return { ok: false, reason: 'color' };
    primaryColor = up;
  }
  if (v.styleNote === undefined) return { ok: true, value: { primaryColor } };
  if (typeof v.styleNote !== 'string') return { ok: false, reason: 'note-type' };
  const bad = (t: string) => CONTROL.test(t) || /\n/.test(t) || NEW_SITE_INVISIBLE.test(t) || PRESENT_INVISIBLE_CHAR_RE.test(t);
  if (bad(v.styleNote)) return { ok: false, reason: 'control-char' };
  const normalized = v.styleNote.normalize('NFKC');
  if (bad(normalized)) return { ok: false, reason: 'control-char' };
  const note = normalized.trim();
  if (note.length > PRESENT_DESIGN_LIMITS.styleNoteMax) return { ok: false, reason: 'note-too-long' };
  return { ok: true, value: note ? { primaryColor, styleNote: note } : { primaryColor } };
}

/**
 * 保存済みの designPick の検査（形が違えば使わない＝今まで通りの指示文）。
 * styleNote の上限が ≤80 ではなく ≤160 なのは、保存値が redactText の後で、伏せ字への置き換えで 80 字を超えうるため
 * （超えた run を「形が違う」として捨てない）。指示文へ入れるときは functions の cleanText が 80 字で切る（prompts.ts styleNoteJson）
 */
export function isPresentDesignPickDoc(v: unknown): v is PresentDesignPickDoc {
  if (!isPlainObject(v)) return false;
  const keys = Object.keys(v);
  if (keys.length !== 2 || !('primaryColor' in v) || !('styleNote' in v)) return false;
  const colorOk = v.primaryColor === null || (typeof v.primaryColor === 'string' && PRESENT_SITE_STYLE_HEX_RE.test(v.primaryColor));
  const noteOk = v.styleNote === null || (typeof v.styleNote === 'string' && v.styleNote.length <= PRESENT_DESIGN_LIMITS.styleNoteMax * 2);
  return colorOk && noteOk;
}

// ---------------------------------------------------------------------------
// 0.66.0 自由設計（docs/design/PLAN_0.66.0_PRESENT_FREE_DESIGN_PHOTOS.md。ライブ提案 /present だけ）
// 自由記述は submit の freeDesign（AI へ送る。保存前と送信前の 2 回 redact）。写真は setPresentPhoto で presentParts/photo-{slot} へ
// （画像そのものは外部 AI へ送らない。After の枠に画面で入れるだけ。AI へは kind と usage の文字だけ）
// ---------------------------------------------------------------------------

/** 2026-12-15 ユーザー決定: 自由記述は 10,000 字まで（検証中のため。NFKC・trim の後で数える）。写真は 5 枚・使い方 100 字 */
export const PRESENT_FREE_DESIGN_LIMITS = {
  textMax: 10_000,
  photosMax: 5,
  usageMax: 100,
  /** 1 枚の上限（復号後のバイト。presentParts の 1 文書に入る＝chunkBytes） */
  photoBytes: PRESENT_SIZE_LIMITS.chunkBytes,
  /** 画面の圧縮（canvas → WebP。長辺・品質。サーバーは検査しない＝画素数は PRESENT_AFTER_LIMITS.maxPixels で見る） */
  photoLongEdge: 1600,
  photoWebpQuality: 0.82,
} as const;

export const PRESENT_PHOTO_KINDS = ['photo', 'logo'] as const;
export type PresentPhotoKind = (typeof PRESENT_PHOTO_KINDS)[number];
export const isPresentPhotoKind = (v: unknown): v is PresentPhotoKind => (PRESENT_PHOTO_KINDS as readonly unknown[]).includes(v);

/** 写真の画像 ID（After の枠の data-pid）= 9000 + slot（Before は 0〜19 なので重ならない） */
export const PRESENT_PHOTO_ID_BASE = 9000;
export const presentPhotoId = (slot: number): number => PRESENT_PHOTO_ID_BASE + slot;
export const isPresentPhotoImageId = (id: number): boolean => id >= PRESENT_PHOTO_ID_BASE && id < PRESENT_PHOTO_ID_BASE + PRESENT_FREE_DESIGN_LIMITS.photosMax;
/** presentParts の文書 ID（PRESENT_BEFORE_PART_ID の before / before-n と重ならない） */
export const presentPhotoPartId = (slot: number): string => `photo-${slot}`;
/** setPresentPhoto が受け付ける種類（画面は必ず canvas で WebP に作り直して送る＝それ以外は送られない。SEC LOW-2 で WebP だけに絞った） */
export const PRESENT_PHOTO_UPLOAD_MIME = 'image/webp' as const;
export const isPresentPhotoSlot = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < PRESENT_FREE_DESIGN_LIMITS.photosMax;

/** run.photos の 1 件（書くのは setPresentPhoto だけ。usage は redactText 済み。w・h はサーバーが先頭のバイトで測った値。bytes は復号後のバイト数） */
export interface PresentPhotoMeta {
  slot: number;
  kind: PresentPhotoKind;
  usage: string;
  mime: PresentImageMime;
  w: number;
  h: number;
  bytes: number;
}

/** presentParts/photo-{slot} の文書（owner だけ get。書くのは functions だけ。data は Firestore の Bytes） */
export interface PresentPhotoPartDoc {
  by: string;
  expireAt: unknown;
  mime: PresentImageMime;
  data: unknown;
}

export type ValidatePresentFreeDesignResult = { ok: true; value: string } | { ok: false; reason: 'type' | 'control-char' | 'too-long' };

/** 改行（\r\n・\r は \n に寄せる）とタブ（空白にする）を除いた見えない文字・制御文字 */
const FREE_DESIGN_BAD = (t: string): boolean => PRESENT_INVISIBLE_CHAR_RE.test(t.replace(/\n/g, '')) || NEW_SITE_INVISIBLE.test(t);

/**
 * 自由記述の検査（画面と callable が同じ関数を使う）。改行は可（\r\n・\r → \n）・タブは空白。
 * 見えない文字（PRESENT_INVISIBLE_CHAR_RE）を拒否 → NFKC → もう一度拒否 → trim → ≤ textMax。返す値は NFKC 済み（空文字＝自由記述なし）
 */
export function validatePresentFreeDesign(v: unknown): ValidatePresentFreeDesignResult {
  if (typeof v !== 'string') return { ok: false, reason: 'type' };
  const pre = v.replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  if (FREE_DESIGN_BAD(pre)) return { ok: false, reason: 'control-char' };
  const normalized = pre.normalize('NFKC');
  if (FREE_DESIGN_BAD(normalized)) return { ok: false, reason: 'control-char' };
  const text = normalized.trim();
  if (text.length > PRESENT_FREE_DESIGN_LIMITS.textMax) return { ok: false, reason: 'too-long' };
  return { ok: true, value: text };
}

export type ValidatePresentPhotoUsageResult = { ok: true; value: string } | { ok: false; reason: 'type' | 'control-char' | 'too-long' };

/** 写真の使い方（1 行。改行・見えない文字を拒否 → NFKC → もう一度拒否 → trim → ≤ usageMax。空文字可） */
export function validatePresentPhotoUsage(v: unknown): ValidatePresentPhotoUsageResult {
  if (typeof v !== 'string') return { ok: false, reason: 'type' };
  const bad = (t: string) => CONTROL.test(t) || /\n/.test(t) || NEW_SITE_INVISIBLE.test(t) || PRESENT_INVISIBLE_CHAR_RE.test(t);
  if (bad(v)) return { ok: false, reason: 'control-char' };
  const normalized = v.normalize('NFKC');
  if (bad(normalized)) return { ok: false, reason: 'control-char' };
  const usage = normalized.trim();
  if (usage.length > PRESENT_FREE_DESIGN_LIMITS.usageMax) return { ok: false, reason: 'too-long' };
  return { ok: true, value: usage };
}

/**
 * 保存済みの run.photos の形の検査（画面・worker は Firestore の値を信用しない。形が違えば写真を使わない）。
 * usage の上限が 2 倍なのは保存値が redactText の後で伏せ字により伸びうるため（isPresentDesignPickDoc と同じ考え）
 */
export function isPresentPhotoMetas(v: unknown): v is PresentPhotoMeta[] {
  if (!Array.isArray(v) || v.length > PRESENT_FREE_DESIGN_LIMITS.photosMax) return false;
  const slots = new Set<number>();
  for (const x of v) {
    if (!isPresentPhotoMeta(x) || slots.has(x.slot)) return false;
    slots.add(x.slot);
  }
  return true;
}

/** run.photos の 1 件の形の検査（setPresentPhoto は 1 件ずつ通して、通った件だけ残す＝1 件の破損で全部を捨てない） */
export function isPresentPhotoMeta(x: unknown): x is PresentPhotoMeta {
  if (!isPlainObject(x)) return false;
  if (!isPresentPhotoSlot(x.slot) || !isPresentPhotoKind(x.kind)) return false;
  if (typeof x.usage !== 'string' || x.usage.length > PRESENT_FREE_DESIGN_LIMITS.usageMax * 2) return false;
  if (!(PRESENT_IMAGE_MIMES as readonly unknown[]).includes(x.mime)) return false;
  return isNonNegInt(x.w) && isNonNegInt(x.h) && isNonNegInt(x.bytes);
}

/** 保存済みの run.freeDesign（文字列で、redact の伸びを見込んで textMax の 2 倍以内。それ以外は使わない＝自由記述なし） */
export const presentFreeDesignOf = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= PRESENT_FREE_DESIGN_LIMITS.textMax * 2 ? v : null;

/** usage がメインの写真を指しているか（並びで先にする。メイン・トップ・キービジュアル・ヒーロー） */
const PHOTO_MAIN_RE = /メイン|トップ|キービジュアル|ヒーロー/;

/**
 * 写真の目録（After の枠に使う PresentBeforeImage。id = 9000 + slot・role = kind）。
 * 並び: ロゴ（slot 順）→ usage にメイン・トップ・キービジュアル・ヒーローを含む写真（slot 順）→ 残りの写真（slot 順）。
 * サーバーの photoPicker はこの順で写真の枠に入れる（Before の写真より先）。bytes は復号後のバイト数
 */
export function presentPhotoImages(photos: readonly PresentPhotoMeta[] | null | undefined): PresentBeforeImage[] {
  const list = [...(photos ?? [])].sort((a, b) => a.slot - b.slot);
  const rank = (p: PresentPhotoMeta): number => (p.kind === 'logo' ? 0 : PHOTO_MAIN_RE.test(p.usage) ? 1 : 2);
  return list
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
    .map(({ p }) => ({ id: presentPhotoId(p.slot), role: p.kind, w: p.w, h: p.h, bytes: p.bytes }));
}

/** After の枠に使う目録 = [...写真, ...Before]（写真のロゴが Before のロゴより先に当たる） */
export function presentDesignImages(before: readonly PresentBeforeImage[] | null | undefined, photos: readonly PresentPhotoMeta[] | null | undefined): PresentBeforeImage[] {
  return [...presentPhotoImages(photos), ...(before ?? [])];
}

/**
 * setPresentPhoto の入力。data = 画像の base64（data: の接頭辞なし。png・jpeg・webp。画面で WebP に圧縮）／null = その slot を消す。
 * 画面の申告（mime・寸法）は受け取らない（サーバーが先頭のバイトで測る）
 */
export interface SetPresentPhotoInput {
  runId: string;
  slot: number;
  kind?: PresentPhotoKind;
  usage?: string;
  data: string | null;
}
export interface SetPresentPhotoOutput {
  /** 書いた後の run.photos（slot 順） */
  photos: PresentPhotoMeta[];
}

/** base64 の文字数の上限（photoBytes を base64 にした長さ） */
const PHOTO_B64_MAX = Math.ceil(PRESENT_FREE_DESIGN_LIMITS.photoBytes / 3) * 4;

/** 形だけ（中身＝usage・画像の検査は callable）。data があるときは kind と usage が要る。知らないキーは拒否 */
export function isSetPresentPhotoInput(v: unknown): v is SetPresentPhotoInput {
  if (!isPlainObject(v) || !isPresentId(v.runId) || !isPresentPhotoSlot(v.slot)) return false;
  if (Object.keys(v).some((k) => k !== 'runId' && k !== 'slot' && k !== 'kind' && k !== 'usage' && k !== 'data')) return false;
  if (v.data === null) return (v.kind === undefined || isPresentPhotoKind(v.kind)) && (v.usage === undefined || typeof v.usage === 'string');
  return typeof v.data === 'string' && v.data.length > 0 && v.data.length <= PHOTO_B64_MAX && isPresentPhotoKind(v.kind) && typeof v.usage === 'string';
}

export interface SubmitPresentHearingInput {
  runId: string;
  answers: PresentAnswers;
  /** 1208 U4: 無い＝今まで通り（designPick を書かない）。知らない 0.63 以前のサーバーは bad-request にするので functions を先にデプロイする */
  design?: PresentDesignPick;
  /** 0.66.0 自由設計の自由記述（validatePresentFreeDesign。無い・空＝今まで通り＝run.freeDesign を書かない）。知らない 0.65 以前のサーバーは bad-request にするので functions を先にデプロイする */
  freeDesign?: string;
}
export interface SubmitPresentHearingOutput {
  runId: string;
  gen: number;
}

/** 作り直す対象（AC14・AC20）。variants は失敗した案だけを積み直す */
export type PresentRetryTarget = 'analyze' | 'brief' | 'variants';
export interface RetryPresentStageInput {
  runId: string;
  target: PresentRetryTarget;
}
export interface RetryPresentStageOutput {
  runId: string;
  gen: number;
  /** 積み直した案（variants のとき） */
  variants: PresentVariantIndex[];
  /** 0.66.0: 積み直したスマホ案（variants のとき。無い＝0 件） */
  mobiles?: PresentVariantIndex[];
}

export interface DeletePresentRunInput {
  runId: string;
}
export interface DeletePresentRunOutput {
  deleted: true;
}
/** 1211 U2: run・案件に保存する AgentBase アバターの紐づけ（REQ_SITE_AVATAR N-06。siteAvatar.ts が再 export する。読む側は avatarIdOf を通す） */
export interface SiteAvatarLink {
  publicId: string;
  by: string;
  at: number;
}
/** 1211 U2: setPresentAvatar の入力。publicId は検査前の生の値（サーバーが checkAvatarInput で検査する。null・空白だけ＝解除） */
export interface SetPresentAvatarInput {
  runId: string;
  publicId: string | null;
}
export interface SetPresentAvatarOutput {
  avatar: SiteAvatarLink | null;
}
/** 形だけ（publicId の形式は checkAvatarInput。文字列・null 以外は bad-request） */
export function isSetPresentAvatarInput(v: unknown): v is SetPresentAvatarInput {
  return isPlainObject(v) && isPresentId(v.runId) && Object.keys(v).every((k) => k === 'runId' || k === 'publicId') && (v.publicId === null || typeof v.publicId === 'string');
}

/** エラーの details（cap-* のときは金額を添える。AC15） */
export interface PresentErrorDetails {
  code: PresentErrorCode;
  cost?: PresentCostView;
}

/** callable の入力の形の検査（中身の検査は各 callable。返すのは bad-request かどうかだけ） */
export function isStartPresentRunInput(v: unknown): v is StartPresentRunInput {
  if (!isPlainObject(v) || !isPresentId(v.requestId)) return false;
  // 0.63.0: 知らないキーは拒否（AC12。この先キーを足したとき、古いサーバーが黙って別の run を作らない。newSite を知らない 0.62 以前のサーバーは受け付けてしまうので functions を先にデプロイする）
  if (Object.keys(v).some((k) => k !== 'requestId' && k !== 'url' && k !== 'newSite')) return false;
  if (v.newSite !== undefined) return v.url === null && isPlainObject(v.newSite);
  return v.url === null || (typeof v.url === 'string' && v.url.length > 0 && v.url.length <= 2_048);
}
export function isRunIdInput(v: unknown): v is { runId: string } {
  return isPlainObject(v) && isPresentId(v.runId);
}
const RETRY_TARGETS: readonly unknown[] = ['analyze', 'brief', 'variants'] satisfies PresentRetryTarget[];
export function isRetryPresentStageInput(v: unknown): v is RetryPresentStageInput {
  return isPlainObject(v) && isPresentId(v.runId) && RETRY_TARGETS.includes(v.target);
}

// ---------------------------------------------------------------------------
// worker のタスク（§3・§8 U5）。鍵は `present:{runId}:analyze:{gen}` / `:brief:{gen}` / `:v{i}:{attempt}`。
// Cloud Tasks の id はこの鍵の sha256（functions/src/ai/index.ts の design と同じ）。ALREADY_EXISTS は WARN で鍵を出す
// ---------------------------------------------------------------------------

export type PresentTaskPayload =
  | { kind: 'analyze'; runId: string; requestId: string; gen: number }
  | { kind: 'brief'; runId: string; requestId: string; gen: number }
  | { kind: 'variant'; runId: string; requestId: string; gen: number; index: PresentVariantIndex; attempt: number }
  /** 0.66.0: スマホ案（presentVariants/m{i}） */
  | { kind: 'mobile'; runId: string; requestId: string; gen: number; index: PresentVariantIndex; attempt: number };

export const presentAnalyzeTaskKey = (runId: string, gen: number): string => `present:${runId}:analyze:${gen}`;
export const presentBriefTaskKey = (runId: string, gen: number): string => `present:${runId}:brief:${gen}`;
export const presentVariantTaskKey = (runId: string, index: PresentVariantIndex, attempt: number): string => `present:${runId}:v${index}:${attempt}`;
export const presentMobileTaskKey = (runId: string, index: PresentVariantIndex, attempt: number): string => `present:${runId}:m${index}:${attempt}`;

export function presentTaskKey(p: PresentTaskPayload): string {
  if (p.kind === 'analyze') return presentAnalyzeTaskKey(p.runId, p.gen);
  if (p.kind === 'brief') return presentBriefTaskKey(p.runId, p.gen);
  if (p.kind === 'mobile') return presentMobileTaskKey(p.runId, p.index, p.attempt);
  return presentVariantTaskKey(p.runId, p.index, p.attempt);
}

/** 1 つのタスクの中の AI 呼び出しの名前（予約の callKey = タスク鍵 + 呼び出し名。同じ鍵の予約は使い回す） */
export type PresentCallName = 'claude-analyze' | 'claude-brief' | 'claude-check' | 'claude-art' | `stitch-${number}` | `image-${number}` | 'gemini-review';
/** Firestore の文書 ID に使えるよう ':' を '_' にする */
export const presentCallKey = (taskKey: string, call: PresentCallName): string => `${taskKey}:${call}`.replace(/:/g, '_');

const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** worker が受け取った payload の形の検査（違えば invalid で何もしない） */
export function isPresentTaskPayload(v: unknown): v is PresentTaskPayload {
  if (!isPlainObject(v) || !isPresentId(v.runId) || !isPresentId(v.requestId) || !isNonNegInt(v.gen)) return false;
  if (v.kind === 'analyze' || v.kind === 'brief') return Object.keys(v).length === 4;
  if (v.kind === 'variant' || v.kind === 'mobile') return (PRESENT_VARIANT_INDEXES as readonly unknown[]).includes(v.index) && isNonNegInt(v.attempt) && Object.keys(v).length === 6;
  return false;
}

// ---------------------------------------------------------------------------
// 費用の表示（AC11）
// ---------------------------------------------------------------------------

export interface PresentCostView {
  runJpy: number;
  monthJpy: number;
}

const yen = (n: number): string => `¥${String(Math.max(0, Math.ceil(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const capYen = (n: number): string => (Number.isFinite(n) ? yen(n) : '上限なし');

/** 「今回 ¥x / ¥1,000・今月 ¥y / ¥10,000」（spent + reserved を渡す） */
export function presentCostLine(c: PresentCostView): string {
  return `今回 ${yen(c.runJpy)} / ${capYen(PRESENT_CAPS.runJpy)}・今月 ${yen(c.monthJpy)} / ${capYen(PRESENT_CAPS.monthJpy)}`;
}
