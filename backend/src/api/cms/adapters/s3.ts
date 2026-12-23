// ObjectStore over S3 (@aws-sdk/client-s3 + s3-request-presigner). The client is built with ONE org's tenant credential, so the bucket policy's t/{org}/ prefix applies.
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStore } from '../services.ts';

const missing = (e: unknown): boolean => { const n = (e as { name?: string; $metadata?: { httpStatusCode?: number } }); return n.name === 'NoSuchKey' || n.name === 'NotFound' || n.$metadata?.httpStatusCode === 404; };

export function s3ObjectStore(client: S3Client, bucket: string): ObjectStore {
  return {
    async put(key, body, contentType) { await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType })); },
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
    async presignPut(key, o) {
      const url = await getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: o.contentType, ContentLength: o.contentLength }), { expiresIn: o.expiresSec, signableHeaders: new Set(['content-type', 'content-length']) });
      return { url, headers: { 'Content-Type': o.contentType } };
    },
    async presignGet(key, expiresSec) { return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: expiresSec }); },
  };
}
