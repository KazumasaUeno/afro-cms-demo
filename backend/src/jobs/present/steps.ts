// U3e part 2d: present flow steps (Step Functions tasks: {step: start | brief | image2html | after | check | finalize | fail, envelope}). SP table 5.1:
//   start -> brief -> Map[target {index, mobile, attempt}]{ image2html -> after -> check(PC only) } -> finalize ;  `fail` = Catch of every task (payload.index present => that variant only).
// Every step is IDEMPOTENT: its state lives in the run META / V# item (status ladder queued -> generating -> checking -> ready|failed); a replayed step finds a later status and does nothing. Every commit is ONE Tx guarded by
// a Check on the run (gen unchanged, not deleting) and a version-conditioned write of the variant item (a stale / superseded execution logs `present.write.discarded` at warn and writes nothing).
// External model calls are ports (runtime.ts). S3 bodies are written BEFORE the Tx under per-attempt keys (a lost race leaves an orphan the run delete sweeps). No cost ledger yet (RES#): costJpy is only kept on the variant item.
import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import { ORG_ID_RE } from '../../platform/keys.ts';
import { runTx } from '../../platform/tx.ts';
import { versionedUpdate } from '../../platform/versioned.ts';
import type { AttrValue, Condition, Item, TxOp } from '../../platform/ports.ts';
import type { DataPort, DataPorts } from '../../api/common/data.ts';
import type { Logger } from '../../platform/redact.ts';
import type { MessageEnvelope } from '../../../contracts/index.ts';
import { sniffImageMime } from '../../shared/vendor/presentContract.ts';
import { unsafeAfterHtml } from '../../shared/vendor/afterHtml.ts';
import { vcreate } from '../studio/steps.ts';
import { PRESENT_CAPS, PRESENT_INDEXES, PRESENT_OBJ, PRESENT_RUN_ID_RE, PRESENT_SIZE, presentKeys } from './model.ts';
import { presentRuntime } from './runtime.ts';

export interface StepDeps { ports: DataPorts; now(): number; log: Logger }
export interface Target { index: number; mobile: boolean; attempt: number }
export type StepOutcome = { outcome: 'ok' | 'skip' | 'failed'; code?: string; flow?: string; targets?: Target[] };
interface Ref { t: DataPort; afro: string; runId: string; gen: number; run: Item; payload: Record<string, unknown> }
type Obj = Record<string, AttrValue>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const featureOff = (): ApiError => new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
const w = (r: { afro: string }, d: StepDeps) => ({ credential: 'tenant' as const, orgId: r.afro, actorSub: 'system', now: d.now() });
const retryable = (e: unknown): boolean => e instanceof ApiError && (e.code === 'CONFLICT' || e.code === 'VERSION_CONFLICT' || e.code === 'ALREADY_EXISTS');
const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const isTarget = (x: unknown): x is Target => { const o = obj(x); return typeof o.index === 'number' && (PRESENT_INDEXES as readonly number[]).includes(o.index) && typeof o.mobile === 'boolean' && Number.isInteger(o.attempt) && (o.attempt as number) >= 1; };

async function resolve(d: StepDeps, env: MessageEnvelope): Promise<Ref | null> {
  const pl = env.payload as Record<string, unknown>;
  if (!env.orgId || !ORG_ID_RE.test(env.orgId) || typeof pl.runId !== 'string' || !PRESENT_RUN_ID_RE.test(pl.runId) || !Number.isInteger(pl.gen) || (pl.gen as number) < 1) throw new ApiError('VALIDATION_FAILED');
  const t = d.ports.tenant(env.orgId);
  const run = await t.get('main', presentKeys.run(env.orgId, pl.runId));
  if (!run || run.deleting === true || run.state === 'deleting' || run.runGen !== pl.gen || (run.state !== 'generating' && run.state !== 'ready' && run.state !== 'failed')) { d.log.warn('present.step_stale', { fn: 'present.step' }); return null; } // deleted / superseded: a replay does nothing
  return { t, afro: env.orgId, runId: pl.runId, gen: pl.gen as number, run, payload: pl };
}
const guard = (r: Ref): TxOp => ({ op: 'Check', table: 'main', key: presentKeys.run(r.afro, r.runId), cond: { kind: 'all', of: [{ kind: 'attrEquals', attr: 'runGen', value: r.gen }, { kind: 'attrEqualsOrAbsent', attr: 'deleting', value: false }] } as Condition, label: 'state:present-run' });
const targetOf = (r: Ref): Target => { if (!isTarget(r.payload)) throw new ApiError('VALIDATION_FAILED'); return { index: r.payload.index as number, mobile: r.payload.mobile as boolean, attempt: r.payload.attempt as number }; };
const vKey = (r: Ref, x: Target) => presentKeys.variant(r.afro, r.runId, x.index, x.mobile);
const vRows = async (r: Ref): Promise<Item[]> => (await r.t.query({ table: 'main', pk: presentKeys.pk(r.afro, r.runId), skPrefix: 'V#', limit: 10 })).items;
const targetsOf = (rows: Item[]): Target[] => rows.filter((v) => v.status === 'queued').map((v) => ({ index: Number(v.index), mobile: v.mobile === true, attempt: Number(v.attempt ?? 1) }));
const store = (r: Ref) => { const rt = presentRuntime(); if (!rt.objects) throw featureOff(); return rt.objects(r.afro); };
const text = async (s: ReturnType<typeof store>, k: unknown): Promise<string | null> => { if (typeof k !== 'string') return null; const o = await s.get(k); return o ? Buffer.from(o.body).toString('utf8') : null; };

