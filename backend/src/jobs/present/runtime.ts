// U3e part 2d: live proposal runtime. NOTHING external is wired by default: every model / site call is a PORT (Claude, Gemini image2html, the site fetcher; no key, no SDK, no network here).
// Unwired => create / submit / retry answer 503 FEATURE_OFF before any counter is written, and a worker step that finds a port missing throws FEATURE_OFF (the state machine Catch runs `fail`).
import type { JobQueue } from '../ai/runtime.ts';
import type { ObjectStore } from '../../api/cms/services.ts';
import type { RenderClient, StudioImageClient } from '../render/client.ts';

export type PresentMode = 'off' | 'mock' | 'on';
export interface PresentBriefInput { runId: string; gen: number; kind: 'renewal' | 'new'; answers: Record<string, unknown>; outline: unknown; targetHost: string | null; designPick: unknown; freeDesign: string | null }
export interface PresentBriefOutput { /** Claude brief; `device` pc|mobile|both decides whether the 3 mobile variants exist (presentWantsMobile, presentContract.ts:693) */ brief: Record<string, unknown> & { device?: string } }
export interface PresentVariantInput { runId: string; index: number; mobile: boolean; attempt: number; brief: Record<string, unknown>; beforeHtml: string | null; photos: { slot: number; kind: string; usage: string; bytes: Uint8Array; mime: string }[] }
export interface PresentVariantOutput { html: string; /** a screenshot the generator already took; absent => the step renders `html` through the RenderClient */ screenshot?: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' | 'image/webp' }; costJpy?: number }
export interface PresentSiteSnapshot { finalHost: string | null; outline: unknown; beforeHtml: string | null; beforeImages: unknown; siteStyle: unknown }
/** Model calls (Claude brief / check, Gemini image2html + after pack). Receive already-redacted input only; must not log it. Unwired in this unit: AI calls need the user's go (cost + external send). */
export interface PresentGenerator {
  brief(i: PresentBriefInput): Promise<PresentBriefOutput>;
  /** image -> HTML (image2html.ts: one function does image generation + HTML; budget 600 s, Q-303) */
  image2html(i: PresentVariantInput): Promise<PresentVariantOutput>;
  /** After pack: illustrations / afterHtml (afterHtml.ts). Output is checked with unsafeAfterHtml before it is stored. */
  after(i: { runId: string; index: number; mobile: boolean; html: string }): Promise<{ afterHtml: string }>;
  /** the Claude "違和感" check of a PC variant */
  check(i: { runId: string; index: number; html: string }): Promise<{ status: 'ok' | 'failed'; check: Record<string, unknown> }>;
}
/** Site snapshot (SSRF-safe fetch lives in the adapter; needs a new dependency or the diagnosis collector: not wired here). */
export interface PresentSiteFetcher {
  snapshot(url: string): Promise<{ ok: true; snapshot: PresentSiteSnapshot } | { ok: false; code: string }>;
  /** new-site references: the adapter returns host / ok per reference + the first usable siteStyle */
  references(urls: string[]): Promise<{ refs: { host: string; url: string; ok: boolean }[]; siteStyle: unknown }>;
}
export interface PresentRuntime {
  mode: PresentMode;
  generator?: PresentGenerator;
  site?: PresentSiteFetcher;
  /** Step Functions StartExecution of the present flow (execution name = payload.jobId = `{runId}-g{gen}-f{flowSeq}`). */
  flow?: JobQueue;
  objects?: (orgId: string) => ObjectStore;
  /** image.shrink (screenshots over 4 MiB): wired only when IMAGE_FUNCTION_NAME is set */
  images?: StudioImageClient;
  /** render the screenshot: wired only when RENDER_FUNCTION_NAME is set */
  render?: RenderClient;
}
let current: PresentRuntime = { mode: 'off' };
export const presentRuntime = (): PresentRuntime => current;
export const configurePresentRuntime = (r: Partial<PresentRuntime>): void => { current = { ...current, ...r }; };
export const resetPresentRuntime = (): void => { current = { mode: 'off' }; };
export const parsePresentMode = (raw: unknown): PresentMode => { const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''; return v === 'mock' || v === 'on' ? v : 'off'; };
