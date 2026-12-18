/**
 * ライブ提案のデザイン生成（image2html。0.69.0。PRESENT_DESIGN_PROVIDER=image2html のとき index.ts が選ぶ。gemini.ts と同じ出口の形）。
 * 1 案 = ① gemini-3-pro-image（9:16・2K・お客様の要望が先頭・お客様の写真を添付）→ デザイン画像 → ② gemini-4-hydrogen（thinkingLevel low・48,000）が画像＋写真を見て 1 ページの HTML
 *   → ③ AI の写真 `<img data-crop>` をデザイン画像から sharp で切り出して data:image/webp で埋める → 安全化（sanitizeStitchHtml）→ サーバ描画（render.ts。動きは止めて描く）→ PNG
 * - 0.70.0 (I2H-2.0.0): 今のサイトのロゴ・主な写真（input.siteImages。リニューアルだけ）を ①② の両方へ添付し、HTML は `<img data-i2h-photo="s{ID}">` で参照 → afterHtml が data-pimg（Before の ID）に直す
 *   （画像は HTML に埋め込まない＝300 KB を使わない）。③ 切り出した AI の写真は、大きい順に最大 6 枚を gemini-3.1-flash-image で「文字なしの同じ写真」に作り直して並行に埋める（失敗は切り出しのまま）。
 *   作り直しの写真は **HTML に埋め込む**（300 KB の予算。保存先を presentParts に分ける案は task.ts・画面・PDF の読み方まで変わるため今回は見送り＝TODO。docs/TODO.md）
 * - **外部呼び出し（①②③）の直前に必ず hooks.reserveUnit(0 | 1 | 2〜7)**。ok でなければ送らずそのコードで終える（task.ts が call 番号で最悪額を変える: cost.ts image2htmlWorstJpyPerCall）
 * - 再試行しない・キー（x-goog-api-key）は generativelanguage だけ・ログは固定コード/HTTP/トークン数/所要だけ（プロンプト・HTML・画像・err.message を出さない）
 * - 送る画像: デザイン画像（自分が作ったもの）と input.photoImages（お客様が setPresentPhoto で上げた写真）と input.siteImages（リニューアルだけ。今のサイトのロゴ・主な写真 最大 7 枚。0.70.0。法務 AI-SCOPE: present-image2html）、作り直しには切り出した写真だけ
 * - JS は実行しない（動きは CSS だけ。afterHtml / render とも script を消す）。描画では animation・transition を止める（途中の透明を撮らない）
 * - 写真: お客様の写真 `<img data-i2h-photo="slot">`（afterHtml が data-pimg に直す）・AI の写真は data-i2h-crop 付きの data:image（afterHtml が src を残す）。
 *   html が htmlBudgetBytes（300 KB から afterHtml の CSS 等の余白を引いた値）に入るまで、切り出しの幅・品質を段階的に下げ、それでも入らない分は placehold.co の枠（gemini.ts と同じ）へ戻す
 * - 0.71.0 (I2H-2.1.0・PLAN R6): 改善ポイントの印（data-hs-title / data-hs-reason）は属性なので visibleTextOf では読まれない。画面に出る文なので
 *   image2htmlVisibleText が本文の後ろに足して Claude の事実チェックへ通す（チェックの指示文は変えない）
 */
import type { AiLogger } from '../ai/log';
import { decodeEntities } from '../ai/site/extract';
import { PRESENT_I2H_ATTRS, PRESENT_SIZE_LIMITS, PRESENT_TEXT_LIMITS, sniffImageMime, type PresentImageMime } from '../ai/shared/presentContract';
import { classTokens, compileTailwindCss, parseTailwindConfig, type CompileCss } from './afterHtml';
import {
  GEMINI_FLASH_IMAGE_MAX_INPUT_TOKENS, GEMINI_FLASH_IMAGE_MAX_OUTPUT_TOKENS, GEMINI_IMAGE_MAX_INPUT_TOKENS, GEMINI_IMAGE_MAX_OUTPUT_TOKENS, GEMINI_IMAGE_TOKENS_EACH, GEMINI_MAX_INPUT_TOKENS,
  GEMINI_MAX_OUTPUT_TOKENS, IMAGE2HTML_REGEN_MAX, geminiFlashImageJpy, geminiImageJpy, geminiJpy, image2htmlWorstJpyPerCall, type PresentCostParams,
} from './cost';
import { GEMINI_HOST, extractHtml, injectRenderHead, inlineSlotImagesForRender } from './gemini';
import type { ReserveResult, StitchGenerator, StitchInput, StitchResult, StitchScreen } from './ports';
import { attachedImageCount, attachedPhotosOf, attachedSiteImagesOf, buildImage2HtmlHtmlPrompt, buildImage2HtmlImagePrompt, IMAGE2HTML_PROMPT_VERSION, IMAGE2HTML_THINKING_LEVELS, parseCropKind, regenPromptOf, type Image2HtmlCropKind } from './image2htmlPrompts';
import { cleanText } from './prompts';
import { RenderError, RENDER_MAX_HEIGHT_PX, type PresentRenderer } from './render';
import { readCapped, stitchDeviceType, STITCH_HTML_DOWNLOAD_MAX_BYTES, STITCH_RESIZE_MIN_REMAINING_MS } from './stitch';
import { sanitizeStitchHtml, visibleTextOf } from './stitchHtml';

