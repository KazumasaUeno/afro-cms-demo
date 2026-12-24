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
