/**
 * ライブ提案のデザイン生成（Gemini 版。0.67.0。ports.ts StitchGenerator の別の出口。PRESENT_DESIGN_PROVIDER=gemini のとき index.ts が選ぶ）。
 * 背景: Stitch が 1 案 8〜15 分超かかるようになった。プロトタイプ（proto/present-gemini-spike）の実測: gemini-4-hydrogen は 1 案 73〜133 秒・¥10〜15・finishReason=STOP。
 * 1 案 = 指示文（buildStitchPrompt + 「完全な 1 ページの HTML だけ」）→ generateContent 1 回 → HTML の取り出し → 安全化（sanitizeStitchHtml）→
 *   サーバで描画（render.ts）→ PNG（4 MiB 超なら既存の sharp 縮小）。画像が取れなければ stitch と同じく失敗（no-screenshot。UI・PDF は画像だけを見せる §15）
 * - **generateContent を送る前に必ず hooks.reserveUnit**（1 単位。円は task.ts が pricing.stitchJpyPerCall で予約＝index.ts が Gemini の最悪値を渡す）。ok でなければ送らずそのコードで終える
 * - 再試行しない（二重課金を避ける）。timeout は min(300 秒, 残り時間)。4xx・5xx も 1 回で失敗
 * - キー（x-goog-api-key）は https://generativelanguage.googleapis.com だけへ送る。リダイレクトは追わない。URL にキーを載せない
 * - ログ・結果は固定コード・HTTP 状態・トークン数・所要時間だけ。プロンプト・HTML・応答本文・キー・err.message を出さない
 * - 実費はログ（usageMetadata のトークン数と円の見積り）にだけ残す。精算額は task.ts が予約額（最悪値）で行う（hooks に精算の口が無い。台帳の変更は範囲外）
 */
import type { AiLogger } from '../ai/log';
import { PRESENT_SIZE_LIMITS, sniffImageMime, type PresentImageMime } from '../ai/shared/presentContract';
import { classTokens, compileTailwindCss, parseTailwindConfig, type CompileCss } from './afterHtml';
import { GEMINI_MAX_INPUT_TOKENS, GEMINI_MAX_OUTPUT_TOKENS, geminiJpy, geminiWorstJpyPerCall, type PresentCostParams } from './cost';
import type { ReserveResult, StitchGenerator, StitchInput, StitchResult, StitchScreen } from './ports';
import { buildStitchPrompt, hasPresentAngles } from './prompts';
import type { PresentAngleTypeface } from '../ai/shared/presentContract';
import { geminiAngleCss } from './angleCss';

export { geminiAngleCss };
import { RenderError, RENDER_MAX_HEIGHT_PX, type PresentRenderer } from './render';
import { readCapped, stitchDeviceType, STITCH_HTML_DOWNLOAD_MAX_BYTES, STITCH_RESIZE_MIN_REMAINING_MS } from './stitch';
import { sanitizeStitchHtml, visibleTextOf } from './stitchHtml';

export const GEMINI_HOST = 'generativelanguage.googleapis.com';
export const GEMINI_MODEL = 'gemini-4-hydrogen';
export const GEMINI_URL = `https://${GEMINI_HOST}/v1beta/models/${GEMINI_MODEL}:generateContent`;
/** 1 回の Gemini 呼び出しの timeout の上限（実測 73〜133 秒 + 余裕） */
export const GEMINI_REQUEST_TIMEOUT_MS = 300_000;
/** 1 案の全体の予算（Gemini ≤300 + 描画 ≤45 + 縮小） */
export const GEMINI_BUDGET_MS = 400_000;
/** 応答の JSON の上限（HTML 2 MiB + 思考の分） */
export const GEMINI_RESPONSE_MAX_BYTES = 4 * 1024 * 1024;

