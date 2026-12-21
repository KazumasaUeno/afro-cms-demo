/**
 * 診断の項目表 v1（docs/design/LIVE_DIAGNOSIS_AI.md §3。plan review R-2: **functions 側だけ**に置く。画面は保存された結果の写しから描く）。
 * - 32 項目＝ルールで決まる 21 項目（AI を使わない）＋ AI が判定する 11 項目。R-C2（tel: の件数）は参考で点数に入れない（REFERENCE_ITEMS）
 * - 重みは v1 では全項目 1（根拠が無いため）。項目・重み・合否の目安を変えるときは DIAG_CATALOG_VERSION を上げる（回をまたぐ比較は同じ版どうしだけ）
 * - computeRuleResults はルール項目の計算（純粋関数・AI なし・ネットワークなし）。AI が off の間の「基本チェックだけの診断」（NC-D1）にもそのまま使う
 * - このファイルは site/extract.ts・site/checks.ts を実行時に import しない（型だけ）。単体テストの strip-only で読み込めるようにするため
 */
import { SITE_CHECK_THRESHOLDS } from './limits';
import { DIAG_RULE_LABELS } from '../shared/diagnosis/ruleLabels';
import type { Extracted } from './site/extract';

export const DIAG_CATALOG_VERSION = 'diag-catalog@1';

export const DIAG_CATEGORIES = ['seo', 'firstView', 'conversion', 'content', 'design', 'mobile', 'speed', 'trust'] as const;
export type DiagCategoryId = (typeof DIAG_CATEGORIES)[number];

/** カテゴリの表示名（demo の 8 カテゴリと同じ並び） */
export const DIAG_CATEGORY_LABELS: Record<DiagCategoryId, string> = {
  seo: '集客・SEO',
  firstView: 'ファーストビュー',
  conversion: '導線・CV',
  content: 'コンテンツ',
  design: 'デザイン',
  mobile: 'スマホ対応',
  speed: '表示速度',
  trust: '信頼性・安全',
};

export type DiagItemKind = 'rule' | 'ai';

export interface DiagItem {
  id: string;
  categoryId: DiagCategoryId;
  kind: DiagItemKind;
  weight: number;
  /** 表示用の短い名前 */
  label: string;
  /** AI 項目: AI への問い（system に列挙）。ルール項目: 合否の目安の説明 */
  question: string;
}

/** ルール項目の表示名は src/shared/diagnosis/ruleLabels.ts が正（画面と同じ名前。2026-12-21）。無い id は起動時に気づけるよう例外 */
const ruleLabel = (id: string): string => {
  const l = DIAG_RULE_LABELS[id];
  if (!l) throw new Error(`ruleLabels.ts に ${id} の名前が無い`);
  return l.label;
};
const rule = (id: string, categoryId: DiagCategoryId, question: string): DiagItem => ({ id, categoryId, kind: 'rule', weight: 1, label: ruleLabel(id), question });
const ai = (id: string, categoryId: DiagCategoryId, label: string, question: string): DiagItem => ({ id, categoryId, kind: 'ai', weight: 1, label, question });

/** 合否の目安（[TARGET] 根拠なし。既存の基本チェックと同じ値は SITE_CHECK_THRESHOLDS を使う＝二重に持たない） */
export const DIAG_RULE_THRESHOLDS = {
  titleMin: SITE_CHECK_THRESHOLDS.titleMin,
  titleMax: SITE_CHECK_THRESHOLDS.titleMax,
  altMissingMaxPercent: SITE_CHECK_THRESHOLDS.altMissingMaxPercent,
  pageMaxBytes: SITE_CHECK_THRESHOLDS.pageMaxBytes,
  responseMaxMs: SITE_CHECK_THRESHOLDS.responseMaxMs,
  topTextMinChars: 800,
  navFetchedMinPercent: 75,
  externalAssetMax: 20,
} as const;

/** 提案で示してよい目安（合否には使わない。[TARGET] 根拠なし）。system に書いて AI に渡す */
export const DIAG_GUIDANCE = { descriptionChars: 120 } as const;

