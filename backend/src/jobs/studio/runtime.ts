// U3e part 2: studio runtime. NOTHING external is wired by default: every generator is a PORT (the model calls are Gemini / OpenAI; no key, no SDK, no network here).
// Unwired => start answers 503 FEATURE_OFF before any counter / lock is written, and a step that finds a port missing fails the run cleanly (lock released).
import type { JobQueue } from '../ai/runtime.ts';
import type { ObjectStore } from '../../api/cms/services.ts';
import type { RenderClient, StudioImageClient } from '../render/client.ts';
import type { StudioVariant } from './model.ts';

export interface StudioBriefInput { orgId: string; projectId: string; pageKey: string; requestId: string }
export interface StudioBriefOutput {
  /** admin-only text, stored on STUDIO#PC#{k}#BRIEF (<= 12 000 chars: the caller truncates) */
  brief: Record<string, unknown>;
  siteText: string;
  siteStatus: 'read' | 'partial' | 'none' | 'failed';
  /** raw images of the current site (any format; the image function re-encodes and rejects what it will not take) */
  images: { id: number; role: 'logo' | 'photo' | 'illustration'; bytes: Uint8Array }[];
}
export interface StudioGenerateInput { orgId: string; projectId: string; pageKey: string; variant: StudioVariant; attempt: number; brief: Record<string, unknown>; siteText: string; images: { sha: string; role: string }[] }
export interface StudioGenerateOutput {
  /** whole page. data-pimg / data-pbg hold a hex64 (an image of the brief), a numeric id of `images` below, or are empty */
  html: string;
  images: { id: number; role: 'logo' | 'photo' | 'illustration'; bytes: Uint8Array }[];
  costJpy?: number;
}
/** Model calls (brief writer + image2html style generator). Receives already-redacted input only; must not log it. Unwired in this unit (AI calls need the user's go: cost + external send). */
export interface StudioGenerator {
  brief(i: StudioBriefInput): Promise<StudioBriefOutput>;
  generate(i: StudioGenerateInput): Promise<StudioGenerateOutput>;
  /** the "違和感" check of the saved page (a model call). notes => the page cannot be submitted until acknowledged (submit step). */
  check(i: { html: string; variant: StudioVariant }): Promise<{ status: 'ok' | 'notes'; codes: string[] }>;
}
export type StudioMode = 'off' | 'internal' | 'on';

export interface StudioRuntime {
  mode: StudioMode;
  generator?: StudioGenerator;
  /** Step Functions StartExecution of the studio flow (execution name = runId). */
  flow?: JobQueue;
  objects?: (orgId: string) => ObjectStore;
  images?: StudioImageClient;
  /** call the render function (screenshots for the check): wired only when RENDER_FUNCTION_NAME is set */
  render?: RenderClient;
}
let current: StudioRuntime = { mode: 'off' };
export const studioRuntime = (): StudioRuntime => current;
export const configureStudioRuntime = (r: Partial<StudioRuntime>): void => { current = { ...current, ...r }; };
export const resetStudioRuntime = (): void => { current = { mode: 'off' }; };
export const parseStudioMode = (raw: unknown): StudioMode => { const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''; return v === 'internal' || v === 'on' ? v : 'off'; };
