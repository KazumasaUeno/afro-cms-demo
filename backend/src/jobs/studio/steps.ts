// U3e part 2: studio flow steps (Step Functions tasks: {step: brief | generate | finish | fail, envelope}). SP table 5.2:
//   start (API) -> brief -> Map[variant] generate -> finish ;  `fail` is the Catch target of brief / generate / finish.
// Every step is IDEMPOTENT per stage: a replayed step finds its state (run / run-variant item) and does nothing. A stage claims its own item (execToken + lease) with a version-conditioned write; every
// commit is ONE Tx guarded by Check ops (run still running, lock still held by THIS run) so a stale / superseded execution can never write a page (it logs `studio.write.discarded` at warn).
// External generators are ports (runtime.ts); unwired => the step throws FEATURE_OFF and SFN Catch runs `fail`. HTML is never stored in an item: S3 key = html/{variant}-g{gen}-{sha}.html (content-addressed).
import { createHash } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import { ORG_ID_RE, PROJECT_ID_RE } from '../../platform/keys.ts';
import { runTx } from '../../platform/tx.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { DataPort, DataPorts } from '../../api/common/data.ts';
import type { Logger } from '../../platform/redact.ts';
import type { MessageEnvelope } from '../../../contracts/index.ts';
import { CMS_TAG } from '../../api/cms/objects.ts';
import { META } from '../../api/project/common.ts';
import { STUDIO_IMAGE_LIMITS, studioImageRefs } from '../../shared/vendor/studioAiImages.ts';
import { validateStudioSavedVariant } from '../../shared/vendor/studioAiSaved.ts';
import { jobAdvanceOp, jobKey, iso } from '../ai/store.ts';
import { STUDIO_CAPS, STUDIO_OBJ, STUDIO_PAGE_KEY_RE, STUDIO_RUN_ID_RE, STUDIO_VARIANTS, studioKeys } from './model.ts';
import type { StudioVariant } from './model.ts';
import { studioRuntime } from './runtime.ts';

export interface StepDeps { ports: DataPorts; now(): number; log: Logger }
export type StepOutcome = { outcome: 'ok' | 'skip' | 'failed'; code?: string };
interface Ref { t: DataPort; org: string; p: string; k: string; runId: string; jobId: string; run: Item; requestId: string }
const w = (r: { org: string }, d: StepDeps) => ({ credential: 'tenant' as const, orgId: r.org, actorSub: 'system', now: d.now() });
const errCode = (e: unknown): string => (e instanceof ApiError ? e.code : 'INTERNAL');
const sha256 = (s: string | Uint8Array): string => createHash('sha256').update(s).digest('hex');
const featureOff = (): ApiError => new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
const obj = (v: unknown): Record<string, AttrValue> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, AttrValue>) : {});
const MAX_WRITE_TRIES = 6;
const isVariant = (v: unknown): v is StudioVariant => typeof v === 'string' && (STUDIO_VARIANTS as readonly unknown[]).includes(v);