/**
 * G-7（数字の検査）で「根拠あり」とする、サーバーが持つ目安の値（合否の目安と提案の目安。system で AI に渡している数字）。
 * 送った本文・ルールの表示値に加えてこれらだけを許す（効果・順位・割合の見込みは許さない）
 */
export const DIAG_GUIDANCE_NUMBERS: readonly string[] = [
  DIAG_RULE_THRESHOLDS.titleMin, DIAG_RULE_THRESHOLDS.titleMax, DIAG_RULE_THRESHOLDS.altMissingMaxPercent, DIAG_RULE_THRESHOLDS.responseMaxMs,
  DIAG_RULE_THRESHOLDS.topTextMinChars, DIAG_RULE_THRESHOLDS.navFetchedMinPercent, DIAG_RULE_THRESHOLDS.externalAssetMax, DIAG_GUIDANCE.descriptionChars,
].map(String);

/** 項目表 v1（点数に入る 32 項目） */
export const DIAG_ITEMS: readonly DiagItem[] = [
  rule('R-S1', 'seo', `title が ${DIAG_RULE_THRESHOLDS.titleMin}〜${DIAG_RULE_THRESHOLDS.titleMax} 字`),
  rule('R-S2', 'seo', 'meta description がある'),
  rule('R-S3', 'seo', 'h1 が 1 つ'),
  rule('R-S4', 'seo', 'canonical がある'),
  rule('R-S5', 'seo', 'sitemap.xml がある'),
  rule('R-S6', 'seo', '構造化データがある'),
  rule('R-S7', 'seo', 'トップに noindex が無い'),
  rule('R-S8', 'seo', '<html lang> がある'),
  rule('R-C1', 'conversion', 'トップに問い合わせ・応募等への入口（フォームかリンク）がある'),
  rule('R-N1', 'content', `トップ本文が ${DIAG_RULE_THRESHOLDS.topTextMinChars} 字以上`),
  rule('R-N2', 'content', `ナビのページが ${DIAG_RULE_THRESHOLDS.navFetchedMinPercent}% 以上取得できた`),
  rule('R-D1', 'design', `alt の無い画像が ${DIAG_RULE_THRESHOLDS.altMissingMaxPercent}% 以下`),
  rule('R-D2', 'design', '見出しの階層が飛ばない'),
  rule('R-M1', 'mobile', 'viewport が width=device-width'),
  rule('R-M2', 'mobile', 'トップの HTML が 1MB 以下'),
  rule('R-P1', 'speed', `応答時間が ${DIAG_RULE_THRESHOLDS.responseMaxMs}ms 以下（1 回の計測）`),
  rule('R-P2', 'speed', `script・stylesheet のファイルが ${DIAG_RULE_THRESHOLDS.externalAssetMax} 以下`),
  rule('R-T1', 'trust', 'https で配信している'),
  rule('R-T2', 'trust', 'http から https へ転送される'),
  rule('R-T3', 'trust', 'https のページに http:// の画像・script が無い'),
  rule('R-T4', 'trust', 'プライバシーポリシーと会社概要（運営者情報）へのリンクがある'),
  ai('A-S1', 'seo', 'title と本文の一致', 'title と description が、本文の主題（何の・誰向けのサイトか）と一致しているか'),
  ai('A-S2', 'seo', '見出しの具体性', 'h2・h3 の見出しが、各節の内容を具体的に表しているか（「サービス」だけ等の抽象語でないか）'),
  ai('A-F1', 'firstView', '冒頭で分かるか', 'トップの冒頭（最初の 300 字）で「誰に・何を提供するか」が分かるか'),
  ai('A-F2', 'firstView', '冒頭の呼びかけ', 'トップの冒頭に、次に取る行動（問い合わせ・応募・予約等）への呼びかけがあるか'),
  ai('A-C1', 'conversion', '行動を促す文言', '行動を促す文言が具体的か（「詳しくはこちら」だけでないか）'),
  ai('A-C2', 'conversion', 'ナビの導線', 'ナビから問い合わせ・応募等へ迷わず進める構成か'),
  ai('A-N1', 'content', '想定する利用者', '想定する利用者が文中から読み取れるか'),
  ai('A-N2', 'content', '判断に要る情報', '判断に要る具体的な情報（料金・流れ・条件・よくある質問 等）が書かれているか'),
  ai('A-N3', 'content', '情報の鮮度', '情報が古いと読める記述（過去の年の告知・終了したキャンペーン等）が無いか。古い記述があれば poor'),
  ai('A-T1', 'trust', '運営者の記載', '運営者が誰か（会社名・所在の記載）が本文から分かるか'),
  ai('A-T2', 'trust', '信頼の裏付け', '実績・事例・資格・お客様の声など、信頼の裏付けが書かれているか'),
];

