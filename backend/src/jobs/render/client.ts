// U3e D1: cms ImageProcessor over a synchronous invoke of the IMAGE function (IMAGE_FUNCTION_NAME; sharp only). Only keys travel (never bytes): the function reads / writes S3 with the tenant credential.
// The caller keeps its own fail-closed rules (finalize stores nothing on error).
import { InvokeCommand } from '@aws-sdk/client-lambda';
import type { LambdaClient } from '@aws-sdk/client-lambda';
import { ImageRejected } from '../../api/cms/services.ts';
import type { ImageProcessor as CmsImageProcessor } from '../../api/cms/services.ts';
import type { ImageResult } from './imageFn.ts';

export function lambdaCmsImages(client: Pick<LambdaClient, 'send'>, functionName: string): CmsImageProcessor {
  return {
    async process(req) {
      const r = await client.send(new InvokeCommand({ FunctionName: functionName, InvocationType: 'RequestResponse', Payload: Buffer.from(JSON.stringify({ op: 'image.cms', org: req.org, srcKey: req.srcKey, dstKey: req.dstKey })) }));
      if (r.FunctionError) throw new Error('image-invoke-failed');
      const out = JSON.parse(Buffer.from(r.Payload ?? []).toString()) as ImageResult;
      if (out.ok) return { width: out.width, height: out.height, size: out.size, contentHash: out.contentHash };
      if (out.code === 'rejected') throw new ImageRejected(out.reason ?? 'unreadable');
      throw new Error('image-failed');
    },
  };
}

// ---- U3e part 2: callers of the render function and of the studio / present ops of the image function. Wired only when the env names are set (infra sets RENDER_FUNCTION_NAME after isolation). ----
import type { RenderResult } from './handler.ts';
import type { ShrinkResult, StudioImageResult } from './imageFn.ts';

export interface RenderClient {
  render(html: string, o: { width: number; deviceScaleFactor?: number; maxHeight?: number; timeoutMs?: number }): Promise<{ png: Uint8Array; heightPx: number }>;
  resizeScreenshot(bytes: Uint8Array): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' }>;
}
export class RenderCallError extends Error { code: string; constructor(code: string) { super('render call failed'); this.name = 'RenderCallError'; this.code = code; } }
async function invoke<T>(client: Pick<LambdaClient, 'send'>, fn: string, payload: unknown): Promise<T> {
  const r = await client.send(new InvokeCommand({ FunctionName: fn, InvocationType: 'RequestResponse', Payload: Buffer.from(JSON.stringify(payload)) }));
  if (r.FunctionError) throw new RenderCallError('invoke-failed');
  return JSON.parse(Buffer.from(r.Payload ?? []).toString()) as T;
}
export function lambdaRenderClient(client: Pick<LambdaClient, 'send'>, functionName: string): RenderClient {
  return {
    async render(html, o) {
      const out = await invoke<RenderResult>(client, functionName, { op: 'render', html, ...o });
      if (!out.ok || out.op !== 'render') throw new RenderCallError(out.ok ? 'bad-response' : out.code);
      return { png: new Uint8Array(Buffer.from(out.png, 'base64')), heightPx: out.heightPx };
    },
    async resizeScreenshot(bytes) {
      const out = await invoke<RenderResult>(client, functionName, { op: 'image.resize', bytes: Buffer.from(bytes).toString('base64') });
      if (!out.ok || out.op !== 'image.resize') throw new RenderCallError(out.ok ? 'bad-response' : out.code);
      return { bytes: new Uint8Array(Buffer.from(out.bytes, 'base64')), mime: out.mime };
    },
  };
}
/** Studio / present image ops. Only keys travel; the image function reads / writes S3 with the tenant credential. */
export interface StudioImageClient {
  reencode(a: { org: string; pid: string; pageKey: string; srcKey: string }): Promise<Extract<StudioImageResult, { ok: true }> | null>;
  shrink(a: { org: string; runId: string; srcKey: string; dstKey: string; maxBytes: number }): Promise<Extract<ShrinkResult, { ok: true }> | null>;
}
export function lambdaStudioImages(client: Pick<LambdaClient, 'send'>, functionName: string): StudioImageClient {
  return {
    async reencode(a) {
      const out = await invoke<StudioImageResult>(client, functionName, { op: 'image.studio', ...a });
      if (out.ok) return out;
      if (out.code === 'rejected') return null; // an unacceptable image is dropped, never an error of the run
      throw new RenderCallError(out.code);
    },
    async shrink(a) {
      const out = await invoke<ShrinkResult>(client, functionName, { op: 'image.shrink', ...a });
      if (out.ok) return out;
      if (out.code === 'rejected') return null;
      throw new RenderCallError(out.code);
    },
  };
}
