import type { CSSProperties } from 'react';
import type { DesignId, DesignVariant } from '@/types';
import type { DesignContext, DesignPage, VariantCopy } from '@/shared/ai/designRules';

export type Device = 'pc' | 'tablet' | 'phone';
export const DEVICE_WIDTH: Record<Device, number> = { pc: 1280, tablet: 820, phone: 390 };
export const DEVICE_HEIGHT: Record<Device, number> = { pc: 800, tablet: 1100, phone: 844 };

/** 案の見出し・配色・書体（版の meta。LIVE_DESIGN_IMPL_PLAN Q-5・U-P）。demo は personalize の結果、live は版の値 */
export type DesignMeta = Pick<DesignVariant, 'label' | 'name' | 'tagline' | 'description' | 'palette' | 'fonts'>;

/** 案ごとに解決済みの中身（文言は copyFor の結果を copy に持つ。previews は DESIGN_VARIANTS・copyFor・paletteFor を読まない） */
export type PreviewCtx = DesignContext & { copy: Required<VariantCopy> };

export interface PreviewProps {
  device: Device;
  /** 動きのある装飾（マーキー等）を止める */
  still?: boolean;
  /** 案件ごとの中身（0.29.5）。案ごとに解決済み（U-P） */
  ctx: PreviewCtx;
  /** 案の配色・書体（U-P。props だけから描く） */
  meta: DesignMeta;
  /** トップ以外の画面（省略時はトップ） */
  page?: DesignPage;
}

export const SERIF = '"Noto Serif JP", "Yu Mincho", "Hiragino Mincho ProN", serif';
export const SANS = '"Inter Variable", "Noto Sans JP", system-ui, sans-serif';

const HEX = /^#[0-9A-Fa-f]{6}$/;
/** 6 桁の hex だけを色として使う（DS-13。版の値で style に url( などを作らない） */
export const isHex = (c: unknown): c is string => typeof c === 'string' && HEX.test(c);
/** hex でない色の代わり [背景, 文字, アクセント, 補助] */
const DEFAULT_PALETTE: [string, string, string, string] = ['#FFFFFF', '#1C1C1C', '#1C1C1C', '#E7E5E4'];
/** meta の配色（4 色）。hex でないもの・欠けたものは既定の色 */
export function paletteOf(meta: DesignMeta): [string, string, string, string] {
  const p: unknown[] = Array.isArray(meta.palette) ? meta.palette : [];
  return DEFAULT_PALETTE.map((d, i) => { const c = p[i]; return isHex(c) ? c : d; }) as [string, string, string, string];
}
/** 書体の組（列挙だけ。未知の値は既定の書体。版の値を font-family へ直接入れない） */
const DEFAULT_FONTS = { serif: SERIF, sans: SANS };
const FONT_SETS: Record<string, { serif: string; sans: string }> = {
  'Noto Serif JP / Inter': DEFAULT_FONTS,
  'Inter Display / Noto Sans JP': DEFAULT_FONTS,
  'Cormorant / Noto Serif JP': DEFAULT_FONTS,
};
export function fontsOf(meta: DesignMeta): { serif: string; sans: string } {
  return typeof meta.fonts === 'string' && Object.prototype.hasOwnProperty.call(FONT_SETS, meta.fonts) ? FONT_SETS[meta.fonts] : DEFAULT_FONTS;
}

/** 外部画像を使わない、CSS/SVG だけのイラスト（コーヒー豆の袋） */
export function BagArt({ bg, bag, label, brand = 'MINAMO', style }: { bg: string; bag: string; label: string; brand?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 400 480" style={{ width: '100%', height: '100%', display: 'block', ...style }} aria-hidden>
      <rect width="400" height="480" fill={bg} />
      <ellipse cx="200" cy="420" rx="120" ry="16" fill="#000" opacity=".08" />
      <path d="M120 120 L280 120 L300 410 L100 410 Z" fill={bag} />
      <path d="M120 120 L280 120 L272 150 L128 150 Z" fill="#000" opacity=".12" />
      <rect x="150" y="220" width="100" height="120" rx="4" fill="#fff" opacity=".92" />
      <text x="200" y="268" textAnchor="middle" fontFamily="serif" fontSize="22" fill="#1c1c1c">{label}</text>
      <text x="200" y="300" textAnchor="middle" fontFamily="sans-serif" fontSize="10" letterSpacing="3" fill="#777">{brand}</text>
    </svg>
  );
}

export function CupArt({ bg, cup, style }: { bg: string; cup: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 400 300" style={{ width: '100%', height: '100%', display: 'block', ...style }} preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="400" height="300" fill={bg} />
      <ellipse cx="200" cy="230" rx="130" ry="22" fill="#000" opacity=".12" />
      <path d="M120 120 h160 l-14 100 a20 20 0 0 1 -20 16 h-92 a20 20 0 0 1 -20 -16 z" fill={cup} />
      <path d="M280 140 a28 28 0 0 1 0 56" stroke={cup} strokeWidth="12" fill="none" />
      <ellipse cx="200" cy="122" rx="80" ry="10" fill="#5b3a1e" />
      <path d="M180 90 q10 -20 0 -40 M210 95 q10 -22 0 -44" stroke="#fff" strokeOpacity=".5" strokeWidth="4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export const PREVIEW_ORDER: DesignId[] = ['minimal', 'creative', 'premium'];

/** 外部画像を使わない、業種を問わない図形のイラスト（窓・丸・地平線。コーヒー以外の案件） */
export function SceneArt({ bg, fg, accent, label, style }: { bg: string; fg: string; accent: string; label?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 400 480" style={{ width: '100%', height: '100%', display: 'block', ...style }} preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="400" height="480" fill={bg} />
      <circle cx="280" cy="150" r="70" fill={accent} opacity=".85" />
      <path d="M90 420 V200 a110 110 0 0 1 220 0 V420 Z" fill={fg} opacity=".9" />
      <path d="M120 420 V215 a80 80 0 0 1 160 0 V420 Z" fill={bg} opacity=".35" />
      <rect x="0" y="420" width="400" height="60" fill={fg} />
      {label && <text x="200" y="458" textAnchor="middle" fontFamily="sans-serif" fontSize="14" letterSpacing="3" fill={bg}>{label}</text>}
    </svg>
  );
}

/** 案件に合うイラスト（p1 はコーヒー豆の袋、ほかの案件は図形） */
export function Art({ ctx, bg, fg, accent, label }: { ctx: DesignContext; bg: string; fg: string; accent: string; label: string }) {
  return ctx.coffee ? <BagArt bg={bg} bag={fg} label={label} brand={ctx.logo} /> : <SceneArt bg={bg} fg={fg} accent={accent} label={label} />;
}
