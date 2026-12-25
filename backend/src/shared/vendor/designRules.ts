// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/designRules.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * デザイン案（3 案 × 2 画面）に流し込む中身の規則（LIVE_DESIGN_IMPL_PLAN U-S1・Q-3・§3）。純粋関数。クライアントとサーバーで共有。
 * demo の src/features/design/designContext.ts・designReq.ts から移しただけ（業種の英字見出し・CV からの CTA・2 画面目の選び方・配色は変えない）。
 * - designContextFrom は案件・ヒアリング・デザイン要件定義・改善後サイトマップだけから作る。見本（sitemapFor）・P1_PRESET・store・
 *   demo の既定値（サイト名・ドメイン）は通らない（DS-9・D-27・sec M-2）。demo の designContextOf はそれらの分岐を足してここを呼ぶ
 * - designAMissing は demo の designBlockers と同じ判定（共用の validateAnswer。Q-14）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
type AnswerValue = any; type DesignId = 'minimal' | 'creative' | 'premium'; type DesignVariant = any; type SitemapNode = any; type SitemapState = any; type RequirementQuestion = any;
import { MAX_LONGTEXT, MAX_TEXT, validateAnswer } from './answerValidation.ts';
import { DESIGN_QUESTIONS } from './designQuestions.ts';

export interface DesignBlock { title: string; text: string }

/** トップ以外にプレビューする画面（改善後サイトマップの第1階層から 1 つ。2026-11-19） */
export interface DesignPage { key: string; label: string; path: string; lead: string; blocks: DesignBlock[]; cta: boolean }

/** 案ごとに差し替える見出し（p1 だけ。ほかの案件は 3 案で共通の見出しを使う） */
export interface VariantCopy { eyebrow?: string; headline?: string[]; sub?: string; cta?: string; cta2?: string }

export interface DesignContext {
  projectId: string;
  siteName: string;
  /** ロゴの文字（短い） */
  logo: string;
  domain: string;
  /** ヘッダーのナビ（第1階層。CTA のページは除く） */
  nav: string[];
  ctaLabel: string;
  /** 2 つ目のボタン（AI 文言の版だけ。無ければ copyFor が 1 つ目のページ名から作る。CX-B4） */
  cta2?: string;
  /** クリエイティブ案のヘッダー右の丸いボタン（短い） */
  ctaShort: string;
  eyebrow: string;
  headline: string[];
  sub: string;
  /** クリエイティブ案の大きな英字（3 行） */
  display: [string, string, string];
  strip: string;
  /** 案件のブランド色。undefined は各案の既定の色（p1） */
  accent?: string;
  brandNote?: string;
  mood?: string;
  highlights: { no: string; title: string; en: string; text: string }[];
  listTitle: string;
  items: { name: string; note: string; meta: string }[];
  /** コーヒーのイラストを使う（p1）。ほかの案件は図形のイラスト */
  coffee: boolean;
  footer: string;
  pages: DesignPage[];
  variantCopy?: Partial<Record<DesignId, VariantCopy>>;
}

/** 改善後サイトマップ（第1階層・子ページの判定に使う部分だけ） */
export type SitemapAfterSource = Pick<SitemapState, 'after'>;

const text = (v: AnswerValue | undefined): string => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.join('・') : '');

/** 業種の言葉から、英字の見出し・小見出しを選ぶ（AI の生成の代わり） */
const INDUSTRY: { key: RegExp; eyebrow: string; display: [string, string, string] }[] = [
  { key: /飲食|カフェ|EC/, eyebrow: 'CAFE & ROASTERY', display: ['BREW', 'YOUR', 'MOOD.'] },
  { key: /医療|歯科|クリニック/, eyebrow: 'CLINIC', display: ['SMILE', 'EVERY', 'DAY.'] },
  { key: /宿泊|観光|旅館/, eyebrow: 'RYOKAN', display: ['STAY', 'SLOW', 'HERE.'] },
  { key: /ブライダル|結婚/, eyebrow: 'WEDDING', display: ['ONE', 'DAY', 'ONLY.'] },
  { key: /製造|精機/, eyebrow: 'PRECISION', display: ['MADE', 'TO', 'MICRON.'] },
  { key: /教育|NPO|学び/, eyebrow: 'COMMUNITY SCHOOL', display: ['LEARN', 'WITH', 'US.'] },
  { key: /建設|不動産|工務店|リフォーム/, eyebrow: 'CONSTRUCTION', display: ['BUILD', 'THE', 'TOWN.'] },
];

