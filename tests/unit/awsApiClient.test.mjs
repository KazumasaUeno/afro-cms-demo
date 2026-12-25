// AWS API クライアント・エラー変換・再送・ジョブの確認。実行: npm run test:unit（fetch は差し替え。通信しない）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient } from '../../src/aws/api/client.ts';
import { mapApiError, isRetryable, AwsApiError } from '../../src/aws/api/errors.ts';
import { pollJob, JobTimeoutError } from '../../src/aws/api/jobs.ts';
import { getBackendNotice, setBackendNotice, noticeForRealtime, NOTICE_TEXT } from '../../src/aws/notice.ts';

const res = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => headers[Object.keys(headers).find((h) => h.toLowerCase() === k.toLowerCase())] ?? null },
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
});
const err = (code, extra = {}) => ({ error: { code, message: 'x', requestId: 'r', ...extra } });
function harness(replies, over = {}) {
  const calls = [];
  const sleeps = [];
  let n = 0;
  const api = createApiClient({
    baseUrl: 'https://api.test', getToken: async () => 'ID', getActiveOrg: () => 'org-1', newKey: () => `key-${++n}-0000000000000`,
    fetchFn: async (url, init) => { calls.push({ url, init }); const r = replies.shift(); if (r instanceof Error) throw r; return r; },
    sleep: async (ms) => { sleeps.push(ms); }, ...over,
  });
  return { api, calls, sleeps };
}

test('headers: token, active org, idempotency key on writes only, version from the last X-Version', async () => {
  const { api, calls } = harness([res(200, { ver: 3 }), res(200, {}, { 'X-Version': '4' }), res(200, {}, { 'X-Version': '5' })]);
  await api.get('/projects/p1/sitemap');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ID');
  assert.equal(calls[0].init.headers['X-Active-Org'], 'org-1');
  assert.equal(calls[0].init.headers['Idempotency-Key'], undefined);
  assert.equal(api.versionOf('/projects/p1/sitemap'), 3);
  const w = await api.send('PUT', '/projects/p1/sitemap', { body: { a: 1 }, ifMatch: 'auto' });
  assert.equal(calls[1].init.headers['If-Match-Version'], '3');
  assert.match(calls[1].init.headers['Idempotency-Key'], /^[A-Za-z0-9_-]{16,64}$/);
  assert.equal(w.version, 4);
  await api.send('PUT', '/projects/p1/sitemap', { body: { a: 2 }, ifMatch: 'auto' }); // P0-2: uses OUR response's version at once
  assert.equal(calls[2].init.headers['If-Match-Version'], '4');
  assert.equal(calls[1].init.body, JSON.stringify({ a: 1 }));
});

test('a different key per intent, the same key when the caller passes it', async () => {
  const { api, calls } = harness([res(200, {}), res(200, {}), res(200, {})]);
  await api.send('POST', '/x'); await api.send('POST', '/x');
  assert.notEqual(calls[0].init.headers['Idempotency-Key'], calls[1].init.headers['Idempotency-Key']);
  await api.send('POST', '/x', { key: 'same-key-for-retry-000' });
  assert.equal(calls[2].init.headers['Idempotency-Key'], 'same-key-for-retry-000');
});