const INSTRUCTION =
  'あなたはWebデザイナーです。次の依頼に従い、完全に自己完結した1ページのHTML（<!DOCTYPE html>から</html>まで）を日本語で作ってください。' +
  'スタイルはTailwindのクラス（<script>のtailwind.configでの色・フォントの拡張も可）とインラインSVG・CSSだけで表現してください。JavaScriptは実行されません。' +
  '外部の動画・外部のCSSや画像ファイルは読み込めません。ただし写真が入る場所（ヒーロー・商品・店内・スタッフ・メニューなどの写真）は、必ず<img>で作り、' +
  'srcは必ず https://placehold.co/幅x高さ（例: https://placehold.co/1200x600）、altに写真の内容、width・height属性、class（object-cover等）を付けてください。' +
  '背景として写真を敷く場所は、style属性のbackground-image:url(https://placehold.co/幅x高さ)で表してください。この画像は後で実際の写真に差し替えられます（色面やグラデーションだけで済ませず、写真の枠を1ページに複数入れてください）。' +
  'ロゴ・アイコン・装飾はインラインSVGやCSSで作り、<img>は写真の場所だけに使ってください。' +
  '日本語の書体はGoogle FontsのNoto Sans JP（または Noto Serif JP）を<link>で読み込んでください。他の外部リソースは使わないでください。説明文やコードフェンスは出さず、HTMLだけを返してください。\n\n';

/** 方式B の指示（書体は Noto Sans JP / Noto Serif JP / Zen Maru Gothic の 3 つから。ほかは INSTRUCTION と同じ） */
const INSTRUCTION_ANGLES = INSTRUCTION.replace(
  '日本語の書体はGoogle FontsのNoto Sans JP（または Noto Serif JP）を<link>で読み込んでください。',
  '日本語の書体は依頼の Typeface の行に従い、Google FontsのNoto Sans JP・Noto Serif JP・Zen Maru Gothicから選んで<link>で読み込み、tailwind.configのfontFamilyに登録してbodyと見出しに付けてください。',
);

/** 指示文（INSTRUCTION）の版。0.68.3: 1.1.0（写真の枠を <img src=placehold.co> で出させる）。戻し方: 0.68.2 の文（外部画像を禁止）= デプロイを 5173bdf へ */
export const GEMINI_INSTRUCTION_VERSION = '1.1.0';

/** 描画（スクリーンショット）だけで使う灰色の 1 枚（SVG。外部通信なし）。保存する HTML の src は placehold.co のまま（afterHtml が <img> を画像の枠にする） */
export const GEMINI_RENDER_GRAY_SRC = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#e5e7eb"/></svg>').toString('base64');

/**
 * 描画用だけ: <img> の src を灰色の SVG に、srcset を消し、style 属性の url(外部) も灰色に置き換える（render.ts は外部画像を遮断するので、
 * そのままだと壊れた画像のアイコンがスクリーンショットに入る）。保存する html には使わない
 */