export const IMAGE2HTML_IMAGE_MODEL = 'gemini-3-pro-image';
export const IMAGE2HTML_HTML_MODEL = 'gemini-4-hydrogen';
/** 切り出した AI の写真を「文字なしの同じ写真」に作り直す（0.70.0。プロトタイプ v0.3 で実測） */
export const IMAGE2HTML_REGEN_MODEL = 'gemini-3.1-flash-image';
/** 写真の作り直し 1 回の待ち時間の上限（並行。全体の予算の残りも見る）と、作り直しを始めるのに残すべき時間（描画・縮小の余白） */
export const IMAGE2HTML_REGEN_TIMEOUT_MS = 100_000;
export const IMAGE2HTML_REGEN_RESERVE_MS = 60_000;
/** 作り直しに渡す参照の切り出し（幅・品質。作り直しの入力トークンを増やさない大きさ） */
const REGEN_REFERENCE = { width: 1024, quality: 90 } as const;
/** Gemini の imageConfig が受ける縦横比（0.70.0 プロトタイプと同じ） */
const REGEN_ASPECTS: readonly (readonly [string, number])[] = [['1:1', 1], ['2:3', 2 / 3], ['3:2', 3 / 2], ['3:4', 3 / 4], ['4:3', 4 / 3], ['4:5', 4 / 5], ['5:4', 5 / 4], ['9:16', 9 / 16], ['16:9', 16 / 9], ['21:9', 21 / 9]];
export const nearestAspect = (w: number, h: number): string => REGEN_ASPECTS.reduce((b, a) => (Math.abs(Math.log(a[1] / (w / h))) < Math.abs(Math.log(b[1] / (w / h))) ? a : b))[0];
const url = (m: string) => `https://${GEMINI_HOST}/v1beta/models/${m}:generateContent`;
export const IMAGE2HTML_REQUEST_TIMEOUT_MS = 240_000;
/** 1 案の全体の予算（画像 ≤240 + HTML ≤300 は上限。実測は 67 秒。描画・縮小の余白を足す） */
export const IMAGE2HTML_BUDGET_MS = 600_000;
export const IMAGE2HTML_RESPONSE_MAX_BYTES = 16 * 1024 * 1024;
/** 切り出し後・afterHtml の前の html の上限（300 KB − afterHtml の Tailwind CSS・基礎 CSS の余白 80 KB） */
/** 1 ページで切り出す写真の上限（超えた分は placehold.co の枠） */
export const IMAGE2HTML_MAX_CROPS = 24;
export const IMAGE2HTML_HTML_BUDGET_BYTES = PRESENT_SIZE_LIMITS.variantHtmlBytes - 80 * 1024;
/** 切り出し・作り直しの写真を HTML に埋め込むときの画質の段（入る最初の段を使う。0.70.0: 写真が少ないときに高画質のまま入るよう上に 2 段足した） */
export const IMAGE2HTML_CROP_LEVELS: readonly { width: number; quality: number }[] = [{ width: 1280, quality: 78 }, { width: 1024, quality: 74 }, { width: 800, quality: 70 }, { width: 640, quality: 60 }, { width: 480, quality: 50 }, { width: 360, quality: 40 }];
/** 描画（スクリーンショット）だけ動きを止める。保存する html には入れない */
export const IMAGE2HTML_RENDER_FREEZE = '<style>*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}</style>';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;
export type CropFn = (design: Uint8Array, box: { left: number; top: number; width: number; height: number }, opt: { width: number; quality: number }) => Promise<Uint8Array>;

/** sharp（初回に読む。resize.ts と同じ理由）で切り出して WebP にする */
export const sharpCrop: CropFn = async (design, box, opt) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sharp = require('sharp') as (b: Uint8Array, o: object) => { extract(o: object): { resize(o: object): { webp(o: object): { toBuffer(): Promise<Buffer> } } } };
  const out = await sharp(design, { limitInputPixels: 64_000_000, failOn: 'error' }).extract(box).resize({ width: opt.width, withoutEnlargement: true }).webp({ quality: opt.quality }).toBuffer();
  return new Uint8Array(out);
};

/** 作り直しで小さすぎて意味がない切り出し（カンプ上で幅・高さとも 96px 未満）。切り出しのまま使う */
export const IMAGE2HTML_REGEN_MIN_SIDE_PX = 96;
/** 1 案で作り直すイラストの上限（写真・模様の枠を食い尽くさない） */
export const IMAGE2HTML_REGEN_ILLUST_MAX = 3;
const KIND_PRIORITY: Record<Image2HtmlCropKind, number> = { illust: 0, photo: 1, pattern: 2 };
const area = (x: { box: { width: number; height: number } }) => x.box.width * x.box.height;
/**
 * 作り直す切り出しを選ぶ（I2H-2.1.0。レビュー反映）:
 * - 小さい切り出し（幅・高さとも IMAGE2HTML_REGEN_MIN_SIDE_PX 未満）は作り直さない
 * - 写真・模様があれば、いちばん大きいもの 1 つは必ず入れる
 * - イラストは IMAGE2HTML_REGEN_ILLUST_MAX まで（大きい順）。残りは写真 → 模様（大きい順）
 * - 2K（hi）は選んだ中で面積がいちばん大きい 1 つだけ。返す順は illust → photo → pattern、同じ種類は大きい順
 */
