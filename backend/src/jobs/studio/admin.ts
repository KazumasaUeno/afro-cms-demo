// U3e part 2c: the studio read + admin routes. Parity: afro-cms-demo functions/src/studioAi/handlers.ts @ origin/main
//   handleGetStatus :80-105 (staff: admin or member developer; canEditTargets = admin or INTERNAL developer), handleSaveTargets :109-148 (admin + internal developer, flag AFTER the permission, archived, expectSeq, <= 60 overrides, log doc),
//   handleDeletePage :276-331 (admin; design-locked; purge lock => busy; another delete / deleting page => busy; page 'deleting' mark + project lock; children first, the marked page doc LAST),
//   handleResetStyle :333-357 (admin; flag; archived; design-locked; live lock => busy; missing style => 0; version mismatch => conflict; version + 1, variants/source null),
//   handlePurgeProject :359-393 (admin; confirm == projectId; a live purge lock of another => busy; lock kept to the end; the studio family (lock last) deleted).
// Permission: the route clause (ADM / DEVi, pipeline) runs BEFORE these handlers; the handlers only add the feature switch (503 FEATURE_OFF after it) and state checks.
// Deltas vs Firebase: (1) the heavy routes (page delete, purge) are idempotent + RESUMABLE: bounded work per call (items / objects); an unfinished call keeps its lock + mark (owner = the admin) and answers the 202 JobRef with result.done=false:
// the admin calls again (a new Idempotency-Key) and the sweep continues; a replay of the SAME key returns the stored answer. (2) STUDIO#RATE# counters are kept by purge (they expire by ttl; deleting them would reset the 10 / h cap).
// (3) No cost ledger (open reservations): not part of the AWS data model yet. (4) design work pins (PIN#) of a deleted page / purged project are NOT touched here (U8 pins; see backend/docs/TODO.md).
import { ApiError } from '../../platform/errors.ts';
import { page as pageOf, parsePageParams } from '../../platform/pagination.ts';
import { runTx } from '../../platform/tx.ts';
import { versionedUpdate } from '../../platform/versioned.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../../api/common/pipeline.ts';
import type { DataPort } from '../../api/common/data.ts';
import type { ObjectStore } from '../../api/cms/services.ts';
import { fromIdem } from '../../api/identity/util.ts';
import { view, ifMatchOf, saveDocOp } from '../../api/project/docs.ts';
import { K, bad, iso, loadEnv, metaStageCheck, pre, projectPk, strictBody, summaryOf, withArchivedGuard } from '../../api/project/common.ts';
import { deriveJobId, jobAdvanceOp, jobCreateOp, jobKey } from '../ai/store.ts';
import { STUDIO_OBJ, STUDIO_PAGE_KEY_RE, STUDIO_RUN_ID_RE, STUDIO_VARIANTS, studioKeys } from './model.ts';
import { studioRuntime } from './runtime.ts';
import { vcreate } from './steps.ts';

/** Lock ids / lengths (Firebase PURGE_LOCK_ID / DELETE_PAGE_LOCK_ID; the lock lengths are the Lambda-side timeouts + 60 s margin, the sweep is bounded per call). */
export const PURGE_LOCK_ID = 'purging';
export const DELETE_LOCK_ID = 'deleting-page';
const PURGE_LOCK_MS = 6 * 60_000;
const DELETE_LOCK_MS = 3 * 60_000;
/** Work per call (the API Lambda limit is 29 s): <= 20 Tx batches of 50 items and <= 400 objects; more => done=false and the admin calls again. */
export const SWEEP = { itemBatch: 50, maxBatches: 20, maxObjects: 400, listPage: 100, concurrency: 10 } as const;
const MAX_TARGET_CHANGES = 60;
/** Every item family under STUDIO# that purge removes (RATE is kept; META holds TARGETS / STYLE / LOCK, the lock is kept to the end). A new family must be added here (test: purge removes one item of each). */
export const STUDIO_FAMILIES = ['STUDIO#ACK#', 'STUDIO#TLOG#', 'STUDIO#PC#', 'STUDIO#PG#', 'STUDIO#META#'] as const;

