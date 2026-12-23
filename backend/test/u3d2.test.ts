import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { configureAiRuntime, resetAiRuntime } from '../src/jobs/ai/runtime.ts';
import type { CollectedSite } from '../src/jobs/ai/runtime.ts';
import { failStep, pdfStep, runDiagnosisTick, runStep, startStep } from '../src/jobs/diagnosis/index.ts';
import { addMonthsClamp, diagnosisCycleOf, nextDiagnosisDueYmd } from '../src/jobs/diagnosis/due.ts';
import type { MessageEnvelope } from '../contracts/index.ts';
import { safeSiteCollector } from '../src/jobs/ai/safeSite.ts';

const A = 'org-a', P = 'p1';
const NOWV = Date.parse('2026-12-23T03:00:00Z');
const lines: string[] = [];
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
class Counter implements CounterStore { m = new Map<string, CounterItem>(); async get(id: string) { return this.m.get(id) ?? null; } async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; } }
const OPERATION = { requirements: { status: 'approved', revision: 1 }, design: { status: 'approved', revision: 1 }, quality: { status: 'completed', revision: 1 }, operation: { acceptedAt: '2026-08-01T00:00:00.000Z', reviewCount: 0, diagnosis: { count: 0 } }, siteUrl: 'https://example.co.jp/' };
function world(meta: Record<string, unknown> = OPERATION) {
  let now = NOWV;
  const db = new FakeDb(); let n = 0;
  db.put('main', U('adm', 'admin')); db.put('main', U('dev1', 'developer', { affiliation: 'internal' })); db.put('main', U('dev2', 'developer')); db.put('main', U('cli', 'client'));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1, GSI1PK: 'ORG#LIST', GSI1SK: '2026#org-a' });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(A, P), archived: false, ver: 1, schema_version: 1, siteName: 'S', ...meta });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true }, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'dev1'), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  const deps: AppDeps = { now: () => now, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: {} };
  const call = (sub: string, method: string, path: string, o: { body?: unknown; key?: string } = {}) => {
    const headers: Record<string, string> = { 'idempotency-key': o.key ?? `key-${String(++n).padStart(16, '0')}` };
    if (sub === 'cli') headers['x-active-org'] = A;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const meta0 = () => db.tables.main.get(`T#${A}#P#${P}||META`) as Record<string, any>;
  return { db, call, deps, meta0, setNow: (v: number) => { now = v; } };
}
type W = ReturnType<typeof world>;
const OKSITE: CollectedSite = { ok: true, pages: [], checks: [{ id: 'C1', ok: true, display: 'https' }, { id: 'C2', ok: false, display: 'title' }, { id: 'C3', ok: null, display: 'n/a' }], targetUrls: ['https://example.co.jp/'] };
function wire(site: CollectedSite | (() => Promise<CollectedSite>) = OKSITE, extra: Record<string, unknown> = {}) {
  const sent: MessageEnvelope[] = [];
  configureAiRuntime({ site: safeSiteCollector({ async collect() { return typeof site === 'function' ? site() : site; } }, { resolve: async () => ['93.184.216.34'], transport: async () => ({ status: 200, body: new Uint8Array() }) }), diagnosisFlow: { async enqueue(e) { sent.push(e); } }, ...extra });
  return sent;
}
const base = `/projects/${P}`;
const RID = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const create = (w: W, sub = 'dev1', i = 1, key?: string) => w.call(sub, 'POST', `${base}/diagnoses`, { body: { requestId: RID(i) }, ...(key ? { key } : {}) });
const sd = (w: W) => ({ ports: w.deps.ports, now: w.deps.now, log: createLogger((l) => lines.push(l), { requestId: 'wk' }) });
const runAll = async (w: W, env: MessageEnvelope) => { const o1 = await startStep(sd(w), env); if (o1.outcome === 'failed') return o1; return runStep(sd(w), env); };
const draft = (w: W) => w.db.tables.main.get(`T#${A}#P#${P}||AIDRAFT#diagnosis`) as Record<string, any>;
const items = (w: W, pre: string) => [...w.db.tables.main.keys()].filter((k) => k.includes(`||${pre}`));

