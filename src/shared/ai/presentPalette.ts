/**
 * 1208 U4: ライブ提案の 3 案の配色（決定的な HSL の計算だけ。乱数・外部 API・Firestore を使わない）。
 * 2026-12-08 ユーザー決定（リニューアル・新設の両方）:
 *   案1 = P の薄い色の背景・P を primary・濃い文字（明るく軽い）
 *   案2 = P の暗い色の背景・補色（色相 +180）の accent・明るい文字（深く自信のある）
 *   案3 = 近い色相（+36）のやわらかいパステル・P を accent（Mood は案3 の性格の行）
 *     → 2026-12-09 ユーザー決定（U6「案3も選んだ色に寄せる」）で一部取り消し: 担当者の色・回答の色（brief.brandColor）が P のときは
 *       案3 も P と同じ色相（同じ色の仲間の別の表現: P の色を付けたパステル背景・P を深くした primary・P の色相の accent。accent は背景に 3:1 に届かなければ P の明るさだけを動かす）。
 *       有料の確認で #4FB3E8（水色）の案3 が #7277D5（紫）になったため。案1 とは色相でなく、背景の色の濃さ・primary の深さ・Mood で分ける。
 *       P が今のサイトの色（siteStyle.primary。誰も選んでいない）のときは今まで通り近い色相（presentPalettesFromBase の v3Hue='near'）
 *   P = 担当者が選んだ色 → （無ければ）brief.brandColor → run.siteStyle.primary → 無ければ hex を出さない（語だけ。prompts.ts）
 * 文字と背景のコントラストは必ず 4.5:1 以上（WCAG AA）。primary・accent は背景に対して 3:1 以上（UI 部品）。
 *   例外（12-09 review で明記）: P をそのまま置く所は 3:1 を保証しない — 案1 の primary（= P）と、案3 near（今のサイトの色のとき）の accent（= P）。
 *   near の出力を 12-08 と 1 バイトも変えないため。案3 same（選んだ色のとき）の accent は 3:1 以上を保証する
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
import { PRESENT_SITE_STYLE_HEX_RE, isPresentSiteStyle, type PresentRunKind, type PresentSiteStyle } from './presentContract';

/** 1 案の配色（すべて大文字の #RRGGBB） */
export interface PresentVariantPalette {
  background: string;
  text: string;
  primary: string;
  accent: string;
  /** primary の上に載せる文字の色（白か濃い文字。4.5:1 以上） */
  onPrimary: string;
}

/** 3 案分（index 0/1/2）と、P がどこから来たか */
export interface PresentVariantPalettes {
  /** pick = 担当者の色 / brand = brief.brandColor（d2 の回答の色、または AI が選んだ色） / site = run.siteStyle.primary */
  source: 'pick' | 'brand' | 'site';
  base: string;
  palettes: [PresentVariantPalette, PresentVariantPalette, PresentVariantPalette];
}

/** 文字・背景の最低コントラスト（WCAG AA 本文） */
export const PRESENT_PALETTE_TEXT_CONTRAST = 4.5;
/** primary・accent と背景の最低コントラスト（WCAG 1.4.11 UI 部品） */
export const PRESENT_PALETTE_UI_CONTRAST = 3;
/** 案3 の色相のずれ（度。ユーザー決定 +30〜45 の中）。12-09 U6 以降は P が今のサイトの色のときだけ使う（選んだ色のときは 0） */
export const PRESENT_PALETTE_V3_HUE_SHIFT = 36;

/** ヒアリング d2 の色の見本（8 色）。水色はアイグラン（1208 lead 決定 #4FB3E8。濃い文字で 4.5:1 以上をテストで確認） */
export const PRESENT_PRIMARY_SWATCHES: readonly { hex: string; label: string }[] = Object.freeze([
  { hex: '#4FB3E8', label: '水色' },
  { hex: '#2563EB', label: 'ブルー' },
  { hex: '#1E3A8A', label: 'ネイビー' },
  { hex: '#16A34A', label: 'グリーン' },
  { hex: '#F97316', label: 'オレンジ' },
  { hex: '#EC4899', label: 'ピンク' },
  { hex: '#7C3AED', label: 'パープル' },
  { hex: '#92400E', label: 'ブラウン' },
]);

