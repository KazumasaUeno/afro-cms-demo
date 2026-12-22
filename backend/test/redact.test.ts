import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redact, createLogger, REDACTED } from '../src/platform/redact.ts';
import { toHttpError, ApiError } from '../src/platform/errors.ts';
import { resolveRequestId, sqsRequestIdAttribute, requestIdFromSqs } from '../src/platform/requestid.ts';

test('never logs challengeAnswer / event / session / TOTP / password / tokens', () => {
  const out = JSON.stringify(redact({
    challengeAnswer: 'hunter2|123456', event: { request: { challengeAnswer: 'x' } }, session: 'AYABeH...', totp: '123456', password: 'p', mfaCode: '1',
    idToken: 'a', accessToken: 'b', refreshToken: 'c', Authorization: 'Bearer abc', prompt: 'full prompt', signedUrl: 'https://s3/x?X-Amz-Signature=abc', ok: 'visible',
  }));
  for (const leaked of ['hunter2', '123456', 'AYABeH', 'Bearer', 'full prompt', 'X-Amz-Signature=abc']) assert.ok(!out.includes(leaked), leaked);
  assert.ok(out.includes('visible'));
  assert.ok(out.includes(REDACTED));
});
test('redacts secrets embedded in free text values', () => {
  const s = redact('GET https://x/y?key=SECRET123&a=1 and https://b/?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIAABCDEFGHIJKLMNOP eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig') as string;
  for (const l of ['SECRET123', 'deadbeef', 'AKIAABCDEFGHIJKLMNOP', 'eyJhbGci']) assert.ok(!s.includes(l), l);
  assert.ok(s.includes('?key=[REDACTED]'));
});
test('nested, arrays, errors (no stack / cause), truncation', () => {
  const e = new Error('boom'); (e as { cause?: unknown }).cause = { token: 'zzz' };
  const out = JSON.stringify(redact({ list: [{ secret: 'a-secret-value' }], err: e, big: 'x'.repeat(5000) }));
  assert.ok(!out.includes('a-secret-value') && !out.includes('zzz') && !out.includes('stack'));
  assert.ok(out.includes('TRUNCATED'));
});
test('logger always carries requestId and redacts fields', () => {
  const lines: string[] = [];
  const log = createLogger((l) => lines.push(l), { requestId: 'rid-abcdefgh', fn: 'api-admin' });
  log.warn('login failed', { challengeAnswer: 'pw', count: 3 });
  const rec = JSON.parse(lines[0]!);
  assert.equal(rec.requestId, 'rid-abcdefgh'); assert.equal(rec.level, 'warn'); assert.equal(rec.count, 3); assert.equal(rec.challengeAnswer, REDACTED);
});
test('error shape: fixed message, requestId, reason; unknown errors become bare 500', () => {
  const r = toHttpError(new ApiError('FORBIDDEN', { reason: 'MFA_REQUIRED' }), 'rid-1');
  assert.deepEqual(r.body, { error: { code: 'FORBIDDEN', message: 'You do not have permission.', requestId: 'rid-1', reason: 'MFA_REQUIRED' } });
  assert.equal(r.statusCode, 403);
  const u = toHttpError(new Error('db password=abc at /var/task'), 'rid-2');
  assert.equal(u.statusCode, 500); assert.ok(!JSON.stringify(u.body).includes('password')); assert.equal(u.internal, true);
  assert.equal(toHttpError(new ApiError('VERSION_CONFLICT'), 'r').statusCode, 409);
  assert.equal(toHttpError(new ApiError('IDEMPOTENCY_KEY_REUSED'), 'r').statusCode, 422);
});
test('request id: safe incoming accepted, hostile replaced, carried through SQS', () => {
  assert.equal(resolveRequestId('abc-12345678'), 'abc-12345678');
  assert.notEqual(resolveRequestId('a\nb"injection'), 'a\nb"injection');
  assert.match(resolveRequestId(undefined), /^[0-9a-f-]{36}$/);
  const attr = sqsRequestIdAttribute('abc-12345678');
  assert.equal(requestIdFromSqs({ requestId: { stringValue: attr.requestId!.StringValue } }), 'abc-12345678');
});
import { newRequestContext } from '../src/platform/requestid.ts';
test('#15 server mints the request id; client X-Request-Id is a separate field', () => {
  const c = newRequestContext('client-abc-12345');
  assert.notEqual(c.requestId, 'client-abc-12345'); assert.equal(c.clientRequestId, 'client-abc-12345');
  assert.equal(newRequestContext('bad\nid').clientRequestId, undefined);
});
