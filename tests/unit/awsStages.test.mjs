// AWS stage data layer: pure mappings + callable->REST + message/draft/error mapping with a fake API client (no network)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { docFrom, encodePages, decodePages, sitemapInternalFrom, aiDraftDocFrom, awsCallable } from '../../src/aws/data/stages.ts';
import { setApiClient } from '../../src/aws/auth/apiHolder.ts';
import { mapApiError } from '../../src/aws/api/errors.ts';

test('docFrom: missing doc ({}) is null; otherwise editSeq = ver (header version wins)', () => {
  assert.equal(docFrom({}, 1), null);
  assert.equal(docFrom({ a: 1, ver: 3 }, undefined).editSeq, 3);
  assert.equal(docFrom({ a: 1, ver: 3 }, 5).editSeq, 5);
});

test('sitemap pages: encode -> decode round trip (before/after/devComment/origin); plain node list reads as `after`', () => {
  const d = { nodes: [{ id: 'n1', position: { x: 0, y: 0 }, data: { label: 'TOP', path: '/', kind: 'home' } }], edges: [] };
  const pages = encodePages({ before: d, after: d, devComment: { text: 'memo' } }, 'manual', { byName: 'dev', at: '2026-12-25T00:00:00.000Z' });
  assert.ok(pages.every((p) => /^[ab]-[a-z0-9-]{1,40}$/.test(p.id)) && pages.length <= 60);
  assert.deepEqual(pages.filter((p) => p.id.startsWith('a-')).map((p) => [p.id, p.label, p.path, p.kind]), [['a-n1', 'TOP', '/', 'home']]); // what afterNodesOf / designSubmit read
  assert.equal(new Set(pages.map((p) => p.id)).size, pages.length);
  const back = decodePages(pages);
  assert.equal(back.after.nodes[0].id, 'n1');
  assert.equal(back.origin, 'manual');
  assert.equal(back.devComment.text, 'memo');
  const i = sitemapInternalFrom({ pages, editSeq: 4, savedByName: 'dev' });
  assert.equal(i.editSeq, 4);
  assert.equal(i.after.nodes.length, 1);
  const flat = decodePages([{ id: 'a-x', position: { x: 1, y: 1 }, data: { label: 'L', path: '/l', kind: 'page' } }]);
  assert.equal(flat.after.nodes.length, 1);
});

test('aiDraftDocFrom: list item -> running job with a lease; none -> null; failed keeps lastError', () => {
  assert.equal(aiDraftDocFrom({ id: 'requirements', state: 'none' }), null);
  const run = aiDraftDocFrom({ id: 'requirements', state: 'ready', running: true }, 1000);
  assert.equal(run.job.state, 'running');
  assert.ok(Date.parse(run.job.leaseUntil) > 1000);
  const idle = aiDraftDocFrom({ id: 'requirements', state: 'failed', lastError: { code: 'X' } });
  assert.equal(idle.job.state, 'idle');
  assert.equal(idle.lastError.code, 'X');
});

test('QUOTA_EXCEEDED: details.quota picks the existing text key; scope is the fallback', () => {
  const e = mapApiError(429, { error: { code: 'RATE_LIMITED', reason: 'QUOTA_EXCEEDED', details: { quota: 'user-day', scope: 'user' } } });
  assert.equal(`${e.code}:${e.message}`, 'resource-exhausted:quota-user-day');
  const f = mapApiError(429, { error: { code: 'RATE_LIMITED', reason: 'QUOTA_EXCEEDED', details: { scope: 'month' } } });
  assert.equal(f.message, 'quota-month');
});

test('awsCallable: saveSitemapEdits / saveDesignAnswers use If-Match = baseEditSeq; requestSitemapDraft sends requestId as the Idempotency key', async () => {
  const calls = [];
  setApiClient({ send: async (m, p, o) => { calls.push({ m, p, o }); return { status: 200, body: { ver: 7 }, version: 7, replayed: false }; }, get: async () => ({ body: {} }) });
  const s = await awsCallable('saveSitemapEdits', { projectId: 'p1', op: 'save', baseEditSeq: 6, before: { nodes: [], edges: [] }, after: { nodes: [], edges: [] } });
  assert.equal(s.editSeq, 7);
  assert.equal(calls[0].o.ifMatch, 6);
  assert.equal(calls[0].p, '/projects/p1/sitemap');
  const a = await awsCallable('saveDesignAnswers', { projectId: 'p1', baseEditSeq: 2, answers: { q1: 'x', q2: '  ' } });
  assert.equal(a.editSeq, 7);
  assert.deepEqual(calls[1].o.body, { answers: { q1: 'x' } });
  await awsCallable('requestSitemapDraft', { projectId: 'p1', requestId: 'rid-1', regenerate: true });
  assert.equal(calls[2].o.key, 'rid-1');
  assert.equal(calls[2].o.body.kind, 'sitemap');
  await awsCallable('transitionDesign', { projectId: 'p1', action: 'approve', revision: 1, contentHash: 'h', variant: 'a' });
  assert.equal(calls[3].p, '/projects/p1/design:approve');
  assert.deepEqual(calls[3].o.body, { revision: 1, contentHash: 'h', variant: 'a' });
});
