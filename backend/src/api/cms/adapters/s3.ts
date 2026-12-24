// ObjectStore over S3 (@aws-sdk/client-s3 + s3-request-presigner). The client is built with ONE org's tenant credential, so the bucket policy's t/{org}/ prefix applies.
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStore } from '../services.ts';

const missing = (e: unknown): boolean => { const n = (e as { name?: string; $metadata?: { httpStatusCode?: number } }); return n.name === 'NoSuchKey' || n.name === 'NotFound' || n.$metadata?.httpStatusCode === 404; };

export function s3ObjectStore(client: S3Client, bucket: string): ObjectStore {
  return {
    async put(key, body, contentType, tagging) { await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, ...(tagging ? { Tagging: tagging } : {}) })); },
    async get(key) {
      try {
        const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return { body: await (r.Body as { transformToByteArray(): Promise<Uint8Array> }).transformToByteArray(), ...(r.ContentType ? { contentType: r.ContentType } : {}) };
      } catch (e) { if (missing(e)) return null; throw e; }
    },
    async head(key) {
      try { const r = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); return { size: Number(r.ContentLength ?? 0), ...(r.ContentType ? { contentType: r.ContentType } : {}) }; } catch (e) { if (missing(e)) return null; throw e; }
    },
    async delete(key) { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); },
    /** ListObjectsV2 with a prefix, paginated (1000 / page) and BOUNDED: at most `limit` keys (hard cap 5000) and 10 pages per call; a caller that needs more lists again after deleting what it got. */
    async list(prefix, limit) {
      const want = Math.max(1, Math.min(5000, Math.trunc(limit)));
      const out: string[] = [];
      let token: string | undefined;
      for (let page = 0; page < 10 && out.length < want; page++) {
        const r = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, MaxKeys: Math.min(1000, want - out.length), ...(token ? { ContinuationToken: token } : {}) }));
        for (const c of r.Contents ?? []) if (typeof c.Key === 'string' && c.Key.startsWith(prefix) && out.length < want) out.push(c.Key);
        if (!r.IsTruncated || !r.NextContinuationToken) break;
        token = r.NextContinuationToken;
      }
      return out;
    },
    async presignPut(key, o) {
      // x-amz-tagging is signed AND kept as a header (unhoistable): the browser must send it, so an untagged upload (never expired by the lifecycle rule) is rejected by S3.
      const signable = new Set(['content-type', 'content-length']);
      if (o.tagging) signable.add('x-amz-tagging');
      const url = await getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: o.contentType, ContentLength: o.contentLength, ...(o.tagging ? { Tagging: o.tagging } : {}) }), { expiresIn: o.expiresSec, signableHeaders: signable, ...(o.tagging ? { unhoistableHeaders: new Set(['x-amz-tagging']) } : {}) });
      return { url, headers: { 'Content-Type': o.contentType, ...(o.tagging ? { 'x-amz-tagging': o.tagging } : {}) } };
    },
    async presignGet(key, expiresSec, o) { return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key, ...(o?.contentDisposition ? { ResponseContentDisposition: o.contentDisposition } : {}) }), { expiresIn: expiresSec }); },
  };
}
