/**
 * ライブ提案のデザイン生成（image2html。0.69.0。PRESENT_DESIGN_PROVIDER=image2html のとき index.ts が選ぶ。gemini.ts と同じ出口の形）。
 * 1 案 = ① gemini-3-pro-image（9:16・2K・お客様の要望が先頭・お客様の写真を添付）→ デザイン画像 → ② gemini-4-hydrogen（thinkingLevel low・48,000）が画像＋写真を見て 1 ページの HTML
 *   → ③ AI の写真 `<img data-crop>` をデザイン画像から sharp で切り出して data:image/webp で埋める → 安全化（sanitizeStitchHtml）→ サーバ描画（render.ts。動きは止めて描く）→ PNG
 * - **外部呼び出し（①②）の直前に必ず hooks.reserveUnit(0 | 1)**。ok でなければ送らずそのコードで終える（task.ts が call 番号で最悪額を変える: cost.ts image2htmlWorstJpyPerCall）
 * - 再試行しない・キー（x-goog-api-key）は generativelanguage だけ・ログは固定コード/HTTP/トークン数/所要だけ（プロンプト・HTML・画像・err.message を出さない）
 * - 送る画像: デザイン画像（自分が作ったもの）と input.photoImages（お客様が setPresentPhoto で上げた写真だけ。Before の画像は送らない）
 * - JS は実行しない（動きは CSS だけ。afterHtml / render とも script を消す）。描画では animation・transition を止める（途中の透明を撮らない）
 * - 写真: お客様の写真 `<img data-i2h-photo="slot">`（afterHtml が data-pimg に直す）・AI の写真は data-i2h-crop 付きの data:image（afterHtml が src を残す）。
 *   html が htmlBudgetBytes（300 KB から afterHtml の CSS 等の余白を引いた値）に入るまで、切り出しの幅・品質を段階的に下げ、それでも入らない分は placehold.co の枠（gemini.ts と同じ）へ戻す
 */
import type { AiLogger } from '../ai/log';
import { PRESENT_I2H_ATTRS, PRESENT_SIZE_LIMITS, sniffImageMime, type PresentImageMime } from '../ai/shared/presentContract';
import { classTokens, compileTailwindCss, parseTailwindConfig, type CompileCss } from './afterHtml';
import { GEMINI_IMAGE_MAX_INPUT_TOKENS, GEMINI_IMAGE_MAX_OUTPUT_TOKENS, GEMINI_MAX_INPUT_TOKENS, GEMINI_MAX_OUTPUT_TOKENS, geminiImageJpy, geminiJpy, image2htmlWorstJpyPerCall, type PresentCostParams } from './cost';
import { GEMINI_HOST, extractHtml, injectRenderHead, inlineSlotImagesForRender } from './gemini';
import type { ReserveResult, StitchGenerator, StitchInput, StitchResult, StitchScreen } from './ports';
import { buildImage2HtmlHtmlPrompt, buildImage2HtmlImagePrompt, IMAGE2HTML_PROMPT_VERSION } from './image2htmlPrompts';
import { RenderError, RENDER_MAX_HEIGHT_PX, type PresentRenderer } from './render';
import { readCapped, stitchDeviceType, STITCH_HTML_DOWNLOAD_MAX_BYTES, STITCH_RESIZE_MIN_REMAINING_MS } from './stitch';
import { sanitizeStitchHtml, visibleTextOf } from './stitchHtml';

