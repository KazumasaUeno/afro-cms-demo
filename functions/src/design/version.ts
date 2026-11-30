/**
 * submitDesign が記録から版文書を組む（LIVE_DESIGN_DATA §2.4・E-2・E-3、LIVE_DESIGN_IMPL_PLAN §3 submitDesign）。純関数。
 * - 規則の文言は保存しない。案件・要件定義書の承認の写し（hearing）・デザイン要件定義・承認済みサイトマップの改善後から
 *   designContextFrom で毎回作り、copy 'ai' のときだけ design/internal.aiCopy を案ごとに重ねる
 * - 案ごとの ctx は copyFor を畳み込んだ値（foldRuleCopy・foldAiCopy の正は src/shared/ai/designCopyFold.ts）（版は variantCopy を持たない）。meta は personalize 済みの案
 * - 書く形は toDesignVersion（深い allowlist）だけが決める。不正な形・色・書体は DesignVersionError（呼び出し側で invalid-argument）
 */
import { designDraftVariants } from '../ai/shared/designCopyFold';
import { designContentHashOf, toDesignVersion, type DesignCopy, type DesignCopySource, type DesignVersionBasis, type DesignVersionDoc } from '../ai/shared/designVersion';
import type { DesignId } from '../ai/shared/types';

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
  // 組み方の正は designDraftVariants（スタジオの下書きと同じ関数。CR-5）
  const { variants } = designDraftVariants({
    projectId: src.projectId, project: src.project, hearing: src.hearing, designAnswers: src.designAnswers, sitemapAfter: src.sitemapAfter,
    aiCopy: src.copySource === 'ai' ? (src.aiCopy ?? null) : null,
  });
  const ctxByVariant: Partial<Record<DesignId, unknown>> = {};
  const metaByVariant: Partial<Record<DesignId, unknown>> = {};
  for (const v of variants) {
    metaByVariant[v.id] = v.variant;
    ctxByVariant[v.id] = v.ctx;
  }
  const doc = toDesignVersion({ ctxByVariant, metaByVariant, copySource: src.copySource, basis: src.basis, revision: src.revision });
  return { doc, contentHash: await designContentHashOf(doc) };
}