export function inlineSlotImagesForRender(html: string): string {
  const imgs = html.replace(/<img\b[^>]*>/gi, (tag) => {
    let t = tag.replace(/\s(?:srcset|sizes|src)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi, '');
    t = t.replace(/^<img\b/i, `<img src="${GEMINI_RENDER_GRAY_SRC}"`);
    return t;
  }).replace(/<source\b[^>]*>/gi, (tag) => tag.replace(/\s(?:srcset|src)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi, '')); // レビュー Minor: <picture><source> の外部画像も描画用だけ外す
  return imgs.replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/gi, (_m, pre: string, val: string) =>
    pre + val.replace(/url\(\s*(?:&quot;|&#39;|["'])?\s*(?:https?:)?\/\/[^)]*\)/gi, `url(${GEMINI_RENDER_GRAY_SRC})`));
}

/** サーバが必ず入れる日本語フォント（モデルの出力に頼らない。gen2 の Linux には日本語フォントが無く豆腐になるため）。Noto Sans JP の CSS は fonts.googleapis.com（render.ts の許可ホスト） */
export const GEMINI_FONT_LINK = '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;900&display=swap">';
export const GEMINI_FONT_CSS = 'html,body{font-family:"Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif}';

/** 方式B の描画用: 3 書体を読み込み、案の書体を html,body の既定にし、日本語の改行を文節で（Chromium の word-break:auto-phrase・text-wrap） */
export const GEMINI_FONT_LINK_ANGLES = '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;900&family=Noto+Serif+JP:wght@500;700&family=Zen+Maru+Gothic:wght@500;700&display=swap">';
/** 安全化済みの HTML の <head> へ、フォントの <link> とコンパイル済み CSS を入れる（</head> の直前。無ければ <head> の直後・DOCTYPE の後。DOCTYPE の前には置かない＝quirks mode にしない） */
export function injectRenderHead(html: string, css: string, angle?: PresentAngleTypeface): string {
  const inject = angle
    ? GEMINI_FONT_LINK_ANGLES + `<style>${css.replace(/<\/style/gi, '<\\/style')}\n${geminiAngleCss(angle)}</style>`
    : GEMINI_FONT_LINK + `<style>${css.replace(/<\/style/gi, '<\\/style')}\n${GEMINI_FONT_CSS}</style>`;
  const close = /<\/head\s*>/i.exec(html);
  if (close) return html.slice(0, close.index) + inject + html.slice(close.index);
  const open = /<head(?:\s[^>]*)?>/i.exec(html);
  if (open) return html.slice(0, open.index + open[0].length) + inject + html.slice(open.index + open[0].length);
  const dt = /^\s*<!doctype[^>]*>/i.exec(html);
  const at = dt ? dt[0].length : 0;
  return html.slice(0, at) + `<head>${inject}</head>` + html.slice(at);
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;

/**
 * 呼び出す AI の違い（URL・鍵の付け方・要求・応答の読み方・単価）。それ以外（指示文・安全化・描画・縮小）は共通。
 * 既定は Gemini。OpenAI（gpt-6.3-astra）は openai.ts の openaiDesignApi
 */
export interface DesignApi {
  provider: string;
  url: string;
  headers(apiKey: string): Record<string, string>;
  body(prompt: string): string;
  /** 応答の JSON → 本文・正常終了か・終わり方（ログ用の短い英大文字）・トークン数 */
  parse(j: unknown): { text: string; ok: boolean; finish: string; tokens: { input: number; output: number } };
  jpy(tokens: { input: number; output: number }, params: PresentCostParams): number;
  worstJpy(params: PresentCostParams): number;
  requestTimeoutMs: number;
  budgetMs: number;
}

const num0 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const finishCode = (v: unknown) => (typeof v === 'string' && /^[A-Za-z_]{1,40}$/.test(v) ? v.toUpperCase() : 'NONE');

export const geminiDesignApi: DesignApi = {
  provider: 'gemini',
  url: GEMINI_URL,
  headers: (apiKey) => ({ 'content-type': 'application/json', 'x-goog-api-key': apiKey }),
  body: (prompt) => JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS } }),
  parse(raw) {
    const j = raw as { candidates?: { finishReason?: unknown; content?: { parts?: { text?: unknown; thought?: unknown }[] } }[]; usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown } } | null;
    const cand = j?.candidates?.[0];
    const text = (cand?.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text as string).join('');
    return {
      text, ok: cand?.finishReason === 'STOP', finish: finishCode(cand?.finishReason),
      tokens: { input: num0(j?.usageMetadata?.promptTokenCount), output: num0(j?.usageMetadata?.candidatesTokenCount) + num0(j?.usageMetadata?.thoughtsTokenCount) },
    };
  },
  jpy: geminiJpy,
  worstJpy: geminiWorstJpyPerCall,
  requestTimeoutMs: GEMINI_REQUEST_TIMEOUT_MS,
  budgetMs: GEMINI_BUDGET_MS,
};

export interface GeminiGeneratorDeps {
  /** 鍵（GEMINI_API_KEY か OPENAI_API_KEY）。ログ・文書・他のホストへ出さない */
  apiKey: string;
  /** 呼び出す AI（既定 Gemini） */
  api?: DesignApi;
  costParams: PresentCostParams;
  renderer: PresentRenderer;
  fetchImpl?: FetchLike;
  now?: () => number;
  logger?: AiLogger;
  /** テスト用（既定 GEMINI_BUDGET_MS / GEMINI_REQUEST_TIMEOUT_MS） */
  budgetMs?: number;
  requestTimeoutMs?: number;
  /** テスト用: Tailwind の静的 CSS（既定 afterHtml.ts の compileTailwindCss） */
  compileCss?: CompileCss;
  /** 4 MiB 超の PNG の縮小（stitch.ts と同じ。resize.ts の createImageResizer） */
  resizeImage?: (bytes: Uint8Array, mime: PresentImageMime, opts?: { timeoutMs?: number }) => Promise<{ bytes: Uint8Array; mime: PresentImageMime }>;
}

type FailCode = Extract<StitchResult, { ok: false }>['code'];

class GeminiStop {
  constructor(readonly code: FailCode, readonly httpStatus: number | null = null, readonly step: string = '') {}
}

