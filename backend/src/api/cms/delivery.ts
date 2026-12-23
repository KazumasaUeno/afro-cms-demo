// U3c delivery (publish / unpublish / verify jobs). DryRun ONLY: the output goes to S3 `t/{org}/cms-dryrun/{p}/{job}/...` as text/plain and is described on the job.
// There is NO real publisher here (Q-AWS-022): a target with mode 'aws' ends in dryrun (+ lastError aws-disabled). Real publishing is a separate, approved unit.
// Idempotent: the published copy is rendered, so any number of runs converge. Double-fire safe: the job item carries `rev`; every write is conditional on it.
import { createHash } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import type { Logger } from '../../platform/redact.ts';
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import type { Condition, Item, TxOp } from '../../platform/ports.ts';
import { runTx } from '../../platform/tx.ts';
import type { DataPort } from '../common/data.ts';
import { collectAssetIds } from './assets.ts';
import { clean, ID_RE, isoOf, K, stageOk } from './common.ts';
import type { CmsCaller, CmsProject, Rec } from './common.ts';
import { CMS_TAG, OBJ } from './objects.ts';
import { nextAfterFailure, SYSTEM_CALLER } from './plan.ts';
import type { ObjectStore } from './services.ts';
import { renderCmsHtml, validateCmsDoc } from './shared/doc.ts';
import { checkLayout, renderLayout } from './shared/layout.ts';
import { assertKeyAllowed, assetRelKey } from './shared/pkeys.ts';
import { jobItem, readBundle, readProject } from './store.ts';

export const LEASE_MS = 10 * 60_000;
export const JOB_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
/** Used when the project has no registered layout (dryrun only). Passes checkLayout. */
export const DEFAULT_LAYOUT = '<!doctype html><html><head><title>{{title}}</title><meta name="description" content="{{description}}"></head><body>{{content}}<script type="application/ld+json">{{jsonLd}}</script></body></html>';
const keyOf = (page: Rec): string => (page.type === 'news' ? `news/${page.slug}/index.html` : `p/${page.slug}/index.html`);

export interface DeliverEnv { t: DataPort; store: ObjectStore | undefined; org: string; p: string; now(): number; log: Logger }
export interface DryFile { key: string; sha256: string; bytes: number }

/** Render + write the dry-run output. Pure of state: reads the page/published copy it is given. */
async function deliverJob(i: { env: DeliverEnv; job: Rec; project: CmsProject; page: Rec; published: Rec | null; target: Item | null; layoutHtml: string; nowIso: string }): Promise<Rec> {
  const { env, job, project, page } = i;
  const base = { keys: [] as string[], files: [] as DryFile[] };
  // ST-06: archived / stage / mode are read again at delivery time
  if (project.archived || !stageOk(project) || i.target?.mode === 'none') return { ...base, state: 'cancelled', reason: project.archived ? 'archived' : !stageOk(project) ? 'stage' : 'mode' };
  if (job.kind !== 'verify' && typeof job.publishSeq === 'number' && job.publishSeq < Number(page.publishSeq ?? 0)) return { ...base, state: 'superseded', warn: 'cms.publish.superseded' };
  // verify: aws is never reachable (no real publisher in this unit) => dryrun, the target goes back to dryrun with aws-disabled
  if (job.kind === 'verify') return { ...base, state: 'dryrun', verified: false };
  const store = env.store;
  if (!store) return { ...base, state: 'retry', lastError: { code: 'storage-off' } };
  const files: DryFile[] = [];
  const write = async (rel: string, body: Uint8Array): Promise<void> => {
    assertKeyAllowed(rel);
    await store.put(OBJ.dryrun(env.org, env.p, String(job.id), rel), body, 'text/plain', CMS_TAG.dryrun);
    files.push({ key: rel, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length });
  };
  try {
    const key = keyOf(page);
    if (job.kind === 'unpublish') return { ...base, state: 'dryrun', keys: [key], files: [] }; // nothing is removed anywhere in dryrun; the key is recorded
    const pub = i.published;
    if (!pub || !validateCmsDoc(pub.doc).ok) return { ...base, state: 'failed', lastError: { code: 'invalid-doc' } };
    if (!checkLayout(i.layoutHtml).ok) return { ...base, state: 'failed', lastError: { code: 'invalid-layout' } };
    const content = renderCmsHtml(pub.doc, { assetUrl: (id) => `/${assetRelKey(id)}` });
    const html = renderLayout(i.layoutHtml, { title: String(pub.seoTitle || pub.title), description: String(pub.seoDescription || ''), content, jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: pub.title } });
    // images before HTML (parity): a missing image stops the job (retry), the page is never "published" without its images
    const assetKeys: string[] = [];
    for (const id of new Set([...collectAssetIds(pub.doc), ...(typeof pub.coverAssetId === 'string' ? [pub.coverAssetId] : [])])) {
      if (!ID_RE.test(id)) throw Object.assign(new Error('asset id'), { code: 'asset-id' });
      const obj = await store.get(OBJ.asset(env.org, env.p, id));
      if (!obj) throw Object.assign(new Error('asset missing'), { code: 'asset-missing' });
      const rel = assetRelKey(id);
      await write(rel, obj.body);
      assetKeys.push(rel);
    }
    await write(key, new TextEncoder().encode(html));
    return { ...base, state: 'dryrun', keys: [key, ...assetKeys], files };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    return { ...base, state: 'retry', lastError: { code: typeof code === 'string' && /^[\w./-]{1,64}$/.test(code) ? code : 'publish-failed' } };
  }
}