export async function startStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const flow = r.payload.flow === 'variants' ? 'variants' : 'brief';
  const targets = flow === 'variants' && Array.isArray(r.payload.targets) ? (r.payload.targets as unknown[]).filter(isTarget) : [];
  return { outcome: 'ok', flow, targets };
}

/** brief: Claude brief -> META.brief + the V# items (3 PC, +3 mobile when device == both). Replay (brief of this gen exists) = the queued targets again. */
export async function briefStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  if (r.run.state !== 'generating' || r.run.stage !== 'brief') return { outcome: 'skip', targets: r.run.stage === 'variants' ? targetsOf(await vRows(r)) : [] };
  const gen = presentRuntime().generator;
  if (!gen) throw featureOff();
  let out: Awaited<ReturnType<typeof gen.brief>>;
  try {
    out = await gen.brief({ runId: r.runId, gen: r.gen, kind: r.run.kind === 'new' ? 'new' : 'renewal', answers: obj(r.run.answers), outline: r.run.outline ?? null, targetHost: typeof r.run.targetHost === 'string' ? r.run.targetHost : null, designPick: r.run.designPick ?? null, freeDesign: typeof r.run.freeDesign === 'string' ? r.run.freeDesign : null });
    if (JSON.stringify(out.brief).length > 100_000) throw new Error('brief-too-large');
  } catch (e) { d.log.warn('present.brief.failed', { fn: 'present.brief', errorName: e instanceof Error ? e.name : 'unknown' }); await settle(d, r, 'brief-failed'); return { outcome: 'failed', code: 'brief-failed', targets: [] }; }
  const wc = w(r, d);
  const both = out.brief.device === 'both';
  const wanted: Target[] = [...PRESENT_INDEXES.map((i) => ({ index: i as number, mobile: false, attempt: 1 })), ...(both ? PRESENT_INDEXES.map((i) => ({ index: i as number, mobile: true, attempt: 1 })) : [])];
  const have = await vRows(r);
  const ops: TxOp[] = []; // the run META update below is version-conditioned (one op per item per Tx: no separate Check)
  for (const x of wanted) {
    const cur = have.find((v) => v.index === x.index && (v.mobile === true) === x.mobile);
    const attrs: Obj = { index: x.index, mobile: x.mobile, status: 'queued', attempt: 1, execToken: null, leaseUntil: d.now() + PRESENT_CAPS.leaseMs.variant, errorCode: null, checkStatus: 'pending', check: null };
    ops.push(cur ? versionedUpdate(wc, { table: 'main', key: vKey(r, x), expectedVersion: Number(cur.ver ?? 1), set: attrs, what: 'present-variant' }) : vcreate(wc, vKey(r, x), 'PRESENT_VAR', attrs, 'present-variant'));
  }
  ops.push(versionedUpdate(wc, { table: 'main', key: presentKeys.run(r.afro, r.runId), expectedVersion: Number(r.run.ver ?? 1), set: { brief: out.brief as unknown as AttrValue, stage: 'variants', errorCode: null, leaseUntil: d.now() + PRESENT_CAPS.leaseMs.variant }, what: 'present-run' }));
  await runTx(r.t, ops);
  d.log.info('present.brief', { fn: 'present.brief', variants: wanted.length });
  return { outcome: 'ok', targets: wanted };
}