type Obj = Record<string, AttrValue>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const featureOff = (): ApiError => new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
const statusUrl = (p: string, jobId: string): string => `/projects/${p}/jobs/${jobId}`;
const lockLive = (lock: Item | null, now: number): boolean => !!lock && typeof lock.activeRunId === 'string' && lock.activeRunId !== '' && num(lock.lockUntil) > now;
const designLocked = (meta: Item): boolean => { const d = summaryOf(meta, 'design'); return !!d && d.status !== undefined && d.status !== 'draft' && d.status !== 'none'; };
const objectsOf = (org: string): ObjectStore => { const f = studioRuntime().objects; if (!f) throw featureOff(); return f(org); }; // fail closed: a purge that cannot reach S3 would leave the data behind
const keyOf = (it: Item): { PK: string; SK: string } => ({ PK: String(it.PK), SK: String(it.SK) });
const mimeExt = (m: unknown): 'webp' | 'jpg' | 'png' | null => (m === 'image/webp' ? 'webp' : m === 'image/jpeg' ? 'jpg' : m === 'image/png' ? 'png' : null);

// ---- reads --------------------------------------------------------------------------------------------------------------------------

/** GET studio-ai (staff: admin or an assigned developer; the route clause did the permission). Firebase getStudioAiStatus + what its client read straight from Firestore (targets / style / lock / pages). */
const getStatus: Handler = async (ctx) => {
  const e = await loadEnv(ctx);
  const enabled = studioRuntime().mode !== 'off';
  const live = e.meta.archived !== true;
  const admin = ctx.actor.role === 'admin';
  const internal = admin || ctx.actor.affiliation === 'internal'; // Firebase: admin or a developer whose account is internal (partner developers read, never edit the targets)
  const out: Record<string, AttrValue> = { enabled, canGenerate: enabled && admin && live, canEditTargets: enabled && internal && live, monthJpy: null, stitch: null };
  if (!enabled) return { statusCode: 200, body: out };
  const now = ctx.now;
  const [tg, st, lock, pages] = await Promise.all([e.t.get('main', K(e.org, e.p, 'STUDIO', 'META', 'TARGETS')), e.t.get('main', K(e.org, e.p, 'STUDIO', 'META', 'STYLE')), e.t.get('main', studioKeys.lock(e.org, e.p)), e.t.query({ table: 'main', pk: projectPk(e.org, e.p), skPrefix: 'STUDIO#PG#', limit: 100 })]);
  out.targets = { seq: num(tg?.seq), overrides: obj(tg?.overrides), ver: tg ? num(tg.ver) || 1 : 1 };
  out.style = { version: st && typeof st.version === 'number' ? st.version : null };
  out.lock = lockLive(lock, now) ? { active: true, pageKey: (lock!.activePageKey ?? null) as AttrValue, until: iso(num(lock!.lockUntil)) } : { active: false };
  // CR-M2: a page left `running` by a run whose lock has expired (the whole execution timed out and `fail` never ran) is shown as failed; a new start is already allowed once the lock lapsed (start.ts staleRun)
  const stuck = (it: Item): boolean => it.status === 'running' && !(lockLive(lock, now) && lock!.activeRunId === it.lastRunId);
  const vview = (it: Item): AttrValue => { const v = obj(it.variants); return Object.fromEntries(Object.entries(v).map(([k, x]) => { const o = obj(x); return [k, o.last === 'queued' || o.last === 'running' ? { ...o, last: 'failed', errorCode: 'lease-expired' } : o]; })) as unknown as AttrValue; };
  out.pages = pages.items.map((it) => ({ pageKey: it.pageKey ?? null, status: stuck(it) ? 'failed' : it.status ?? null, runSeq: num(it.runSeq), lastRunId: it.lastRunId ?? null, basis: it.basis ?? null, variants: it.variants == null ? null : stuck(it) ? vview(it) : it.variants, deleting: it.deleting === true && num(it.deletingUntil) > now })) as unknown as AttrValue;
  return { statusCode: 200, body: out, version: out.targets && typeof (out.targets as Obj).ver === 'number' ? ((out.targets as Obj).ver as number) : 1 };
};