async function resolve(d: StepDeps, env: MessageEnvelope): Promise<Ref | null> {
  const pl = env.payload as { jobId?: unknown; projectId?: unknown; pageKey?: unknown; runId?: unknown };
  if (!env.orgId || !ORG_ID_RE.test(env.orgId) || typeof pl.projectId !== 'string' || !PROJECT_ID_RE.test(pl.projectId) || typeof pl.pageKey !== 'string' || !STUDIO_PAGE_KEY_RE.test(pl.pageKey)
    || typeof pl.runId !== 'string' || !STUDIO_RUN_ID_RE.test(pl.runId) || typeof pl.jobId !== 'string' || !/^j[0-9a-f]{30}$/.test(pl.jobId)) throw new ApiError('VALIDATION_FAILED');
  const t = d.ports.tenant(env.orgId);
  const run = await t.get('main', studioKeys.run(env.orgId, pl.projectId, pl.pageKey, pl.runId));
  if (!run || (run.state !== 'queued' && run.state !== 'running')) { d.log.warn('studio.step_stale', { fn: 'studio.step' }); return null; } // finished / unknown: a replayed step does nothing
  return { t, org: env.orgId, p: pl.projectId, k: pl.pageKey, runId: pl.runId, jobId: pl.jobId, run, requestId: env.requestId };
}
/** The commit guards: this run is still running and still owns the project lock. */
const guards = (r: Ref): TxOp[] => [
  { op: 'Check', table: 'main', key: studioKeys.run(r.org, r.p, r.k, r.runId), cond: { kind: 'attrEquals', attr: 'state', value: 'running' }, label: 'state:studio-run' },
  { op: 'Check', table: 'main', key: studioKeys.lock(r.org, r.p), cond: { kind: 'attrEquals', attr: 'activeRunId', value: r.runId }, label: 'state:studio-lock' },
];
/** versionedCreate refuses `entity` / `gen` / `ttl` in attrs (server-owned): entity (and ttl) are stamped on the Put item afterwards. */
export function vcreate(c: { credential: 'tenant'; orgId: string; actorSub: string; now: number }, key: { PK: string; SK: string }, entity: string, attrs: Record<string, AttrValue>, what: string, ttl?: number): TxOp {
  const op = versionedCreate(c, { table: 'main', key, attrs, what });
  if (op.op === 'Put') { op.item.entity = entity; if (ttl !== undefined) op.item.ttl = ttl; }
  return op;
}
const retryable = (e: unknown): boolean => e instanceof ApiError && (e.code === 'CONFLICT' || e.code === 'VERSION_CONFLICT' || e.code === 'ALREADY_EXISTS');

/** brief: site text + site images -> BRIEF + IMG items. Replay (BRIEF of this run exists) = nothing. */
export async function briefStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const rt = studioRuntime();
  if (!rt.generator || !rt.objects || !rt.images) throw featureOff();
  const meta = await r.t.get('main', META(r.org, r.p));
  if (!meta || meta.archived === true) throw new ApiError('CONFLICT', { details: { reason: 'archived' } });
  const lock = await r.t.get('main', studioKeys.lock(r.org, r.p));
  if (!lock || lock.activeRunId !== r.runId) { d.log.warn('studio.write.discarded', { fn: 'studio.brief', why: 'lock-lost' }); return { outcome: 'skip' }; }
  const exist = await r.t.get('main', studioKeys.brief(r.org, r.p, r.k));
  if (exist && exist.runId === r.runId) return { outcome: 'skip' };
  if (r.run.state === 'queued') {
    await runTx(r.t, [versionedUpdate(w(r, d), { table: 'main', key: studioKeys.run(r.org, r.p, r.k, r.runId), expectedVersion: Number(r.run.ver ?? 1), set: { state: 'running' }, what: 'studio-run' })]);
    const job = await r.t.get('main', jobKey(r.org, r.p, r.jobId));
    const adv = job ? jobAdvanceOp({ orgId: r.org, actorSub: 'system', now: d.now() }, r.p, job, 'running') : null;
    if (adv) await runTx(r.t, [adv]);
  }
  const out = await rt.generator.brief({ orgId: r.org, projectId: r.p, pageKey: r.k, requestId: r.requestId });
  const store = rt.objects(r.org);
  const shas: { sha: string; role: string; mime: string; w: number; h: number; bytes: number }[] = [];
  for (const im of out.images.slice(0, STUDIO_IMAGE_LIMITS.perRun)) {
    const wk = STUDIO_OBJ.work(r.org, r.p, `${r.runId}-b${im.id}`);
    await store.put(wk, im.bytes, 'application/octet-stream', CMS_TAG.work);
    let enc: Awaited<ReturnType<typeof rt.images.reencode>>;
    try { enc = await rt.images.reencode({ org: r.org, pid: r.p, pageKey: r.k, srcKey: wk }); } catch { d.log.warn('studio.image.failed', { fn: 'studio.brief' }); continue; } // one bad image never fails the run (site-partial)
    await store.delete(wk).catch(() => d.log.warn('studio.work.delete_failed', { fn: 'studio.brief' }));
    if (!enc || shas.some((s) => s.sha === enc.sha)) continue;
    shas.push({ sha: enc.sha, role: im.role, mime: enc.mime, w: enc.w, h: enc.h, bytes: enc.bytes });
  }
  const ops: TxOp[] = [];
  for (const s of shas) {
    if (await r.t.get('main', studioKeys.image(r.org, r.p, r.k, s.sha))) continue; // content-addressed: same sha = same item
    ops.push(vcreate(w(r, d), studioKeys.image(r.org, r.p, r.k, s.sha), 'STUDIO_IMAGE', { sha: s.sha, role: s.role, source: 'site', mime: s.mime, w: s.w, h: s.h, bytes: s.bytes, runId: r.runId  }, 'studio-image'));
  }
  const attrs: Record<string, AttrValue> = { runId: r.runId, brief: out.brief as unknown as AttrValue, siteText: out.siteText.slice(0, 12_000), siteStatus: out.siteStatus, images: shas.map((s) => ({ sha: s.sha, role: s.role })) };
  ops.push(exist ? versionedUpdate(w(r, d), { table: 'main', key: studioKeys.brief(r.org, r.p, r.k), expectedVersion: Number(exist.ver ?? 1), set: attrs, what: 'studio-brief' })
    : vcreate(w(r, d), studioKeys.brief(r.org, r.p, r.k), 'STUDIO_BRIEF', { ...attrs  }, 'studio-brief'));
  await runTx(r.t, [...guards(r), ...ops]);
  d.log.info('studio.brief', { fn: 'studio.brief', images: shas.length, siteStatus: out.siteStatus });
  return { outcome: 'ok' };
}

