// S3 object tags for lifecycle expiry (tag key cms-kind). Presign is offline (no network): the signature is inspected, never sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { S3Client } from '@aws-sdk/client-s3';
import { s3ObjectStore } from '../src/api/cms/adapters/s3.ts';
import { CMS_TAG, OBJ } from '../src/api/cms/objects.ts';

const client = () => new S3Client({ region: 'ap-northeast-1', credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' } });
const sent = (c: S3Client): any[] => { const out: any[] = []; (c as any).send = async (cmd: any) => { out.push(cmd.input); return {}; }; return out; };

test('presignPut with tagging: x-amz-tagging is signed, NOT hoisted into the URL, and returned as a required header', async () => {
  const s = s3ObjectStore(client(), 'b');
  const r = await s.presignPut(OBJ.staging('org-a', 'p1', 'u1', 'up1'), { contentType: 'image/png', contentLength: 8, expiresSec: 300, tagging: CMS_TAG.upload });
  const u = new URL(r.url);
  assert.match(u.searchParams.get('X-Amz-SignedHeaders') ?? '', /x-amz-tagging/);
  assert.equal(u.searchParams.has('x-amz-tagging'), false);
  assert.equal(r.headers['x-amz-tagging'], 'cms-kind=upload');
  assert.equal(r.headers['Content-Type'], 'image/png');
});
test('presignPut without tagging: unchanged (no x-amz-tagging)', async () => {
  const r = await s3ObjectStore(client(), 'b').presignPut('t/org-a/k', { contentType: 'image/png', contentLength: 8, expiresSec: 300 });
  assert.doesNotMatch(new URL(r.url).searchParams.get('X-Amz-SignedHeaders') ?? '', /x-amz-tagging/);
  assert.equal(r.headers['x-amz-tagging'], undefined);
});
test('put: Tagging only when given (dry-run tagged, finalized asset / layout untagged)', async () => {
  const c = client(); const out = sent(c); const s = s3ObjectStore(c, 'b');
  await s.put('t/org-a/cms-dryrun/p1/j/x', new Uint8Array(1), 'text/plain', CMS_TAG.dryrun);
  await s.put(OBJ.asset('org-a', 'p1', 'a1'), new Uint8Array(1), 'image/webp');
  assert.equal(out[0].Tagging, 'cms-kind=dryrun');
  assert.equal('Tagging' in out[1], false);
});
test('presignGet: ResponseContentDisposition is signed into the URL only when asked (refine export = attachment); plain GET unchanged (SEC-M1)', async () => {
  const s = s3ObjectStore(client(), 'b');
  const a = new URL(await s.presignGet('t/org-a/k', 120, { contentDisposition: 'attachment; filename="design-refine-k1.html"' }));
  assert.equal(a.searchParams.get('response-content-disposition'), 'attachment; filename="design-refine-k1.html"');
  assert.equal(new URL(await s.presignGet('t/org-a/k', 120)).searchParams.has('response-content-disposition'), false);
});
