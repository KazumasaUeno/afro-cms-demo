/**
 * submitDesign が記録から版文書を組む（LIVE_DESIGN_DATA §2.4・E-2・E-3、LIVE_DESIGN_IMPL_PLAN §3 submitDesign）。純関数。
 * - 規則の文言は保存しない。案件・要件定義書の承認の写し（hearing）・デザイン要件定義・承認済みサイトマップの改善後から
 *   designContextFrom で毎回作り、copy 'ai' のときだけ design/internal.aiCopy を案ごとに重ねる
 * - 案ごとの ctx は copyFor を畳み込んだ値（版は variantCopy を持たない）。meta は personalize 済みの案
 * - 書く形は toDesignVersion（深い allowlist）だけが決める。不正な形・色・書体は DesignVersionError（呼び出し側で invalid-argument）
 */
import { copyFor, designContextFrom, personalize, type DesignContext } from '../ai/shared/designRules';
import { DESIGN_VARIANTS, OFFERED_DESIGN_IDS } from '../ai/shared/designVariants';
import { designContentHashOf, toDesignVersion, type DesignCopyVariant, type DesignCopy, type DesignCopySource, type DesignVersionBasis, type DesignVersionDoc } from '../ai/shared/designVersion';
import type { AnswerValue, DesignId, SitemapState } from '../ai/shared/types';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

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

/** 規則の文言（copyFor）を ctx に畳み込む。版は variantCopy を持たないので、描画時の copyFor が同じ値を返す形にする */
export function foldRuleCopy(ctx: DesignContext, id: DesignId): DesignContext {
  const c = copyFor(ctx, id);
  const { variantCopy: _drop, ...rest } = ctx;
  void _drop;
  return { ...rest, eyebrow: c.eyebrow, headline: c.headline, sub: c.sub, ctaLabel: c.cta };
}

export interface DesignVersionSource {
  projectId: string;
  project: { clientName?: unknown; siteName?: unknown; siteUrl?: unknown; industry?: unknown; accent?: unknown };
  hearing: unknown;
  designAnswers: unknown;
  sitemapAfter: unknown;
  copySource: DesignCopySource;
  aiCopy?: DesignCopy;
  basis: DesignVersionBasis;
  revision: number;
}

/** 記録から版文書の本体と contentHash を組む（DesignVersionError を投げうる） */
export async function buildDesignVersion(src: DesignVersionSource): Promise<{ doc: DesignVersionDoc; contentHash: string }> {
  const siteName = str(src.project.siteName);
  const ctx = designContextFrom({
    project: {
      id: src.projectId,
      siteName,
      clientName: str(src.project.clientName) || siteName,
      siteUrl: str(src.project.siteUrl) || null,
      industry: str(src.project.industry),
      accent: typeof src.project.accent === 'string' ? src.project.accent : null,
    },
    hearing: (src.hearing && typeof src.hearing === 'object' ? src.hearing : {}) as Record<string, AnswerValue>,
    designAnswers: (src.designAnswers && typeof src.designAnswers === 'object' ? src.designAnswers : {}) as Record<string, AnswerValue>,
    sitemapAfter: src.sitemapAfter as SitemapState['after'],
  });
  const ctxByVariant: Partial<Record<DesignId, unknown>> = {};
  const metaByVariant: Partial<Record<DesignId, unknown>> = {};
  for (const id of OFFERED_DESIGN_IDS) {
    const v = DESIGN_VARIANTS.find((x) => x.id === id);
    metaByVariant[id] = v ? personalize(v, ctx) : undefined;
    ctxByVariant[id] = src.copySource === 'ai' ? foldAiCopy(foldRuleCopy(ctx, id), src.aiCopy?.[id]) : foldRuleCopy(ctx, id);
  }
  const doc = toDesignVersion({ ctxByVariant, metaByVariant, copySource: src.copySource, basis: src.basis, revision: src.revision });
  return { doc, contentHash: await designContentHashOf(doc) };
}