/** 参考の項目（点数に入れない） */
export const DIAG_REFERENCE_ITEMS: readonly { id: string; categoryId: DiagCategoryId; label: string }[] = [
  { id: 'R-C2', categoryId: 'conversion', label: '電話のリンクの数（番号は持たない）' },
];

export const DIAG_AI_ITEM_IDS: readonly string[] = DIAG_ITEMS.filter((i) => i.kind === 'ai').map((i) => i.id);
export const DIAG_RULE_ITEM_IDS: readonly string[] = DIAG_ITEMS.filter((i) => i.kind === 'rule').map((i) => i.id);
export const diagItemOf = (id: string): DiagItem | undefined => DIAG_ITEMS.find((i) => i.id === id);

/**
 * リンクの文字・パスで「問い合わせ・プライバシー・会社概要」を見分ける語（データ。extract.ts が使う）。
 * 小文字に揃えた文字列に部分一致で照合する。変えたら DIAG_CATALOG_VERSION を上げる
 */
export const DIAG_LINK_WORDS = {
  contact: ['お問い合わせ', 'お問合せ', '問い合わせ', '問合せ', 'お申し込み', 'お申込み', '申し込み', '応募', 'エントリー', '資料請求', 'ご予約', '予約', 'contact', 'entry', 'inquiry', 'apply', 'reserve', 'reservation'],
  privacy: ['プライバシー', '個人情報', 'privacy'],
  company: ['会社概要', '会社案内', '企業情報', '運営会社', '運営者', '医院概要', '事業所概要', '法人概要', '特定商取引', 'about-us', 'company', 'corporate', 'tokushoho'],
} as const;

/** ルール項目の結果（AI へ送るのは id・ok・display だけ。display はサーバーが単位を付けた文字列） */
export interface DiagRuleResult {
  id: string;
  /** null＝評価できない（点の分母から外す） */
  ok: boolean | null;
  display: string;
}

export interface DiagRuleInput {
  https: boolean;
  /** http://{host}/ が https へ転送されたか。計測していなければ null */
  httpRedirectsToHttps: boolean | null;
  extracted: Extracted;
  bytes: number;
  elapsedMs: number;
  sitemap: boolean;
  /** 取得できたナビのページ数 / 取得を試みたナビのページ数 */
  navFetched: number;
  navTotal: number;
}

const yesNo = (b: boolean) => (b ? '有' : '無し');
const cp = (s: string) => [...s].length;

/** バイト数 → 「約 1.2MB」「約 850KB」（AI はこの文字列を写す。単位換算をさせない＝§6.2） */
export function formatBytes(n: number): string {
  if (n >= 1_000_000) return `約 ${(Math.round(n / 100_000) / 10).toFixed(1)}MB`;
  if (n >= 1_000) return `約 ${Math.round(n / 1_000)}KB`;
  return `${n}B`;
}

/** 見出しの階層が飛ばない（h1→h3 等が無い）。見出しが無ければ null */
export function headingLevelsOk(headings: Extracted['headings']): boolean | null {
  if (headings.length === 0) return null;
  for (let i = 1; i < headings.length; i += 1) if (headings[i].level - headings[i - 1].level > 1) return false;
  return true;
}