/** GET studio-ai/parts?pageKey= (admin only): the page's brief / image catalogue / variant slots / run items (the "parts" Firebase kept under studioAiPages/{k}/studioAiParts). No HTML, no S3 keys. */
const listParts: Handler = async (ctx) => {
  const k = ctx.query.pageKey;
  if (typeof k !== 'string' || !STUDIO_PAGE_KEY_RE.test(k)) throw bad('pageKey');
  const { limit, cursor } = parsePageParams(ctx.query);
  const e = await loadEnv(ctx);
  const r = await e.t.query({ table: 'main', pk: projectPk(e.org, e.p), skPrefix: `STUDIO#PC#${k}#`, limit, ...(cursor ? { cursor } : {}) });
  const items = r.items.map((it) => { const v = view(it); delete v.htmlS3Key; return v; });
  return { statusCode: 200, body: pageOf(items, r.nextCursor) };
};

// ---- targets ------------------------------------------------------------------------------------------------------------------------

/** PUT studio-ai/targets (admin + INTERNAL developer, clause DEVi). Body {changes:[{pageKey, on: true|false|null(reset to the default)}]}; If-Match-Version = the targets ver (missing item = 1). */
const putTargets: Handler = async (ctx) => {
  const b = strictBody(ctx.body, ['changes'], ['changes']);
  const raw = b.changes;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_TARGET_CHANGES) throw bad('changes');
  const seen = new Set<string>();
  const changes = raw.map((c) => {
    const o = obj(c);
    if (Object.keys(o).some((k) => k !== 'pageKey' && k !== 'on') || typeof o.pageKey !== 'string' || !STUDIO_PAGE_KEY_RE.test(o.pageKey) || seen.has(o.pageKey) || (o.on !== null && typeof o.on !== 'boolean')) throw bad('changes');
    seen.add(o.pageKey);
    return { pageKey: o.pageKey, on: o.on as boolean | null };
  });
  const expected = ifMatchOf(ctx);
  if (studioRuntime().mode === 'off') throw featureOff(); // after the permission clause (the pipeline): a non-staff caller never learns the switch
  const e0 = await loadEnv(ctx);
  if (e0.meta.archived === true) throw pre('archived');
  const { org, p, t } = e0;
  const r = await ctx.idem(t, org, async () => {
    const meta = (await t.get('main', { PK: projectPk(org, p), SK: 'META' })) ?? e0.meta;
    if (meta.archived === true) throw pre('archived');
    const e = { ...e0, meta };
    const key = K(org, p, 'STUDIO', 'META', 'TARGETS');
    const cur = await t.get('main', key);
    const overrides: Obj = { ...obj(cur?.overrides) };
    for (const c of changes) { if (c.on === null) delete overrides[c.pageKey]; else overrides[c.pageKey] = c.on; }
    if (Object.keys(overrides).length > MAX_TARGET_CHANGES) throw bad('changes');
    const seq = num(cur?.seq) + 1;
    const w = { credential: 'tenant' as const, orgId: org, actorSub: ctx.actor.sub, now: ctx.now };
    const save = saveDocOp(e, key, cur, expected, { overrides, seq, sitemapRevisionSeen: (summaryOf(meta, 'sitemap')?.approvedRevision ?? null) as AttrValue }, 'STUDIO_TARGETS', 'studio-targets');
    const log = vcreate(w, K(org, p, 'STUDIO', 'TLOG', String(seq).padStart(6, '0')), 'STUDIO_TLOG', { seq, changes: changes as unknown as AttrValue }, 'studio-tlog');
    ctx.log.info('studio.targets', { projectId: p, changes: changes.length, seq });
    return { ops: withArchivedGuard(e, [save.op, log]), response: { statusCode: 200, body: { seq, ver: save.ver } as unknown as AttrValue } };
  });
  return fromIdem(r);
};

