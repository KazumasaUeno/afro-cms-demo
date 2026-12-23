// U3e: cms ImageProcessor over a synchronous invoke of the render Lambda (RENDER_FUNCTION_NAME). The caller keeps its own fail-closed rules (finalize stores nothing on error).
import { InvokeCommand } from '@aws-sdk/client-lambda';
import type { LambdaClient } from '@aws-sdk/client-lambda';
import { ImageRejected } from '../../api/cms/services.ts';
import type { ImageProcessor as CmsImageProcessor } from '../../api/cms/services.ts';
import { MAX_INVOKE_BYTES } from './handler.ts';
import type { RenderResult } from './handler.ts';

export function lambdaCmsImages(client: Pick<LambdaClient, 'send'>, functionName: string): CmsImageProcessor {
  return {
    async process(bytes) {
      if (bytes.length > MAX_INVOKE_BYTES) throw new ImageRejected('too-large'); // would exceed the 6 MB invoke payload once base64-encoded
      const r = await client.send(new InvokeCommand({ FunctionName: functionName, InvocationType: 'RequestResponse', Payload: Buffer.from(JSON.stringify({ op: 'image.cms', bytes: Buffer.from(bytes).toString('base64') })) }));
      if (r.FunctionError) throw new Error('render-invoke-failed');
      const out = JSON.parse(Buffer.from(r.Payload ?? []).toString()) as RenderResult;
      if (out.ok && out.op === 'image.cms') return { bytes: new Uint8Array(Buffer.from(out.bytes, 'base64')), width: out.width, height: out.height };
      if (!out.ok && out.code === 'rejected') throw new ImageRejected(out.reason ?? 'unreadable');
      throw new Error('render-failed');
    },
  };
}