test('error mapping to the Firebase-style shape', () => {
  const m = (s, c, x) => mapApiError(s, err(c, x));
  assert.deepEqual([m(409, 'VERSION_CONFLICT').code, m(409, 'VERSION_CONFLICT').message], ['aborted', 'version-conflict']);
  assert.equal(m(409, 'ALREADY_EXISTS').code, 'already-exists');
  assert.equal(m(409, 'CONFLICT', { details: { reason: 'not-draft' } }).code, 'failed-precondition');
  assert.equal(m(409, 'CONFLICT', { details: { reason: 'not-draft' } }).message, 'not-draft');
  assert.equal(m(409, 'CONFLICT', { reason: 'MOVING' }).code, 'aborted');
  assert.equal(m(429, 'RATE_LIMITED', { reason: 'THROTTLED' }).code, 'resource-exhausted');
  assert.equal(m(429, 'RATE_LIMITED', { reason: 'QUOTA_EXCEEDED', details: { scope: 'project-day' } }).message, 'quota-project-day');
  assert.equal(m(429, 'RATE_LIMITED', { reason: 'QUOTA_EXCEEDED' }).message, 'quota-exceeded');
  assert.equal(m(403, 'FORBIDDEN', { reason: 'NOT_PERMITTED' }).code, 'permission-denied');
  assert.equal(m(403, 'FORBIDDEN', { reason: 'ARCHIVED' }).message, 'archived');
  const ft = m(503, 'UNAVAILABLE', { reason: 'FEATURE_OFF' });
  assert.deepEqual([ft.code, ft.message], ['failed-precondition', 'feature-disabled']);
  assert.equal(m(503, 'UNAVAILABLE', { reason: 'MIGRATION_READONLY' }).code, 'unavailable');
  assert.equal(m(403, 'FORBIDDEN', { reason: 'SOMETHING_NEW' }).code, 'permission-denied'); // unknown reason: the code's generic text
  assert.equal(m(500, 'INTERNAL').code, 'internal');
  assert.equal(mapApiError(502, 'not json').code, 'internal');
  assert.equal(mapApiError(429, err('RATE_LIMITED'), '7').retryAfter, 7);
});

test('session end: 401 / IDLE_TIMEOUT / ACCOUNT_LOCKED_ADMIN call onSessionEnd with the request (input kept)', async () => {
  const ends = [];
  const { api } = harness([res(401, err('UNAUTHENTICATED')), res(403, err('FORBIDDEN', { reason: 'IDLE_TIMEOUT' })), res(403, err('FORBIDDEN', { reason: 'ACCOUNT_LOCKED_ADMIN' })), res(403, err('FORBIDDEN', { reason: 'NOT_PERMITTED' }))],
    { onSessionEnd: (why, req) => ends.push([why, req.path, req.body]) });
  for (const b of [1, 2, 3, 4]) await assert.rejects(api.send('PUT', '/projects/p/requirements', { body: { n: b } }), AwsApiError);
  assert.deepEqual(ends, [['expired', '/projects/p/requirements', { n: 1 }], ['idle', '/projects/p/requirements', { n: 2 }], ['locked', '/projects/p/requirements', { n: 3 }]]);
});

test('MFA_REQUIRED calls onMfaRequired', async () => {
  let n = 0;
  const { api } = harness([res(403, err('FORBIDDEN', { reason: 'MFA_REQUIRED' }))], { onMfaRequired: () => { n += 1; } });
  await assert.rejects(api.get('/projects'));
  assert.equal(n, 1);
});

test('429 THROTTLED retried once with the SAME key after Retry-After; second failure is thrown', async () => {
  const { api, calls, sleeps } = harness([res(429, err('RATE_LIMITED', { reason: 'THROTTLED' }), { 'Retry-After': '3' }), res(200, { ok: true })]);
  const r = await api.send('POST', '/projects/p/messages', { body: { t: 'hi' } });
  assert.equal(r.status, 200);
  assert.deepEqual(sleeps, [3000]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.headers['Idempotency-Key'], calls[1].init.headers['Idempotency-Key']);
  const h2 = harness([res(409, err('CONFLICT', { reason: 'MOVING' }), { 'Retry-After': '2' }), res(409, err('CONFLICT', { reason: 'MOVING' }), { 'Retry-After': '2' })]);
  await assert.rejects(h2.api.send('POST', '/x'), (e) => e.code === 'aborted');
  assert.equal(h2.calls.length, 2); // only one retry
});

test('QUOTA_EXCEEDED and huge Retry-After are not retried', async () => {
  const a = harness([res(429, err('RATE_LIMITED', { reason: 'QUOTA_EXCEEDED' }), { 'Retry-After': '5' })]);
  await assert.rejects(a.api.send('POST', '/x'));
  assert.equal(a.calls.length, 1);
  const b = harness([res(429, err('RATE_LIMITED', { reason: 'THROTTLED' }), { 'Retry-After': '600' })]);
  await assert.rejects(b.api.send('POST', '/x'));
  assert.equal(b.calls.length, 1);
  assert.equal(isRetryable(mapApiError(429, err('RATE_LIMITED', { reason: 'QUOTA_EXCEEDED' }))), false);
});