// ---- style reset --------------------------------------------------------------------------------------------------------------------

/** POST studio-ai/style:reset (admin). Body {expectVersion}. A missing style = version 0 (nothing written). Every page turns stale by the styleVersion mismatch. */
const resetStyle: Handler = async (ctx) => {
  const b = strictBody(ctx.body, ['expectVersion'], ['expectVersion']);
  if (typeof b.expectVersion !== 'number' || !Number.isSafeInteger(b.expectVersion) || b.expectVersion < 0) throw bad('expectVersion');
  const expectVersion = b.expectVersion;
  if (studioRuntime().mode === 'off') throw featureOff();
  const e0 = await loadEnv(ctx);
  const { org, p, t } = e0;
  const r = await ctx.idem(t, org, async () => {
    const meta = (await t.get('main', { PK: projectPk(org, p), SK: 'META' })) ?? e0.meta;
    const e = { ...e0, meta };
    if (meta.archived === true) throw pre('archived');
    if (designLocked(meta)) throw pre('design-locked');
    const [style, lock] = await Promise.all([t.get('main', K(org, p, 'STUDIO', 'META', 'STYLE')), t.get('main', studioKeys.lock(org, p))]);
    if (lockLive(lock, ctx.now)) throw pre('project-busy');
    if (!style) return { ops: [], response: { statusCode: 200, body: { version: 0 } as unknown as AttrValue } };
    const cur = num(style.version);
    if (cur !== expectVersion) throw new ApiError('VERSION_CONFLICT');
    const w = { credential: 'tenant' as const, orgId: org, actorSub: ctx.actor.sub, now: ctx.now };
    const ops: TxOp[] = [
      versionedUpdate(w, { table: 'main', key: K(org, p, 'STUDIO', 'META', 'STYLE'), expectedVersion: Number(style.ver ?? 1), set: { version: cur + 1, variants: null, source: null, resetAt: iso(ctx.now), resetBy: ctx.actor.sub }, what: 'studio-style' }),
      metaStageCheck(e, 'design', summaryOf(meta, 'design') ?? {}), // the design lock decision above is pinned by metaRev (a stage that moved => 409)
      lock ? { op: 'Check', table: 'main', key: studioKeys.lock(org, p), cond: { kind: 'attrEquals', attr: 'ver', value: Number(lock.ver ?? 1) }, label: 'state:studio-lock' } : { op: 'Check', table: 'main', key: studioKeys.lock(org, p), cond: { kind: 'notExists' }, label: 'state:studio-lock' },
    ];
    ctx.log.info('studio.style.reset', { projectId: p, version: cur + 1 });
    return { ops, response: { statusCode: 200, body: { version: cur + 1 } as unknown as AttrValue } };
  });
  return fromIdem(r);
};

// ---- sweeps (page delete / purge) ---------------------------------------------------------------------------------------------------

