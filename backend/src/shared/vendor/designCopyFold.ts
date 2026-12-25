// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/designCopyFold.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * 案ごとの ctx に文言を畳み込む純関数（LIVE_DESIGN_DATA §2.4・E-2・E-3、LIVE_DESIGN_IMPL_PLAN U-F1）。クライアントとサーバーで共有。
 * - foldRuleCopy: 規則の文言（copyFor）を ctx に畳み込む（版は variantCopy を持たないので、描画時の copyFor が同じ値を返す形にする）
 * - foldAiCopy: design/internal.aiCopy の案ごとの文言を位置ごとに重ねる（AI に無い位置・欠けは規則の値のまま。ページ名・パスは変えない）。
 *   2 つ目のボタン（top.cta2）も ctx.cta2 へ写す（規則の経路は ctx.cta2 を持たない＝demo と規則の版は変わらない）
 * submitDesign（functions/src/design/version.ts）が版を組むときと、スタジオのプレビューが同じ関数を使う（版と画面の食い違いを作らない）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
type AnswerValue = any; type DesignId = 'minimal' | 'creative' | 'premium'; type DesignVariant = any; type SitemapNode = any; type SitemapState = any; type RequirementQuestion = any;
import { copyFor, designContextFrom, personalize, type DesignContext } from './designRules.ts';
import { DESIGN_VARIANTS, OFFERED_DESIGN_IDS } from './designVariants.ts';
import type { DesignCopy, DesignCopyVariant } from './designVersion.ts';
import { stripBareDomains } from './designRedact.ts';

/** 案の ctx に AI 文言を重ねる（位置ごと。AI に無い位置・欠けは規則の値のまま。ページ名・パスは変えない） */
export function foldAiCopy(ctx: DesignContext, copy: DesignCopyVariant | undefined): DesignContext {
  if (!copy) return ctx;
  const t = copy.top;
  const out: DesignContext = {
    ...ctx,
    eyebrow: t.eyebrow,
    headline: t.headline,
    sub: t.sub,
    ctaLabel: t.cta,
    cta2: t.cta2,
    display: t.display,
    strip: t.strip,
    highlights: ctx.highlights.map((h, i) => (t.highlights[i] ? { ...h, title: t.highlights[i].title, text: t.highlights[i].text } : h)),
    items: ctx.items.map((it, i) => (typeof t.itemNotes[i] === 'string' ? { ...it, note: t.itemNotes[i] } : it)),
  };
  if (copy.page && ctx.pages[0]) {
    const pg = copy.page;
    const p0 = ctx.pages[0];
    out.pages = [
      { ...p0, lead: pg.lead, blocks: p0.blocks.map((b, i) => (pg.blocks[i] ? { title: pg.blocks[i].title, text: pg.blocks[i].text } : b)) },
      ...ctx.pages.slice(1),
    ];
  }
  return out;
}

/**
 * 裸のドメインだけを [URL] にする（DS-16）。ドメインが無い文は元のまま返す（stripBareDomains の NFKC で全角の括弧・数字を変えない）
 */
function stripDomainsOnly(text: string): string {
  const out = stripBareDomains(text);
  if (out === text.normalize('NFKC')) return text;
  // `https://example.jp` → `[URL]`（`https://[URL]` を残さない。sec LOW-2）
  return out.replace(/\bhttps?:\/\/\[URL\]/gi, '[URL]');
}

/** 規則の文言（copyFor）を ctx に畳み込む。版は variantCopy を持たないので、描画時の copyFor が同じ値を返す形にする */
export function foldRuleCopy(ctx: DesignContext, id: DesignId): DesignContext {
  const c = copyFor(ctx, id);
  const { variantCopy: _drop, ...rest } = ctx;
  void _drop;
  // DS-16: 回答・サイトマップの理由から来る文言の位置（AI 文言が置き換える位置と同じ）は裸のドメインを除く。
  // サイト名・ロゴ・domain・フッター・eyebrow・strip（サイト名と業種の定型）・ページ名・パスは変えない。スタジオ・submit・AI の失敗時は同じこの関数を通る
  const s = stripDomainsOnly;
  return {
    ...rest,
    eyebrow: c.eyebrow,
    headline: c.headline.map(s),
    sub: s(c.sub),
    ctaLabel: c.cta,
    highlights: rest.highlights.map((h) => ({ ...h, title: s(h.title), text: s(h.text) })),
    items: rest.items.map((it) => ({ ...it, note: s(it.note) })),
    pages: rest.pages.map((p) => ({ ...p, lead: s(p.lead), blocks: p.blocks.map((b) => ({ ...b, title: s(b.title), text: s(b.text) })) })),
  };
}

/** 版・下書きの見本を組む入力（記録の値をそのまま渡す。形の正規化はここだけ） */
export interface DesignDraftInput {
  projectId: string;
  project: { clientName?: unknown; siteName?: unknown; siteUrl?: unknown; industry?: unknown; accent?: unknown };
  hearing: unknown;
  designAnswers: unknown;
  sitemapAfter: unknown;
  /** 'ai' の版・見本のときだけ渡す（無い案・欠けた欄は規則の値） */
  aiCopy?: DesignCopy | null;
}

/** 案ごとの見本（personalize 済みの案と、文言を畳み込んだ ctx） */
export interface DesignDraftVariant { id: DesignId; variant: DesignVariant; ctx: DesignContext }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const objOrEmpty = (v: unknown): Record<string, AnswerValue> => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, AnswerValue>;

/**
 * 案件・承認の写し・デザイン要件定義・サイトマップの改善後から、提案する案ごとの見本を組む（CR-5。版の組み方の正）。
 * submitDesign の buildDesignVersion（functions/src/design/version.ts）とスタジオの下書き（src/features/design/liveDesignUi.ts）が同じこの関数を呼ぶ。
 * - accent は空でない文字列だけ（それ以外は null＝各案の既定の色）。siteUrl は空なら null。clientName は空ならサイト名
 */
export function designDraftVariants(src: DesignDraftInput): { ctx: DesignContext; variants: DesignDraftVariant[] } {
  const siteName = str(src.project.siteName);
  const accent = src.project.accent;
  const ctx = designContextFrom({
    project: {
      id: src.projectId,
      siteName,
      clientName: str(src.project.clientName) || siteName,
      siteUrl: str(src.project.siteUrl) || null,
      industry: str(src.project.industry),
      accent: typeof accent === 'string' && accent !== '' ? accent : null,
    },
    hearing: objOrEmpty(src.hearing),
    designAnswers: objOrEmpty(src.designAnswers),
    sitemapAfter: src.sitemapAfter as SitemapState['after'],
  });
  const variants: DesignDraftVariant[] = [];
  for (const id of OFFERED_DESIGN_IDS) {
    const base = DESIGN_VARIANTS.find((x) => x.id === id);
    if (!base) continue;
    const rule = foldRuleCopy(ctx, id);
    variants.push({ id, variant: personalize(base, ctx), ctx: src.aiCopy ? foldAiCopy(rule, src.aiCopy[id]) : rule });
  }
  return { ctx, variants };
}