export function pickRegenTargets<T extends { kind: Image2HtmlCropKind; box: { width: number; height: number }; bg?: boolean }>(xs: readonly T[], max: number, minSide = IMAGE2HTML_REGEN_MIN_SIDE_PX): (T & { hi: boolean })[] {
  // I2H-2.3.0: 背景（bg）の切り出しは文字が焼き込まれたまま使うと HTML の文字と二重になるので、最優先で作り直す（最小サイズの制限は他と同じ）（上限の中で大きい順）
  const bgs = xs.filter((x) => x.bg === true && (x.box.width >= minSide || x.box.height >= minSide)).sort((a, b) => area(b) - area(a)).slice(0, Math.max(0, max));
  if (bgs.length) {
    const others = pickRegenTargets(xs.filter((x) => !bgs.includes(x)), max - bgs.length, minSide).map(({ hi: _hi, ...x }) => x as unknown as T);
    const all = [...bgs, ...others];
    const top = [...all].sort((a, b) => area(b) - area(a))[0];
    return all.sort((a, b) => KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] || area(b) - area(a)).map((x) => ({ ...x, hi: x === top }));
  }
  const ok = xs.filter((x) => x.box.width >= minSide || x.box.height >= minSide);
  const illust = ok.filter((x) => x.kind === 'illust').sort((a, b) => area(b) - area(a));
  const rest = ok.filter((x) => x.kind !== 'illust').sort((a, b) => KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] || area(b) - area(a));
  const picked: T[] = [];
  const biggestRest = [...rest].sort((a, b) => area(b) - area(a))[0];
  if (biggestRest && max > 0) picked.push(biggestRest);
  for (const x of illust.slice(0, IMAGE2HTML_REGEN_ILLUST_MAX)) if (picked.length < max) picked.push(x);
  for (const x of rest) if (picked.length < max && !picked.includes(x)) picked.push(x);
  const top = [...picked].sort((a, b) => area(b) - area(a))[0];
  return picked
    .sort((a, b) => KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] || area(b) - area(a))
    .map((x) => ({ ...x, hi: x === top }));
}

/** 背景とみなす切り出しの最小の幅（カンプの幅に対する割合）。カードの中の画像（relative aspect-* > img.absolute.inset-0）を背景と誤認しない */
export const IMAGE2HTML_BG_MIN_WIDTH_RATIO = 0.6;
/**
 * 背景として敷く切り出しか（I2H-2.3.0）: 切り出しの幅がカンプの幅の 60% 以上 かつ class が「後ろ・全面に敷く」形
 * （-z-N / z-[-N]、または absolute と inset-0 / inset-[0] / top-0 left-0 w-full h-full）。
 * 背景はカンプ上で文字が重なっているので、作り直し（文字消し）に失敗・対象外のとき切り出しのまま使うと
 * 画像の中の文字と HTML の文字が二重になる → 切り出しのままは使わない。背景と判定しないものは従来どおり切り出しのまま
 */
export function isBackgroundImg(tag: string, box: { width: number } | null, compWidth: number): boolean {
  if (!box || !(compWidth > 0) || box.width < compWidth * IMAGE2HTML_BG_MIN_WIDTH_RATIO) return false;
  const toks = (attrOf(tag, 'class') ?? '').toLowerCase().split(/\s+/).filter(Boolean).map((t) => t.replace(/^(?:[\w-]+:)+/, ''));
  const has = (x: string) => toks.includes(x);
  if (toks.some((t) => /^-z-\d+$/.test(t) || /^z-\[-\d+\]$/.test(t))) return true;
  const fill = has('inset-0') || has('inset-[0]') || has('inset-[0px]') || (has('top-0') && has('left-0') && has('w-full') && has('h-full'));
  return has('absolute') && fill;
}

export type ChromaKeyFn = (bytes: Uint8Array) => Promise<Uint8Array>;
/**
 * RGBA の画素で、画像の縁につながった緑の背景だけを透明にする（I2H-2.1.0。レビュー反映: 絵の中の緑は残す）。
 * 縁の画素のうち純緑からの距離 d < 170 のものから 4 近傍でたどり（d < 170 の画素だけ）、たどれた画素に
 * d < 90 → 透明、d > 170 → 不透明、その間は直線の透明度を付ける。縁の緑かぶりは透明度が 255 未満の画素だけ抑える
 */