interface SweepIn { t: DataPort; org: string; p: string; store: ObjectStore; objPrefix: string; skPrefixes: readonly string[]; keep: (it: Item) => boolean; log: (m: string, f: Record<string, string | number | boolean>) => void }
interface SweepOut { deleted: number; runs: number; objects: number; done: boolean }
async function pool<T>(items: readonly T[], fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(SWEEP.concurrency, items.length) }, async () => { for (;;) { const x = items[i++]; if (x === undefined) return; await fn(x); } }));
}
/** The S3 objects an item owns (htmlS3Key of a slot; the image of a catalogue item). Only keys under `prefix` are ever deleted. */
const ownedKeys = (org: string, p: string, it: Item, prefix: string): string[] => {
  const out: string[] = [];
  if (typeof it.htmlS3Key === 'string') out.push(it.htmlS3Key);
  if (it.entity === 'STUDIO_IMAGE' && typeof it.sha === 'string' && /^[0-9a-f]{64}$/.test(it.sha) && typeof it.PK === 'string') {
    const ext = mimeExt(it.mime), k = String(it.SK).split('#')[2];
    if (ext && k && STUDIO_PAGE_KEY_RE.test(k)) out.push(STUDIO_OBJ.img(org, p, k, it.sha, ext));
  }
  return out.filter((k) => k.startsWith(prefix));
};
/** Bounded, idempotent, resumable: objects first (list sweep, so orphans go too), then the items in batches (an item's own objects are removed with its batch). Query by PK + SK prefix only (no Scan). */
async function sweep(i: SweepIn): Promise<SweepOut> {
  const out: SweepOut = { deleted: 0, runs: 0, objects: 0, done: false };
  let listDone = !i.store.list; // a store without list: the items still name their objects (ownedKeys below)
  while (!listDone) {
    const keys = (await i.store.list!(i.objPrefix, SWEEP.listPage)).filter((k) => k.startsWith(i.objPrefix));
    if (keys.length === 0) { listDone = true; break; }
    if (out.objects >= SWEEP.maxObjects) break;
    await pool(keys, (k) => i.store.delete(k));
    out.objects += keys.length;
  }
  if (!listDone) { i.log('studio.sweep.partial', { stage: 'objects', objects: out.objects }); return out; }
  // each prefix is queried FROM THE START every time (the deleted items are gone, so no cursor is carried: a cursor over a shrinking set skips items); a prefix is finished when nothing deletable is left in its first page
  let batches = 0;
  for (const prefix of i.skPrefixes) {
    for (;;) {
      if (batches >= SWEEP.maxBatches) return (i.log('studio.sweep.partial', { stage: 'items', deleted: out.deleted }), out);
      const r = await i.t.query({ table: 'main', pk: projectPk(i.org, i.p), skPrefix: prefix, limit: SWEEP.itemBatch });
      const items = r.items.filter(i.keep);
      if (items.length === 0) break;
      batches += 1;
      const keys = items.flatMap((it) => ownedKeys(i.org, i.p, it, i.objPrefix));
      await pool(keys, (k) => i.store.delete(k));
      if (!i.store.list) out.objects += keys.length; // with a list sweep the objects were counted there
      await runTx(i.t, items.map((it): TxOp => ({ op: 'Delete', table: 'main', key: keyOf(it), label: 'delete:studio' })));
      out.deleted += items.length;
      out.runs += items.filter((it) => it.entity === 'STUDIO_RUN').length;
    }
  }
  out.done = true;
  if (!out.done) i.log('studio.sweep.partial', { stage: 'items', deleted: out.deleted });
  return out;
}
/** A live run holding the project lock is aborted: its run item leaves queued / running (its steps then skip) and its JOB fails, so nobody polls a job that can never finish. */
async function abortLiveRun(t: DataPort, org: string, p: string, lock: Item | null, now: number, actorSub: string, requestId: string): Promise<TxOp[]> {
  if (!lockLive(lock, now) || typeof lock!.activePageKey !== 'string' || !STUDIO_PAGE_KEY_RE.test(lock!.activePageKey) || typeof lock!.activeRunId !== 'string' || !STUDIO_RUN_ID_RE.test(lock!.activeRunId)) return [];
  const runKey = studioKeys.run(org, p, lock!.activePageKey, lock!.activeRunId);
  const run = await t.get('main', runKey);
  if (!run || (run.state !== 'queued' && run.state !== 'running')) return [];
  const w = { credential: 'tenant' as const, orgId: org, actorSub, now };
  const ops: TxOp[] = [versionedUpdate(w, { table: 'main', key: runKey, expectedVersion: Number(run.ver ?? 1), set: { state: 'deleting', errorCode: 'aborted' }, what: 'studio-run' })];
  const job = typeof run.jobId === 'string' ? await t.get('main', jobKey(org, p, run.jobId)) : null;
  const adv = job ? jobAdvanceOp(w, p, job, 'failed', { error: { code: 'INTERNAL', message: 'studio-run-aborted', requestId } }) : null;
  if (adv) ops.push(adv);
  return ops;
}
const lockOp = (org: string, p: string, lock: Item | null, actorSub: string, now: number, set: Obj): TxOp => {
  const w = { credential: 'tenant' as const, orgId: org, actorSub, now };
  return lock ? versionedUpdate(w, { table: 'main', key: studioKeys.lock(org, p), expectedVersion: Number(lock.ver ?? 1), set, what: 'studio-lock' }) : vcreate(w, studioKeys.lock(org, p), 'STUDIO_LOCK', set, 'studio-lock');
};
const doneResp = (p: string, jobId: string): { statusCode: number; body: AttrValue } => ({ statusCode: 202, body: { jobId, kind: 'studioAi.sweep', statusUrl: statusUrl(p, jobId) } as unknown as AttrValue });