const replaceNumericIds = (html: string, map: Map<number, string>): string =>
  html.replace(/(?<=[\s"'/])(data-p(?:img|bg))\s*=\s*"(\d{1,4})"/gi, (_m, attr: string, id: string) => `${attr}="${map.get(Number(id)) ?? ''}"`);

/** generate (one variant): claim -> model -> re-encode images -> validate -> S3 -> ONE guarded Tx (slot item + page variants.{v} + run-variant done). */
export async function generateStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const variant = (env.payload as { variant?: unknown }).variant;
  if (!isVariant(variant)) throw new ApiError('VALIDATION_FAILED');
  const rt = studioRuntime();
  if (!rt.generator || !rt.objects || !rt.images) throw featureOff();
  const vKey = studioKeys.runVar(r.org, r.p, r.k, r.runId, variant);
  const rv = await r.t.get('main', vKey);
  if (!rv) return { outcome: 'skip' }; // not part of this run
  if (rv.status === 'done' || rv.status === 'failed') return { outcome: 'skip' }; // replay of a finished stage
  if (rv.status === 'running' && typeof rv.leaseUntil === 'number' && rv.leaseUntil > d.now()) { d.log.warn('studio.generate.busy', { fn: 'studio.generate', variant }); return { outcome: 'skip' }; }
  const attempt = Number(rv.attempt ?? 1);
  const token = sha256(`${r.runId}|${variant}|${attempt}|${d.now()}`).slice(0, 32);
  const claim = versionedUpdate(w(r, d), { table: 'main', key: vKey, expectedVersion: Number(rv.ver ?? 1), set: { status: 'running', execToken: token, leaseUntil: d.now() + STUDIO_CAPS.leaseMs }, what: 'studio-run-var' });
  try { await runTx(r.t, [...guards(r), claim]); } catch (e) { if (retryable(e)) { d.log.warn('studio.generate.claim_lost', { fn: 'studio.generate', variant }); return { outcome: 'skip' }; } throw e; }
  const meta = await r.t.get('main', META(r.org, r.p));
  if (!meta || meta.archived === true) return failVariant(d, r, variant, token, 'archived');
  const brief = await r.t.get('main', studioKeys.brief(r.org, r.p, r.k));
  if (!brief || brief.runId !== r.runId) return failVariant(d, r, variant, token, 'brief-missing');
  const gen = Number(r.run.runGen);
  let out: Awaited<ReturnType<NonNullable<typeof rt.generator>['generate']>>;
  try {
    out = await rt.generator.generate({ orgId: r.org, projectId: r.p, pageKey: r.k, variant, attempt, brief: obj(brief.brief), siteText: String(brief.siteText ?? ''), images: ((brief.images ?? []) as { sha: string; role: string }[]) });
  } catch (e) { d.log.warn('studio.generate.model_failed', { fn: 'studio.generate', variant, errorCode: errCode(e) }); return failVariant(d, r, variant, token, 'generate-failed'); }
  const store = rt.objects(r.org);
  const idMap = new Map<number, string>();
  const known = new Set<string>(((brief.images ?? []) as { sha: string }[]).map((x) => x.sha));
  const newImgs: { sha: string; role: string; mime: string; w: number; h: number; bytes: number }[] = [];
  for (const im of out.images.slice(0, STUDIO_IMAGE_LIMITS.perRun)) {
    const wk = STUDIO_OBJ.work(r.org, r.p, `${r.runId}-${variant}${im.id}`);
    try {
      await store.put(wk, im.bytes, 'application/octet-stream', CMS_TAG.work);
      const enc = await rt.images.reencode({ org: r.org, pid: r.p, pageKey: r.k, srcKey: wk });
      await store.delete(wk).catch(() => d.log.warn('studio.work.delete_failed', { fn: 'studio.generate' }));
      if (enc) { idMap.set(im.id, enc.sha); if (!known.has(enc.sha)) { known.add(enc.sha); newImgs.push({ sha: enc.sha, role: im.role, mime: enc.mime, w: enc.w, h: enc.h, bytes: enc.bytes }); } }
    } catch { d.log.warn('studio.image.failed', { fn: 'studio.generate', variant }); } // dropped image => empty slot, never a failed run
  }
  const html = replaceNumericIds(out.html, idMap);
  const refs = studioImageRefs(html);
  if (refs.some((x) => !known.has(x))) return failVariant(d, r, variant, token, 'unknown-image'); // a hex64 the run never stored (INV: refs come from the catalogue only)
  const bytes = Buffer.byteLength(html, 'utf8');
  const htmlSha = sha256(html);
  const slotName = (cur: unknown): 'a' | 'b' => (cur === 'a' ? 'b' : 'a');
  const sv = await validateStudioSavedVariant({ variant, slot: 'a', html, bytes, htmlSha256: htmlSha });
  if (!sv.ok) { d.log.warn('studio.generate.invalid', { fn: 'studio.generate', variant, codes: sv.codes.join(',') }); return failVariant(d, r, variant, token, 'invalid-html'); }
  let check: { status: 'ok' | 'notes'; codes: string[] } = { status: 'ok', codes: [] };
  try { check = await rt.generator.check({ html, variant }); } catch { d.log.warn('studio.check.failed', { fn: 'studio.generate', variant }); check = { status: 'notes', codes: ['check-failed'] }; }
  const htmlKey = STUDIO_OBJ.html(r.org, r.p, r.k, variant, gen, htmlSha);
  await store.put(htmlKey, new Uint8Array(Buffer.from(html, 'utf8')), 'text/plain; charset=utf-8'); // TX outside, content-addressed: a lost race leaves an orphan, never a changed page

  for (let i = 0; i < MAX_WRITE_TRIES; i++) {
    const [page, cur, run, vNow] = await Promise.all([r.t.get('main', studioKeys.page(r.org, r.p, r.k)), r.t.get('main', vKey), r.t.get('main', studioKeys.run(r.org, r.p, r.k, r.runId)), r.t.get('main', studioKeys.lock(r.org, r.p))]);
    if (!page || !cur || cur.execToken !== token || cur.status !== 'running' || run?.state !== 'running' || page.deleting === true) { d.log.warn('studio.write.discarded', { fn: 'studio.generate', variant, why: 'superseded' }); return { outcome: 'skip' }; }
    if (!vNow || vNow.activeRunId !== r.runId) { d.log.warn('studio.write.discarded', { fn: 'studio.generate', variant, why: 'lock-lost' }); return { outcome: 'skip' }; }
    const variants = obj(page.variants);
    const pv = obj(variants[variant]);
    if (typeof pv.curGen === 'number' && pv.curGen >= gen) { d.log.warn('studio.write.discarded', { fn: 'studio.generate', variant, why: 'older-gen' }); await finishVar(d, r, variant, token, cur, 'done', { discarded: true }); return { outcome: 'skip' }; }
    const slot = slotName(pv.cur);
    const slotKey = studioKeys.slot(r.org, r.p, r.k, variant, slot);
    const slotCur = await r.t.get('main', slotKey);
    const slotAttrs: Record<string, AttrValue> = { variant, slot, runGen: gen, runId: r.runId, htmlS3Key: htmlKey, bytes, htmlSha256: htmlSha, checkStatus: check.status, checkCodes: check.codes, images: refs.map((x) => ({ sha: x })), styleVersion: (r.run.styleVersion ?? null) as AttrValue };
    const nextPv: Record<string, AttrValue> = { cur: slot, prev: (pv.cur ?? null) as AttrValue, curGen: gen, curSha: htmlSha, prevGen: (pv.curGen ?? null) as AttrValue, last: 'ready', errorCode: null, checkStatus: check.status === 'ok' ? 'ok' : 'notes' };
    const ops: TxOp[] = [
      ...guards(r),
      slotCur ? versionedUpdate(w(r, d), { table: 'main', key: slotKey, expectedVersion: Number(slotCur.ver ?? 1), set: slotAttrs, what: 'studio-slot' })
        : vcreate(w(r, d), slotKey, 'STUDIO_VARIANT', { ...slotAttrs  }, 'studio-slot'),
      versionedUpdate(w(r, d), { table: 'main', key: studioKeys.page(r.org, r.p, r.k), expectedVersion: Number(page.ver ?? 1), set: { variants: { ...variants, [variant]: nextPv } }, what: 'studio-page' }),
      versionedUpdate(w(r, d), { table: 'main', key: vKey, expectedVersion: Number(cur.ver ?? 1), set: { status: 'done', errorCode: null, ...(typeof out.costJpy === 'number' ? { costJpy: out.costJpy } : {}) }, what: 'studio-run-var' }),
    ];
    for (const n of newImgs) if (!(await r.t.get('main', studioKeys.image(r.org, r.p, r.k, n.sha)))) ops.push(vcreate(w(r, d), studioKeys.image(r.org, r.p, r.k, n.sha), 'STUDIO_IMAGE', { sha: n.sha, role: n.role, source: 'generated', mime: n.mime, w: n.w, h: n.h, bytes: n.bytes, runId: r.runId  }, 'studio-image'));
    try { await runTx(r.t, ops); d.log.info('studio.generate', { fn: 'studio.generate', variant, bytes, images: refs.length, check: check.status }); return { outcome: 'ok' }; } catch (e) {
      if (retryable(e) && i < MAX_WRITE_TRIES - 1) { d.log.warn('studio.generate.write_retry', { fn: 'studio.generate', variant, attempt: i }); continue; } // a sibling variant moved the page item
      throw e;
    }
  }
  return failVariant(d, r, variant, token, 'write-conflict');
}

async function finishVar(d: StepDeps, r: Ref, variant: StudioVariant, token: string, cur: Item, status: 'done' | 'failed', extra: Record<string, AttrValue> = {}): Promise<void> {
  await runTx(r.t, [versionedUpdate(w(r, d), { table: 'main', key: studioKeys.runVar(r.org, r.p, r.k, r.runId, variant), expectedVersion: Number(cur.ver ?? 1), set: { status, ...extra }, what: 'studio-run-var' })]).catch((e) => { if (!retryable(e)) throw e; });
  void token;
}
/** A variant that cannot be produced is a RESULT, not an exception: the run-variant is failed, the page keeps its previous generation, and the other variants go on. */
async function failVariant(d: StepDeps, r: Ref, variant: StudioVariant, token: string, code: string): Promise<StepOutcome> {
  for (let i = 0; i < MAX_WRITE_TRIES; i++) {
    const [page, cur] = await Promise.all([r.t.get('main', studioKeys.page(r.org, r.p, r.k)), r.t.get('main', studioKeys.runVar(r.org, r.p, r.k, r.runId, variant))]);
    if (!page || !cur || cur.execToken !== token) return { outcome: 'skip' };
    const variants = obj(page.variants);
    const ops: TxOp[] = [
      versionedUpdate(w(r, d), { table: 'main', key: studioKeys.page(r.org, r.p, r.k), expectedVersion: Number(page.ver ?? 1), set: { variants: { ...variants, [variant]: { ...obj(variants[variant]), last: 'failed', errorCode: code } } }, what: 'studio-page' }),
      versionedUpdate(w(r, d), { table: 'main', key: studioKeys.runVar(r.org, r.p, r.k, r.runId, variant), expectedVersion: Number(cur.ver ?? 1), set: { status: 'failed', errorCode: code }, what: 'studio-run-var' }),
    ];
    try { await runTx(r.t, ops); return { outcome: 'failed', code }; } catch (e) { if (!retryable(e) || i === MAX_WRITE_TRIES - 1) throw e; }
  }
  return { outcome: 'failed', code };
}

/** Closes the run ONCE: run state, page status, lock, JOB. `code` set => the unfinished variants are failed with it (Catch path). Replay (run already closed) = skip. */
async function closeRun(d: StepDeps, r: Ref, code?: string): Promise<StepOutcome> {
  const now = d.now();
  for (let i = 0; i < MAX_WRITE_TRIES; i++) {
    const run = await r.t.get('main', studioKeys.run(r.org, r.p, r.k, r.runId));
    if (!run || (run.state !== 'queued' && run.state !== 'running')) return { outcome: 'skip' };
    const [page, lock, job, ...rvs] = await Promise.all([r.t.get('main', studioKeys.page(r.org, r.p, r.k)), r.t.get('main', studioKeys.lock(r.org, r.p)), r.t.get('main', jobKey(r.org, r.p, r.jobId)), ...(run.variants as StudioVariant[]).map((v) => r.t.get('main', studioKeys.runVar(r.org, r.p, r.k, r.runId, v)))]);
    const vs = run.variants as StudioVariant[];
    const ops: TxOp[] = [];
    const failedNow = new Set<string>();
    rvs.forEach((rv, idx) => {
      if (!rv) return;
      if (rv.status !== 'done' && rv.status !== 'failed') { failedNow.add(vs[idx]!); ops.push(versionedUpdate(w(r, d), { table: 'main', key: studioKeys.runVar(r.org, r.p, r.k, r.runId, vs[idx]!), expectedVersion: Number(rv.ver ?? 1), set: { status: 'failed', errorCode: code ?? 'unfinished' }, what: 'studio-run-var' })); }
    });
    const failedVars = vs.filter((v, idx) => failedNow.has(v) || rvs[idx]?.status === 'failed');
    let pageStatus = 'failed';
    if (page) {
      const variants = { ...obj(page.variants) };
      for (const v of failedNow) variants[v] = { ...obj(variants[v]), last: 'failed', errorCode: code ?? 'unfinished' };
      const ready = STUDIO_VARIANTS.every((v) => obj(variants[v]).last === 'ready');
      const anyCur = STUDIO_VARIANTS.some((v) => obj(variants[v]).cur === 'a' || obj(variants[v]).cur === 'b');
      pageStatus = ready ? 'ready' : anyCur ? 'partial' : 'failed';
      ops.push(versionedUpdate(w(r, d), { table: 'main', key: studioKeys.page(r.org, r.p, r.k), expectedVersion: Number(page.ver ?? 1), set: { variants, status: pageStatus, ...(pageStatus !== 'failed' ? { basis: (run.basis ?? null) as AttrValue } : {}) }, what: 'studio-page' }));
    }
    if (lock && lock.activeRunId === r.runId) ops.push(versionedUpdate(w(r, d), { table: 'main', key: studioKeys.lock(r.org, r.p), expectedVersion: Number(lock.ver ?? 1), set: { activeRunId: null, activePageKey: null, lockUntil: 0 }, what: 'studio-lock' }));
    const state = failedVars.length === vs.length || pageStatus === 'failed' ? 'failed' : 'done';
    ops.push(versionedUpdate(w(r, d), { table: 'main', key: studioKeys.run(r.org, r.p, r.k, r.runId), expectedVersion: Number(run.ver ?? 1), set: { state, ...(code ? { errorCode: code } : {}), finishedAt: iso(now) }, what: 'studio-run' }));
    const adv = job ? jobAdvanceOp({ orgId: r.org, actorSub: 'system', now }, r.p, job, state === 'done' ? 'succeeded' : 'failed', state === 'done'
      ? { result: { runId: r.runId, variants: vs.join(','), reused: false, pageStatus, failedVariants: failedVars.length } }
      : { error: { code: 'INTERNAL', message: code ?? 'studio-run-failed', requestId: r.requestId } }) : null;
    if (adv) ops.push(adv);
    try { await runTx(r.t, ops); } catch (e) { if (retryable(e) && i < MAX_WRITE_TRIES - 1) continue; throw e; }
    d.log[state === 'done' ? 'info' : 'warn']('studio.run_closed', { fn: 'studio.finish', state, pageStatus, failedVariants: failedVars.length, ...(code ? { errorCode: code.slice(0, 40) } : {}) });
    return { outcome: state === 'done' ? 'ok' : 'failed', ...(code ? { code } : {}) };
  }
  throw new ApiError('CONFLICT');
}
export async function finishStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> { const r = await resolve(d, env); return r ? closeRun(d, r) : { outcome: 'skip' }; }
/** SFN Catch error -> a short fixed code (never the cause text). */
const catchCode = (error: unknown): string => {
  if (error === undefined) return 'flow-failed';
  if (error instanceof ApiError) return error.code === 'INTERNAL' ? 'flow-failed' : error.code;
  const s = typeof error === 'string' ? error : JSON.stringify(error ?? '');
  return s.includes('States.Timeout') ? 'lease-expired' : s.includes('FEATURE_OFF') ? 'unavailable' : 'flow-failed';
};
/** Fails ONE run-variant (the Catch of a Map item carries payload.variant): the page keeps its previous generation, the siblings go on, `finish` closes the run. No execToken needed: the Catch means that execution is over. */
async function failVariantByCatch(d: StepDeps, r: Ref, variant: StudioVariant, code: string): Promise<StepOutcome> {
  for (let i = 0; i < MAX_WRITE_TRIES; i++) {
    const [page, cur, run] = await Promise.all([r.t.get('main', studioKeys.page(r.org, r.p, r.k)), r.t.get('main', studioKeys.runVar(r.org, r.p, r.k, r.runId, variant)), r.t.get('main', studioKeys.run(r.org, r.p, r.k, r.runId))]);
    if (!cur || !page || (run?.state !== 'running' && run?.state !== 'queued') || cur.status === 'done' || cur.status === 'failed') return { outcome: 'skip' };
    const variants = obj(page.variants);
    try {
      await runTx(r.t, [
        versionedUpdate(w(r, d), { table: 'main', key: studioKeys.page(r.org, r.p, r.k), expectedVersion: Number(page.ver ?? 1), set: { variants: { ...variants, [variant]: { ...obj(variants[variant]), last: 'failed', errorCode: code } } }, what: 'studio-page' }),
        versionedUpdate(w(r, d), { table: 'main', key: studioKeys.runVar(r.org, r.p, r.k, r.runId, variant), expectedVersion: Number(cur.ver ?? 1), set: { status: 'failed', errorCode: code, execToken: null }, what: 'studio-run-var' }),
      ]);
      d.log.warn('studio.variant_failed', { fn: 'studio.fail', variant, errorCode: code.slice(0, 40) });
      return { outcome: 'failed', code };
    } catch (e) { if (!retryable(e) || i === MAX_WRITE_TRIES - 1) throw e; }
  }
  return { outcome: 'failed', code };
}
export async function failStep(d: StepDeps, env: MessageEnvelope, error?: unknown): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const code = catchCode(error);
  const variant = (env.payload as { variant?: unknown }).variant;
  if (isVariant(variant)) return failVariantByCatch(d, r, variant, code); // CR-M1: a Map item's Catch fails only that variant; brief / finish Catch (no variant) closes the whole run
  return closeRun(d, r, code);
}
/** Same close for the API when the flow could not start (enqueue failure): exported for start.ts. */
export const closeStudioRun = closeRun;
export type StudioRef = Ref;
