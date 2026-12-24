// U3e render Lambda core (pure of AWS): one function, two ops (render, image.resize). NO data permissions: bytes in, bytes out (base64 in the invoke payload; the sync invoke limit is 6 MB,
// so inputs are capped at 4.4 MB and results at 4.4 MB: a larger result is a fixed failure code, never a truncated image). Callers: the present / studio flows (part 2). image.cms moved to the separate sharp-only image function (imageFn.ts, D1).
import { ImageRejected } from '../../api/cms/services.ts';
import type { ImageProcessor } from './images.ts';
import { renderChildEnv } from './policy.ts';
import { RenderError } from './renderer.ts';
import type { Renderer } from './renderer.ts';

export const MAX_INVOKE_BYTES = 4_400_000;
export const MAX_HTML_CHARS = 2_000_000;
export type RenderEvent =
  | { op: 'render'; html: string; width: number; deviceScaleFactor?: number; maxHeight?: number; timeoutMs?: number }
  | { op: 'image.resize'; bytes: string }
  | { op: 'selftest' };
export type RenderResult =
  | { ok: true; op: 'render'; png: string; heightPx: number }
  | { ok: true; op: 'image.resize'; bytes: string; mime: 'image/jpeg' }
  /** security L1: ONLY a count and a boolean about the env handed to the Chromium child. No names, no values. */
  | { ok: true; op: 'selftest'; childEnvCount: number; hasAwsVar: boolean }
  | { ok: false; code: string; reason?: string };
const BAD: RenderResult = { ok: false, code: 'bad-request' };
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');
const decode = (s: unknown): Uint8Array | null => (typeof s === 'string' && s.length <= Math.ceil(MAX_INVOKE_BYTES * 1.4) && /^[A-Za-z0-9+/]*={0,2}$/.test(s) ? new Uint8Array(Buffer.from(s, 'base64')) : null);

export async function handleRender(ev: unknown, deps: { renderer: () => Renderer; images: () => Pick<ImageProcessor, 'resizeScreenshot'>; env?: () => Record<string, string | undefined>; log?: (code: string, f?: Record<string, unknown>) => void }): Promise<RenderResult> {
  if (!ev || typeof ev !== 'object') return BAD;
  const e = ev as Record<string, unknown>;
  try {
    if (e.op === 'render') {
      if (typeof e.html !== 'string' || e.html.length === 0 || e.html.length > MAX_HTML_CHARS || !isInt(e.width, 200, 2560)) return BAD;
      if (e.deviceScaleFactor !== undefined && !isInt(e.deviceScaleFactor, 1, 3)) return BAD;
      if (e.maxHeight !== undefined && !isInt(e.maxHeight, 100, 6000)) return BAD;
      if (e.timeoutMs !== undefined && !isInt(e.timeoutMs, 1000, 45_000)) return BAD;
      const r = await deps.renderer().render(e.html, { width: e.width, ...(e.deviceScaleFactor ? { deviceScaleFactor: e.deviceScaleFactor as number } : {}), ...(e.maxHeight ? { maxHeight: e.maxHeight as number } : {}), ...(e.timeoutMs ? { timeoutMs: e.timeoutMs as number } : {}) });
      if (r.bytes.length > MAX_INVOKE_BYTES) return { ok: false, code: 'render-too-large' };
      return { ok: true, op: 'render', png: b64(r.bytes), heightPx: r.heightPx };
    }
    if (e.op === 'selftest') {
      const child = renderChildEnv((deps.env ?? (() => process.env))());
      return { ok: true, op: 'selftest', childEnvCount: Object.keys(child).length, hasAwsVar: Object.keys(child).some((k) => k.startsWith('AWS_')) };
    }
    if (e.op === 'image.resize') {
      const bytes = decode(e.bytes);
      if (!bytes) return BAD;
      const r = await deps.images().resizeScreenshot(bytes);
      return r.bytes.length > MAX_INVOKE_BYTES ? { ok: false, code: 'image-too-large' } : { ok: true, op: 'image.resize', bytes: b64(r.bytes), mime: r.mime };
    }
    return BAD;
  } catch (err) {
    if (err instanceof ImageRejected) return { ok: false, code: 'rejected', reason: err.reason };
    const code = err instanceof RenderError ? err.code : 'failed';
    deps.log?.(code, { op: String(e.op) }); // fixed code only: no html, url, bytes or library text
    return { ok: false, code };
  }
}