/** ヒアリングの「最も重要なコンバージョン」から CTA の文言 */
const CTA_BY_CV: Record<string, [string, string]> = {
  来店予約: ['ご予約はこちら', 'ご予約'],
  採用応募: ['エントリー', 'Entry'],
  問い合わせ: ['お問い合わせ', 'Contact'],
  購入: ['購入する', 'Shop'],
  資料請求: ['資料請求', '資料請求'],
};

/** 改善後サイトマップの第1階層（トップの直下） */
export const firstLevel = (sm: SitemapAfterSource): SitemapNode[] => {
  const g = sm.after;
  const home = g.nodes.find((x) => x.data.kind === 'home');
  const ids = g.edges.filter((x) => x.source === home?.id).map((x) => x.target);
  return g.nodes.filter((x) => ids.includes(x.id));
};

const childrenOf = (sm: SitemapAfterSource, id: string): SitemapNode[] => {
  const ids = sm.after.edges.filter((x) => x.source === id).map((x) => x.target);
  return sm.after.nodes.filter((x) => ids.includes(x.id));
};

/** 見出しを句読点で 3 行までに分ける（「創業 120 年。全室から庭が見え、…」→ 行ごと） */
const toLines = (s: string): string[] => s.split(/(?<=[。、])/).map((x) => x.trim()).filter(Boolean).slice(0, 3);

/** トップ以外にプレビューする画面: 中身のページ（new / section。サイトマップの並び順）を 1 つ、CTA のページを 1 つ（無ければ次の中身のページ） */
export function choosePages(sm: SitemapAfterSource, ctaLabel: string, strength: string): DesignPage[] {
  const top = firstLevel(sm);
  const content = top.filter((x) => x.data.kind === 'new' || x.data.kind === 'section');
  const cta = top.find((x) => x.data.kind === 'cta');
  // トップ＋この 1 ページの 2 画面（2026-11-19 ユーザー指示「ページが２つ」）。主要な中身のページを優先し、無ければ申込み・問い合わせのページ
  const picked = [content[0] ?? cta].filter((x): x is SitemapNode => !!x);
  return picked.map((node) => designPageOf(sm, node, ctaLabel, strength));
}

/** サイトマップの 1 ページを、デザイン案でプレビューする画面にする（0.32.0 で choosePages から切り出し。出力は同じ） */
export function designPageOf(sm: SitemapAfterSource, node: SitemapNode, ctaLabel: string, strength: string): DesignPage {
  const isCta = node.data.kind === 'cta';
  const kids = childrenOf(sm, node.id).map((k) => ({ title: k.data.label, text: k.data.reason ?? `${k.data.label}の内容を、写真と短い文章で紹介します。` }));
  const filler: DesignBlock[] = isCta
    ? [
        { title: `${ctaLabel}のフォーム`, text: '必要なことだけを入力して送信できます（3 項目・約 1 分）。' },
        { title: 'お電話でも', text: '受付時間内は、お電話でもご相談いただけます。' },
        { title: 'お返事の目安', text: '2 営業日以内に担当からご連絡します。' },
      ]
    : [
        { title: '概要', text: node.data.reason ?? `${node.data.label}を、写真と短い文章で分かりやすく紹介します。` },
        { title: '私たちの強み', text: strength || '選ばれる理由を、数字と事例で伝えます。' },
        { title: 'よくあるご質問', text: 'お客様からよくいただく質問に、先回りしてお答えします。' },
      ];
  return {
    key: node.id, label: node.data.label, path: node.data.path, cta: isCta,
    lead: node.data.reason ?? (isCta ? '迷わず 1 クリックでたどり着けるページです。' : `${node.data.label}のページです。`),
    blocks: [...kids, ...filler].slice(0, 3),
  };
}

