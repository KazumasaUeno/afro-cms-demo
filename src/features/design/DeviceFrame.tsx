import { useMemo } from 'react';
import type { DesignId } from '@/types';
import { DESIGN_VARIANTS } from '@/data/designs';
import type { Device } from './previews/shared';
import { personalize, useDesignContext, type DesignContext } from './designContext';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { DeviceFrameView } from './DeviceFrameView';
import type { DeviceFrameOverlay } from './pins/types';

export { PREVIEWS } from './DeviceFrameView';

interface Props {
  design: DesignId;
  device: Device;
  /** サムネイル（操作不可・スクロールなし） */
  thumbnail?: boolean;
  /** 表示する高さ（論理 px）。省略時は端末の画面高さ */
  viewportHeight?: number;
  label?: string;
  /** 表示する画面（0 = トップ、1・2 = 改善後サイトマップの主要ページ。0.29.5） */
  screen?: number;
  /** 案件（省略時は選んでいる案件） */
  projectId?: string;
  /** 中身を直接渡す（ストアに無い見込み客のプチ要件定義。0.32.0）。省略時は projectId の案件 */
  ctx?: DesignContext;
  /**
   * 枠なしで描く（2026-11-18 ユーザー指示「制作中のサイトは全画面で」）。
   * PC は角丸・影・枠線も付けず置き場所の幅いっぱいに描き、広い画面では等倍より大きくもする（最大 1.5 倍）
   */
  bare?: boolean;
  /** ピンの層（渡すのは大きいプレビュー・拡大 Dialog・/design-preview だけ。View へそのまま渡す） */
  overlay?: DeviceFrameOverlay;
}

/**
 * demo の入れ物（U-P）。ストアの案件から中身（useDesignContext）と案の配色（personalize ＝ 今の paletteFor の計算）を作り、
 * View（DeviceFrameView。props だけで描く）へ渡す。出力は分ける前と 1 文字も変えない（designDemoSame）
 */
export function DeviceFrame({ design, projectId, ctx: ctxProp, ...rest }: Props) {
  const storeCtx = useDesignContext(projectId);
  const ctx = ctxProp ?? storeCtx;
  const reducedMotion = useReducedMotion();
  const meta = useMemo(() => {
    const { label, name, tagline, description, palette, fonts } = personalize(DESIGN_VARIANTS.find((v) => v.id === design)!, ctx);
    return { label, name, tagline, description, palette, fonts };
  }, [design, ctx]);
  return <DeviceFrameView variant={design} ctx={ctx} meta={meta} reducedMotion={reducedMotion} {...rest} />;
}
