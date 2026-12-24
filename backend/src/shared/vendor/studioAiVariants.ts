// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/studioAiVariants.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * スタジオの AI 3 案の「方向」の固定（DATA §2.2 の案の型の元。案 id は minimal / creative / premium のまま＝ピン・メモの鍵と同じ）。
 * 色・書体は「役割」だけを決める（具体の色は brief 段でサイトの色・回答から作り、style 文書に固定する）。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す
 */
export const STUDIO_AI_VARIANT_IDS = ['minimal', 'creative', 'premium'] as const;
export type StudioAiVariantId = (typeof STUDIO_AI_VARIANT_IDS)[number];

export type StudioFontRole = 'sans' | 'serif' | 'rounded';
export type StudioMotion = 'low' | 'mid' | 'high';

export interface StudioAiDirection {
  id: StudioAiVariantId;
  /** 背景の役割: light=明るい地 / tinted=色を付けた地 / dark=暗い地 */
  background: 'light' | 'tinted' | 'dark';
  /** アクセントの役割: brand-deep=ブランド色を深くする / complement=補色 / gold=金 */
  accent: 'brand-deep' | 'complement' | 'gold';
  font: StudioFontRole;
  motion: StudioMotion;
  /** 案の性格（Claude のブリーフへ渡す短い語。固定） */
  mood: string;
}

export const STUDIO_AI_DIRECTIONS: Readonly<Record<StudioAiVariantId, StudioAiDirection>> = Object.freeze({
  minimal: Object.freeze({ id: 'minimal', background: 'light', accent: 'brand-deep', font: 'serif', motion: 'low', mood: '余白で語る、静かな上質' } as const),
  creative: Object.freeze({ id: 'creative', background: 'tinted', accent: 'complement', font: 'rounded', motion: 'high', mood: '動きと色で、記憶に残る' } as const),
  premium: Object.freeze({ id: 'premium', background: 'dark', accent: 'gold', font: 'serif', motion: 'mid', mood: '深い色で、格を伝える' } as const),
});

export function isStudioAiVariantId(v: unknown): v is StudioAiVariantId {
  return typeof v === 'string' && (STUDIO_AI_VARIANT_IDS as readonly string[]).includes(v);
}

/** 案 id → 方向。知らない id は null（既定へ丸めない） */
export function studioDirectionOf(id: unknown): StudioAiDirection | null {
  return isStudioAiVariantId(id) ? STUDIO_AI_DIRECTIONS[id] : null;
}