async function failVariant(d: StepDeps, r: Ref, x: Target, code: string): Promise<StepOutcome> {
  for (let i = 0; i < 4; i++) {
    const v = await r.t.get('main', vKey(r, x));
    if (!v || v.attempt !== x.attempt || v.status === 'ready' || v.status === 'failed') return { outcome: 'skip' };
    try { await runTx(r.t, [guard(r), versionedUpdate(w(r, d), { table: 'main', key: vKey(r, x), expectedVersion: Number(v.ver ?? 1), set: { status: 'failed', errorCode: code, execToken: null }, what: 'present-variant' })]); d.log.warn('present.variant_failed', { fn: 'present.variant', code }); return { outcome: 'failed', code }; } catch (e) { if (!retryable(e)) throw e; }
  }
  return { outcome: 'failed', code };
}
const discard = (d: StepDeps, fn: string, why: string): StepOutcome => { d.log.warn('present.write.discarded', { fn, why }); return { outcome: 'skip' }; };

/** image2html: claim -> generator -> screenshot (render port; image.shrink over 4 MiB) -> S3 -> guarded Tx (keys on the V item; status stays generating). */
export async function image2htmlStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const x = targetOf(r);
  const rt = presentRuntime();
  if (!rt.generator) throw featureOff();
  const s = store(r);
  const v = await r.t.get('main', vKey(r, x));
  if (!v || v.attempt !== x.attempt) return { outcome: 'skip' };
  if (v.status !== 'queued' && !(v.status === 'generating' && !v.htmlS3Key && typeof v.leaseUntil === 'number' && v.leaseUntil <= d.now())) return { outcome: 'skip' }; // finished stage / a live sibling execution (lease)
  const token = randomBytes(16).toString('base64url');
  try { await runTx(r.t, [guard(r), versionedUpdate(w(r, d), { table: 'main', key: vKey(r, x), expectedVersion: Number(v.ver ?? 1), set: { status: 'generating', execToken: token, leaseUntil: d.now() + PRESENT_CAPS.leaseMs.variant }, what: 'present-variant' })]); } catch (e) { if (retryable(e)) return discard(d, 'present.image2html', 'claim-lost'); throw e; }
  let html: string; let shot: { bytes: Uint8Array; mime: string } | null = null; let costJpy: number | undefined;
  try {
    const before = await text(s, r.run.beforeS3Key);
    const photos = await Promise.all((Array.isArray(r.run.photos) ? r.run.photos : []).map(obj).map(async (p) => ({ slot: Number(p.slot), kind: String(p.kind), usage: String(p.usage ?? ''), mime: String(p.mime), bytes: (await s.get(String(p.s3Key)))?.body ?? new Uint8Array() })));
    const out = await rt.generator.image2html({ runId: r.runId, index: x.index, mobile: x.mobile, attempt: x.attempt, brief: obj(r.run.brief), beforeHtml: before, photos });
    html = out.html; costJpy = out.costJpy;
    if (typeof html !== 'string' || html.length === 0 || Buffer.byteLength(html, 'utf8') > PRESENT_SIZE.variantHtmlBytes) throw new Error('bad-html');
    shot = out.screenshot ?? (rt.render ? { bytes: (await rt.render.render(html, { width: x.mobile ? 390 : 1280, deviceScaleFactor: 1 })).png, mime: 'image/png' } : null);
  } catch (e) { d.log.warn('present.image2html.failed', { fn: 'present.image2html', errorName: e instanceof Error ? e.name : 'unknown' }); return failVariant(d, r, x, 'stitch-failed'); }
  const htmlKey = PRESENT_OBJ.html(r.afro, r.runId, x.index, x.mobile, x.attempt);
  let shotAttrs: Obj = { screenshotS3Key: null };
  try {
    await s.put(htmlKey, new Uint8Array(Buffer.from(html, 'utf8')), 'text/plain; charset=utf-8');
    if (shot) {
      const kind = sniffImageMime(shot.bytes);
      if (!kind) throw new Error('bad-shot');
      if (shot.bytes.length <= PRESENT_SIZE.imageBytes) {
        const ext = kind === 'image/png' ? 'png' : kind === 'image/jpeg' ? 'jpg' : 'webp';
        const k = PRESENT_OBJ.shot(r.afro, r.runId, x.index, x.mobile, x.attempt, ext);
        await s.put(k, shot.bytes, kind);
        shotAttrs = { screenshotS3Key: k, screenshotMime: kind, screenshotBytes: shot.bytes.length, screenshotChunks: 1 };
      } else {
        if (!rt.images) throw new Error('no-shrink'); // an oversize screenshot without the image function cannot be stored (parity: Firebase resized, resize.ts)
        const wk = PRESENT_OBJ.work(r.afro, r.runId, `v${x.mobile ? 'm' : ''}${x.index}-a${x.attempt}.png`);
        await s.put(wk, shot.bytes, 'application/octet-stream');
        const dst = PRESENT_OBJ.shot(r.afro, r.runId, x.index, x.mobile, x.attempt, 'jpg');
        const sr = await rt.images.shrink({ org: r.afro, runId: r.runId, srcKey: wk, dstKey: dst, maxBytes: PRESENT_SIZE.imageBytes });
        await s.delete(wk).catch(() => d.log.warn('present.work.delete_failed', { fn: 'present.image2html' }));
        if (!sr) throw new Error('shrink-rejected');
        shotAttrs = { screenshotS3Key: dst, screenshotMime: sr.mime, screenshotBytes: sr.bytes, screenshotChunks: 1 };
      }
    } else d.log.warn('present.shot.missing', { fn: 'present.image2html' });
  } catch (e) { d.log.warn('present.shot.failed', { fn: 'present.image2html', errorName: e instanceof Error ? e.name : 'unknown' }); return failVariant(d, r, x, 'stitch-failed'); }
  const cur = await r.t.get('main', vKey(r, x));
  if (!cur || cur.execToken !== token || cur.status !== 'generating') return discard(d, 'present.image2html', 'superseded');
  try { await runTx(r.t, [guard(r), versionedUpdate(w(r, d), { table: 'main', key: vKey(r, x), expectedVersion: Number(cur.ver ?? 1), set: { htmlS3Key: htmlKey, htmlSha256: sha(html), htmlBytes: Buffer.byteLength(html, 'utf8'), ...shotAttrs, ...(costJpy !== undefined ? { costJpy } : {}) }, what: 'present-variant' })]); } catch (e) { if (retryable(e)) return discard(d, 'present.image2html', 'write-lost'); throw e; }
  return { outcome: 'ok' };
}