type Rgb = [number, number, number];
type Hsl = { h: number; s: number; l: number };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

export function presentHexOk(v: unknown): v is string {
  return typeof v === 'string' && PRESENT_SITE_STYLE_HEX_RE.test(v);
}

function hexToRgb(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function rgbToHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function rgbToHsl([r8, g8, b8]: Rgb): Hsl {
  const r = r8 / 255, g = g8 / 255, b = b8 / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: round4(l) };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: round4(h * 60), s: round4(s), l: round4(l) };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hh = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    const tt = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [f(hh + 1 / 3) * 255, f(hh) * 255, f(hh - 1 / 3) * 255];
}

const hsl = (h: number, s: number, l: number): string => rgbToHex(hslToRgb({ h, s: clamp(s, 0, 1), l: clamp(l, 0, 1) }));

/** 相対輝度（WCAG 2.x） */
export function presentLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** コントラスト比（1〜21） */
export function presentContrast(a: string, b: string): number {
  const la = presentLuminance(a), lb = presentLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** 背景 bg に対して min 以上になるまで、fg の明るさを背景と反対の向きへ 1% ずつ動かす（決定的）。届かなければ白か黒 */
function withContrast(fg: Hsl, bg: string, min: number): string {
  const towardDark = presentLuminance(bg) > 0.18;
  let l = fg.l;
  for (let i = 0; i <= 100; i++) {
    const hex = hsl(fg.h, fg.s, l);
    if (presentContrast(hex, bg) >= min) return hex;
    l = clamp(towardDark ? l - 0.01 : l + 0.01, 0, 1);
  }
  return towardDark ? '#000000' : '#FFFFFF';
}

const DARK_INK = '#1A1A1A';

/** 色の上に載せる文字の色（白 → 濃い文字 → 黒の順で 4.5:1 に届く最初のもの。白と黒の大きい方は必ず 4.58:1 以上） */
export function presentOnColor(hex: string): string {
  for (const ink of ['#FFFFFF', DARK_INK, '#000000']) if (presentContrast(ink, hex) >= PRESENT_PALETTE_TEXT_CONTRAST) return ink;
  return presentContrast('#FFFFFF', hex) >= presentContrast('#000000', hex) ? '#FFFFFF' : '#000000';
}

/**
 * 案3 の色相の決め方（12-09 U6）。near = 近い色相（+36。12-08 U4 のまま）/ same = P と同じ色相（担当者・回答の色を選んだとき）
 */
export type PresentV3Hue = 'near' | 'same';

/**
 * P から 3 案分を作る（純関数。同じ入力なら同じ出力）。siteText はリニューアルの案1 だけ（今のサイトの文字色。4.5:1 に届くときだけ使う）。
 * v3Hue は案3 だけに効く（既定 near＝12-08 の出力と 1 バイトも同じ。案1・案2 は v3Hue に関係なく同じ）
 */
export function presentPalettesFromBase(
  base: string,
  siteText: string | null = null,
  v3Hue: PresentV3Hue = 'near',
): [PresentVariantPalette, PresentVariantPalette, PresentVariantPalette] {
  const p = rgbToHsl(hexToRgb(base));
  const neutral = p.s < 0.05;
  const h = p.h, s = p.s;

  // 案1: 明るく軽い（P の薄い色の背景・P が primary・濃い文字）
  const bg1 = hsl(h, neutral ? 0 : clamp(s * 0.6, 0.2, 0.6), 0.96);
  const text1 = siteText && presentHexOk(siteText) && presentContrast(siteText, bg1) >= PRESENT_PALETTE_TEXT_CONTRAST
    ? siteText
    : withContrast({ h, s: neutral ? 0 : Math.min(s, 0.3), l: 0.16 }, bg1, PRESENT_PALETTE_TEXT_CONTRAST);
  const v1: PresentVariantPalette = {
    background: bg1,
    text: text1,
    primary: base,
    accent: withContrast({ h, s, l: clamp(p.l - 0.2, 0.2, 0.5) }, bg1, PRESENT_PALETTE_UI_CONTRAST),
    onPrimary: presentOnColor(base),
  };

  // 案2: 深く自信のある（P の暗い色の背景・補色の accent・明るい文字）
  const bg2 = hsl(h, neutral ? 0 : Math.min(s, 0.5), 0.13);
  const primary2 = withContrast({ h, s, l: p.l }, bg2, PRESENT_PALETTE_UI_CONTRAST);
  const v2: PresentVariantPalette = {
    background: bg2,
    text: withContrast({ h, s: neutral ? 0 : Math.min(s, 0.2), l: 0.95 }, bg2, PRESENT_PALETTE_TEXT_CONTRAST),
    primary: primary2,
    accent: withContrast({ h: h + 180, s: neutral ? 0 : clamp(s, 0.45, 0.8), l: 0.62 }, bg2, PRESENT_PALETTE_UI_CONTRAST),
    onPrimary: presentOnColor(primary2),
  };

  if (v3Hue === 'same') return [v1, v2, sameHueV3(base, p, neutral)];

  // 案3: やわらかいパステル（近い色相・P が accent）。P が今のサイトの色のとき（12-09 U6 で範囲を狭めた）
  const h3 = h + PRESENT_PALETTE_V3_HUE_SHIFT;
  const bg3 = hsl(h3, neutral ? 0 : clamp(s * 0.5, 0.25, 0.5), 0.92);
  const primary3 = withContrast({ h: h3, s: neutral ? 0 : clamp(s * 0.7, 0.35, 0.6), l: 0.68 }, bg3, PRESENT_PALETTE_UI_CONTRAST);
  const v3: PresentVariantPalette = {
    background: bg3,
    text: withContrast({ h: h3, s: neutral ? 0 : 0.25, l: 0.2 }, bg3, PRESENT_PALETTE_TEXT_CONTRAST),
    primary: primary3,
    accent: base,
    onPrimary: presentOnColor(primary3),
  };
  return [v1, v2, v3];
}

/**
 * 12-09 U6: 案3（選んだ色のとき）= P と同じ色相の別の表現。
 * 案1（ほぼ白に近い P の背景・P が primary）と色相では分けず、P の色がはっきり付いたパステルの背景と、P を深くした primary で分ける。
 * accent は P（背景に 3:1 以上ならそのまま）。届かなければ P の色相・彩度のまま明るさを背景と反対へ動かす（明るい P は暗く。12-09 review Major）
 */
function sameHueV3(base: string, p: Hsl, neutral: boolean): PresentVariantPalette {
  const { h, s } = p;
  const bg3 = hsl(h, neutral ? 0 : clamp(s * 0.7, 0.3, 0.6), 0.89);
  const primary3 = withContrast({ h, s: neutral ? 0 : clamp(s * 0.85, 0.4, 0.75), l: 0.32 }, bg3, PRESENT_PALETTE_UI_CONTRAST);
  return {
    background: bg3,
    text: withContrast({ h, s: neutral ? 0 : 0.25, l: 0.18 }, bg3, PRESENT_PALETTE_TEXT_CONTRAST),
    primary: primary3,
    accent: presentContrast(base, bg3) >= PRESENT_PALETTE_UI_CONTRAST ? base : withContrast({ h, s, l: p.l }, bg3, PRESENT_PALETTE_UI_CONTRAST),
    onPrimary: presentOnColor(primary3),
  };
}

/**
 * 3 案の配色。pick = 担当者が選んだ色（またはそれに準じる明示の色。呼ぶ側が決める）。無ければ siteStyle.primary。どちらも無ければ null（hex を出さない）。
 * pick のとき案3 は P と同じ色相（12-09 U6）、siteStyle.primary のときは近い色相（12-08 U4）。
 * kind: リニューアルは案1 の文字色に今のサイトの文字色を使う（面影。4.5:1 に届くときだけ）。新設は参考サイトの文字色を写さない
 */
export function presentVariantPalettes(pick: string | null | undefined, siteStyle: PresentSiteStyle | null | undefined, kind: PresentRunKind): PresentVariantPalettes | null {
  const picked = presentHexOk(pick) ? pick : null;
  const site = siteStyle && presentHexOk(siteStyle.primary) ? siteStyle.primary : null;
  const base = picked ?? site;
  if (base === null) return null;
  const siteText = kind === 'renewal' && siteStyle && presentHexOk(siteStyle.text) ? siteStyle.text : null;
  // 12-09 U6: 選んだ色（pick。resolvePresentVariantPalettes からは担当者の色か回答の色）なら案3 も同じ色相。今のサイトの色なら近い色相のまま
  return { source: picked ? 'pick' : 'site', base, palettes: presentPalettesFromBase(base, siteText, picked ? 'same' : 'near') };
}

/**
 * 0.59.0 今のサイト（参考サイト）の色を使うか（コードの定数。環境変数ではない）。functions の prompts.ts STC_SITE_COLORS はこれを指す。
 * false のときは siteStyle を P の元にも、案1 の文字色にも使わない（サーバ・画面の見本・mock で同じ。resolvePresentVariantPalettes）
 */
export const PRESENT_SITE_COLORS: boolean = true;

/** d2 の自由記述の最初の #RRGGBB（大文字）。functions claude.ts の brief.brandColor の第一候補と同じ規則（/#[0-9A-Fa-f]{6}\b/） */
export function presentAnswerHex(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  return /#[0-9A-Fa-f]{6}\b/.exec(text)?.[0].toUpperCase() ?? null;
}

export interface ResolvePresentPaletteInput {
  /** 担当者が選んだ色（大文字の #RRGGBB だけ使う） */
  pick?: unknown;
  /** brief.brandColor（大小どちらの #RRGGBB も可。大文字にして使う）。画面では submit 前なので presentAnswerHex(d2 の自由記述) を渡す */
  brandColor?: unknown;
  /** run.siteStyle（isPresentSiteStyle を通らなければ使わない） */
  siteStyle?: unknown;
  kind: PresentRunKind;
  /** 既定 PRESENT_SITE_COLORS。false なら siteStyle を使わない */
  siteColors?: boolean;
}

/**
 * 3 案の配色の正（1208 U4。lead 決定 12-08: 1.5.0 の優先順を保つ）: P = pick → brandColor → siteStyle.primary。どれも無ければ null（hex を出さない）。
 * サーバ（prompts.ts stitchVariantPalette）・画面の見本（LiveSteps DesignPicker）・mock（mockPresentPort）がこの関数だけを使う
 */
export function resolvePresentVariantPalettes(input: ResolvePresentPaletteInput): PresentVariantPalettes | null {
  const pick = presentHexOk(input.pick) ? input.pick : null;
  const brandUp = typeof input.brandColor === 'string' ? input.brandColor.toUpperCase() : null;
  const brand = presentHexOk(brandUp) ? brandUp : null;
  const useSite = input.siteColors ?? PRESENT_SITE_COLORS;
  const ss = useSite && isPresentSiteStyle(input.siteStyle) ? input.siteStyle : null;
  const set = presentVariantPalettes(pick ?? brand, ss, input.kind);
  if (set === null) return null;
  return { ...set, source: pick ? 'pick' : brand ? 'brand' : 'site' };
}