export function chromaKeyRaw(data: Uint8Array, width: number, height: number): void {
  const n = width * height;
  const dist = (p: number) => {
    const r0 = data[p * 4], g0 = data[p * 4 + 1], b0 = data[p * 4 + 2];
    return Math.sqrt(r0 * r0 + (255 - g0) ** 2 + b0 * b0);
  };
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  const push = (p: number) => {
    if (!seen[p] && dist(p) < 170) {
      seen[p] = 1;
      queue[qt++] = p;
    }
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (qh < qt) {
    const p = queue[qh++];
    const x = p % width;
    if (x > 0) push(p - 1);
    if (x < width - 1) push(p + 1);
    if (p >= width) push(p - width);
    if (p < n - width) push(p + width);
  }
  for (let p = 0; p < n; p++) {
    if (!seen[p]) continue;
    const d = dist(p);
    const a = d < 90 ? 0 : d > 170 ? 255 : Math.round(((d - 90) / 80) * 255);
    const i = p * 4;
    data[i + 3] = Math.min(data[i + 3], a);
    if (a < 255) {
      const mx = Math.max(data[i], data[i + 2]);
      if (data[i + 1] > mx) data[i + 1] = mx + Math.round((data[i + 1] - mx) * (a / 255) * 0.3);
    }
  }
}

/** 純緑 #00FF00 の背景（縁につながった部分）を透明にした PNG。この後 sharpCrop が WebP にする（WebP も透明を保つ） */
export const sharpChromaKey: ChromaKeyFn = async (bytes) => {
  type SharpChain = { ensureAlpha(): SharpChain; raw(): SharpChain; png(): SharpChain; toBuffer(): Promise<Buffer>; toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }> };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sharp = require('sharp') as (b: Uint8Array | Buffer, o: object) => SharpChain;
  const { data, info } = await sharp(bytes, { limitInputPixels: 64_000_000, failOn: 'error' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  chromaKeyRaw(data, info.width, info.height);
  return new Uint8Array(await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer());
};

export interface Image2HtmlDeps {
  apiKey: string;
  costParams: PresentCostParams;
  renderer: PresentRenderer;
  fetchImpl?: FetchLike;
  now?: () => number;
  logger?: AiLogger;
  budgetMs?: number;
  requestTimeoutMs?: number;
  compileCss?: CompileCss;
  resizeImage?: (bytes: Uint8Array, mime: PresentImageMime, opts?: { timeoutMs?: number }) => Promise<{ bytes: Uint8Array; mime: PresentImageMime }>;
  crop?: CropFn;
  /** テスト用: イラストの背景を透明にする処理（既定 sharpChromaKey） */
  chromaKey?: ChromaKeyFn;
  /** テスト用: 作り直さない小さい切り出しの辺（既定 IMAGE2HTML_REGEN_MIN_SIDE_PX。テストのカンプは 100×200 と小さい） */
  regenMinSidePx?: number;
  htmlBudgetBytes?: number;
  /** テスト用: 指示文の上限（字）を絞る。省略時は cost.ts の GEMINI_IMAGE_MAX_INPUT_TOKENS / GEMINI_MAX_INPUT_TOKENS */
  promptMaxChars?: number;
}

type FailCode = Extract<StitchResult, { ok: false }>['code'];
class Stop {
  constructor(readonly code: FailCode, readonly httpStatus: number | null = null, readonly step = '') {}
}
type Part = { text?: string; thought?: boolean; inlineData?: { mimeType?: string; data?: string } };
type GJson = { candidates?: { finishReason?: unknown; content?: { parts?: Part[] } }[]; usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown; candidatesTokensDetails?: { modality?: unknown; tokenCount?: unknown }[] } };

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const IMG_TAG_RE = /<img\b[^>]*>/gi;
const attrOf = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const dropAttrs = (tag: string, ...names: string[]) => names.reduce((t, n) => t.replace(new RegExp(`\\s${n}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+)`, 'gi'), ''), tag);

/** 改善ポイントの印の文を拾う上限（画面は 1〜4 だけ出す。モデルが多く付けても、画面に出うる文より多めに確認する） */
const HOTSPOT_TEXT_MAX_TAGS = 8;
const HOTSPOT_TEXT_MAX_CHARS = 1_000;
const HS_TAG_RE = /<[a-z][a-z0-9-]*[^>]*\sdata-hs-(?:title|reason)\s*=[^>]*>/gi;

/**
 * 0.71.0（PLAN R6）: Claude の事実チェックへ渡す見える文。本文（visibleTextOf）＋ 改善ポイントの見出し・理由（data-hs-title / data-hs-reason）。
 * 印の文は必ず入るよう、本文を先に詰めて checkVisibleChars に収める（印の文は最大 HOTSPOT_TEXT_MAX_CHARS）
 */
export function image2htmlVisibleText(html: string): string {
  const parts: string[] = [];
  for (const m of [...html.matchAll(HS_TAG_RE)].slice(0, HOTSPOT_TEXT_MAX_TAGS)) {
    for (const name of ['data-hs-title', 'data-hs-reason']) {
      const v = attrOf(m[0], name);
      if (v) parts.push(decodeEntities(v));
    }
  }
  const body = visibleTextOf(html);
  const hs = cleanText(parts.join(' ').replace(/\s+/g, ' '), HOTSPOT_TEXT_MAX_CHARS);
  if (!hs) return body;
  const room = Math.max(0, PRESENT_TEXT_LIMITS.checkVisibleChars - hs.length - 1);
  return cleanText(`${body.slice(0, room)} ${hs}`, PRESENT_TEXT_LIMITS.checkVisibleChars);
}

/** `data-crop="x1,y1,x2,y2"`（0〜1000）→ 画素の枠。不正なら null */
export function cropBox(value: string, w: number, h: number): { left: number; top: number; width: number; height: number } | null {
  const n = value.split(/[,\s]+/).map(Number);
  if (n.length !== 4 || !n.every((x) => Number.isFinite(x) && x >= 0 && x <= 1000) || n[2] <= n[0] || n[3] <= n[1]) return null;
  const left = Math.round((n[0] / 1000) * w);
  const top = Math.round((n[1] / 1000) * h);
  const width = Math.min(w - left, Math.round(((n[2] - n[0]) / 1000) * w));
  const height = Math.min(h - top, Math.round(((n[3] - n[1]) / 1000) * h));
  return width >= 8 && height >= 8 ? { left, top, width, height } : null;
}

/** PNG / JPEG / WebP の寸法（ヘッダーだけ） */
function dims(b: Uint8Array): { w: number; h: number } | null {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length; ) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  // WebP（RIFF....WEBP + VP8 / VP8L / VP8X）
  if (buf.length >= 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    const kind = buf.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (kind === 'VP8L' && buf[20] === 0x2f) {
      const v = buf.readUInt32LE(21);
      return { w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 };
    }
    if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

export function createImage2HtmlGenerator(deps: Image2HtmlDeps): StitchGenerator {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((u, init) => fetch(u, init));
  const now = deps.now ?? Date.now;
  const crop = deps.crop ?? sharpCrop;
  const htmlBudget = deps.htmlBudgetBytes ?? IMAGE2HTML_HTML_BUDGET_BYTES;

  async function generate(input: StitchInput, hooks: { reserveUnit: (call: number) => Promise<ReserveResult> }): Promise<StitchResult> {
    const started = now();
    const deadline = started + (deps.budgetMs ?? IMAGE2HTML_BUDGET_MS);
    const remaining = () => deadline - now();
    let units = 0;
    let sent = false;
    let jpy = 0;
    // 添付・指示文・入力トークンの見積りは同じ一覧（image2htmlPrompts の photosOf / siteImagesOf）を使う
    const photos = attachedPhotosOf(input);
    const siteImages = attachedSiteImagesOf(input);

    /** 外部呼び出しの直前の予約（予算が尽きていれば予約もしない）。ok でなければ Stop */
    async function reserve(n: number, step: string): Promise<void> {
      // 予算が尽きているなら予約もしない（予約して送らずに終えない）
      if (remaining() <= 0) throw new Stop('ai-timeout', null, `${step}-budget`);
      let r: ReserveResult;
      try {
        r = await hooks.reserveUnit(n);
      } catch {
        throw new Stop('stitch-failed', null, `${step}-reserve`);
      }
      if (!r.ok) throw new Stop(r.code, null, `${step}-reserve`);
      units++;
      sent = true;
    }

    /** 予約済みの 1 回を送る（再試行なし）。応答の JSON を返す */
    async function send(model: string, body: object, step: string, timeoutCapMs?: number): Promise<{ j: GJson; tokens: { input: number; output: number } }> {
      const ms = Math.min(remaining(), timeoutCapMs ?? deps.requestTimeoutMs ?? IMAGE2HTML_REQUEST_TIMEOUT_MS);
      if (ms <= 0) throw new Stop('ai-timeout', null, `${step}-budget`);
      let res: Response;
      try {
        res = await fetchImpl(url(model), { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': deps.apiKey }, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(ms) });
      } catch (e) {
        const nm = (e as { name?: unknown } | null)?.name;
        throw new Stop(nm === 'TimeoutError' || nm === 'AbortError' || remaining() <= 0 ? 'ai-timeout' : 'stitch-failed', null, `${step}-network`);
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Stop('stitch-failed', res.status, step);
      }
      let raw: Uint8Array | null;
      try {
        raw = await readCapped(res, IMAGE2HTML_RESPONSE_MAX_BYTES);
      } catch (e) {
        const nm = (e as { name?: unknown } | null)?.name;
        throw new Stop(nm === 'TimeoutError' || nm === 'AbortError' ? 'ai-timeout' : 'stitch-failed', res.status, `${step}-read`);
      }
      if (!raw) throw new Stop('stitch-failed', res.status, `${step}-oversize`);
      let j: GJson;
      try {
        j = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        throw new Stop('stitch-failed', res.status, `${step}-parse`);
      }
      const um = j?.usageMetadata;
      const tokens = { input: num(um?.promptTokenCount), output: num(um?.candidatesTokenCount) + num(um?.thoughtsTokenCount) };
      if (model === IMAGE2HTML_IMAGE_MODEL || model === IMAGE2HTML_REGEN_MODEL) {
        // 画像の出力トークンだけ画像の単価。思考・文字は文字の単価（内訳が無ければ全部を画像の単価＝多めに見積もる）
        const detail = Array.isArray(um?.candidatesTokensDetails) ? um.candidatesTokensDetails : [];
        const imageOut = detail.length ? detail.filter((d) => String(d?.modality).toUpperCase() === 'IMAGE').reduce((s2, d) => s2 + num(d?.tokenCount), 0) : tokens.output;
        const textOut = Math.max(0, tokens.output - imageOut);
        const regen = model === IMAGE2HTML_REGEN_MODEL;
        jpy += (regen ? geminiFlashImageJpy : geminiImageJpy)({ input: tokens.input, output: imageOut }, deps.costParams) + (textOut > 0 ? geminiJpy({ input: 0, output: textOut }, deps.costParams) : 0);
        // 最悪値（cost.ts）の前提を超えたら気づけるように（コードと数だけ）
        const maxOut = regen ? GEMINI_FLASH_IMAGE_MAX_OUTPUT_TOKENS : GEMINI_IMAGE_MAX_OUTPUT_TOKENS;
        const maxIn = regen ? GEMINI_FLASH_IMAGE_MAX_INPUT_TOKENS : GEMINI_IMAGE_MAX_INPUT_TOKENS;
        if (tokens.output > maxOut || tokens.input > maxIn) deps.logger?.warn('present image2html tokens over assumption', { provider: 'image2html', step, inputTokens: tokens.input, outputTokens: tokens.output });
      } else {
        jpy += geminiJpy(tokens, deps.costParams);
      }
      const fin = j?.candidates?.[0]?.finishReason;
      if (fin !== 'STOP') throw new Stop('stitch-failed', null, `${step}-finish-${typeof fin === 'string' && /^[A-Z_]{1,40}$/.test(fin) ? fin : 'none'}`);
      return { j, tokens };
    }

    /** 予約 → 1 回だけ送る */
    async function call(n: number, model: string, body: object, step: string, timeoutCapMs?: number) {
      await reserve(n, step);
      return send(model, body, step, timeoutCapMs);
    }

    try {
      // 最悪値の前提（cost.ts）を守る: 指示文が入力の上限を超えるなら予約も送信もしない（1 トークン/字の保守的な見積り。gemini.ts と同じ）
      // 添付の画像は 1 枚 GEMINI_IMAGE_TOKENS_EACH（最悪値）を足して見る（0.70.0: 今のサイトの画像も添付する。HTML 化はデザイン画像 1 枚ぶんも）
      const attached = attachedImageCount(input) * GEMINI_IMAGE_TOKENS_EACH;
      if (buildImage2HtmlImagePrompt(input).length + attached > (deps.promptMaxChars ?? GEMINI_IMAGE_MAX_INPUT_TOKENS) || buildImage2HtmlHtmlPrompt(input).length + attached + GEMINI_IMAGE_TOKENS_EACH > (deps.promptMaxChars ?? GEMINI_MAX_INPUT_TOKENS)) throw new Stop('stitch-failed', null, 'prompt-oversize');
      // 添付の順は指示文の説明と同じ: お客様の写真 → 今のサイトの画像（ロゴ → 写真）
      const photoParts = [...photos.map((p) => ({ inlineData: { mimeType: p.mime, data: b64(p.bytes) } })), ...siteImages.map((p) => ({ inlineData: { mimeType: p.mime, data: b64(p.bytes) } }))];
      // ① デザイン画像
      const first = await call(0, IMAGE2HTML_IMAGE_MODEL, {
        contents: [{ role: 'user', parts: [{ text: buildImage2HtmlImagePrompt(input) }, ...photoParts] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '9:16', imageSize: '2K' } },
      }, 'image');
      const imgPart = (first.j.candidates?.[0]?.content?.parts ?? []).find((p) => typeof p.inlineData?.data === 'string' && p.inlineData.data.length > 0);
      const design = imgPart ? new Uint8Array(Buffer.from(imgPart.inlineData?.data as string, 'base64')) : null;
      const dmime = design ? sniffImageMime(design) : null;
      const size = design ? dims(design) : null;
      if (!design || !dmime || !size || size.w <= 0 || size.h <= 0) throw new Stop('stitch-failed', null, 'no-design-image');

      // ② HTML 化
      const second = await call(1, IMAGE2HTML_HTML_MODEL, {
        contents: [{ role: 'user', parts: [{ text: buildImage2HtmlHtmlPrompt(input) }, { inlineData: { mimeType: dmime, data: b64(design) } }, ...photoParts] }],
        generationConfig: { maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS, thinkingConfig: { thinkingLevel: IMAGE2HTML_THINKING_LEVELS[Math.max(0, Math.min(2, input.index))] } },
      }, 'html');
      const text = (second.j.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text as string).join('');
      let rawHtml = extractHtml(text);
      if (!rawHtml) throw new Stop('stitch-failed', null, 'no-html');
      if (Buffer.byteLength(rawHtml, 'utf8') > STITCH_HTML_DOWNLOAD_MAX_BYTES) throw new Stop('stitch-failed', null, 'html-oversize');
      // モデルが書いた印 data-i2h-crop は sanitizeStitchHtml が属性の解析で消す（サーバーが付けた印だけを afterHtml が使う）
      let tailwindConfig = null;
      try {
        tailwindConfig = parseTailwindConfig(rawHtml);
      } catch {
        tailwindConfig = null;
      }
      const safe = sanitizeStitchHtml(rawHtml, { keepPhotoMark: true });
      if (!safe) throw new Stop('stitch-failed', null, 'sanitize');

      // ③ 切り出し → 写真の作り直し（文字なし）→ 段階的に縮めて予算に入れる。入らない分は placehold.co の枠
      const allTags = [...safe.matchAll(IMG_TAG_RE)].map((m) => m[0]).filter((t) => attrOf(t, 'data-crop') !== null);
      // 切り出す数の上限（超えた分は枠へ。時間と HTML の大きさを守る）
      const tags = allTags.slice(0, IMAGE2HTML_MAX_CROPS);
      const cropSet = new Set(tags);
      let cropFailed = 0;
      // 作り直した写真（タグ → 画像）。あるタグは、デザイン画像でなくこの画像から縮める
      const regen = new Map<string, { bytes: Uint8Array; box: { left: number; top: number; width: number; height: number } }>();
      let regenTried = 0;
      const boxOf = (t: string) => cropBox(attrOf(t, 'data-crop') ?? '', size.w, size.h);
      // I2H-2.1.0: data-crop-kind（illust / pattern。無い・知らない値は photo）で順と指示文を変える
      const regenTargets = pickRegenTargets([...new Set(tags)]
        .map((t) => ({ t, box: boxOf(t), kind: parseCropKind(attrOf(t, 'data-crop-kind')), bg: isBackgroundImg(t, boxOf(t), size.w) }))
        .filter((x): x is { t: string; box: NonNullable<ReturnType<typeof boxOf>>; kind: Image2HtmlCropKind; bg: boolean } => x.box !== null), IMAGE2HTML_REGEN_MAX, deps.regenMinSidePx);
      if (regenTargets.length && remaining() > IMAGE2HTML_REGEN_RESERVE_MS + 5_000) {
        regenTried = regenTargets.length;
        // 予約は 1 件ずつ順に（ledger の競合と「予約したのに送らない」を避ける）→ 送信は並行。deleting / not-found は案ごと止める
        const ready: { t: string; box: (typeof regenTargets)[number]['box']; kind: Image2HtmlCropKind; hi: boolean; idx: number; ref: Uint8Array }[] = [];
        let fatal: Stop | null = null;
        for (const [idx, { t, box, kind, hi }] of regenTargets.entries()) {
          try {
            const ref = await crop(design, box, REGEN_REFERENCE);
            // 予約の前に時間を見る（予約して送らずに終えない）
            if (Math.min(IMAGE2HTML_REGEN_TIMEOUT_MS, remaining() - IMAGE2HTML_REGEN_RESERVE_MS) < 5_000) throw new Stop('ai-timeout', null, `regen-${idx}-budget`);
            await reserve(2 + idx, `regen-${idx}`);
            ready.push({ t, box, kind, hi, idx, ref });
          } catch (e) {
            deps.logger?.warn('present image2html regen skipped', { provider: 'image2html', index: input.index, step: `regen-${idx}`, code: e instanceof Stop ? e.code : 'unexpected', stepCode: e instanceof Stop ? e.step : '' });
            if (e instanceof Stop && (e.code === 'deleting' || e.code === 'not-found')) {
              fatal = e;
              break;
            }
          }
        }
        await Promise.all(ready.map(async ({ t, box, kind, hi, idx, ref }) => {
          try {
            const cap = Math.min(IMAGE2HTML_REGEN_TIMEOUT_MS, remaining() - IMAGE2HTML_REGEN_RESERVE_MS);
            const r = await send(IMAGE2HTML_REGEN_MODEL, {
              contents: [{ role: 'user', parts: [{ text: regenPromptOf(kind) }, { inlineData: { mimeType: 'image/webp', data: b64(ref) } }] }],
              // 選んだ中で面積がいちばん大きい 1 枚（hi）だけ 2K、ほかは 1K
              generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: nearestAspect(box.width, box.height), imageSize: hi ? '2K' : '1K' } },
            }, `regen-${idx}`, Math.max(1_000, cap));
            const part = (r.j.candidates?.[0]?.content?.parts ?? []).find((p) => typeof p.inlineData?.data === 'string' && p.inlineData.data.length > 0);
            const raw = part ? new Uint8Array(Buffer.from(part.inlineData?.data as string, 'base64')) : null;
            // イラストは純緑の背景を透明に（失敗したら作り直しは使わず、切り出しのまま＝不透明）
            let out: Uint8Array | null = raw;
            if (raw && kind === 'illust' && sniffImageMime(raw)) {
              try {
                out = await (deps.chromaKey ?? sharpChromaKey)(raw);
              } catch {
                throw new Stop('stitch-failed', null, `regen-${idx}-cutout`);
              }
            }
            const rd = out ? dims(out) : null;
            if (!out || !sniffImageMime(out) || !rd || rd.w <= 0 || rd.h <= 0) throw new Stop('stitch-failed', null, `regen-${idx}-no-image`);
            regen.set(t, { bytes: out, box: { left: 0, top: 0, width: rd.w, height: rd.h } });
          } catch (e) {
            // 失敗は切り出しのまま。コードと番号だけ警告（本文・URL は出さない）
            deps.logger?.warn('present image2html regen skipped', { provider: 'image2html', index: input.index, step: `regen-${idx}`, code: e instanceof Stop ? e.code : 'unexpected', stepCode: e instanceof Stop ? e.step : '' });
          }
        }));
        if (fatal) throw fatal;
      }
      const level = async (lv: number): Promise<Map<string, Uint8Array | null>> => {
        const out = new Map<string, Uint8Array | null>();
        for (const t of tags) {
          if (remaining() <= 1_000) throw new Stop('ai-timeout', null, 'crop-budget');
          const box = boxOf(t);
          const rg = regen.get(t);
          let bytes: Uint8Array | null = null;
          if (rg) {
            try {
              bytes = await crop(rg.bytes, rg.box, IMAGE2HTML_CROP_LEVELS[lv]);
            } catch {
              bytes = null;
            }
          }
          // 背景の切り出しは作り直し（文字消し）に成功したものだけ使う。失敗・対象外は枠へ（文字の二重を避ける。I2H-2.3.0）
          if (!bytes && !isBackgroundImg(t, box, size.w)) {
            try {
              bytes = box ? await crop(design, box, IMAGE2HTML_CROP_LEVELS[lv]) : null;
            } catch {
              bytes = null;
            }
          }
          out.set(t, bytes);
        }
        return out;
      };
      // 作り直せなかった背景の代わりに敷く「元の画像」の印（I2H-2.3.0）。今のサイトの写真（横長・面積の大きい順）→ お客様の写真。無ければ空＝灰色の枠
      const bgFallbackMarks: string[] = [
        ...[...siteImages].filter((p) => p.role === 'photo').sort((a, b) => Number(b.w >= b.h) - Number(a.w >= a.h) || b.w * b.h - a.w * a.h || a.id - b.id).map((p) => `s${p.id}`),
        ...photos.filter((p) => p.kind === 'photo').map((p) => String(p.slot)),
      ];
      const apply = (m: Map<string, Uint8Array | null>, allowed: number): string => {
        let used = 0;
        let bgReuse = 0;
        const taken = new Set<string>([...safe.matchAll(IMG_TAG_RE)].map((m) => attrOf(m[0], PRESENT_I2H_ATTRS.photo)).filter((v): v is string => v !== null));
        return safe.replace(IMG_TAG_RE, (t) => {
          if (attrOf(t, 'data-crop') === null) return t;
          const bytes = cropSet.has(t) ? (m.get(t) ?? null) : null;
          const base = dropAttrs(t, 'data-crop', 'data-crop-kind', 'src', 'srcset', 'sizes');
          if (bytes && used < allowed) {
            used++;
            return base.replace(/^<img\b/i, `<img ${PRESENT_I2H_ATTRS.crop}="1" src="data:image/webp;base64,${b64(bytes)}"`);
          }
          cropFailed++;
          // 背景は文字入りの切り出しを使わず、元の画像（印 data-i2h-photo。お客様の写真・今のサイトの画像と同じ経路で afterHtml が検査する）を敷く。重なる背景は順に別の画像
          if (bgFallbackMarks.length && isBackgroundImg(t, boxOf(t), size.w)) {
            // 使われていない画像を先に（モデルが書いた印・先の背景で使った画像は後回し）。全部使われていれば使い回す
            const mark = bgFallbackMarks.find((k) => !taken.has(k)) ?? bgFallbackMarks[bgReuse++ % bgFallbackMarks.length];
            taken.add(mark);
            return base.replace(/^<img\b/i, `<img ${PRESENT_I2H_ATTRS.photo}="${mark}"`);
          }
          const w = attrOf(t, 'width');
          const h = attrOf(t, 'height');
          return base.replace(/^<img\b/i, `<img src="https://placehold.co/${/^\d{1,4}$/.test(w ?? '') ? w : 1200}x${/^\d{1,4}$/.test(h ?? '') ? h : 800}"`);
        });
      };
      let html = safe;
      if (tags.length) {
        let lastMap: Map<string, Uint8Array | null> = new Map();
        let fit: string | null = null;
        for (let lv = 0; lv < IMAGE2HTML_CROP_LEVELS.length && fit === null; lv++) {
          if (remaining() <= 1_000) throw new Stop('ai-timeout', null, 'crop-budget');
          lastMap = await level(lv);
          cropFailed = 0;
          const cand = apply(lastMap, tags.length);
          if (Buffer.byteLength(cand, 'utf8') <= htmlBudget) fit = cand;
        }
        if (fit === null) {
          // 最小の段でも入らない: 先頭から入る数だけ残し、残りは枠へ
          let n = tags.length;
          let cand = apply(lastMap, n);
          while (n > 0 && Buffer.byteLength(cand, 'utf8') > htmlBudget) cand = apply(lastMap, --n);
          cropFailed = 0;
          fit = apply(lastMap, n);
        }
        html = fit;
      }
      if (Buffer.byteLength(html, 'utf8') > PRESENT_SIZE_LIMITS.variantHtmlBytes) throw new Stop('stitch-failed', null, 'html-too-large');

      // 描画: script を外し、お客様の写真を実画像に、残りの外部画像は灰色に。動きを止めて撮る
      if (remaining() <= 1_000) throw new Stop('ai-timeout', null, 'render-budget');
      const classes = classTokens(html);
      if (!classes) throw new Stop('stitch-failed', null, 'class-overflow');
      let css: string;
      try {
        css = await (deps.compileCss ?? compileTailwindCss)(classes, tailwindConfig);
      } catch {
        throw new Stop('stitch-failed', null, 'tailwind-compile');
      }
      // お客様の写真は slot、今のサイトの画像は "s{ID}"（afterHtml が data-pimg に直す印と同じ値）
      const bySlot = new Map<string, string>([...photos.map((p) => [String(p.slot), `data:${p.mime};base64,${b64(p.bytes)}`] as [string, string]), ...siteImages.map((p) => [`s${p.id}`, `data:${p.mime};base64,${b64(p.bytes)}`] as [string, string])]);
      const withPhotos = html.replace(IMG_TAG_RE, (t) => {
        const slot = attrOf(t, PRESENT_I2H_ATTRS.photo);
        const src = slot !== null ? bySlot.get(slot) : undefined;
        return src ? dropAttrs(t, 'src', 'srcset', 'sizes').replace(/^<img\b/i, `<img src="${src}"`) : t;
      });
      const noScript = withPhotos.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
      // 灰色化は「src が data:image でない img」だけ（inlineSlotImagesForRender は全 img を灰色にするので、実画像の img は退避して戻す）
      const keep: string[] = [];
      const guarded = noScript.replace(IMG_TAG_RE, (t) => (/\ssrc\s*=\s*["']data:image\//i.test(t) ? `\u0000K${keep.push(t) - 1}\u0000` : t));
      const gray = inlineSlotImagesForRender(guarded).replace(/\u0000K(\d+)\u0000/g, (_m, i: string) => keep[Number(i)]);
      const withFreeze = injectRenderHead(gray, css).replace(/<\/body\s*>(?![\s\S]*<\/body)/i, `${IMAGE2HTML_RENDER_FREEZE}</body>`);
      const renderHtml = withFreeze.includes(IMAGE2HTML_RENDER_FREEZE) ? withFreeze : withFreeze + IMAGE2HTML_RENDER_FREEZE;
      const mobile = (input.deviceType ?? stitchDeviceType(input.brief.device)) === 'MOBILE';
      let shot: { mime: PresentImageMime; bytes: Uint8Array };
      try {
        const out = await deps.renderer.render(renderHtml, { width: mobile ? 390 : 1280, deviceScaleFactor: mobile ? 2 : 1, maxHeight: RENDER_MAX_HEIGHT_PX, timeoutMs: remaining() });
        shot = { mime: out.mime, bytes: out.bytes };
      } catch (e) {
        throw new Stop(e instanceof RenderError && e.code === 'render-timeout' ? 'ai-timeout' : 'stitch-failed', null, e instanceof RenderError ? e.code : 'render-failed');
      }
      if (sniffImageMime(shot.bytes) !== shot.mime) throw new Stop('stitch-failed', null, 'no-screenshot');
      if (shot.bytes.length > PRESENT_SIZE_LIMITS.imageBytes && deps.resizeImage) {
        if (remaining() < STITCH_RESIZE_MIN_REMAINING_MS) throw new Stop('ai-timeout', null, 'resize-budget');
        let rr: { bytes: Uint8Array; mime: PresentImageMime } | null = null;
        try {
          rr = await deps.resizeImage(shot.bytes, shot.mime, { timeoutMs: remaining() });
        } catch {
          rr = null;
        }
        if (!rr || sniffImageMime(rr.bytes) !== rr.mime) throw new Stop('stitch-failed', null, 'screenshot-resize');
        shot = { mime: rr.mime, bytes: rr.bytes };
      }
      if (shot.bytes.length > PRESENT_SIZE_LIMITS.imageBytes) throw new Stop('stitch-failed', null, 'screenshot-oversize');

      const screen: StitchScreen = { html, screenshot: shot, visibleText: image2htmlVisibleText(html), tailwindConfig };
      const durationMs = now() - started;
      deps.logger?.info('present stitch ok', {
        provider: 'image2html', promptVersion: IMAGE2HTML_PROMPT_VERSION, index: input.index, units, durationMs, htmlBytes: Buffer.byteLength(html, 'utf8'), screenshot: shot.mime,
        crops: allTags.length - cropFailed, cropsFallback: cropFailed, regenTried, regenOk: regen.size, clientPhotos: photos.length, siteImages: siteImages.length, estimatedJpy: jpy,
      });
      return { ok: true, screen, units, durationMs };
    } catch (e) {
      const s = e instanceof Stop ? e : new Stop('stitch-failed', null, 'unexpected');
      const durationMs = now() - started;
      deps.logger?.warn('present stitch failed', { provider: 'image2html', index: input.index, code: s.code, step: s.step, httpStatus: s.httpStatus, units, sent, durationMs });
      return { ok: false, code: s.code, sent, httpStatus: s.httpStatus, units, durationMs };
    }
  }

  return { generate, worstJpyPerCall: () => Math.max(image2htmlWorstJpyPerCall(0, deps.costParams), image2htmlWorstJpyPerCall(1, deps.costParams), image2htmlWorstJpyPerCall(2, deps.costParams)), sendsPhotoImages: true };
}