/** after: afterHtml (soft: a failure or an unsafe body keeps the variant without it, art-failed does not fail a run) -> S3 -> PC: checking / mobile: ready. */
export async function afterStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const x = targetOf(r);
  const rt = presentRuntime();
  if (!rt.generator) throw featureOff();
  const s = store(r);
  const v = await r.t.get('main', vKey(r, x));
  if (!v || v.attempt !== x.attempt || v.status !== 'generating' || typeof v.htmlS3Key !== 'string') return { outcome: 'skip' };
  let afterKey: string | null = null;
  try {
    const html = await text(s, v.htmlS3Key);
    if (html === null) throw new Error('html-missing');
    const a = await rt.generator.after({ runId: r.runId, index: x.index, mobile: x.mobile, html });
    if (typeof a.afterHtml !== 'string' || a.afterHtml === '' || Buffer.byteLength(a.afterHtml, 'utf8') > PRESENT_SIZE.variantHtmlBytes || unsafeAfterHtml(a.afterHtml)) throw new Error('after-rejected');
    afterKey = PRESENT_OBJ.afterHtml(r.afro, r.runId, x.index, x.mobile, x.attempt);
    await s.put(afterKey, new Uint8Array(Buffer.from(a.afterHtml, 'utf8')), 'text/plain; charset=utf-8');
  } catch (e) { afterKey = null; d.log.warn('present.after.skipped', { fn: 'present.after', errorName: e instanceof Error ? e.name : 'unknown' }); }
  try { await runTx(r.t, [guard(r), versionedUpdate(w(r, d), { table: 'main', key: vKey(r, x), expectedVersion: Number(v.ver ?? 1), set: { status: x.mobile ? 'ready' : 'checking', afterHtmlS3Key: afterKey, ...(x.mobile ? { leaseUntil: null, execToken: null } : {}) }, what: 'present-variant' })]); } catch (e) { if (retryable(e)) return discard(d, 'present.after', 'write-lost'); throw e; }
  return { outcome: 'ok' };
}

/** check (PC only): the Claude check. A failed check never hides the variant (AC4): ready + checkStatus failed. */
export async function checkStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const x = targetOf(r);
  const v = await r.t.get('main', vKey(r, x));
  if (!v || v.attempt !== x.attempt || v.status !== 'checking' || x.mobile) return { outcome: 'skip' };
  const gen = presentRuntime().generator;
  if (!gen) throw featureOff();
  let res: { status: 'ok' | 'failed'; check: Record<string, unknown> } = { status: 'failed', check: {} };
  try { const html = await text(store(r), v.htmlS3Key); if (html === null) throw new Error('html-missing'); res = await gen.check({ runId: r.runId, index: x.index, html }); } catch (e) { d.log.warn('present.check.failed', { fn: 'present.check', errorName: e instanceof Error ? e.name : 'unknown' }); }
  try { await runTx(r.t, [guard(r), versionedUpdate(w(r, d), { table: 'main', key: vKey(r, x), expectedVersion: Number(v.ver ?? 1), set: { status: 'ready', checkStatus: res.status === 'ok' ? 'ok' : 'failed', check: res.check as unknown as AttrValue, leaseUntil: null, execToken: null }, what: 'present-variant' })]); } catch (e) { if (retryable(e)) return discard(d, 'present.check', 'write-lost'); throw e; }
  return { outcome: 'ok' };
}