// ---- page delete --------------------------------------------------------------------------------------------------------------------

/** DELETE studio-ai/pages/{id} (admin). 202 JobRef; job result {runs, done}. done=false => call again (the mark + lock are kept for the same admin). */
const deletePage: Handler = async (ctx) => {
  const k = ctx.params.id;
  if (typeof k !== 'string' || !STUDIO_PAGE_KEY_RE.test(k)) throw bad('id');
  const e0 = await loadEnv(ctx);
  const { org, p, t } = e0;
  const store = objectsOf(org);
  const jobId = deriveJobId(org, p, 'studioAi.pages.delete', ctx.reqId as string);
  const r = await ctx.idem(t, org, async () => {
    const now = ctx.now, actor = ctx.actor.sub;
    const meta = (await t.get('main', { PK: projectPk(org, p), SK: 'META' })) ?? e0.meta;
    const e = { ...e0, meta };
    if (meta.archived === true) throw pre('archived');
    if (designLocked(meta)) throw pre('design-locked');
    const pageKey = studioKeys.page(org, p, k);
    const [lock, pg] = await Promise.all([t.get('main', studioKeys.lock(org, p)), t.get('main', pageKey)]);
    if (lock?.activeRunId === PURGE_LOCK_ID) throw pre('project-busy');
    const live = lockLive(lock, now);
    if (live && lock!.activeRunId === DELETE_LOCK_ID && (lock!.owner !== actor || lock!.activePageKey !== k)) throw pre('project-busy'); // another delete is running (the same admin resumes the same page)
    if (pg?.deleting === true && num(pg.deletingUntil) > now && pg.deletingBy !== actor) throw pre('project-busy');
    const otherLive = live && lock!.activePageKey !== k && lock!.activeRunId !== DELETE_LOCK_ID;
    const until = now + DELETE_LOCK_MS;
    const w = { credential: 'tenant' as const, orgId: org, actorSub: actor, now };
    const acquire: TxOp[] = [metaStageCheck(e, 'design', summaryOf(meta, 'design') ?? {}), ...(await abortLiveRun(t, org, p, lock, now, actor, ctx.requestId))];
    if (pg) acquire.push(versionedUpdate(w, { table: 'main', key: pageKey, expectedVersion: Number(pg.ver ?? 1), set: { deleting: true, deletingUntil: until, deletingBy: actor }, what: 'studio-page' }));
    if (!otherLive) acquire.push(lockOp(org, p, lock, actor, now, { activeRunId: DELETE_LOCK_ID, activePageKey: k, lockUntil: until, owner: actor }));
    await runTx(t, acquire);
    const s = await sweep({ t, org, p, store, objPrefix: STUDIO_OBJ.pagePrefix(org, p, k), skPrefixes: [`STUDIO#PC#${k}#`], keep: () => true, log: (m, f) => ctx.log.warn(m, f) });
    const [lock2, pg2] = await Promise.all([t.get('main', studioKeys.lock(org, p)), t.get('main', pageKey)]);
    const ours = !otherLive && !!lock2 && lock2.activeRunId === DELETE_LOCK_ID && lock2.activePageKey === k && lock2.owner === actor;
    const ops: TxOp[] = [];
    if (s.done) {
      if (pg2) ops.push({ op: 'Delete', table: 'main', key: pageKey, label: 'delete:studio-page' }); // the marked page doc goes LAST (a start is refused by the mark until then)
      if (ours) ops.push(lockOp(org, p, lock2, actor, now, { activeRunId: null, activePageKey: null, lockUntil: 0, owner: null }));
    } else {
      if (pg2) ops.push(versionedUpdate(w, { table: 'main', key: pageKey, expectedVersion: Number(pg2.ver ?? 1), set: { deleting: true, deletingUntil: now + DELETE_LOCK_MS, deletingBy: actor }, what: 'studio-page' }));
      if (ours) ops.push(lockOp(org, p, lock2, actor, now, { lockUntil: now + DELETE_LOCK_MS }));
    }
    ops.push(jobCreateOp({ orgId: org, actorSub: actor, now }, p, jobId, 'studioAi.sweep', { state: 'succeeded', result: { runs: s.runs, deleted: s.deleted, objects: s.objects, done: s.done } as unknown as AttrValue }));
    ctx.log.info('studio.delete.page', { projectId: p, runs: s.runs, deleted: s.deleted, objects: s.objects, done: s.done });
    return { ops, response: doneResp(p, jobId) };
  });
  return fromIdem(r);
};