test('due-date port: cycle and next due day follow the Firebase rules (4n months, month-end clamp)', () => {
  assert.equal(addMonthsClamp('2026-08-31', 4), '2026-12-31');
  assert.equal(addMonthsClamp('2026-10-31', 4), '2027-02-28');
  const op = { acceptedAt: '2026-08-01T00:00:00Z' };
  assert.equal(diagnosisCycleOf(op, new Date('2026-11-30T00:00:00Z')), 0);
  assert.equal(diagnosisCycleOf(op, new Date('2026-12-01T00:00:00Z')), 1);
  assert.equal(nextDiagnosisDueYmd({ ...op, diagnosis: { lastCycle: 1 } }, new Date('2026-12-23T00:00:00Z')), '2027-04-01');
  assert.equal(diagnosisCycleOf({}, new Date()), null);
});

test('unwired / not operation / customers: 503 FEATURE_OFF (no counter), 409, 403', async () => {
  resetAiRuntime();
  const w = world();
  const off = await create(w);
  assert.equal(off.statusCode, 503); assert.equal(off.json.error.reason, 'FEATURE_OFF'); assert.equal(draft(w), undefined);
  wire();
  assert.equal((await create(w, 'cli')).statusCode, 403);
  assert.equal((await create(w, 'dev2')).statusCode, 404);
  assert.equal((await w.call('dev1', 'POST', `${base}/diagnoses`, { body: { requestId: 'nope' } })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/diagnoses`, { body: { requestId: RID(1), by: 'x' } })).statusCode, 400);
  const w2 = world({ ...OPERATION, quality: { status: 'draft', revision: 0 } });
  const r2 = await create(w2); assert.equal(r2.statusCode, 409); assert.equal(draft(w2), undefined);
  const w3 = world({ ...OPERATION, operation: { acceptedAt: '2026-11-01T00:00:00.000Z' } }); // before the first due day: cycle 0
  assert.equal((await create(w3)).statusCode, 202); // Firebase parity: cycle 0 is allowed (d0-1)
});

test('createFollowUp (amend-4): FOLLOWUP# draft under the same project, deterministic id, reused on repeat, no project / SITEKEY#, validation', async () => {
  wire();
  const w = world();
  const fu = (sub: string, body: unknown, id = 'd1-1') => w.call(sub, 'POST', `${base}/diagnoses/${id}:createFollowUp`, { body });
  assert.equal((await fu('dev1', { findingIds: ['f1'] })).statusCode, 404); // no such diagnosis
  w.db.put('main', { PK: `T#${A}#P#${P}`, SK: 'DIAG#d1-1', diagnosisId: 'd1-1', cycle: 1, ver: 1, schema_version: 1, ai: { findings: [{ id: 'f1', title: 'T1', detail: 'D1', priority: 'high' }, { id: 'f2', title: 'T2', detail: 'D2' }] } });
  assert.equal((await fu('cli', { findingIds: ['f1'] })).statusCode, 403);
  for (const bad of [{ findingIds: [] }, { findingIds: ['zz'] }, { findingIds: [1] }, { findingIds: ['f1'], x: 1 }, { diagnosisId: 'd2-1', findingIds: ['f1'] }, {}]) assert.equal((await fu('dev1', bad)).statusCode, 400, JSON.stringify(bad));
  assert.equal((await fu('dev1', { findingIds: Array.from({ length: 21 }, (_, i) => `f${i}`) })).statusCode, 400);
  const a = await fu('dev1', { diagnosisId: 'd1-1', findingIds: ['f2', 'f1', 'f1'] });
  assert.equal(a.statusCode, 200); assert.equal(a.json.state, 'created'); assert.match(a.json.followUpId, /^d1-1-[0-9a-f]{12}$/);
  const b = await fu('dev1', { findingIds: ['f1', 'f2'] }); // same set, other order => same id
  assert.equal(b.json.state, 'reused'); assert.equal(b.json.followUpId, a.json.followUpId);
  const it = w.db.tables.main.get(`T#${A}#P#${P}||FOLLOWUP#${a.json.followUpId}`) as Record<string, any>;
  assert.equal(it.status, 'draft'); assert.equal(it.findings.length, 2); assert.equal(it.findings[1].title, 'T1');
  assert.equal(items(w, 'FOLLOWUP#').length, 1); assert.equal([...w.db.tables.main.keys()].filter((k) => k.startsWith('SITEKEY#') || k.startsWith('PROJ#p') && !k.includes(`PROJ#${P}`)).length, 0);
  assert.equal((await fu('dev2', { findingIds: ['f1'] })).statusCode, 404);
});

test('happy path: 202 JobRef -> start/run -> DIAG saved, operation.diagnosis, next DIAGDUE, job succeeded; replay and requestId dedupe do not reserve twice', async () => {
  const sent = wire();
  const w = world();
  const r = await create(w, 'dev1', 1, 'diag-key-00000001');
  assert.equal(r.statusCode, 202); assert.match(r.json.statusUrl, /^\/projects\/p1\/jobs\/j[0-9a-f]{30}$/);
  assert.equal(sent.length, 1); assert.equal(sent[0]!.kind, 'diagnosis.site'); assert.equal(sent[0]!.orgId, A);
  assert.equal(draft(w).quota.cycleCount, 1);
  assert.equal((await create(w, 'dev1', 1, 'diag-key-00000001')).headers['Idempotent-Replayed'], 'true'); assert.equal(sent.length, 1);
  const again = await create(w, 'dev1', 1); // new Idempotency-Key, same requestId
  assert.equal(again.statusCode, 200); assert.equal(again.json.state, 'running'); assert.equal(sent.length, 1); assert.equal(draft(w).quota.cycleCount, 1);
  assert.equal((await create(w, 'dev1', 2)).statusCode, 409); // another press while running
  assert.equal((await w.call('dev1', 'GET', r.json.statusUrl)).json.state, 'queued');
  assert.equal((await runAll(w, sent[0]!)).outcome, 'ok');
  assert.equal((await w.call('dev1', 'GET', r.json.statusUrl)).json.state, 'succeeded');
  const m = w.meta0(); assert.equal(m.operation.diagnosis.count, 1); assert.equal(m.operation.diagnosis.lastCycle, 1); assert.equal(m.operation.diagnosis.lastId, 'd1-1'); assert.equal(m.metaRev, 1);
  const due = w.db.tables.main.get(`T#${A}#P#${P}||DIAGDUE`)!; assert.equal(due.dueYmd, '2027-04-01'); assert.equal(due.GSI1PK, `T#${A}#DIAGDUE`);
  const list = await w.call('dev1', 'GET', `${base}/diagnoses`);
  assert.equal(list.json.items.length, 1); assert.equal(list.json.items[0].id, 'd1-1'); assert.equal(list.json.items[0].basic.passed, 1); assert.equal(list.json.items[0].basic.total, 2); assert.equal(list.json.items[0].PK, undefined);
  assert.equal((await w.call('cli', 'GET', `${base}/diagnoses`)).statusCode, 403); // the customer never reads the in-house diagnosis
  assert.deepEqual((await w.call('cli', 'GET', `${base}/reports`)).json.items, []); // nothing shared yet
  // replayed steps do nothing
  assert.equal((await runStep(sd(w), sent[0]!)).outcome, 'skip'); assert.equal(w.meta0().operation.diagnosis.count, 1);
  // share: customer copy is an allowlist; 2nd press is 'already' (warn, nothing written)
  assert.equal((await w.call('cli', 'POST', `${base}/diagnoses/d1-1:share`, { body: {} })).statusCode, 403);
  assert.equal((await w.call('dev1', 'POST', `${base}/diagnoses/d9-9:share`, { body: {} })).statusCode, 404);
  assert.equal((await w.call('dev1', 'POST', `${base}/diagnoses/d1-1:share`, { body: {} })).json.state, 'shared');
  const before = w.db.txCount;
  assert.equal((await w.call('dev1', 'POST', `${base}/diagnoses/d1-1:share`, { body: {} })).json.state, 'already');
  assert.ok(lines.some((l) => l.includes('diagnosis.share') && l.includes('already')));
  void before;
  const rep = (await w.call('cli', 'GET', `${base}/reports`)).json.items;
  assert.equal(rep.length, 1); assert.equal(rep[0].id, 'd1-1'); assert.equal(rep[0].costMicroUsd, undefined); assert.equal(rep[0].byUid, undefined); assert.equal(rep[0].targetUrls, undefined); assert.equal(rep[0].checks.length, 3);
  assert.equal(((await w.call('dev1', 'GET', `${base}/diagnoses`)).json.items[0]).shared, true);
});

test('3 per cycle then 429 QUOTA_EXCEEDED; a new cycle (4 months later) starts again; newest first', async () => {
  const sent = wire();
  const w = world();
  for (let i = 1; i <= 3; i++) { assert.equal((await create(w, 'dev1', i)).statusCode, 202, `#${i}`); assert.equal((await runAll(w, sent[i - 1]!)).outcome, 'ok'); }
  const four = await create(w, 'dev1', 4);
  assert.equal(four.statusCode, 429); assert.equal(four.json.error.reason, 'QUOTA_EXCEEDED'); assert.equal(draft(w).quota.cycleCount, 3);
  assert.deepEqual((await w.call('dev1', 'GET', `${base}/diagnoses`)).json.items.map((x: any) => x.id), ['d1-3', 'd1-2', 'd1-1']);
  w.setNow(Date.parse('2027-04-02T03:00:00Z'));
  assert.equal((await create(w, 'dev1', 5)).statusCode, 202); // cycle 2: counter restarts
  assert.equal(draft(w).quota.cycle, 2); assert.equal(draft(w).quota.cycleCount, 1);
});

test('failures give the count back: fetch failure (job failed, nothing saved), enqueue failure (503), unwired at start; lease expiry is superseded by the next request', async () => {
  const sent = wire({ ok: false, code: 'site-fetch' });
  const w = world();
  const r = await create(w);
  const o = await runAll(w, sent[0]!);
  assert.equal(o.outcome, 'failed'); assert.equal((await w.call('dev1', 'GET', r.json.statusUrl)).json.state, 'failed');
  assert.equal(draft(w).quota.cycleCount, 0); assert.equal(items(w, 'DIAG#').length, 0); assert.equal(w.meta0().operation.diagnosis.count, 0);
  assert.equal(draft(w).lastError.code, 'site-fetch');
  configureAiRuntime({ diagnosisFlow: { async enqueue() { throw new Error('sqs down'); } } });
  assert.equal((await create(w, 'dev1', 2)).statusCode, 503); assert.equal(draft(w).quota.cycleCount, 0);
  assert.ok(lines.some((l) => l.includes('diagnosis.enqueue_failed')));
  const sent3 = wire(); // lease expires while queued: the next request refunds + supersedes, the stale worker step does nothing
  assert.equal((await create(w, 'dev1', 3)).statusCode, 202);
  w.setNow(NOWV + 700_000);
  assert.equal((await create(w, 'dev1', 4)).statusCode, 202); assert.equal(draft(w).quota.cycleCount, 1);
  assert.equal((await startStep(sd(w), sent3[0]!)).outcome, 'skip');
  resetAiRuntime(); // switched off after the request
  assert.equal((await startStep(sd(w), sent3[1] ?? sent3[0]!)).outcome, 'failed'); assert.equal(draft(w).quota.cycleCount, 0);
  assert.equal((await failStep(sd(w), sent3[0]!)).outcome, 'skip');
});

test('project archived / operation gone between request and run: nothing saved, count back (no half state)', async () => {
  const sent = wire();
  const w = world();
  await create(w);
  const m = w.meta0(); m.archived = true; w.db.put('main', m as never);
  assert.equal((await runAll(w, sent[0]!)).outcome, 'failed');
  assert.equal(items(w, 'DIAG#').length, 0); assert.equal(draft(w).quota.cycleCount, 0);
});

test('automatic tick: unwired does nothing; due project is reserved once (double fire is a no-op), not-due / archived / paused handled; 3 failures pause + notify', async () => {
  const pdfCalls: unknown[] = []; const notes: string[] = [];
  const full = (site: CollectedSite = OKSITE, pdfFail = false) => wire(site, {
    pdf: { async render(i: unknown) { pdfCalls.push(i); if (pdfFail) throw new Error('boom'); return new Uint8Array([1, 2, 3]); } },
    docs: { async putPdf(a: { name: string }) { return { objectKey: `docs/${a.name}` }; } },
    notifier: { async diagnosisCreated(a: { diagnosisId: string }) { notes.push(`created:${a.diagnosisId}`); }, async diagnosisFailing(a: { failures: number }) { notes.push(`failing:${a.failures}`); } },
  });
  resetAiRuntime();
  const w = world();
  const due = { ...w.db.tables.main.get(`T#${A}#P#${P}||META`)!.PK ? {} : {} }; void due;
  w.db.put('main', { PK: `T#${A}#P#${P}`, SK: 'DIAGDUE', GSI1PK: `T#${A}#DIAGDUE`, GSI1SK: `2026-12-01#${P}`, entity: 'DIAG_DUE', projectId: P, dueYmd: '2026-12-01', failures: 0, schema_version: 1 });
  const s0 = await runDiagnosisTick(sd(w)); assert.equal(s0.unwired, true); assert.equal(draft(w), undefined);
  const sent = full();
  const s1 = await runDiagnosisTick(sd(w)); assert.equal(s1.started, 1); assert.equal(sent.length, 1); assert.equal((sent[0]!.payload as any).auto, true); assert.equal(sent[0]!.actor.role, 'system');
  const s2 = await runDiagnosisTick(sd(w)); assert.equal(s2.started, 0); assert.equal(s2.skipped, 1); assert.equal(sent.length, 1); assert.equal(draft(w).quota.cycleCount, 1);
  assert.equal((await runAll(w, sent[0]!)).outcome, 'ok');
  assert.equal(w.db.tables.main.get(`T#${A}#P#${P}||DIAGDUE`)!.dueYmd, '2027-04-01'); // moved to the next cycle: not due again
  assert.equal((await runDiagnosisTick(sd(w))).due, 0);
  // pdf step: stored, notified; replay is a skip; a renderer failure is recorded and never thrown
  const penv = { ...sent[0]!, payload: { projectId: P, diagnosisId: 'd1-1' } };
  assert.equal((await pdfStep(sd(w), penv)).outcome, 'ok'); assert.equal((w.db.tables.main.get(`T#${A}#P#${P}||DIAG#d1-1`) as any).pdf.objectKey, 'docs/diagnosis-d1-1.pdf'); assert.deepEqual(notes, ['created:d1-1']);
  assert.equal((await pdfStep(sd(w), penv)).outcome, 'skip'); assert.equal(pdfCalls.length, 1);
  // archived project: due item removed (no clog); future due: left; failures pause
  const w2 = world();
  w2.db.put('main', { PK: `T#${A}#P#${P}`, SK: 'DIAGDUE', GSI1PK: `T#${A}#DIAGDUE`, GSI1SK: `2026-12-01#${P}`, entity: 'DIAG_DUE', projectId: P, dueYmd: '2026-12-01', failures: 0, schema_version: 1 });
  w2.db.put('main', { PK: `T#${A}#P#p9`, SK: 'DIAGDUE', GSI1PK: `T#${A}#DIAGDUE`, GSI1SK: `2027-03-01#p9`, entity: 'DIAG_DUE', projectId: 'p9', dueYmd: '2027-03-01', failures: 0, schema_version: 1 });
  const bad = full({ ok: false, code: 'site-fetch' });
  for (let i = 1; i <= 3; i++) { const s = await runDiagnosisTick(sd(w2)); assert.equal(s.started, 1, `try ${i}`); assert.equal((await runAll(w2, bad[i - 1]!)).outcome, 'failed'); }
  assert.deepEqual(notes.slice(1), ['failing:3']);
  const due2 = w2.db.tables.main.get(`T#${A}#P#${P}||DIAGDUE`)!; assert.equal(due2.failures, 3); assert.equal(due2.paused, true);
  assert.equal((await runDiagnosisTick(sd(w2))).started, 0); assert.equal(bad.length, 3);
  assert.ok(w2.db.tables.main.has(`T#${A}#P#p9||DIAGDUE`)); // not due: untouched
  const w3 = world({ ...OPERATION, archived: true });
  w3.db.put('main', { PK: `T#${A}#P#${P}`, SK: 'DIAGDUE', GSI1PK: `T#${A}#DIAGDUE`, GSI1SK: `2026-12-01#${P}`, entity: 'DIAG_DUE', projectId: P, dueYmd: '2026-12-01', failures: 0, schema_version: 1 });
  assert.equal((await runDiagnosisTick(sd(w3))).removed, 1); assert.equal(w3.db.tables.main.has(`T#${A}#P#${P}||DIAGDUE`), false);
  // PDF side unwired / failing: recorded on the diagnosis (warn), no throw; notifier failure does not break the flow
  resetAiRuntime(); const w4 = world(); const s4 = wire(); await create(w4); await runAll(w4, s4[0]!);
  const pe = { ...s4[0]!, payload: { projectId: P, diagnosisId: 'd1-1' } };
  assert.equal((await pdfStep(sd(w4), pe)).outcome, 'failed'); assert.equal((w4.db.tables.main.get(`T#${A}#P#${P}||DIAG#d1-1`) as any).pdfError, 'unwired');
  full(OKSITE, true); assert.equal((await pdfStep(sd(w4), pe)).outcome, 'failed'); assert.equal((w4.db.tables.main.get(`T#${A}#P#${P}||DIAG#d1-1`) as any).pdfError, 'failed');
  assert.ok(lines.some((l) => l.includes('diagnosis.pdf_failed')));
});