test('network failure -> unavailable', async () => {
  const { api } = harness([new TypeError('Failed to fetch')]);
  await assert.rejects(api.get('/x'), (e) => e.code === 'unavailable' && e.message === 'network-request-failed');
});

test('503 reasons set the band; the next good response clears it', async () => {
  setBackendNotice(null);
  const { api } = harness([res(503, err('UNAVAILABLE', { reason: 'MIGRATION_READONLY' })), res(503, err('UNAVAILABLE', { reason: 'MAINTENANCE' })), res(200, {}), res(200, {})]);
  await assert.rejects(api.send('POST', '/x'));
  assert.equal(getBackendNotice(), 'readonly');
  await assert.rejects(api.send('POST', '/x'));
  assert.equal(getBackendNotice(), 'maintenance');
  await api.get('/x');
  assert.equal(getBackendNotice(), 'maintenance'); // a fresh read does not prove writes work again
  await api.send('POST', '/x');
  assert.equal(getBackendNotice(), null);
  assert.equal(noticeForRealtime('closed'), 'signal-lost');
  assert.equal(noticeForRealtime('denied'), 'denied');
  assert.equal(noticeForRealtime('live'), null);
  assert.match(NOTICE_TEXT.readonly, /見ることだけ/);
});

test('202 returns the JobRef; replay header is read', async () => {
  const { api } = harness([res(202, { jobId: 'j1', kind: 'ai', statusUrl: '/projects/p/jobs/j1' }, { 'Idempotent-Replayed': 'true' })]);
  const r = await api.send('POST', '/projects/p/ai-drafts:generate', { body: {} });
  assert.equal(r.job.jobId, 'j1');
  assert.equal(r.replayed, true);
});

test('pollJob follows progress to a terminal state; times out when told to', async () => {
  const st = (state, p) => res(200, { jobId: 'j1', kind: 'k', state, createdAt: '', updatedAt: '', progress: p });
  const { api } = harness([st('queued'), st('running', { done: 1, total: 2 }), st('succeeded')]);
  const seen = [];
  const out = await pollJob(api, '/projects/p/jobs/j1', { sleep: async () => {}, onProgress: (s) => seen.push(s.state) });
  assert.equal(out.state, 'succeeded');
  assert.deepEqual(seen, ['queued', 'running', 'succeeded']);
  const h = harness([st('running'), st('running'), st('running')]);
  let t = 0;
  await assert.rejects(pollJob(h.api, '/j', { sleep: async () => { t += 2000; }, now: () => t, timeoutMs: 3000 }), JobTimeoutError);
});

test('listAll follows nextCursor to the last page', async () => {
  const { api, calls } = harness([res(200, { items: [1, 2], nextCursor: 'c1' }), res(200, { items: [3] })]);
  assert.deepEqual(await api.listAll('/projects'), [1, 2, 3]);
  assert.match(calls[1].url, /cursor=c1/);
  assert.match(calls[0].url, /limit=200/);
});

test('notices: each source clears only its own; a read does not clear a fresh api notice', async () => {
  const { setBackendNotice: set, apiSucceeded, getBackendNotice: get } = await import('../../src/aws/notice.ts');
  set(null, 'api'); set(null, 'realtime');
  set('readonly', 'api', 1000);
  set('signal-lost', 'realtime');
  apiSucceeded('GET', 2000);
  assert.equal(get(), 'readonly');
  apiSucceeded('PUT', 3000);
  assert.equal(get(), 'signal-lost'); // the realtime notice stays
  set(null, 'realtime');
  assert.equal(get(), null);
});

test('409 VERSION_CONFLICT feeds details.currentVersion into the version map; emitAndWait waits for the re-read', async () => {
  const { api } = harness([res(409, err('VERSION_CONFLICT', { details: { currentVersion: 7 } }))]);
  await assert.rejects(api.send('PUT', '/r', { body: {}, ifMatch: 'auto' }), (e) => e.code === 'aborted');
  assert.equal(api.versionOf('/r'), 7);
  const { createBus } = await import('../../src/aws/data/bus.ts');
  const bus = createBus();
  let done = false;
  bus.on(() => new Promise((r) => setTimeout(() => { done = true; r(); }, 20)));
  await bus.emitAndWait('x');
  assert.equal(done, true);
});
