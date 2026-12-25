// U3e part 2d: present (live proposal) routes. Parity: afro-cms-demo functions/src/present @ origin/main:
//   gate (presentGate request.ts:45-59): mode off => feature-disabled; admin only (the route clause ADM runs first; the handler re-checks); owner only: run.by != uid => not-found (404, no leak)
//   create (handleStartPresentRun :143-226): same uid+requestId => same runId, existing returned (:156-157); rate counted BEFORE the site fetch (:163-168, 20 / h per admin); NO monthly / per-run cap (presentContract.ts:15-21 Infinity since 0.66.1);
//     retention: no expireAt = kept until the owner deletes (index.ts:18 "期限なし保持", PRESENT_RUN_TTL_HOURS=none, request.ts:183-185)
//   submit (:258-303): state fetched|hearing => generating, gen + 1; same answers again => same gen (no rebuild); different => answers-locked (:279-280)
//   retry (:315-407): brief only from failed+stage brief+answers (:344); variants only failed ones, attempt + 1 (:350-372); analyze removed => no-op (:339-342)
//   delete (delete.ts:14-29): owner only, state => deleting, then recursive delete; avatar (avatar.ts:11-30) / photo (photo.ts:36-77, state fetched|hearing else answers-locked :57, webp only :30, <= 900 KB, 5 slots)
// Deltas vs Firebase: (1) create answers 202 JobRef (the contract is ASYNC; job result {runId,state,created}); (2) delete is idempotent + RESUMABLE and bounded per call (same SWEEP as the studio purge): an unfinished call answers 202 with result.done=false and the owner calls again;
// (3) the open-reservation charge on delete (delete.ts:19-21) has no counterpart: no cost ledger on AWS yet; (4) lease-expiry sweep (request.ts:94-108) is replaced by the state machine TimeoutSeconds + Catch (SP table 5.1);
// (5) answers / newSite / design validators (validateAnswers, validateNewSiteInput, validatePresentDesign) are NOT vendored: shape + bounds only (backend/docs/TODO.md).
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { MESSAGE_ENVELOPE_VERSION } from '../../../contracts/index.ts';
import type { JobRef, MessageEnvelope } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { page as pageOf, parsePageParams } from '../../platform/pagination.ts';
import { runTx } from '../../platform/tx.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Ctx, Handler } from '../../api/common/pipeline.ts';
import type { DataPort } from '../../api/common/data.ts';
import type { ObjectStore } from '../../api/cms/services.ts';
import { fromIdem } from '../../api/identity/util.ts';
import { bad, jsonValue, strictBody } from '../../api/project/common.ts';
import { redactText } from '../../shared/vendor/redact.ts';
import { sniffImageMime } from '../../shared/vendor/presentContract.ts';
import { SWEEP } from '../studio/admin.ts';
import { acquireRun, releaseRun } from '../runcap.ts';
import { effectiveRun, leaseExpired } from './view.ts';
import { vcreate } from '../studio/steps.ts';
import { PRESENT_AVATAR_ID_RE, PRESENT_CAPS, PRESENT_INDEXES, PRESENT_OBJ, PRESENT_PAGE, PRESENT_REQUEST_ID_RE, PRESENT_RUN_ID_RE, PRESENT_SIZE, invertedAt, jstDay, jstHour, jstMonth, presentError, presentJobIdFor, presentKeys, presentRunIdFor } from './model.ts';
import { presentRuntime } from './runtime.ts';
import { closeEnqueueFailure } from './steps.ts';

type Obj = Record<string, AttrValue>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const featureOff = (): ApiError => new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
const notFound = (): ApiError => new ApiError('NOT_FOUND');
const statusUrl = (jobId: string): string => `/present/jobs/${jobId}`;
const w = (afro: string, actorSub: string, now: number) => ({ credential: 'tenant' as const, orgId: afro, actorSub, now });
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