/** ルール項目 21 件の結果（DIAG_RULE_ITEM_IDS の順）。AI を使わない・決定的 */
export function computeRuleResults(x: DiagRuleInput): DiagRuleResult[] {
  const t = DIAG_RULE_THRESHOLDS;
  const e = x.extracted;
  const titleLen = cp(e.title);
  const h1 = e.headings.filter((h) => h.level === 1).length;
  const altPct = e.images === 0 ? 0 : Math.round((e.imagesMissingAlt / e.images) * 100);
  const textLen = cp(e.text.replace(/\s+/g, ''));
  const navPct = x.navTotal > 0 ? Math.round((x.navFetched / x.navTotal) * 100) : null;
  const headingsOk = headingLevelsOk(e.headings);
  const r: Record<string, DiagRuleResult> = {
    'R-S1': { id: 'R-S1', ok: titleLen >= t.titleMin && titleLen <= t.titleMax, display: `${titleLen}字` },
    'R-S2': { id: 'R-S2', ok: e.description.length > 0, display: yesNo(e.description.length > 0) },
    'R-S3': { id: 'R-S3', ok: h1 === 1, display: `${h1}個` },
    'R-S4': { id: 'R-S4', ok: e.canonical.length > 0, display: yesNo(e.canonical.length > 0) },
    'R-S5': { id: 'R-S5', ok: x.sitemap, display: yesNo(x.sitemap) },
    'R-S6': { id: 'R-S6', ok: e.hasStructuredData, display: yesNo(e.hasStructuredData) },
    'R-S7': { id: 'R-S7', ok: !e.noindex, display: e.noindex ? 'noindex 有' : 'noindex 無し' },
    'R-S8': { id: 'R-S8', ok: e.lang.length > 0, display: yesNo(e.lang.length > 0) },
    'R-C1': { id: 'R-C1', ok: e.hasForm || e.hasContactLink, display: yesNo(e.hasForm || e.hasContactLink) },
    'R-N1': { id: 'R-N1', ok: textLen >= t.topTextMinChars, display: `${textLen}字` },
    'R-N2': { id: 'R-N2', ok: navPct === null ? null : navPct >= t.navFetchedMinPercent, display: navPct === null ? '対象なし' : `${x.navFetched}/${x.navTotal}ページ` },
    'R-D1': { id: 'R-D1', ok: altPct <= t.altMissingMaxPercent, display: `${altPct}%` },
    'R-D2': { id: 'R-D2', ok: headingsOk, display: headingsOk === null ? '見出しなし' : headingsOk ? '飛びなし' : '飛びあり' },
    'R-M1': { id: 'R-M1', ok: /width\s*=\s*device-width/i.test(e.viewport), display: yesNo(/width\s*=\s*device-width/i.test(e.viewport)) },
    'R-M2': { id: 'R-M2', ok: x.bytes <= t.pageMaxBytes, display: formatBytes(x.bytes) },
    'R-P1': { id: 'R-P1', ok: x.elapsedMs <= t.responseMaxMs, display: `${Math.round(x.elapsedMs)}ms` },
    'R-P2': { id: 'R-P2', ok: e.externalAssetCount <= t.externalAssetMax, display: `${e.externalAssetCount}個` },
    'R-T1': { id: 'R-T1', ok: x.https, display: yesNo(x.https) },
    'R-T2': { id: 'R-T2', ok: x.httpRedirectsToHttps, display: x.httpRedirectsToHttps === null ? '未計測' : yesNo(x.httpRedirectsToHttps) },
    'R-T3': { id: 'R-T3', ok: !(x.https && e.hasMixedContent), display: x.https && e.hasMixedContent ? '有' : '無し' },
    'R-T4': { id: 'R-T4', ok: e.hasPrivacyLink && e.hasCompanyLink, display: `プライバシー${yesNo(e.hasPrivacyLink)}・会社概要${yesNo(e.hasCompanyLink)}` },
  };
  return DIAG_RULE_ITEM_IDS.map((id) => r[id]);
}

/** 参考の値（点数に入れない）。tel: は件数だけ（番号は持たない） */
export function computeReferenceFacts(e: Pick<Extracted, 'telCount'>): { id: 'R-C2'; count: number }[] {
  return [{ id: 'R-C2', count: e.telCount }];
}
