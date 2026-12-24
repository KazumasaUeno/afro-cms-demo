// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/designVariants.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * デザイン案（3 案）の定義（LIVE_DESIGN_IMPL_PLAN U-S1）。demo の src/data/designs.ts から移しただけ（値・固定スコアは変えない）。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
type DesignId = 'minimal' | 'creative' | 'premium';
type DesignVariant = { id: DesignId; label: string; name: string; tagline: string; description: string; palette: string[]; fonts: string; score: Record<string, number> };

export const DESIGN_VARIANTS: DesignVariant[] = [
  {
    id: 'minimal', label: 'Design A', name: 'ミニマル', tagline: '余白で語る、静かな上質',
    description: '大きな余白と細い罫線、モノトーン写真で「丁寧なものづくり」を伝える構成。商品1点を主役にします。',
    palette: ['#FAFAF7', '#1C1C1C', '#B45309', '#E7E5E4'], fonts: 'Noto Serif JP / Inter',
    score: { brand: 82, conversion: 74, readability: 93 },
  },
  {
    id: 'creative', label: 'Design B', name: 'クリエイティブ', tagline: '動きと色で、記憶に残る',
    description: '大胆なタイポグラフィと非対称グリッド、カラーブロックで若い層の「行ってみたい」を引き出す構成。',
    palette: ['#FFF7ED', '#1E1B4B', '#F97316', '#A78BFA'], fonts: 'Inter Display / Noto Sans JP',
    score: { brand: 91, conversion: 79, readability: 78 },
  },
  {
    id: 'premium', label: 'Design C', name: 'プレミアム', tagline: '深い色で、ギフトの格を',
    description: 'ダークトーンと金のアクセント、ストーリー型の縦長構成で、法人ギフト・高単価商品の購入を後押しします。',
    palette: ['#14110F', '#F5EFE6', '#C8A15A', '#3F3A34'], fonts: 'Cormorant / Noto Serif JP',
    score: { brand: 88, conversion: 85, readability: 84 },
  },
];

/**
 * 選んでもらう案は Design A・B・C の 3 つ。画面はトップ＋主要ページ 1 つの 2 画面（2026-11-19 ユーザー指示「ページが２つで、案は３つ」。
 * 11-17 会議の 3 画面 × 2 案から、画面を減らして案を増やした。パターン数は 6 のまま）。
 * keep は、出す案を絞ったときに選択済みの案を消さないための引数（いまは全案を出すので効かない）
 */
export const OFFERED_DESIGN_IDS: readonly DesignId[] = ['minimal', 'creative', 'premium'];

export function offeredVariants(keep?: DesignId | null): DesignVariant[] {
  return DESIGN_VARIANTS.filter((v) => OFFERED_DESIGN_IDS.includes(v.id) || v.id === keep);
}