// ---- purge --------------------------------------------------------------------------------------------------------------------------

/** POST studio-ai:purge (admin). Body {confirm: projectId}. Deletes the whole STUDIO# family (ACK / TLOG / META / PC / PG; RATE kept, LOCK last) and the studio S3 prefix. 202 JobRef; result {deleted, objects, done}. */
const purge: Handler = async (ctx) => {
  const b = strictBody(ctx.body, ['confirm'], ['confirm']);
  const e0 = await loadEnv(ctx);
  if (b.confirm !== e0.p) throw bad('confirm');
  const { org, p, t } = e0;
  const store = objectsOf(org);
  const jobId = deriveJobId(org, p, 'studioAi.purge', ctx.reqId as string);
  const lockKey = studioKeys.lock(org, p);
  const r = await ctx.idem(t, org, async () => {
    const now = ctx.now, actor = ctx.actor.sub;
    const lock = await t.get('main', lockKey);
    if (lock?.activeRunId === PURGE_LOCK_ID && num(lock.lockUntil) > now && lock.owner !== actor) throw pre('project-busy'); // another purge: not overwritten (an expired one is taken over; the same admin resumes)
    const acquire: TxOp[] = [{ op: 'Check', table: 'main', key: { PK: projectPk(org, p), SK: 'META' }, cond: { kind: 'exists' }, label: 'state:meta' }, ...(await abortLiveRun(t, org, p, lock, now, actor, ctx.requestId)),
      lockOp(org, p, lock, actor, now, { activeRunId: PURGE_LOCK_ID, activePageKey: null, lockUntil: now + PURGE_LOCK_MS, owner: actor })];
    await runTx(t, acquire);
    const s = await sweep({ t, org, p, store, objPrefix: `t/${org}/p/${p}/studio/`, skPrefixes: STUDIO_FAMILIES, keep: (it) => it.SK !== lockKey.SK && !String(it.SK).startsWith('STUDIO#RATE#'), log: (m, f) => ctx.log.warn(m, f) });
    const lock2 = await t.get('main', lockKey);
    const ours = !!lock2 && lock2.activeRunId === PURGE_LOCK_ID && lock2.owner === actor;
    const ops: TxOp[] = [];
    if (ours) ops.push(s.done ? { op: 'Delete', table: 'main', key: lockKey, cond: { kind: 'attrEquals', attr: 'activeRunId', value: PURGE_LOCK_ID }, label: 'delete:studio-lock' } : lockOp(org, p, lock2, actor, now, { lockUntil: now + PURGE_LOCK_MS }));
    ops.push(jobCreateOp({ orgId: org, actorSub: actor, now }, p, jobId, 'studioAi.sweep', { state: 'succeeded', result: { deleted: s.deleted, objects: s.objects, done: s.done } as unknown as AttrValue }));
    ctx.log.info('studio.purge', { projectId: p, deleted: s.deleted, objects: s.objects, done: s.done });
    return { ops, response: doneResp(p, jobId) };
  });
  return fromIdem(r);
};