/** Decides the run state ONCE: >= 1 PC variant ready => ready (failed ones stay retryable), none => failed (stage variants). `code` set => unfinished variants are failed with it. brief stage + code => run failed at brief. */
async function settle(d: StepDeps, r: Ref, code?: string): Promise<StepOutcome> {
  for (let i = 0; i < 5; i++) {
    const run = await r.t.get('main', presentKeys.run(r.afro, r.runId));
    if (!run || run.runGen !== r.gen || run.deleting === true || run.state !== 'generating') return { outcome: 'skip' }; // closed already / superseded / deleted
    const ops: TxOp[] = [];
    let state: string, errorCode: string | null = null;
    if (run.stage === 'brief') { state = 'failed'; errorCode = code ?? 'brief-failed'; } else {
      const rows = await vRows(r);
      for (const v of rows) if (v.status !== 'ready' && v.status !== 'failed') ops.push(versionedUpdate(w(r, d), { table: 'main', key: { PK: String(v.PK), SK: String(v.SK) }, expectedVersion: Number(v.ver ?? 1), set: { status: 'failed', errorCode: code ?? 'lease-expired', execToken: null }, what: 'present-variant' }));
      const pc = rows.filter((v) => v.mobile !== true);
      const ready = pc.filter((v) => v.status === 'ready').length;
      state = ready > 0 ? 'ready' : 'failed';
      if (state === 'failed') errorCode = String(pc.find((v) => typeof v.errorCode === 'string')?.errorCode ?? code ?? 'stitch-failed');
    }
    ops.push(versionedUpdate(w(r, d), { table: 'main', key: presentKeys.run(r.afro, r.runId), expectedVersion: Number(run.ver ?? 1), set: { state, errorCode, leaseUntil: null, execToken: null }, what: 'present-run' }));
    try { await runTx(r.t, ops); d.log[state === 'ready' ? 'info' : 'warn']('present.run_closed', { fn: 'present.finalize', state, ...(errorCode ? { errorCode: errorCode.slice(0, 40) } : {}) }); return { outcome: state === 'ready' ? 'ok' : 'failed', ...(errorCode ? { code: errorCode } : {}) }; } catch (e) { if (!retryable(e)) throw e; }
  }
  throw new ApiError('CONFLICT');
}
export async function finalizeStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> { const r = await resolve(d, env); return r ? settle(d, r) : { outcome: 'skip' }; }
const codeOf = (error: unknown): string => { const s = typeof error === 'string' ? error : JSON.stringify(error ?? ''); return s.includes('States.Timeout') ? 'lease-expired' : s.includes('FEATURE_OFF') ? 'unavailable' : 'internal'; };
export async function failStep(d: StepDeps, env: MessageEnvelope, error?: unknown): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const code = codeOf(error);
  if (isTarget(r.payload)) { const o = await failVariant(d, r, targetOf(r), code); await settleIfAllDone(d, r); return o; }
  return settle(d, r, code);
}
/** A Catch'd variant leaves the Map going; finalize still runs. Nothing to settle here (kept for symmetry with the studio fail). */
async function settleIfAllDone(_d: StepDeps, _r: Ref): Promise<void> { /* finalize decides */ }

/** API side: the flow could not start (enqueue failure). brief => run failed at brief; variants => those targets failed `unavailable`, then the run is settled. */
export async function closeEnqueueFailure(d: StepDeps, afro: string, runId: string, gen: number, targets: Target[] | null): Promise<void> {
  const r = await resolve(d, { v: 1, requestId: 'enqueue', orgId: afro, actor: { sub: 'system', role: 'system' }, kind: 'present.run', payload: { runId, gen } } as MessageEnvelope);
  if (!r) return;
  for (const x of targets ?? []) await failVariant(d, r, x, 'unavailable');
  if (targets === null || targets.some((x) => !x.mobile)) await settle(d, r, 'unavailable');
}