/** モデルの出力から HTML を取る（コードフェンス・前置きを外す。<html が無ければ null） */
export function extractHtml(text: string): string | null {
  let t = text.trim();
  const fence = /```(?:html)?\s*\n([\s\S]*?)```/i.exec(t);
  if (fence) t = fence[1].trim();
  else t = t.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/, '').trim();
  const start = t.search(/<!doctype html|<html[\s>]/i);
  if (start < 0) return null;
  t = t.slice(start);
  const end = t.toLowerCase().lastIndexOf('</html>');
  if (end >= 0) t = t.slice(0, end + '</html>'.length);
  return t.length > 0 ? t : null;
}

export function createGeminiGenerator(deps: GeminiGeneratorDeps): StitchGenerator {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? Date.now;
  const api = deps.api ?? geminiDesignApi;
  const budgetMs = deps.budgetMs ?? api.budgetMs;
  const reqMs = deps.requestTimeoutMs ?? api.requestTimeoutMs;

  async function generate(input: StitchInput, hooks: { reserveUnit: (call: number) => Promise<ReserveResult> }): Promise<StitchResult> {
    const started = now();
    const deadline = started + budgetMs;
    let units = 0;
    let sent = false;
    const remaining = () => deadline - now();
    let tokens: { input: number; output: number } | null = null;

    try {
      const angle = !input.newSite && hasPresentAngles(input.brief) ? input.brief.angles[input.index]?.typeface : undefined;
      const prompt = (angle ? INSTRUCTION_ANGLES : INSTRUCTION) + buildStitchPrompt(input);
      // 最悪値の前提（geminiWorstJpyPerCall）を守る: 入力が上限を超える指示文は呼ばない（1 トークン/字の保守的な見積り）
      if (prompt.length > GEMINI_MAX_INPUT_TOKENS) throw new GeminiStop('stitch-failed', null, 'prompt-oversize');
      const device = input.deviceType ?? stitchDeviceType(input.brief.device);

      let r: ReserveResult;
      try {
        r = await hooks.reserveUnit(0);
      } catch {
        throw new GeminiStop('stitch-failed', null, 'reserve');
      }
      if (!r.ok) throw new GeminiStop(r.code, null, 'reserve');
      units = 1;
      sent = true; // 予約が通ったら外へ出たものとして数える（失敗しても戻さない）

      const ms = Math.min(remaining(), reqMs);
      if (ms <= 0) throw new GeminiStop('ai-timeout', null, 'budget');
      let res: Response;
      try {
        res = await fetchImpl(api.url, {
          method: 'POST',
          headers: api.headers(deps.apiKey),
          body: api.body(prompt),
          redirect: 'manual',
          signal: AbortSignal.timeout(ms),
        });
      } catch (e) {
        const n = (e as { name?: unknown } | null)?.name;
        if (n === 'TimeoutError' || n === 'AbortError' || remaining() <= 0) throw new GeminiStop('ai-timeout', null, 'generate');
        throw new GeminiStop('stitch-failed', null, 'generate-network');
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new GeminiStop('stitch-failed', res.status, 'generate');
      }
      let body: Uint8Array | null;
      try {
        body = await readCapped(res, GEMINI_RESPONSE_MAX_BYTES);
      } catch (e) {
        const n = (e as { name?: unknown } | null)?.name;
        throw new GeminiStop(n === 'TimeoutError' || n === 'AbortError' ? 'ai-timeout' : 'stitch-failed', res.status, 'read');
      }
      if (!body) throw new GeminiStop('stitch-failed', res.status, 'response-oversize');
      let j: unknown;
      try {
        j = JSON.parse(new TextDecoder().decode(body));
      } catch {
        throw new GeminiStop('stitch-failed', res.status, 'response-parse');
      }
      const parsed = api.parse(j);
      tokens = parsed.tokens;
      if (!parsed.ok) throw new GeminiStop('stitch-failed', null, `finish-${parsed.finish === 'NONE' ? 'none' : parsed.finish}`);
      const text = parsed.text;
      const rawHtml = extractHtml(text);
      if (!rawHtml) throw new GeminiStop('stitch-failed', null, 'no-html');
      if (Buffer.byteLength(rawHtml, 'utf8') > STITCH_HTML_DOWNLOAD_MAX_BYTES) throw new GeminiStop('stitch-failed', null, 'html-oversize');

      // 0.58.0 L1 と同じ: inline の tailwind.config は sanitize で消えるので、その前に検査済みのデータだけを取る
      let tailwindConfig = null;
      try {
        tailwindConfig = parseTailwindConfig(rawHtml);
      } catch {
        tailwindConfig = null;
      }
      const html = sanitizeStitchHtml(rawHtml);

      // 描画: **安全化済みの HTML だけ**を、JavaScript 無効で描く（render.ts）。Tailwind CDN は動かないので、ここでサーバ側にコンパイルして <style> で入れる
      // （inline の tailwind.config は sanitize の前に parseTailwindConfig で取った検査済みのデータ。0.58.0 の After と同じ経路）
      if (!html) throw new GeminiStop('stitch-failed', null, 'sanitize');
      if (remaining() <= 1_000) throw new GeminiStop('ai-timeout', null, 'render-budget');
      const classes = classTokens(html);
      if (!classes) throw new GeminiStop('stitch-failed', null, 'class-overflow');
      let css: string;
      try {
        css = await (deps.compileCss ?? compileTailwindCss)(classes, tailwindConfig);
      } catch {
        throw new GeminiStop('stitch-failed', null, 'tailwind-compile');
      }
      // 描画用には script を全部外す（sanitizeStitchHtml が戻す Tailwind CDN の script も。JS 無効でも読み込み要求を出さない）
      const renderHtml = injectRenderHead(inlineSlotImagesForRender(html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')), css, angle);
      let shot: { mime: PresentImageMime; bytes: Uint8Array };
      try {
        const out = await deps.renderer.render(renderHtml, {
          width: device === 'MOBILE' ? 390 : 1280,
          deviceScaleFactor: device === 'MOBILE' ? 2 : 1,
          maxHeight: RENDER_MAX_HEIGHT_PX,
          timeoutMs: remaining(),
        });
        shot = { mime: out.mime, bytes: out.bytes };
      } catch (e) {
        throw new GeminiStop(e instanceof RenderError && e.code === 'render-timeout' ? 'ai-timeout' : 'stitch-failed', null, e instanceof RenderError ? e.code : 'render-failed');
      }
      if (sniffImageMime(shot.bytes) !== shot.mime) throw new GeminiStop('stitch-failed', null, 'no-screenshot');
      if (shot.bytes.length > PRESENT_SIZE_LIMITS.imageBytes && deps.resizeImage) {
        if (remaining() < STITCH_RESIZE_MIN_REMAINING_MS) throw new GeminiStop('ai-timeout', null, 'resize-budget');
        let rr: { bytes: Uint8Array; mime: PresentImageMime } | null = null;
        try {
          rr = await deps.resizeImage(shot.bytes, shot.mime, { timeoutMs: remaining() });
        } catch {
          rr = null;
        }
        if (!rr || !(rr.bytes instanceof Uint8Array) || sniffImageMime(rr.bytes) !== rr.mime) throw new GeminiStop('stitch-failed', null, 'screenshot-resize');
        shot = { mime: rr.mime, bytes: rr.bytes };
      }
      if (shot.bytes.length > PRESENT_SIZE_LIMITS.imageBytes) {
        deps.logger?.warn('present stitch screenshot rejected', { provider: api.provider, step: 'screenshot-oversize', bytes: shot.bytes.length, limit: PRESENT_SIZE_LIMITS.imageBytes });
        throw new GeminiStop('stitch-failed', null, 'screenshot-oversize');
      }

      const screen: StitchScreen = { html, screenshot: shot, visibleText: visibleTextOf(html), tailwindConfig };
      const durationMs = now() - started;
      deps.logger?.info('present stitch ok', {
        provider: api.provider, promptVersion: GEMINI_INSTRUCTION_VERSION, index: input.index, units, durationMs, htmlBytes: html.length, screenshot: shot.mime,
        promptTokens: tokens.input, outputTokens: tokens.output, estimatedJpy: api.jpy(tokens, deps.costParams),
      });
      return { ok: true, screen, units, durationMs };
    } catch (e) {
      const s = e instanceof GeminiStop ? e : new GeminiStop('stitch-failed', null, 'unexpected');
      const durationMs = now() - started;
      deps.logger?.warn('present stitch failed', {
        provider: api.provider, index: input.index, code: s.code, step: s.step, httpStatus: s.httpStatus, units, sent, durationMs,
        ...(tokens ? { promptTokens: tokens.input, outputTokens: tokens.output } : {}),
      });
      return { ok: false, code: s.code, sent, httpStatus: s.httpStatus, units, durationMs };
    }
  }

  return { generate, worstJpyPerCall: () => api.worstJpy(deps.costParams) };
}
