import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { K } from '../src/api/project/common.ts';
import { configureAiRuntime, resetAiRuntime } from '../src/jobs/ai/runtime.ts';
import type { AiProvider, AiProviderRequest } from '../src/jobs/ai/runtime.ts';
import { failStep, finishStep, generateStep, startStep } from '../src/jobs/ai/steps.ts';
import type { MessageEnvelope } from '../contracts/index.ts';
import { redactText } from '../src/jobs/ai/redact.ts';

const A = 'org-a', P = 'p1';
let NOWV = Date.parse('2026-12-23T00:00:00Z');
const lines: string[] = [];
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
class Counter implements CounterStore { m = new Map<string, CounterItem>(); async get(id: string) { return this.m.get(id) ?? null; } async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; } }
const ANS = { 'q-url': 'https://example.co.jp/', 'q-purpose': '集客 (連絡は taro@example.com / 03-1234-5678)', 'q-issue': '遅い', 'q-improve': ['SEO'] };
function world(meta: Record<string, unknown> = {}) {
  const db = new FakeDb(); let n = 0;
  db.put('main', U('adm', 'admin')); db.put('main', U('dev1', 'developer', { affiliation: 'internal' })); db.put('main', U('dev2', 'developer')); db.put('main', U('cli', 'client'));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  for (const pid of [P, 'p2']) {
    db.put('main', { ...G.projMap(pid), orgId: A, state: 'active', schema_version: 1 });
    db.put('main', { ...T.project(A, pid), archived: false, ver: 1, schema_version: 1, siteName: 'S', requirements: { status: 'draft', revision: 0 }, ...meta });
    db.put('main', { ...K(A, pid, 'REQUIREMENTS'), answers: ANS, ver: 1, schema_version: 1 });
    db.put('main', { ...T.projectMember(A, pid, 'cli'), memberRole: 'client', flags: { can_view: true }, ver: 1, schema_version: 1 });
    db.put('main', { ...T.projectMember(A, pid, 'dev1'), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  }
  const deps: AppDeps = { now: () => NOWV, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: {} };
  const call = (sub: string, method: string, path: string, o: { body?: unknown; key?: string } = {}) => {
    const headers: Record<string, string> = { 'idempotency-key': o.key ?? `key-${String(++n).padStart(16, '0')}` };
    if (sub === 'cli') headers['x-active-org'] = A;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/v1' + path, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, call, deps };
}
const GOOD = JSON.stringify({ summary: 's', points: [{ id: 'a', area: 'SEO', priority: 'high', title: 't', detail: 'd', impact: 'i', evidence: ['q-seo'] }], draft: { goal: 'g', target: 't', contents: 'c', features: 'f', nonFunctional: 'n', operation: 'o', schedule: 's', openQuestions: [] } });
function fakeProvider(text = GOOD, fail = false) {
  const seen: AiProviderRequest[] = [];
  const p: AiProvider = { id: 'fake', async generate(r) { seen.push(r); if (fail) throw new Error('down'); return { text, usage: { inputTokens: 1, outputTokens: 1 }, model: 'fake-1', costMicroUsd: 5 }; } };
  return { p, seen };
}
function wire(provider: AiProvider) {
  const sent: MessageEnvelope[] = [];
  configureAiRuntime({ modes: { requirements: 'on', sitemap: 'on', designCopy: 'on' }, retentionDays: { sitemap: 30, designCopy: 30, diagnosis: 30 }, provider, draftQueue: { async enqueue(e) { sent.push(e); } } });
  return sent;
}
const base = `/projects/${P}`;
const gen = (w: ReturnType<typeof world>, sub = 'dev1', body: unknown = { kind: 'requirements' }, key?: string) => w.call(sub, 'POST', `${base}/ai-drafts:generate`, { body, ...(key ? { key } : {}) });
const sd = (w: ReturnType<typeof world>) => ({ ports: w.deps.ports, now: w.deps.now, log: createLogger((l) => lines.push(l), { requestId: 'wk' }) });
const usage = (w: ReturnType<typeof world>) => [...w.db.tables.main.entries()].find(([k]) => k.includes('#USAGE#'))?.[1] as Record<string, any> | undefined;
const run = async (w: ReturnType<typeof world>, env: MessageEnvelope) => { const d = sd(w); for (const f of [startStep, generateStep]) { const o = await f(d, env); if (o.outcome === 'failed') return o; } return finishStep(d, env); };

test('off by default / unwired: 503 FEATURE_OFF and NO counter moves, no job', async () => {
  resetAiRuntime();
  const w = world();
  const r = await gen(w);
  assert.equal(r.statusCode, 503); assert.equal(r.json.error.reason, 'FEATURE_OFF');
  assert.equal(usage(w), undefined);
  configureAiRuntime({ modes: { requirements: 'on' }, provider: fakeProvider().p }); // provider but no queue => still off
  assert.equal((await gen(w)).statusCode, 503);
  assert.equal(usage(w), undefined);
});

test('happy path: 202 JobRef -> start/generate/finish -> ready; redacted prompt; replay does not enqueue or count twice; customers cannot generate or read', async () => {
  const fp = fakeProvider(); const sent = wire(fp.p);
  const w = world();
  assert.equal((await gen(w, 'cli')).statusCode, 403);
  assert.equal((await gen(w, 'dev2')).statusCode, 404); // not a member: hidden
  const r = await gen(w, 'dev1', { kind: 'requirements' }, 'draft-key-0000001');
  assert.equal(r.statusCode, 202); assert.match(r.json.statusUrl, /^\/projects\/p1\/jobs\/j[0-9a-f]{30}$/);
  assert.equal(sent.length, 1); assert.equal(sent[0]!.orgId, A); assert.equal((sent[0]!.payload as any).projectId, P);
  assert.equal(usage(w)!.count, 1);
  const again = await gen(w, 'dev1', { kind: 'requirements' }, 'draft-key-0000001');
  assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.equal(sent.length, 1); assert.equal(usage(w)!.count, 1);
  assert.equal((await gen(w, 'dev1', { kind: 'requirements' })).statusCode, 409); // already running (new key)
  assert.equal((await w.call('dev1', 'GET', r.json.statusUrl)).json.state, 'queued');
  const out = await run(w, sent[0]!);
  assert.equal(out.outcome, 'ok');
  assert.equal(fp.seen.length, 1);
  const prompt = `${fp.seen[0]!.system}\n${fp.seen[0]!.user}`;
  assert.ok(!/taro@example\.com|03-1234-5678|https:/.test(prompt), 'no email / phone / url reaches the provider');
  assert.ok(prompt.includes('[メール]'));
  assert.equal((await w.call('dev1', 'GET', r.json.statusUrl)).json.state, 'succeeded');
  const list = await w.call('dev1', 'GET', `${base}/ai-drafts`);
  const req = list.json.items.find((i: any) => i.kind === 'requirements');
  assert.equal(req.state, 'ready'); assert.equal(req.generated.summary, 's'); assert.equal(req.job, undefined);
  assert.equal((await w.call('cli', 'GET', `${base}/ai-drafts`)).statusCode, 403);
  assert.equal((await w.call('dev1', 'GET', `/projects/p2/jobs/${r.json.jobId}`)).statusCode, 404); // another project's job
  // replayed finish / generate steps do nothing (no second provider call)
  assert.equal((await generateStep(sd(w), sent[0]!)).outcome, 'skip');
  assert.equal(fp.seen.length, 1);
  // same inputs, no regenerate => reused, no counter
  const re = await gen(w);
  assert.equal(re.statusCode, 200); assert.equal(re.json.reused, true); assert.equal(usage(w)!.count, 1);
});

test('limits: project 5/day then 429 QUOTA_EXCEEDED; regenerate allowed after finish; provider outage => failed with reason and the count goes back', async () => {
  const fp = fakeProvider(); const sent = wire(fp.p);
  const w = world();
  for (let i = 0; i < 5; i++) { const r = await gen(w, 'dev1', { kind: 'requirements', regenerate: true }); assert.equal(r.statusCode, 202, `#${i}`); assert.equal((await run(w, sent[i]!)).outcome, 'ok'); }
  const six = await gen(w, 'dev1', { kind: 'requirements', regenerate: true });
  assert.equal(six.statusCode, 429); assert.equal(six.json.error.reason, 'QUOTA_EXCEEDED');
  assert.equal(usage(w)!.count, 5);
  // outage on another day
  NOWV += 86400_000;
  const down = fakeProvider(GOOD, true); wire(down.p);
  const sent2: MessageEnvelope[] = []; configureAiRuntime({ draftQueue: { async enqueue(e) { sent2.push(e); } } });
  const r = await gen(w, 'dev1', { kind: 'requirements', regenerate: true });
  assert.equal(r.statusCode, 202); assert.equal(usage(w)!.byDay['2026-12-24'], 1);
  const o = await run(w, sent2[0]!);
  assert.equal(o.outcome, 'failed');
  const st = await w.call('dev1', 'GET', r.json.statusUrl);
  assert.equal(st.json.state, 'failed'); assert.equal(st.json.error.code, 'UNAVAILABLE');
  assert.equal(usage(w)!.byDay['2026-12-24'], 0); assert.equal(usage(w)!.count, 5); // counted back
  assert.equal((await gen(w, 'dev1', { kind: 'requirements', regenerate: true })).statusCode, 202); // lease freed
});

test('unusable model output: job failed, cost counted (no refund), raw text dropped; enqueue failure refunds', async () => {
  const bad = fakeProvider('not json'); const sent = wire(bad.p);
  const w = world();
  const r = await gen(w);
  assert.equal((await run(w, sent[0]!)).outcome, 'failed');
  assert.equal((await w.call('dev1', 'GET', r.json.statusUrl)).json.state, 'failed');
  assert.equal(usage(w)!.count, 1);
  assert.equal([...w.db.tables.main.keys()].filter((k) => k.includes('AIOUT#')).length, 0);
  configureAiRuntime({ draftQueue: { async enqueue() { throw new Error('sqs down'); } } });
  NOWV += 86400_000;
  const f = await gen(w, 'dev1', { kind: 'requirements', regenerate: true });
  assert.equal(f.statusCode, 503);
  assert.equal(usage(w)!.byDay[new Date(NOWV + 9 * 3600_000).toISOString().slice(0, 10)], 0);
});

test('expiry: sitemap raw output hides after retention (TTL attr) while the draft with edits stays; requirements output has no expiry', async () => {
  const fp = fakeProvider(JSON.stringify({ summary: 'x', pages: [{ id: 'a-top', label: 'TOP', reason: 'r' }] })); const sent = wire(fp.p);
  const w = world({ requirements: { status: 'approved', revision: 1 } });
  const r = await gen(w, 'dev1', { kind: 'sitemap' });
  assert.equal(r.statusCode, 202);
  assert.equal((await run(w, sent[0]!)).outcome, 'ok');
  const out = [...w.db.tables.main.entries()].find(([k]) => k.includes('AIOUT#sitemap'))![1] as Record<string, any>;
  assert.equal(out.ttl, Math.floor(NOWV / 1000) + 30 * 86400);
  const edit = await w.call('dev1', 'PUT', `${base}/ai-drafts/sitemap`, { body: { edited: { summary: 'e', pages: [{ id: 'a-top', label: 'T', reason: '' }], openQuestions: [] } } });
  assert.equal(edit.statusCode, 200);
  assert.equal((await w.call('dev1', 'PUT', `${base}/ai-drafts/sitemap`, { body: { edited: { pages: [] } } })).statusCode, 400);
  assert.equal((await w.call('cli', 'PUT', `${base}/ai-drafts/sitemap`, { body: { edited: {} } })).statusCode, 403);
  NOWV += 31 * 86400_000;
  const items = (await w.call('dev1', 'GET', `${base}/ai-drafts`)).json.items;
  const sm = items.find((i: any) => i.kind === 'sitemap');
  assert.equal(sm.generated, null); assert.equal(sm.generatedExpired, true); assert.equal(sm.edited.summary, 'e'); // draft/edits are NOT purged
  // sitemap generation with no retention configured stays off (fail-closed)
  configureAiRuntime({ retentionDays: {} });
  assert.equal((await gen(w, 'dev1', { kind: 'sitemap', regenerate: true, discardEdits: true, confirmDiscard: true })).statusCode, 503);
});

test('redactText removes email / phone / url / postal / secrets', () => {
  const s = redactText('mail a@b.co 090-1234-5678 〒100-0001 https://x.y/z?k=1 sk-abcdefghijklmnopqrst');
  assert.ok(!/a@b\.co|090-1234|100-0001|https:|sk-abc/.test(s), s);
});