export const IMAGE2HTML_IMAGE_MODEL = 'gemini-3-pro-image';
export const IMAGE2HTML_HTML_MODEL = 'gemini-4-hydrogen';
const url = (m: string) => `https://${GEMINI_HOST}/v1beta/models/${m}:generateContent`;
export const IMAGE2HTML_REQUEST_TIMEOUT_MS = 240_000;
/** 1 案の全体の予算（画像 ≤240 + HTML ≤300 は上限。実測は 67 秒。描画・縮小の余白を足す） */
export const IMAGE2HTML_BUDGET_MS = 600_000;
export const IMAGE2HTML_RESPONSE_MAX_BYTES = 16 * 1024 * 1024;
/** 切り出し後・afterHtml の前の html の上限（300 KB − afterHtml の Tailwind CSS・基礎 CSS の余白 80 KB） */
/** 1 ページで切り出す写真の上限（超えた分は placehold.co の枠） */
export const IMAGE2HTML_MAX_CROPS = 24;
export const IMAGE2HTML_HTML_BUDGET_BYTES = PRESENT_SIZE_LIMITS.variantHtmlBytes - 80 * 1024;
export const IMAGE2HTML_CROP_LEVELS: readonly { width: number; quality: number }[] = [{ width: 800, quality: 70 }, { width: 640, quality: 60 }, { width: 480, quality: 50 }, { width: 360, quality: 40 }];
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
    const photos = input.photoImages ?? [];

    /** 予約 → 1 回だけ送る（再試行なし）。応答の JSON を返す */
    async function call(n: number, model: string, body: object, step: string): Promise<{ j: GJson; tokens: { input: number; output: number } }> {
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
      const ms = Math.min(remaining(), deps.requestTimeoutMs ?? IMAGE2HTML_REQUEST_TIMEOUT_MS);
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
      if (model === IMAGE2HTML_IMAGE_MODEL) {
        // 画像の出力トークンだけ画像の単価。思考・文字は文字の単価（内訳が無ければ全部を画像の単価＝多めに見積もる）
        const detail = Array.isArray(um?.candidatesTokensDetails) ? um.candidatesTokensDetails : [];
        const imageOut = detail.length ? detail.filter((d) => String(d?.modality).toUpperCase() === 'IMAGE').reduce((s, d) => s + num(d?.tokenCount), 0) : tokens.output;
        const textOut = Math.max(0, tokens.output - imageOut);
        jpy += geminiImageJpy({ input: tokens.input, output: imageOut }, deps.costParams) + (textOut > 0 ? geminiJpy({ input: 0, output: textOut }, deps.costParams) : 0);
        // 最悪値（cost.ts）の前提を超えたら気づけるように（コードと数だけ）
        if (tokens.output > GEMINI_IMAGE_MAX_OUTPUT_TOKENS || tokens.input > GEMINI_IMAGE_MAX_INPUT_TOKENS) deps.logger?.warn('present image2html tokens over assumption', { provider: 'image2html', step, inputTokens: tokens.input, outputTokens: tokens.output });
      } else {
        jpy += geminiJpy(tokens, deps.costParams);
      }
      const fin = j?.candidates?.[0]?.finishReason;
      if (fin !== 'STOP') throw new Stop('stitch-failed', null, `${step}-finish-${typeof fin === 'string' && /^[A-Z_]{1,40}$/.test(fin) ? fin : 'none'}`);
      return { j, tokens };
    }

    try {
      // 最悪値の前提（cost.ts）を守る: 指示文が入力の上限を超えるなら予約も送信もしない（1 トークン/字の保守的な見積り。gemini.ts と同じ）
      if (buildImage2HtmlImagePrompt(input).length > (deps.promptMaxChars ?? GEMINI_IMAGE_MAX_INPUT_TOKENS) || buildImage2HtmlHtmlPrompt(input).length > (deps.promptMaxChars ?? GEMINI_MAX_INPUT_TOKENS)) throw new Stop('stitch-failed', null, 'prompt-oversize');
      const photoParts = photos.map((p) => ({ inlineData: { mimeType: p.mime, data: b64(p.bytes) } }));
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
        generationConfig: { maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS, thinkingConfig: { thinkingLevel: 'low' } },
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

      // ③ 切り出し（段階的に縮めて予算に入れる。入らない分は placehold.co の枠）
      const allTags = [...safe.matchAll(IMG_TAG_RE)].map((m) => m[0]).filter((t) => attrOf(t, 'data-crop') !== null);
      // 切り出す数の上限（超えた分は枠へ。時間と HTML の大きさを守る）
      const tags = allTags.slice(0, IMAGE2HTML_MAX_CROPS);
      const cropSet = new Set(tags);
      let cropFailed = 0;
      const level = async (lv: number): Promise<Map<string, Uint8Array | null>> => {
        const out = new Map<string, Uint8Array | null>();
        for (const t of tags) {
          if (remaining() <= 1_000) throw new Stop('ai-timeout', null, 'crop-budget');
          const box = cropBox(attrOf(t, 'data-crop') ?? '', size.w, size.h);
          try {
            out.set(t, box ? await crop(design, box, IMAGE2HTML_CROP_LEVELS[lv]) : null);
          } catch {
            out.set(t, null);
          }
        }
        return out;
      };
      const apply = (m: Map<string, Uint8Array | null>, allowed: number): string => {
        let used = 0;
        return safe.replace(IMG_TAG_RE, (t) => {
          if (attrOf(t, 'data-crop') === null) return t;
          const bytes = cropSet.has(t) ? (m.get(t) ?? null) : null;
          const base = dropAttrs(t, 'data-crop', 'src', 'srcset', 'sizes');
          if (bytes && used < allowed) {
            used++;
            return base.replace(/^<img\b/i, `<img ${PRESENT_I2H_ATTRS.crop}="1" src="data:image/webp;base64,${b64(bytes)}"`);
          }
          cropFailed++;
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
      const bySlot = new Map(photos.map((p) => [String(p.slot), `data:${p.mime};base64,${b64(p.bytes)}`]));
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

      const screen: StitchScreen = { html, screenshot: shot, visibleText: visibleTextOf(html), tailwindConfig };
      const durationMs = now() - started;
      deps.logger?.info('present stitch ok', {
        provider: 'image2html', promptVersion: IMAGE2HTML_PROMPT_VERSION, index: input.index, units, durationMs, htmlBytes: Buffer.byteLength(html, 'utf8'), screenshot: shot.mime,
        crops: allTags.length - cropFailed, cropsFallback: cropFailed, clientPhotos: photos.length, estimatedJpy: jpy,
      });
      return { ok: true, screen, units, durationMs };
    } catch (e) {
      const s = e instanceof Stop ? e : new Stop('stitch-failed', null, 'unexpected');
      const durationMs = now() - started;
      deps.logger?.warn('present stitch failed', { provider: 'image2html', index: input.index, code: s.code, step: s.step, httpStatus: s.httpStatus, units, sent, durationMs });
      return { ok: false, code: s.code, sent, httpStatus: s.httpStatus, units, durationMs };
    }
  }

  return { generate, worstJpyPerCall: () => Math.max(image2htmlWorstJpyPerCall(0, deps.costParams), image2htmlWorstJpyPerCall(1, deps.costParams)), sendsPhotoImages: true };
}
