/**
 * OpenAI の出口（デザイン生成 = gpt-6.3-astra の Responses API ／ 画像 = gpt-image の Images API）。
 * [FACT 2026-12-16 developers.openai.com] デザイン: POST /v1/responses（model・input・reasoning.effort・max_output_tokens）。
 * 画像: POST /v1/images/generations（model・prompt・size・quality・output_format）。応答 data[0].b64_json。
 * - 鍵は Authorization: Bearer で api.openai.com だけへ。リダイレクトは追わない。URL に鍵を載せない
 * - 画像のモデルへ送るのは、ほかの出口と同じく題材の一般名詞・配色・作風だけ（artFill.ts の artPrompt）
 */
import { GEMINI_MAX_OUTPUT_TOKENS, openaiDesignJpy, openaiDesignWorstJpyPerCall } from './cost';
import type { DesignApi } from './gemini';
import { PRESENT_ART_LIMITS, type ArtImageGenerator, type ArtImageRequest } from './artFill';

export const OPENAI_HOST = 'api.openai.com';
export const OPENAI_DESIGN_EFFORTS = ['low', 'medium', 'high'] as const;
export type OpenAiDesignEffort = (typeof OPENAI_DESIGN_EFFORTS)[number];

/** 1 回の呼び出しの timeout と 1 案の全体の予算（推論の分だけ Gemini より長く） */
export const OPENAI_REQUEST_TIMEOUT_MS = 600_000;
export const OPENAI_BUDGET_MS = 700_000;

const num0 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function openaiDesignApi(model: string, effort: OpenAiDesignEffort): DesignApi {
  const m = /^[a-z0-9.-]{3,64}$/i.test(model) ? model : '';
  return {
    provider: 'openai',
    url: `https://${OPENAI_HOST}/v1/responses`,
    headers: (apiKey) => ({ 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }),
    body: (prompt) => JSON.stringify({ model: m, input: prompt, reasoning: { effort }, max_output_tokens: GEMINI_MAX_OUTPUT_TOKENS, store: false }),
    parse(raw) {
      const j = raw as {
        status?: unknown; incomplete_details?: { reason?: unknown } | null;
        output?: { type?: unknown; content?: { type?: unknown; text?: unknown }[] }[];
        usage?: { input_tokens?: unknown; output_tokens?: unknown };
      } | null;
      const text = (j?.output ?? []).filter((o) => o?.type === 'message').flatMap((o) => o.content ?? [])
        .filter((c) => c?.type === 'output_text' && typeof c.text === 'string').map((c) => c.text as string).join('');
      const status = typeof j?.status === 'string' ? j.status : '';
      const reason = typeof j?.incomplete_details?.reason === 'string' ? j.incomplete_details.reason : status;
      return {
        text,
        ok: status === 'completed',
        finish: /^[A-Za-z_]{1,40}$/.test(reason) ? reason.toUpperCase() : 'NONE',
        // output_tokens は推論のトークンを含む
        tokens: { input: num0(j?.usage?.input_tokens), output: num0(j?.usage?.output_tokens) },
      };
    },
    jpy: openaiDesignJpy,
    worstJpy: openaiDesignWorstJpyPerCall,
    requestTimeoutMs: OPENAI_REQUEST_TIMEOUT_MS,
    budgetMs: OPENAI_BUDGET_MS,
  };
}

/** 縦横比 → gpt-image の大きさ（16 の倍数・65.5 万画素以上） */
export const OPENAI_IMAGE_SIZE: Record<ArtImageRequest['aspect'], string> = {
  '1:1': '1024x1024', '4:3': '1024x768', '16:9': '1536x864', '3:4': '768x1024',
};

/**
 * 枠の幅・高さ → gpt-image の大きさ（比率は 1:3〜3:1 に収める・約 105 万画素・16 の倍数・65.5 万画素以上）。
 * 105 万画素＝1024×1024 と同じくらいの大きさ（料金が上がりすぎないように）
 */
export function openaiSizeFor(w: number, h: number): string {
  const r = Math.min(3, Math.max(1 / 3, w / h));
  const px = 1_048_576;
  let W = Math.round(Math.sqrt(px * r) / 16) * 16;
  let H = Math.round(W / r / 16) * 16;
  while (W * H < 655_360) { W += 16; H = Math.round(W / r / 16) * 16; }
  return `${W}x${H}`;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function createOpenAiImageGenerator(deps: { apiKey: string; model: string; quality?: 'low' | 'medium' | 'high'; fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number }): ArtImageGenerator {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? Date.now;
  const model = /^[a-z0-9.-]{3,64}$/i.test(deps.model) ? deps.model : '';
  return {
    async generate(req) {
      const t0 = now();
      const dur = () => Math.max(0, now() - t0);
      if (!deps.apiKey || !model) return { ok: false, code: 'image-failed', sent: false, httpStatus: null, durationMs: 0 };
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), deps.timeoutMs ?? PRESENT_ART_LIMITS.timeoutMs);
      try {
        const res = await fetchImpl(`https://${OPENAI_HOST}/v1/images/generations`, {
          method: 'POST',
          redirect: 'manual',
          signal: ac.signal,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${deps.apiKey}` },
          body: JSON.stringify({ model, prompt: req.prompt, n: 1, size: req.size ? openaiSizeFor(req.size.w, req.size.h) : OPENAI_IMAGE_SIZE[req.aspect], quality: deps.quality ?? 'medium', output_format: 'webp' }),
        });
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          return { ok: false, code: 'image-failed', sent: true, httpStatus: res.status, durationMs: dur() };
        }
        const j = (await res.json()) as { data?: { b64_json?: unknown }[] };
        const data = j.data?.[0]?.b64_json;
        if (typeof data !== 'string' || !data) return { ok: false, code: 'image-empty', sent: true, httpStatus: res.status, durationMs: dur() };
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length === 0 || bytes.length > PRESENT_ART_LIMITS.maxImageBytes) return { ok: false, code: 'image-empty', sent: true, httpStatus: res.status, durationMs: dur() };
        return { ok: true, bytes, mime: 'image/webp', durationMs: dur() };
      } catch (e) {
        const timeout = (e as { name?: string })?.name === 'AbortError';
        return { ok: false, code: timeout ? 'image-timeout' : 'image-failed', sent: true, httpStatus: null, durationMs: dur() };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