interface Gate { afro: string; uid: string; t: DataPort }
/** The in-house org + the admin. `write` routes also need the feature on (mode != off). Fail closed: no AFRO org configured => 503. */
function gate(ctx: Ctx, write: boolean): Gate {
  if (ctx.actor.role !== 'admin') throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
  const afro = ctx.deps.services.afroOrgId;
  if (!afro) throw featureOff();
  if (write && presentRuntime().mode === 'off') throw featureOff();
  return { afro, uid: ctx.actor.sub, t: ctx.ports.tenant(afro) };
}
/** SEC M-B: one global running-run cap (runcap.ts). Taken after the state checks passed, before the Tx that starts the generation; 429 BUSY when full. */
const takeSlot = (ctx: Ctx, g: Gate, runId: string): Promise<void> => {
  const k = presentKeys.run(g.afro, runId);
  return acquireRun({ ports: ctx.ports, now: ctx.now, log: ctx.log }, { kind: 'present', org: g.afro, runId, pk: k.PK, sk: k.SK, until: ctx.now + PRESENT_CAPS.leaseMs.brief + PRESENT_CAPS.leaseMs.variant });
};
const runIdOf = (ctx: Ctx): string => { const id = ctx.params.id ?? ''; if (!PRESENT_RUN_ID_RE.test(id)) throw notFound(); return id; };
/** Owner-only load: a run of another admin is simply absent (404). */
async function loadOwn(g: Gate, runId: string): Promise<Item> {
  const run = await g.t.get('main', presentKeys.run(g.afro, runId));
  if (!run || run.by !== g.uid) throw notFound();
  return run;
}
const flowEnvelope = (ctx: Ctx, afro: string, payload: Record<string, unknown>): MessageEnvelope => ({ v: MESSAGE_ENVELOPE_VERSION, requestId: ctx.requestId, orgId: afro, actor: { sub: ctx.actor.sub, role: 'admin' }, kind: 'present.run', payload } as MessageEnvelope);
const flowIdOf = (runId: string, gen: number, seq: number): string => `${runId}-g${gen}-f${seq}`;
async function startFlow(ctx: Ctx, g: Gate, runId: string, payload: Record<string, unknown>, onFail: () => Promise<void>): Promise<void> {
  const flow = presentRuntime().flow;
  try { if (!flow) throw new Error('no flow'); await flow.enqueue(flowEnvelope(ctx, g.afro, { runId, ...payload })); } catch {
    ctx.log.error('present.enqueue_failed', { fn: 'present.start' });
    await releaseRun({ ports: ctx.ports, now: ctx.now, log: ctx.log }, runId).catch(() => undefined); // the cap slot goes back at once (never masks the 503)
    await onFail().catch(() => ctx.log.error('present.close_failed', { fn: 'present.start' }));
    const unavailable = new ApiError('UNAVAILABLE');
    await ctx.idemFail(g.t, g.afro, unavailable);
    throw unavailable;
  }
}