const OWNED = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'entity', 'schema_version', 'createdBy', 'updatedAt', 'updatedBy', 'projectId'];
/** job item -> the plain job record the planners work with */
export const jobRec = (it: Item): Rec => { const r: Rec = {}; for (const [k, v] of Object.entries(it)) if (!OWNED.includes(k)) r[k] = v; return r; };
const sysStamp = (env: DeliverEnv) => ({ org: env.org, p: env.p, actor: SYSTEM_CALLER as CmsCaller, now: env.now() });

/** Lease + deliver + finish one job. Safe to call any number of times / concurrently: only the holder of the current `rev` proceeds. */
export async function runDeliver(env: DeliverEnv, jobId: string): Promise<{ state: string }> {
  if (!JOB_ID_RE.test(jobId)) return { state: 'skipped' };
  const { t, org, p, log } = env;
  const cur = await t.get('main', K.job(org, p, jobId));
  if (!cur) { log.info('cms.deliver.skip', { orgId: org, projectId: p, why: 'no-job' }); return { state: 'skipped' }; }
  const t0 = env.now();
  const stale = cur.state === 'running' && Date.parse(isoOf(cur.leaseUntil)) < t0;
  if (cur.state !== 'queued' && !stale) { log.info('cms.deliver.skip', { orgId: org, projectId: p, why: 'not-queued' }); return { state: 'skipped' }; }
  let job = jobRec(cur);
  const rev0 = Number(cur.rev ?? 0);
  if (stale) {
    // a crashed / timed-out run counts as one failure: a job that keeps crashing is not run forever
    const f = nextAfterFailure(job, new Date(t0), { code: 'lease-expired' });
    delete f.leaseUntil;
    if (f.state === 'failed') {
      log.error('cms.deliver.lease-exhausted', { orgId: org, projectId: p, attempts: f.attempts });
      const pid = String(job.pageId ?? '');
      const pg = pid && ID_RE.test(pid) ? await t.get('main', K.page(org, p, pid)) : null;
      return finish(env, cur, { ...f, rev: rev0 + 1 }, rev0, { state: 'retry', lastError: f.lastError }, pg, undefined);
    }
    log.warn('cms.deliver.lease-recovered', { orgId: org, projectId: p, attempts: f.attempts });
    job = f;
  }
  const leased: Rec = clean({ ...job, state: 'running', leaseUntil: new Date(t0 + LEASE_MS).toISOString(), rev: rev0 + 1 });
  try { await runTx(t, [{ op: 'Put', table: 'main', item: jobItem(sysStamp(env), leased), cond: { kind: 'attrEquals', attr: 'rev', value: rev0 }, label: 'state:lease' }]); } catch (e) {
    if (e instanceof ApiError && e.code === 'CONFLICT') { log.info('cms.deliver.skip', { orgId: org, projectId: p, why: 'lost-lease' }); return { state: 'skipped' }; } // double fire: the other run owns it
    throw e;
  }
  let result: Rec;
  let page: Rec | null = null;
  let target: Item | null = null;
  try {
    const pageId = String(leased.pageId ?? '');
    const [{ project, target: tg }, b] = await Promise.all([readProject(t, org, p), pageId && ID_RE.test(pageId) ? readBundle(t, org, p, pageId) : Promise.resolve({ page: null, draft: {}, published: null })]);
    target = tg; page = b.page;
    let layoutHtml = DEFAULT_LAYOUT;
    if (typeof tg?.layoutHash === 'string' && env.store) {
      const l = await env.store.get(OBJ.layout(org, p, tg.layoutHash));
      if (!l) throw Object.assign(new Error('layout missing'), { code: 'layout-missing' });
      layoutHtml = new TextDecoder().decode(l.body);
    }
    result = await deliverJob({ env, job: leased, project, page: (b.page ?? { pageId, publishSeq: leased.publishSeq }) as Rec, published: b.published, target: tg, layoutHtml, nowIso: new Date(env.now()).toISOString() });
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    log.error('cms.deliver.error', { orgId: org, projectId: p, errorCode: typeof code === 'string' ? code : 'unknown' });
    result = { state: 'retry', lastError: { code: typeof code === 'string' && /^[\w./-]{1,64}$/.test(code) ? code : 'deliver-error' }, keys: [], files: [] };
  }
  const nowD = new Date(env.now());
  const done = nowD.toISOString();
  let next: Rec;
  if (result.state === 'retry' && leased.kind !== 'verify') next = nextAfterFailure(leased, nowD, result.lastError);
  else if (result.state === 'retry') next = { ...leased, state: 'failed', lastError: result.lastError, doneAt: done };
  else if (result.state === 'cancelled') { log.warn('cms.publish.cancelled', { orgId: org, projectId: p, reason: result.reason }); next = { ...leased, state: 'superseded', lastError: { code: `cancelled-${result.reason}` }, doneAt: done }; }
  else if (result.state === 'superseded') { log.warn(result.warn, { orgId: org, projectId: p }); next = { ...leased, state: 'superseded', doneAt: done }; }
  else { next = { ...leased, state: result.state, keys: result.keys ?? [], files: result.files ?? [], mode: 'dryrun', doneAt: done }; delete next.lastError; if (result.lastError) next.lastError = result.lastError; }
  delete next.leaseUntil;
  return finish(env, cur, { ...next, rev: Number(leased.rev) + 1 }, Number(leased.rev), result, page, target);
}