// ---- amend-6 reads: presigned GET (120 s) of a variant HTML / a work image. Tenant credential + tenant key (t/{org}/p/{pid}/studio/...). Never the key itself, never the HTML in a response.
const READ_URL_SEC = 120;
const notFound = (): ApiError => new ApiError('NOT_FOUND');
/** GET studio-ai/pages/{pageKey}/variants/{variant}: the CURRENT slot of the page variant. Firebase studioAiVariants get: admin or assigned developer (firestore.rules:519). */
const getVariant: Handler = async (ctx) => {
  const k = ctx.params.pageKey ?? '', v = ctx.params.variant ?? '';
  if (!STUDIO_PAGE_KEY_RE.test(k) || !(STUDIO_VARIANTS as readonly string[]).includes(v)) throw notFound();
  const e = await loadEnv(ctx);
  const pg = await e.t.get('main', studioKeys.page(e.org, e.p, k));
  const pv = obj(obj(pg?.variants)[v]);
  if (!pg || (pv.cur !== 'a' && pv.cur !== 'b')) throw notFound();
  const slot = await e.t.get('main', studioKeys.slot(e.org, e.p, k, v, pv.cur));
  if (!slot || typeof slot.htmlS3Key !== 'string' || !slot.htmlS3Key.startsWith(STUDIO_OBJ.pagePrefix(e.org, e.p, k))) throw notFound();
  const url = await objectsOf(e.org).presignGet(slot.htmlS3Key, READ_URL_SEC, { contentDisposition: 'attachment; filename="page.html"' });
  return { statusCode: 200, body: { url, expiresInSec: READ_URL_SEC, pageKey: k, variant: v, slot: pv.cur, gen: pv.curGen ?? null, sha: slot.htmlSha256 ?? null, bytes: slot.bytes ?? null, checkStatus: slot.checkStatus ?? null, checkCodes: slot.checkCodes ?? [], images: slot.images ?? [] } as unknown as AttrValue };
};
/** GET studio-ai/pages/{pageKey}/images/{sha}: a catalogued work image (STUDIO#PC#{k}#IMG#{sha}); firestore.rules:529. */
const getImage: Handler = async (ctx) => {
  const k = ctx.params.pageKey ?? '', sha = ctx.params.sha ?? '';
  if (!STUDIO_PAGE_KEY_RE.test(k) || !/^[0-9a-f]{64}$/.test(sha)) throw notFound();
  const e = await loadEnv(ctx);
  const it = await e.t.get('main', studioKeys.image(e.org, e.p, k, sha));
  const ext = mimeExt(it?.mime);
  if (!it || !ext) throw notFound();
  const url = await objectsOf(e.org).presignGet(STUDIO_OBJ.img(e.org, e.p, k, sha, ext), READ_URL_SEC);
  return { statusCode: 200, body: { url, expiresInSec: READ_URL_SEC, sha, mime: it.mime, w: it.w ?? null, h: it.h ?? null, bytes: it.bytes ?? null, role: it.role ?? null } as unknown as AttrValue };
};

export const studioAdminHandlers: Record<string, Handler> = {
  'projects.studioAi.get': getStatus,
  'projects.studioAi.parts.list': listParts,
  'projects.studioAi.targets.put': putTargets,
  'projects.studioAi.style.reset': resetStyle,
  'projects.studioAi.pages.delete': deletePage,
  'projects.studioAi.purge': purge,
  'projects.studioAi.pages.variants.get': getVariant,
  'projects.studioAi.pages.images.get': getImage,
};