/** The run item carries the GSI1 keys (my recent runs): versionedCreate derives them server-side from (org, uid, at); a tenant credential may only write tenant-shaped ones. */
function runPut(wc: { credential: 'tenant'; orgId: string; actorSub: string; now: number }, afro: string, uid: string, runId: string, attrs: Obj, now: number): TxOp {
  const op = versionedCreate(wc, { table: 'main', key: presentKeys.run(afro, runId), attrs, index: { entity: 'PRESENT_RUN', ctx: { uid, at: invertedAt(now) } }, what: 'present-run' });
  if (op.op === 'Put') op.item.entity = 'PRESENT_RUN';
  return op;
}
// ---- create --------------------------------------------------------------------------------------------------------------------------
const NEW_SITE_KEYS = ['siteType', 'info', 'references'];
function checkNewSite(v: unknown): { siteType: string; info: string; references: string[] } {
  if (!isPlain(v) || Object.keys(v).some((k) => !NEW_SITE_KEYS.includes(k))) throw bad('newSite');
  const refs = v.references;
  if (typeof v.siteType !== 'string' || v.siteType.length < 1 || v.siteType.length > 40 || typeof v.info !== 'string' || v.info.length > 2_000 || !Array.isArray(refs) || refs.length < 1 || refs.length > 5
    || refs.some((r) => typeof r !== 'string' || r.length < 1 || r.length > 2_048)) throw bad('newSite');
  return { siteType: v.siteType, info: v.info, references: refs as string[] };
}
const create: Handler = async (ctx) => {
  const g = gate(ctx, true);
  const b = strictBody(ctx.body, ['requestId', 'url', 'newSite'], ['requestId', 'url']);
  if (typeof b.requestId !== 'string' || !PRESENT_REQUEST_ID_RE.test(b.requestId)) throw bad('requestId');
  const newSite = b.newSite === undefined ? null : checkNewSite(b.newSite);
  if (newSite ? b.url !== null : !(b.url === null || (typeof b.url === 'string' && b.url.length > 0 && b.url.length <= 2_048))) throw bad('url');
  const url = b.url as string | null;
  const rt = presentRuntime();
  if ((url !== null || newSite) && (!rt.site || !rt.objects)) throw featureOff(); // the site fetch + the Before HTML store are ports: unwired => 503 before any counter is touched
  const requestId = b.requestId;
  const runId = presentRunIdFor(g.uid, requestId);
  const jobId = presentJobIdFor(runId, 'create', requestId);
  const ref: JobRef = { jobId, kind: 'present.run.start', statusUrl: statusUrl(jobId) };
  const r = await ctx.idem(g.t, g.afro, async () => {
    const now = ctx.now;
    if (await g.t.get('main', presentKeys.run(g.afro, runId))) return { ops: [], response: { statusCode: 202, body: ref as unknown as AttrValue } }; // same uid + requestId = same run (request.ts:156-157)
    // rate: counted BEFORE the fetch and kept even if the fetch fails (request.ts:163-168: a failed attempt is still an attempt)
    const rateKey = presentKeys.rate(g.afro, g.uid, jstHour(now));
    const rate = await g.t.get('main', rateKey);
    const n = typeof rate?.count === 'number' ? rate.count : 0;
    if (n >= PRESENT_CAPS.startsPerHour) throw new ApiError('RATE_LIMITED', { details: { reason: 'rate-limited' } });
    const wc = w(g.afro, g.uid, now);
    await runTx(g.t, [rate ? versionedUpdate(wc, { table: 'main', key: rateKey, expectedVersion: Number(rate.ver ?? 1), set: { count: n + 1 }, what: 'present-rate' })
      : vcreate(wc, rateKey, 'PRESENT_RATE', { count: 1 }, 'present-rate', Math.floor(now / 1000) + 7200)]);
    let snap: Awaited<ReturnType<NonNullable<typeof rt.site>['snapshot']>> | null = null;
    let fresh: { refs: { host: string; url: string; ok: boolean }[]; siteStyle: unknown } | null = null;
    if (newSite) {
      fresh = await rt.site!.references(newSite.references);
      if (!fresh.refs.some((x) => x.ok)) throw presentError('refs-unreachable'); // request.ts:135
    } else if (url !== null) {
      snap = await rt.site!.snapshot(url);
      if (!snap.ok) throw presentError(snap.code.replace(/[^a-z-]/g, '').slice(0, 40) || 'url-unreachable');
    }
    const s = snap && snap.ok ? snap.snapshot : null;
    let beforeS3Key: string | null = null, beforeBytes = 0, beforeSha: string | null = null;
    if (s?.beforeHtml) {
      const body = Buffer.from(s.beforeHtml, 'utf8');
      if (body.length <= PRESENT_SIZE.beforeBytes) { // TX outside, per run key (a retry of the same run rewrites the same bytes)
        beforeS3Key = PRESENT_OBJ.before(g.afro, runId); beforeBytes = body.length; beforeSha = createHash('sha256').update(body).digest('hex');
        await rt.objects!(g.afro).put(beforeS3Key, new Uint8Array(body), 'text/plain; charset=utf-8');
      } else ctx.log.warn('present.before.too_large', { fn: 'present.create' });
    }
    const runAttrs: Obj = {
      by: g.uid, requestId, startedAt: now, state: 'hearing', stage: 'analyze', runGen: 0, flowSeq: 0, errorCode: null, targetHost: s?.finalHost ?? null, outline: (s?.outline ?? null) as AttrValue,
      answers: null, brief: null, execToken: null, leaseUntil: null, kind: fresh ? 'new' : 'renewal', siteStyle: ((fresh ? fresh.siteStyle : s?.siteStyle) ?? null) as AttrValue,
      beforeImages: (s?.beforeHtml ? s.beforeImages ?? null : null) as AttrValue, beforeS3Key, beforeBytes, beforeSha256: beforeSha,
      newSite: newSite ? { siteType: newSite.siteType, info: redactText(newSite.info), references: fresh!.refs as unknown as AttrValue, styleFound: fresh!.siteStyle != null } : null,
    };
    const usageKey = presentKeys.usage(g.afro, jstMonth(now));
    const usage = await g.t.get('main', usageKey);
    const day = jstDay(now);
    const byDay = { ...obj(usage?.byDay), [day]: (typeof obj(usage?.byDay)[day] === 'number' ? (obj(usage?.byDay)[day] as number) : 0) + 1 };
    const ops: TxOp[] = [
      runPut(wc, g.afro, g.uid, runId, runAttrs, now),
      usage ? versionedUpdate(wc, { table: 'main', key: usageKey, expectedVersion: Number(usage.ver ?? 1), set: { runs: (typeof usage.runs === 'number' ? usage.runs : 0) + 1, byDay }, what: 'present-usage' })
        : vcreate(wc, usageKey, 'PRESENT_USAGE', { runs: 1, byDay }, 'present-usage'),
      { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:present-job', item: { ...presentKeys.job(g.afro, jobId), entity: 'PRESENT_JOB', schema_version: 1, jobId, kind: 'present.run.start', state: 'succeeded', by: g.uid, runId, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), result: { runId, state: 'hearing', created: true }, ttl: Math.floor(now / 1000) + 30 * 86400 } },
    ];
    ctx.log.info('present.start', { fn: 'present.create', kind: fresh ? 'new' : 'renewal', url: url !== null });
    return { ops, response: { statusCode: 202, body: ref as unknown as AttrValue } };
  });
  return fromIdem(r);
};

// ---- reads ---------------------------------------------------------------------------------------------------------------------------
const PUBLIC_RUN = ['state', 'stage', 'runGen', 'errorCode', 'kind', 'targetHost', 'outline', 'answers', 'brief', 'siteStyle', 'beforeImages', 'newSite', 'designPick', 'freeDesign', 'avatar', 'startedAt'] as const;
const GET_URL_SEC = 120; // SEC M-D: short-lived; HTML bodies are served as an attachment (never rendered on the bucket origin)
const HTML_DISPOSITION = 'attachment; filename="page.html"';
const get: Handler = async (ctx) => {
  const g = gate(ctx, false);
  const runId = runIdOf(ctx);
  const run = await loadOwn(g, runId);
  const store = presentRuntime().objects?.(g.afro);
  const url = async (k: unknown, html = false): Promise<string | null> => (store && typeof k === 'string' ? store.presignGet(k, GET_URL_SEC, html ? { contentDisposition: HTML_DISPOSITION } : undefined) : null);
  const vs = await g.t.query({ table: 'main', pk: presentKeys.pk(g.afro, runId), skPrefix: 'V#', limit: 10 });
  const eff = effectiveRun(run, vs.items, ctx.now);
  const body: Record<string, unknown> = { runId, ...Object.fromEntries(PUBLIC_RUN.filter((k) => run[k] !== undefined).map((k) => [k, run[k]])), state: eff.state, errorCode: eff.errorCode, beforeUrl: await url(run.beforeS3Key, true) };
  body.photos = (Array.isArray(run.photos) ? run.photos : []).map((p) => { const o = obj(p); return { slot: o.slot, kind: o.kind, usage: o.usage, mime: o.mime, bytes: o.bytes }; });
  body.variants = await Promise.all(eff.rows.map(async (v) => ({
    index: v.index, mobile: v.mobile === true, status: v.status, attempt: v.attempt, errorCode: v.errorCode ?? null, checkStatus: v.checkStatus ?? null, check: v.check ?? null,
    htmlUrl: await url(v.htmlS3Key, true), afterHtmlUrl: await url(v.afterHtmlS3Key, true), screenshotUrl: await url(v.screenshotS3Key),
  })));
  return { statusCode: 200, body, version: Number(run.ver ?? 1) };
};
const list: Handler = async (ctx) => {
  const g = gate(ctx, false);
  const pp = parsePageParams(ctx.query);
  const q = await g.t.query({ table: 'main', index: 'GSI1', pk: presentKeys.byUserPk(g.afro, g.uid), limit: Math.min(pp.limit, PRESENT_PAGE), ...(pp.cursor ? { cursor: pp.cursor } : {}) });
  const live = q.items.filter((r) => r.state !== 'deleting');
  const items = await Promise.all(live.map(async (r) => {
    const rows = leaseExpired(r, ctx.now) ? (await g.t.query({ table: 'main', pk: String(r.PK), skPrefix: 'V#', limit: 10 })).items : [];
    const e = effectiveRun(r, rows, ctx.now);
    return { runId: String(r.PK).split('#PRUN#')[1], state: e.state, stage: r.stage, kind: r.kind, targetHost: r.targetHost ?? null, errorCode: e.errorCode, startedAt: r.startedAt };
  }));
  return { statusCode: 200, body: pageOf(items, q.nextCursor) };
};
/** present.jobs.get: job.by == caller uid, else 404 (G-16: present jobs belong to no project). */
const jobsGet: Handler = async (ctx) => {
  const g = gate(ctx, false);
  const id = ctx.params.id ?? '';
  if (!/^j[0-9a-f]{30}$/.test(id)) throw notFound();
  const it = await g.t.get('main', presentKeys.job(g.afro, id));
  if (!it || it.by !== g.uid) throw notFound();
  const body: Record<string, unknown> = { jobId: it.jobId, kind: it.kind, state: it.state, createdAt: it.createdAt, updatedAt: it.updatedAt };
  for (const k of ['progress', 'result', 'error']) if (it[k] !== undefined) body[k] = it[k];
  return { statusCode: 200, body };
};

// ---- submitHearing / retryStage ------------------------------------------------------------------------------------------------------
function cleanAnswers(v: unknown): Obj {
  if (!isPlain(v)) throw bad('answers');
  const j = jsonValue(v, 'answers') as Obj;
  const walk = (x: AttrValue): AttrValue => typeof x === 'string' ? (x.trim().length > PRESENT_SIZE.answerFreeText ? ((): never => { throw bad('answers'); })() : redactText(x.trim())) : Array.isArray(x) ? x.map(walk) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)])) : x;
  if (Object.keys(j).length > 40) throw bad('answers');
  return walk(j) as Obj;
}
function cleanDesign(v: unknown): Obj | null {
  if (v === undefined) return null;
  if (!isPlain(v) || Object.keys(v).some((k) => k !== 'primaryColor' && k !== 'styleNote') || typeof v.primaryColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v.primaryColor)
    || (v.styleNote !== undefined && v.styleNote !== null && (typeof v.styleNote !== 'string' || v.styleNote.length > 300))) throw bad('design');
  const note = typeof v.styleNote === 'string' ? redactText(v.styleNote).trim() : '';
  return { primaryColor: v.primaryColor, styleNote: note || null };
}
function cleanFree(v: unknown): string | null {
  if (v === undefined) return null;
  if (typeof v !== 'string' || v.length > PRESENT_SIZE.textMax) throw bad('freeDesign');
  return redactText(v).trim() || null;
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const submitHearing: Handler = async (ctx) => {
  const g = gate(ctx, true);
  const runId = runIdOf(ctx);
  const b = strictBody(ctx.body, ['answers', 'design', 'freeDesign'], ['answers']);
  const answers = cleanAnswers(b.answers), design = cleanDesign(b.design), free = cleanFree(b.freeDesign);
  if (!presentRuntime().flow || !presentRuntime().generator) throw featureOff();
  let fresh: { gen: number; seq: number } | null = null;
  const r = await ctx.idem(g.t, g.afro, async () => {
    const run = await loadOwn(g, runId);
    if (run.state === 'deleting') throw presentError('deleting');
    if (run.state !== 'fetched' && run.state !== 'hearing') {
      if (same(run.answers, answers) && same(run.designPick, design) && same(run.freeDesign, free)) return { ops: [], response: { statusCode: 200, body: { runId, gen: Number(run.runGen ?? 0) } as AttrValue } }; // double submit: same gen (request.ts:279)
      throw presentError('answers-locked');
    }
    await takeSlot(ctx, g, runId);
    const gen = Number(run.runGen ?? 0) + 1, seq = Number(run.flowSeq ?? 0) + 1;
    fresh = { gen, seq };
    const set: Obj = { state: 'generating', stage: 'brief', runGen: gen, flowSeq: seq, answers, brief: null, errorCode: null, execToken: null, leaseUntil: ctx.now + PRESENT_CAPS.leaseMs.brief, designPick: design, freeDesign: free };
    return { ops: [versionedUpdate(w(g.afro, g.uid, ctx.now), { table: 'main', key: presentKeys.run(g.afro, runId), expectedVersion: Number(run.ver ?? 1), set, what: 'present-run' })], response: { statusCode: 200, body: { runId, gen } as AttrValue } };
  });
  const f = fresh as { gen: number; seq: number } | null;
  if (!r.replayed && f) await startFlow(ctx, g, runId, { jobId: flowIdOf(runId, f.gen, f.seq), gen: f.gen, flow: 'brief' }, () => closeEnqueueFailure({ ports: ctx.ports, now: () => ctx.now, log: ctx.log }, g.afro, runId, f.gen, null));
  return fromIdem(r);
};
const retryStage: Handler = async (ctx) => {
  const g = gate(ctx, true);
  const runId = runIdOf(ctx);
  const b = strictBody(ctx.body, ['target'], ['target']);
  if (b.target !== 'analyze' && b.target !== 'brief' && b.target !== 'variants') throw bad('target');
  const target = b.target;
  if (target !== 'analyze' && (!presentRuntime().flow || !presentRuntime().generator)) throw featureOff();
  let plan: { gen: number; seq: number; targets: { index: number; mobile: boolean; attempt: number }[]; brief: boolean } | null = null;
  const r = await ctx.idem(g.t, g.afro, async () => {
    const run = await loadOwn(g, runId);
    if (run.state === 'deleting') throw presentError('deleting');
    const gen = Number(run.runGen ?? 0);
    if (target === 'analyze') return { ops: [], response: { statusCode: 200, body: { runId, gen, variants: [] } as unknown as AttrValue } }; // analyze was removed (request.ts:339): no AI, no reservation
    const wc = w(g.afro, g.uid, ctx.now), seq = Number(run.flowSeq ?? 0) + 1;
    if (target === 'brief') {
      if (effectiveRun(run, [], ctx.now).state !== 'failed' || run.stage !== 'brief' || !run.answers) throw presentError('bad-state'); // an expired lease counts as failed (CR-M2)
      await takeSlot(ctx, g, runId);
      plan = { gen: gen + 1, seq, targets: [], brief: true };
      return { ops: [versionedUpdate(wc, { table: 'main', key: presentKeys.run(g.afro, runId), expectedVersion: Number(run.ver ?? 1), set: { state: 'generating', runGen: gen + 1, flowSeq: seq, errorCode: null, execToken: null, leaseUntil: ctx.now + PRESENT_CAPS.leaseMs.brief }, what: 'present-run' })], response: { statusCode: 200, body: { runId, gen: gen + 1, variants: [] } as unknown as AttrValue } };
    }
    if (run.stage !== 'variants' || !run.brief) throw presentError('bad-state');
    const wantsMobile = obj(run.brief).device === 'both'; // presentWantsMobile (presentContract.ts:693)
    const vs = await g.t.query({ table: 'main', pk: presentKeys.pk(g.afro, runId), skPrefix: 'V#', limit: 10 });
    const failed = effectiveRun(run, vs.items, ctx.now).rows.filter((v) => v.status === 'failed' && (v.mobile !== true || wantsMobile));
    if (failed.length === 0) throw presentError('bad-state');
    await takeSlot(ctx, g, runId);
    const targets = failed.map((v) => ({ index: Number(v.index), mobile: v.mobile === true, attempt: Number(v.attempt ?? 1) + 1 }));
    plan = { gen, seq, targets, brief: false };
    const ops: TxOp[] = failed.map((v, k) => versionedUpdate(wc, { table: 'main', key: { PK: String(v.PK), SK: String(v.SK) }, expectedVersion: Number(v.ver ?? 1), set: { status: 'queued', attempt: targets[k]!.attempt, errorCode: null, execToken: null, leaseUntil: ctx.now + PRESENT_CAPS.leaseMs.variant, checkStatus: 'pending', check: null }, remove: ['htmlS3Key', 'afterHtmlS3Key', 'screenshotS3Key'], what: 'present-variant' }));
    if (targets.some((x) => !x.mobile)) ops.push(versionedUpdate(wc, { table: 'main', key: presentKeys.run(g.afro, runId), expectedVersion: Number(run.ver ?? 1), set: { state: 'generating', errorCode: null, flowSeq: seq, leaseUntil: ctx.now + PRESENT_CAPS.leaseMs.variant }, what: 'present-run' })); // mobile-only retries leave the run state (request.ts:366-367)
    else ops.push({ op: 'Check', table: 'main', key: presentKeys.run(g.afro, runId), cond: { kind: 'exists' }, label: 'state:present-run' });
    return { ops, response: { statusCode: 200, body: { runId, gen, variants: targets.filter((x) => !x.mobile).map((x) => x.index), mobiles: targets.filter((x) => x.mobile).map((x) => x.index) } as unknown as AttrValue } };
  });
  const p = plan as { gen: number; seq: number; targets: { index: number; mobile: boolean; attempt: number }[]; brief: boolean } | null;
  if (!r.replayed && p) await startFlow(ctx, g, runId, { jobId: flowIdOf(runId, p.gen, p.seq), gen: p.gen, flow: p.brief ? 'brief' : 'variants', targets: p.targets }, () => closeEnqueueFailure({ ports: ctx.ports, now: () => ctx.now, log: ctx.log }, g.afro, runId, p.gen, p.brief ? null : p.targets));
  return fromIdem(r);
};

// ---- delete (idempotent, bounded, resumable) -----------------------------------------------------------------------------------------
const pool = async <T,>(items: readonly T[], fn: (x: T) => Promise<void>): Promise<void> => {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(SWEEP.concurrency, items.length) }, async () => { for (;;) { const x = items[i++]; if (x === undefined) return; await fn(x); } }));
};
/** Objects first (a list sweep so orphans of failed Txs go too), then every item of the run PK, META LAST (a crash leaves a `deleting` run the owner can resume). */
async function sweepRun(t: DataPort, afro: string, runId: string, store: ObjectStore): Promise<{ deleted: number; objects: number; done: boolean }> {
  const out = { deleted: 0, objects: 0, done: false };
  const prefix = PRESENT_OBJ.prefix(afro, runId);
  for (;;) {
    const keys = (await store.list!(prefix, SWEEP.listPage)).filter((k) => k.startsWith(prefix));
    if (keys.length === 0) break;
    if (out.objects >= SWEEP.maxObjects) return out;
    await pool(keys, (k) => store.delete(k));
    out.objects += keys.length;
  }
  const metaKey = presentKeys.run(afro, runId);
  for (let batches = 0; ; batches++) {
    if (batches >= SWEEP.maxBatches) return out;
    const r = await t.query({ table: 'main', pk: presentKeys.pk(afro, runId), limit: SWEEP.itemBatch });
    const items = r.items.filter((it) => it.SK !== metaKey.SK);
    if (items.length === 0) break;
    await runTx(t, items.map((it): TxOp => ({ op: 'Delete', table: 'main', key: { PK: String(it.PK), SK: String(it.SK) }, label: 'delete:present' })));
    out.deleted += items.length;
  }
  await runTx(t, [{ op: 'Delete', table: 'main', key: metaKey, label: 'delete:present-run' }]);
  out.deleted += 1; out.done = true;
  return out;
}
const del: Handler = async (ctx) => {
  const g = gate(ctx, false); // delete stays possible when the feature is switched off (the data is the admin's to remove)
  const runId = runIdOf(ctx);
  const store = presentRuntime().objects?.(g.afro);
  if (!store || !store.list) throw featureOff(); // fail closed: a delete that cannot reach S3 would leave the files behind
  const jobId = presentJobIdFor(runId, 'delete', ctx.reqId as string);
  const r = await ctx.idem(g.t, g.afro, async () => {
    const run = await loadOwn(g, runId);
    const now = ctx.now;
    if (run.state !== 'deleting') await runTx(g.t, [versionedUpdate(w(g.afro, g.uid, now), { table: 'main', key: presentKeys.run(g.afro, runId), expectedVersion: Number(run.ver ?? 1), set: { state: 'deleting', deleting: true, execToken: null, leaseUntil: null }, what: 'present-run' })]); // workers' writes are discarded from here (steps Check state)
    const s = await sweepRun(g.t, g.afro, runId, store);
    ctx.log.info('present.delete', { fn: 'present.delete', deleted: s.deleted, objects: s.objects, done: s.done });
    const job: TxOp = { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:present-job', item: { ...presentKeys.job(g.afro, jobId), entity: 'PRESENT_JOB', schema_version: 1, jobId, kind: 'present.sweep', state: 'succeeded', by: g.uid, runId, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), result: { deleted: s.deleted, objects: s.objects, done: s.done }, ttl: Math.floor(now / 1000) + 30 * 86400 } };
    return { ops: [job], response: { statusCode: 202, body: { jobId, kind: 'present.sweep', statusUrl: statusUrl(jobId) } as unknown as AttrValue } };
  });
  return fromIdem(r);
};

// ---- avatar / photo ------------------------------------------------------------------------------------------------------------------
const avatarPut: Handler = async (ctx) => {
  const g = gate(ctx, true);
  const runId = runIdOf(ctx);
  const b = strictBody(ctx.body, ['publicId'], ['publicId']);
  let publicId: string | null = null;
  if (b.publicId !== null) {
    if (typeof b.publicId !== 'string') throw bad('publicId');
    const v = b.publicId.trim();
    if (v !== '') { if (/<\s*script|data-agent-id/i.test(v) || !PRESENT_AVATAR_ID_RE.test(v)) throw bad('publicId'); publicId = v; } // checkAvatarInput (siteAvatar.ts:54-61)
  }
  const r = await ctx.idem(g.t, g.afro, async () => {
    const run = await loadOwn(g, runId);
    if (run.state === 'deleting') throw presentError('deleting');
    const avatar = publicId === null ? null : { publicId, by: g.uid, at: ctx.now };
    const op = versionedUpdate(w(g.afro, g.uid, ctx.now), { table: 'main', key: presentKeys.run(g.afro, runId), expectedVersion: Number(run.ver ?? 1), ...(avatar ? { set: { avatar } } : { remove: ['avatar'] }), what: 'present-run' });
    return { ops: [op], response: { statusCode: 200, body: { avatar } as unknown as AttrValue } };
  });
  return fromIdem(r);
};
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const B64_MAX = Math.ceil(PRESENT_SIZE.photoBytes / 3) * 4;
const photoPut: Handler = async (ctx) => {
  const g = gate(ctx, true);
  const runId = runIdOf(ctx);
  const b = strictBody(ctx.body, ['slot', 'kind', 'usage', 'data'], ['slot', 'data']);
  if (typeof b.slot !== 'number' || !Number.isInteger(b.slot) || b.slot < 0 || b.slot >= PRESENT_SIZE.photosMax) throw bad('slot');
  const slot = b.slot;
  let up: { bytes: Buffer; kind: string; usage: string } | null = null;
  if (b.data !== null) {
    if (typeof b.data !== 'string' || b.data.length === 0 || b.data.length > B64_MAX || b.data.length % 4 !== 0 || !B64_RE.test(b.data) || (b.kind !== 'photo' && b.kind !== 'logo') || typeof b.usage !== 'string' || b.usage.length > PRESENT_SIZE.usageMax * 2) throw bad('data');
    const bytes = Buffer.from(b.data, 'base64');
    if (bytes.length === 0 || bytes.length > PRESENT_SIZE.photoBytes || sniffImageMime(bytes) !== 'image/webp') throw bad('data'); // photo.ts:28-30: webp only, <= 900 KB
    const usage = redactText(b.usage).trim();
    if (usage.length > PRESENT_SIZE.usageMax) throw bad('usage');
    up = { bytes, kind: b.kind, usage };
  } else if (b.kind !== undefined && b.kind !== 'photo' && b.kind !== 'logo') throw bad('kind');
  const store = presentRuntime().objects?.(g.afro);
  if (up && !store) throw featureOff();
  let oldKey: string | null = null;
  const r = await ctx.idem(g.t, g.afro, async () => {
    const run = await loadOwn(g, runId);
    if (run.state === 'deleting') throw presentError('deleting');
    if (run.state !== 'fetched' && run.state !== 'hearing') throw presentError('answers-locked'); // photo.ts:57
    const cur = (Array.isArray(run.photos) ? run.photos : []).map(obj).filter((p) => typeof p.slot === 'number' && p.slot !== slot).slice(0, PRESENT_SIZE.photosMax);
    oldKey = ((Array.isArray(run.photos) ? run.photos : []).map(obj).find((p) => p.slot === slot)?.s3Key as string | undefined) ?? null;
    let next: Obj[] = cur;
    if (up) {
      const sha = createHash('sha256').update(up.bytes).digest('hex');
      const s3Key = PRESENT_OBJ.photo(g.afro, runId, slot, sha, 'webp'); // content-addressed (deviation: spec photo-{slot}.webp): a lost race never changes a stored photo
      await store!.put(s3Key, new Uint8Array(up.bytes), 'image/webp'); // TX outside
      next = [...cur, { slot, kind: up.kind, usage: up.usage, mime: 'image/webp', bytes: up.bytes.length, sha256: sha, s3Key }];
      if (oldKey === s3Key) oldKey = null;
    }
    next.sort((a, c) => Number(a.slot) - Number(c.slot));
    const op = versionedUpdate(w(g.afro, g.uid, ctx.now), { table: 'main', key: presentKeys.run(g.afro, runId), expectedVersion: Number(run.ver ?? 1), ...(next.length ? { set: { photos: next } } : { remove: ['photos'] }), what: 'present-run' });
    return { ops: [op], response: { statusCode: 200, body: { photos: next.map((p) => ({ slot: p.slot, kind: p.kind, usage: p.usage, mime: p.mime, bytes: p.bytes })) } as unknown as AttrValue } };
  });
  const old = oldKey as string | null;
  if (!r.replayed && old && store) await store.delete(old).catch(() => ctx.log.warn('present.photo.delete_failed', { fn: 'present.photo' })); // after the commit; an orphan is swept by the run delete
  return fromIdem(r);
};

// ---- amend-6 reads ----------------------------------------------------------------------------------------------------------------------
/** GET /present/usage?month=YYYYMM (admin; Firebase presentUsage get/list = any admin, firestore.rules:1267). No cost fields on AWS (no ledger): runs + byDay. */
const usageGet: Handler = async (ctx) => {
  const g = gate(ctx, false);
  const m = ctx.query.month === undefined ? jstMonth(ctx.now) : ctx.query.month;
  if (typeof m !== 'string' || !/^20\d{2}(0[1-9]|1[0-2])$/.test(m)) throw bad('month');
  const it = await g.t.get('main', presentKeys.usage(g.afro, m));
  return { statusCode: 200, body: { month: m, runs: typeof it?.runs === 'number' ? it.runs : 0, byDay: obj(it?.byDay) } as unknown as AttrValue };
};
/** GET /present/runs/{id}/photos/{slot}: owner only (404 otherwise); presigned GET 120 s of the stored webp (Firebase presentParts photo-{slot}, owner get). */
const photoGet: Handler = async (ctx) => {
  const g = gate(ctx, false);
  const runId = runIdOf(ctx);
  const slot = Number(ctx.params.slot);
  if (!/^\d$/.test(ctx.params.slot ?? '') || slot >= PRESENT_SIZE.photosMax) throw notFound();
  const run = await loadOwn(g, runId);
  const ph = (Array.isArray(run.photos) ? run.photos : []).map(obj).find((x) => x.slot === slot);
  const store = presentRuntime().objects?.(g.afro);
  if (!ph || typeof ph.s3Key !== 'string' || !ph.s3Key.startsWith(PRESENT_OBJ.prefix(g.afro, runId))) throw notFound();
  if (!store) throw featureOff();
  return { statusCode: 200, body: { url: await store.presignGet(ph.s3Key, GET_URL_SEC), expiresInSec: GET_URL_SEC, slot, mime: ph.mime ?? 'image/webp', bytes: ph.bytes ?? null } as unknown as AttrValue };
};
void PRESENT_INDEXES;
export const presentHandlers: Record<string, Handler> = {
  'present.runs.create': create, 'present.runs.get': get, 'present.runs.list': list, 'present.runs.submitHearing': submitHearing, 'present.runs.retryStage': retryStage,
  'present.runs.delete': del, 'present.runs.avatar.put': avatarPut, 'present.runs.photo.put': photoPut, 'present.usage.get': usageGet, 'present.runs.photos.get': photoGet, 'present.jobs.get': jobsGet,
};