/** Final write: the job (conditional on rev) + the page's deliveryState / the verify target, in ONE Tx. If the side item changed or vanished, the job alone is written (warn). */
async function finish(env: DeliverEnv, _cur: Item, next: Rec, rev: number, result: Rec, page: Rec | null | undefined, target: Item | null | undefined): Promise<{ state: string }> {
  const { t, org, p, log } = env;
  const jobOp: TxOp = { op: 'Put', table: 'main', item: jobItem(sysStamp(env), next), cond: { kind: 'attrEquals', attr: 'rev', value: rev }, label: 'state:finish' };
  const side: TxOp[] = [];
  const done = isoOf(next.doneAt) || new Date(env.now()).toISOString();
  if (page && next.kind !== 'verify' && typeof page.pageId === 'string' && Number(page.publishSeq) === Number(next.publishSeq)) {
    // CR-M2: the delivery state is its OWN item. The page item is only CHECKED (still the same publishSeq), never written: a page save racing this finish cannot lose or overwrite anything.
    const pkey = K.page(org, p, page.pageId), dkey = K.delivery(org, p, page.pageId);
    const seq = Number(next.publishSeq);
    side.push({ op: 'Check', table: 'main', key: pkey, cond: { kind: 'attrEquals', attr: 'publishSeq', value: seq }, label: 'state:page-side' });
    const same: Condition = { kind: 'attrEqualsOrAbsent', attr: 'seq', value: seq }; // a newer publish already replaced it => this finish is stale and its side is skipped
    if (next.state === 'superseded') side.push({ op: 'Delete', table: 'main', key: dkey, cond: same, label: 'state:delivery-side' });
    else {
      const st = next.state === 'dryrun' || next.state === 'delivered' || next.state === 'failed' ? next.state : 'pending';
      side.push({ op: 'Put', table: 'main', item: { ...dkey, entity: 'CMS_DELIVERY', ...clean({ seq, state: st, at: done, code: (next.lastError as Rec | undefined)?.code }), schema_version: SCHEMA_VERSION } as Item, cond: same, label: 'state:delivery-side' });
    }
  }
  if (next.kind === 'verify' && target && target.mode === 'verifying' && `verify-${Date.parse(isoOf(target.updatedAt))}` === next.id) {
    const code = result.state === 'dryrun' ? 'aws-disabled' : result.state === 'cancelled' ? `cancelled-${result.reason}` : 'aws-assume-failed';
    log.warn('cms.target.verify-failed', { orgId: org, projectId: p, code });
    side.push({ op: 'Update', table: 'main', key: K.target(org, p), set: { mode: 'dryrun', lastError: { code } }, cond: { kind: 'attrEquals', attr: 'mode', value: 'verifying' }, label: 'state:target-side' });
  }
  try { await runTx(t, [jobOp, ...side]); } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'CONFLICT' || side.length === 0) {
      if (e instanceof ApiError && e.code === 'CONFLICT') { log.warn('cms.deliver.finish-lost', { orgId: org, projectId: p, jobId: String(next.id) }); return { state: 'skipped' }; }
      throw e;
    }
    log.warn('cms.deliver.side-skipped', { orgId: org, projectId: p, jobId: String(next.id), state: String(next.state) }); // page deleted / re-published meanwhile: the job result still stands
    try { await runTx(t, [jobOp]); } catch (e2) { if (e2 instanceof ApiError && e2.code === 'CONFLICT') { log.warn('cms.deliver.finish-lost', { orgId: org, projectId: p, jobId: String(next.id) }); return { state: 'skipped' }; } throw e2; }
  }
  return { state: String(next.state) };
}