/** ブランド色として使える値（#RRGGBB）。それ以外は各案の既定の色にする（AC-19。mix が壊れない） */
export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export interface DesignContextInput {
  project: { id: string; siteName: string; clientName: string; siteUrl: string | null; industry: string; accent?: string | null };
  hearing: Record<string, AnswerValue> | undefined;
  designAnswers: Record<string, AnswerValue> | undefined;
  /** 改善後サイトマップ（必須。見本へは落とさない） */
  sitemapAfter: SitemapState['after'];
}

/** 案件と制作データから、デザイン案に流し込む中身を作る（live・demo 共用。見本・既定値の分岐は呼び出し側） */
export function designContextFrom({ project, hearing, designAnswers, sitemapAfter }: DesignContextInput): DesignContext {
  const h = hearing ?? {};
  const designAns = designAnswers ?? {};
  const sm: SitemapAfterSource = { after: sitemapAfter };
  const { siteName, clientName } = project;
  const industry = INDUSTRY.find((x) => x.key.test(project.industry ?? '')) ?? { eyebrow: 'OFFICIAL SITE', display: ['MAKE', 'IT', 'YOURS.'] as [string, string, string] };
  const strength = text(h['q-strength']);
  const target = text(h['q-target']);
  const mood = text(designAns['q-image']) || undefined;
  const brandNote = text(designAns['q-brand']) || undefined;
  const cv = text(h['q-cv']);
  const top = firstLevel(sm);
  const ctaNode = top.find((x) => x.data.kind === 'cta');
  const [ctaLabel, ctaShort] = CTA_BY_CV[cv] ?? (ctaNode ? [ctaNode.data.label, ctaNode.data.label] : ['お問い合わせ', 'Contact']);
  const nav = top.filter((x) => x.data.kind !== 'cta').map((x) => x.data.label).slice(0, 4);
  const contentWords = text(h['q-content']).split(/[・、,]/).map((x) => x.trim()).filter(Boolean);
  const highlightTitles = (contentWords.length ? contentWords : nav).slice(0, 3);
  const reasonOf = (label: string) => sm.after.nodes.find((x) => x.data.label.includes(label) || label.includes(x.data.label))?.data.reason;
  const accent = typeof project.accent === 'string' && HEX_COLOR.test(project.accent) ? project.accent : undefined;

  return {
    projectId: project.id,
    siteName,
    logo: siteName.split(/\s+/)[0],
    domain: (project.siteUrl ?? '').replace(/^https?:\/\//, ''),
    nav,
    ctaLabel,
    ctaShort,
    eyebrow: `${siteName.toUpperCase()} — ${industry.eyebrow}`,
    headline: strength ? toLines(strength) : [`${clientName}の`, '想いを、', 'かたちに。'],
    sub: target ? `${target}へ。${mood ? `${mood.replace(/。$/, '')}。` : ''}` : `${clientName}の公式サイトです。`,
    display: industry.display,
    strip: `${siteName.toUpperCase()} — ${industry.eyebrow} — ${ctaShort.toUpperCase()} — `,
    accent,
    brandNote,
    mood,
    highlights: highlightTitles.map((t, i) => ({ no: `0${i + 1}`, title: t, en: '', text: reasonOf(t) ?? `${t}を、写真と短い文章で分かりやすく伝えます。` })),
    listTitle: 'CONTENTS',
    items: top.filter((x) => x.data.kind !== 'cta').slice(0, 3).map((x) => ({ name: x.data.label, note: x.data.reason ?? `${x.data.label}のご案内`, meta: '→' })),
    coffee: false,
    footer: `© ${siteName}`,
    pages: choosePages(sm, ctaLabel, strength),
  };
}

/** 案ごとの見出し（p1 は案ごとの見本の文言、ほかの案件は共通） */
export function copyFor(ctx: DesignContext, id: DesignId): Required<VariantCopy> {
  const v = ctx.variantCopy?.[id] ?? {};
  return {
    eyebrow: v.eyebrow ?? ctx.eyebrow,
    headline: v.headline ?? ctx.headline,
    sub: v.sub ?? ctx.sub,
    cta: v.cta ?? ctx.ctaLabel,
    cta2: v.cta2 ?? ctx.cta2 ?? (ctx.pages[0] ? `${ctx.pages[0].label}を見る` : '詳しく見る'),
  };
}

/* ---------- 色: 各案の配色に案件のブランド色を混ぜる ---------- */

const hex = (c: string) => c.replace('#', '').match(/.{2}/g)!.map((x) => parseInt(x, 16));
/** a と b を t（0〜1。1 で b）の割合で混ぜる */
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [hex(a), hex(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** 案の配色 [背景, 文字, アクセント, 補助]。ブランド色の無い案件（p1）は案の既定の色 */
export function paletteFor(v: DesignVariant, ctx: DesignContext): [string, string, string, string] {
  const [bg, ink, accent, sub] = v.palette;
  const a = ctx.accent;
  if (!a) return [bg, ink, accent, sub];
  if (v.id === 'minimal') return [bg, ink, a, sub];
  if (v.id === 'creative') return [mix(a, '#FFFFFF', 0.93), ink, a, mix(a, '#FFFFFF', 0.55)];
  return [bg, ink, mix(accent, a, 0.45), sub];
}

/** 案件に合わせた案（配色・説明文）。p1 は従来の説明文 */
export function personalize(v: DesignVariant, ctx: DesignContext): DesignVariant {
  const palette = paletteFor(v, ctx);
  if (!ctx.accent) return { ...v, palette };
  const description = {
    minimal: `大きな余白と細い罫線で、${ctx.siteName}の誠実さを静かに伝える構成。伝えたいことを 1 つに絞ります。`,
    creative: '大胆なタイポグラフィと非対称グリッド、ブランド色のブロックで、初めての人の記憶に残す構成。',
    premium: `ダークトーンとブランド色のアクセント、ストーリー型の縦長構成で「${ctx.ctaLabel}」までを後押しします。`,
  }[v.id];
  const tagline = v.id === 'premium' ? '深い色で、確かな格を' : v.tagline;
  return { ...v, palette, description, tagline };
}

/** A の回答の最小の長さ（コードポイント。前後の空白を除く）。longtext 4・text 1 は demo の designBlockers（validateAnswer）と同じ */
const DESIGN_A_MIN: Readonly<Record<string, number>> = { text: 1, longtext: 4 };
const DESIGN_A_MAX: Readonly<Record<string, number>> = { text: MAX_TEXT, longtext: MAX_LONGTEXT };

/**
 * デザイン案を作るのに足りない必須（A）の質問の id（demo の designBlockers と同じ判定）。
 * 長さは保存の検査（designAnswers.ts の validateDesignAnswers）と同じコードポイントで数える（CR-6。UTF-16 で数えると、
 * 絵文字を含む回答が保存できるのに未回答と数えられる）。longtext の 1〜3 文字は保存できるが、まだ A の回答とは数えない
 */
export function designAMissing(answers: Record<string, AnswerValue> | undefined): string[] {
  return DESIGN_QUESTIONS.filter((q) => {
    if (q.priority !== 'A') return false;
    const value = answers?.[q.id];
    const min = DESIGN_A_MIN[q.kind];
    if (min === undefined) return validateAnswer(q, value) !== null;
    const n = typeof value === 'string' ? [...value.trim()].length : 0;
    return n < min || n > DESIGN_A_MAX[q.kind];
  }).map((q) => q.id);
}
