// U3e part 1c: design refine approval routes submit / withdraw / approve / proxyApprove (re-approval of a hand-edited design). Ported from afro-cms-demo functions/src/design/submitRefine.ts
// (handleSubmitDesignRefine) and transitionRefine.ts (handleTransitionDesignRefine) @ 8e94c35. There is NO revert route in contracts/routes.ts (Firebase revert is an import op); not added here.
// Data (studio-present-tables 2.9 / 2.8): the re-approval version is DESIGN#V#{M} (kind 'refine', immutable, M = nextDesignRevision), its HTML / images are S3 design/versions/r{M}/..., the ack is REFINE#r{N}#ACK#r{M}.
// Approval records are the U3b ones (approvalOps, audit table, id design#r{M}#{submit|withdraw|approve}; a proxy approval records 'approve' + proxy note, so approve and proxyApprove can never both exist for one M).
// Every state change is ONE Tx with IDEM#: META conditional on metaRev (any other stage / import that moved => 409), each series page / HEAD pinned by a Check (curSha / existence), version + record + ack create-only.
// Submit runs inline (the copy is S3 + a few reads) and answers 202 with a JobRef whose job is already 'succeeded' (poll projects.jobs.get); a queue worker split is a later step if it ever exceeds the API time.
import { ApiError } from '../../platform/errors.ts';
import { sk, tenantPk } from '../../platform/keys.ts';
import type { AttrValue, TxOp } from '../../platform/ports.ts';
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import type { Handler } from '../common/pipeline.ts';
import type { IdemWork } from '../../platform/idempotency.ts';
import { fromIdem } from '../identity/util.ts';
import { jobCreateOp, deriveJobId } from '../../jobs/ai/store.ts';
import { OBJ } from '../cms/objects.ts';
import type { ObjectStore } from '../cms/services.ts';
import { MAX_REVISION, K, META, approvalOps, bad, intIn, iso, loadEnv, metaStageOp, noteOf, pre, strictBody, summaryOf } from './common.ts';
import type { ProjEnv, Summary } from './common.ts';
import { HEX64, PAGE_KEY_RE, headKey, isObj, loadRoot, modeOf, pageDocOk, pageKeyOf, refineError, setup } from './refine.ts';
import type { RefineServices, RootInfo } from './refine.ts';
import { prepareVersionHtml, sha256Utf8, verifiedImage } from './versionCopy.ts';
import type { PreparedHtml } from './versionCopy.ts';
import { designRefineOf, nextDesignRevision, refinePolicy, refineRevisionsLeft } from '../../shared/vendor/studioRefine.ts';
import type { RefinePolicyInput } from '../../shared/vendor/studioRefine.ts';
import { StudioDesignVersionError, buildStudioRefineManifest, studioDesignContentHashOf, studioDesignVariantMetas } from '../../shared/vendor/studioDesignVersion.ts';
import type { StudioRefineManifestPage } from '../../shared/vendor/studioDesignVersion.ts';
import { canonicalJson, sha256Hex } from '../../shared/vendor/answersHash.ts';
import { refineStoreGate } from '../../shared/vendor/studioRefineHtml.ts';
import { STUDIO_IMAGE_LIMITS } from '../../shared/vendor/studioAiImages.ts';

type Obj = Record<string, unknown>;
const MAX_PAGES = 60;
const VARIANT_RE = /^[a-z]{1,20}$/;
const OFF = { htmlIo: 'off', studioMode: 'off' } as const;

/** Same formula as afro-cms-demo functions/src/ai/shared/refineWorkHash.ts (screen expectRefineHash, version workHash, resend check). */
export function refineWorkHashOf(pages: readonly { pageKey: string; curSha: string }[]): Promise<string> {
  const sorted = [...pages].sort((a, b) => (a.pageKey < b.pageKey ? -1 : a.pageKey > b.pageKey ? 1 : 0));
  return sha256Hex(canonicalJson(sorted.map((p) => ({ pageKey: p.pageKey, curSha: p.curSha }))));
}
const flagsOf = (ctx: Parameters<Handler>[0]): ReturnType<RefineServices['flags']> => ctx.deps.services.refine?.flags() ?? OFF;
const flagsOn = (f: ReturnType<RefineServices['flags']>): boolean => (f.htmlIo === 'internal' || f.htmlIo === 'on') && (f.studioMode === 'internal' || f.studioMode === 'on');
/** customerVisible of the re-approval version: only when BOTH switches are 'on' (otherwise proxy approval only). studio flags.ts refineCustomerVisible. */
const customerVisibleOf = (f: ReturnType<RefineServices['flags']>): boolean => f.htmlIo === 'on' && f.studioMode === 'on';
const recKey = (o: string, p: string, tail: string) => ({ PK: tenantPk(o, 'P', p), SK: sk('APPROVAL', tail) });
const statusUrl = (p: string, jobId: string): string => `/projects/${p}/jobs/${jobId}`;

// ---- submit ----------------------------------------------------------------------------------------------------------------------
interface SeriesPage { pageKey: string; label: string; path: string; rootSha: string; prevSha: string; curSha: string; broken: boolean }
interface Copy { page: SeriesPage; prepared: Extract<PreparedHtml, { ok: true }> }
const text = (b: Uint8Array): string => Buffer.from(b).toString('utf8');

/** One page into a copyable form (reads only). Unchanged page (series cur == previous approved sha): the previous approved version's copy, verbatim. Changed: the series html (root copy when cur == root). */
async function preparePage(store: ObjectStore, org: string, p: string, info: RootInfo, pg: SeriesPage): Promise<{ ok: true; prepared: Extract<PreparedHtml, { ok: true }> } | { ok: false; codes: string[] }> {
  if (pg.broken || !HEX64.test(pg.curSha)) return { ok: false, codes: ['series-shape'] };
  const unchanged = pg.curSha === pg.prevSha;
  let o = unchanged ? await store.get(OBJ.versionHtml(org, p, info.approvedRev, pg.prevSha)) : await store.get(OBJ.refineHtml(org, p, info.root, pg.curSha));
  if (!o && !unchanged && pg.curSha === pg.rootSha) o = await store.get(OBJ.versionHtml(org, p, info.root, pg.rootSha));
  if (!o) return { ok: false, codes: ['missing'] };
  const html = text(o.body);
  const r = await prepareVersionHtml(html, info.selected, 'a', { verbatim: unchanged });
  if (!r.ok) return { ok: false, codes: r.codes };
  const gate = refineStoreGate(r.html); // second, independent layer: the same store gate as import
  if (!gate.ok) return { ok: false, codes: ['store-gate', gate.reason, ...gate.codes] };
  if (r.srcSha !== pg.curSha) return { ok: false, codes: ['hash-mismatch'] }; // the stored bytes must be what the series index says (SO-SEC-HIO-13)
  return { ok: true, prepared: r };
}

function parseSubmit(body: Record<string, unknown>): { expectRefineHash: string; acks: { pageKey: string; sha: string }[] } {
  const b = strictBody(body, ['expectRefineHash', 'acks'], ['expectRefineHash', 'acks']);
  if (typeof b.expectRefineHash !== 'string' || !HEX64.test(b.expectRefineHash)) throw bad('expectRefineHash');
  if (!Array.isArray(b.acks) || b.acks.length > MAX_PAGES) throw bad('acks');
  const seen = new Set<string>();
  const acks = b.acks.map((a: unknown) => {
    if (!isObj(a)) throw bad('acks');
    const x = strictBody(a, ['pageKey', 'sha'], ['pageKey', 'sha']);
    if (typeof x.pageKey !== 'string' || !PAGE_KEY_RE.test(x.pageKey) || typeof x.sha !== 'string' || !HEX64.test(x.sha) || seen.has(x.pageKey)) throw bad('acks');
    seen.add(x.pageKey);
    return { pageKey: x.pageKey, sha: x.sha };
  });
  return { expectRefineHash: b.expectRefineHash, acks };
}

const submitH: Handler = async (ctx) => {
  const s = await setup(ctx); // 503 FEATURE_OFF when the service is unwired
  const input = parseSubmit(ctx.body);
  const { e: e0, store, flags } = s;
  const { org, p } = e0;
  const jobId = deriveJobId(org, p, 'projects.design.refine.submit', ctx.reqId as string);
  const policyFor = (e: ProjEnv, extra: Partial<RefinePolicyInput> = {}): RefinePolicyInput => ({
    op: 'submit', role: ctx.actor.role, affiliation: ctx.actor.affiliation, assigned: true /* the route's DEVi clause already checked the assignment */, mode: flags.htmlIo, studioMode: flags.studioMode,
    archived: e.meta.archived === true, design: summaryOf(e.meta, 'design') ?? {}, approvedSource: 'studio-ai', buildStatus: summaryOf(e.meta, 'build')?.status, revisionsLeft: refineRevisionsLeft(summaryOf(e.meta, 'design') ?? {}), ...extra,
  });

  const r = await ctx.idem(e0.t, org, async () => {
    const meta = (await e0.t.get('main', META(org, p))) ?? e0.meta;
    const e: ProjEnv = { ...e0, meta };
    const design = summaryOf(meta, 'design') ?? {};
    // permission -> flags -> state (the same order as the Firebase evaluate)
    const pol0 = refinePolicy({ ...policyFor(e), revisionsLeft: undefined });
    if (!pol0.ok && (pol0.reason === 'permission-denied' || pol0.reason === 'disabled')) throw refineError(pol0.reason);
    if (design.status !== 'approved') throw refineError('not-approved');
    const root = await loadRoot(e);
    if (!root.ok) throw root.reason === 'legacy-version' ? refineError('legacy-version') : pre('state');
    const info = root.info;
    const [head, ...pgs] = await Promise.all([e.t.get('main', headKey(e, info.root)), ...info.pages.map((pg) => e.t.get('main', pageKeyOf(e, info.root, pg.pageKey)))]);
    if (head && (head.rootRevision !== info.root || head.variant !== info.selected)) throw pre('state');
    const pages: SeriesPage[] = info.pages.map((pg, i) => {
      const d = pgs[i] ?? null;
      const ok = d !== null && pageDocOk(d, pg.pageKey, pg.sha);
      return { pageKey: pg.pageKey, label: pg.label, path: pg.path, rootSha: pg.sha, prevSha: pg.prevSha, curSha: d === null ? pg.sha : ok ? (d.curSha as string) : '', broken: d !== null && !ok };
    });
    const seriesHash = await refineWorkHashOf(pages.map((x) => ({ pageKey: x.pageKey, curSha: x.curSha })));
    const sm = summaryOf(meta, 'sitemap');
    const smOk = sm && sm.status === 'approved' && Number.isInteger(sm.approvedRevision) && (sm.approvedRevision as number) >= 1 && sm.revision === sm.approvedRevision && typeof sm.contentHash === 'string' && HEX64.test(sm.contentHash) ? { revision: sm.revision as number, contentHash: sm.contentHash } : null;
    const sitemapSame = !!smOk && smOk.revision === info.basis.sitemapRevision && smOk.contentHash === info.basis.sitemapContentHash;

    // a resend (no key reuse) of the SAME request: requested, version r{M} holds the same workHash made by this actor, screen saw the same set => nothing written
    const refine = designRefineOf(design.refine);
    if (refine && refine.status === 'requested') {
      const v = await e.t.get('main', K(org, p, 'DESIGN', 'V', String(refine.revision)));
      if (v && v.source === 'studio-ai' && v.kind === 'refine' && v.revision === refine.revision && v.rootRevision === info.root && v.contentHash === refine.contentHash && v.workHash === seriesHash
        && input.expectRefineHash === seriesHash && v.submittedBy === ctx.actor.sub) {
        // contract ASYNC: a duplicate answers 202 with the same JobRef shape as the first call; its job record is already 'succeeded' (nothing else is written)
        const dupResult = { revision: refine.revision, contentHash: refine.contentHash, changedPageCount: refine.changedPages.length, duplicate: true };
        return { ops: [jobCreateOp({ orgId: org, actorSub: ctx.actor.sub, now: ctx.now }, p, jobId, 'design.refine.submit', { state: 'succeeded', result: dupResult as unknown as AttrValue })], response: { statusCode: 202, body: { jobId, kind: 'design.refine.submit', statusUrl: statusUrl(p, jobId) } as unknown as AttrValue } };
      }
    }
    const g0 = refinePolicy(policyFor(e)); // archived / refine-pending / build-locked / revision-limit
    if (!g0.ok) throw refineError(g0.reason);
    if (input.expectRefineHash !== seriesHash) throw refineError('state-moved'); // the screen saw another set of pages
    const revision = nextDesignRevision(design);
    if (await e.t.get('main', K(org, p, 'DESIGN', 'V', String(revision)))) throw pre('state');

    // 1) every page into its copyable form BEFORE anything is written
    const copies: Copy[] = [];
    const notReady: string[] = [];
    for (const pg of pages) {
      const c = await preparePage(store, org, p, info, pg);
      if (!c.ok) { notReady.push(pg.pageKey); ctx.log.error('design.invariant', { fn: 'refine.submit', projectId: p, pageKey: pg.pageKey, codes: c.codes.join(',') }); continue; }
      copies.push({ page: pg, prepared: c.prepared });
    }
    if (notReady.length > 0) throw refineError('pages-not-ready', { count: notReady.length });
    const changed = copies.filter((c) => c.prepared.sha !== c.page.prevSha); // after the copy transform (a contact-only difference is not a change)
    const ackOf = new Map(input.acks.map((a) => [a.pageKey, a.sha]));
    const allAcked = changed.every((c) => ackOf.get(c.page.pageKey) === c.page.curSha);
    const g1 = refinePolicy(policyFor(e, { changedCount: changed.length, pagesReady: true, allAcked, sitemapSame }));
    if (!g1.ok) throw refineError(g1.reason);

    // 2) images referenced by the copied html: re-verified from the root version's S3 copies (never trusted)
    const refPages = new Map<string, true>();
    for (const c of copies) for (const sha of c.prepared.refs) refPages.set(sha, true);
    if (refPages.size > STUDIO_IMAGE_LIMITS.perRun * MAX_PAGES) throw refineError('pages-not-ready', { count: refPages.size });
    const imgs: { sha: string; ext: 'webp' | 'png' | 'jpg'; body: Uint8Array }[] = [];
    for (const sha of [...refPages.keys()].sort()) {
      let found: { sha: string; ext: 'webp' | 'png' | 'jpg'; body: Uint8Array } | null = null;
      for (const ext of ['webp', 'png', 'jpg'] as const) {
        const o = await store.get(OBJ.versionImg(org, p, info.root, sha, ext));
        if (!o) continue;
        const vx = verifiedImage(o.body, sha);
        if (vx) found = { sha, ext: vx, body: o.body };
        break;
      }
      if (!found) { ctx.log.error('design.invariant', { fn: 'refine.submit', projectId: p, why: 'image-missing' }); throw refineError('pages-not-ready', { count: 1 }); }
      imgs.push(found);
    }

    // 3) S3 first (content-addressed, create-only; an orphan after a failed Tx is harmless and the same sha is reused)
    for (const c of copies) {
      const k = OBJ.versionHtml(org, p, revision, c.prepared.sha);
      if (!(await store.head(k))) await store.put(k, new Uint8Array(Buffer.from(c.prepared.html, 'utf8')), 'text/html; charset=utf-8');
    }
    for (const im of imgs) {
      const k = OBJ.versionImg(org, p, revision, im.sha, im.ext);
      if (!(await store.head(k))) await store.put(k, im.body, im.ext === 'jpg' ? 'image/jpeg' : `image/${im.ext}`);
    }

    // 4) the manifest (allow-list builder; html of the selected variant only) and ONE Tx
    const customerVisible = customerVisibleOf(flags);
    const mpages: StudioRefineManifestPage[] = copies.map((c) => ({ pageKey: c.page.pageKey, label: c.page.label, path: c.page.path, html: { [info.selected]: { sha: c.prepared.sha, bytes: c.prepared.bytes } } }));
    const offered = [info.selected];
    const contentHash = await studioDesignContentHashOf({ offered, variants: studioDesignVariantMetas(offered), pages: mpages, customerVisible });
    const changedPages = changed.map((c) => c.page.pageKey);
    const at = iso(ctx.now);
    let manifest;
    try {
      manifest = buildStudioRefineManifest({ revision, selected: info.selected, rootRevision: info.root, prevApprovedRevision: info.approvedRev, changedPages, pages: mpages,
        basis: info.basis as never, workHash: seriesHash, contentHash, submittedAt: at, submittedBy: ctx.actor.sub, customerVisible, imgHashes: imgs.map((x) => x.sha) });
    } catch (err) { if (err instanceof StudioDesignVersionError) throw bad('version'); throw err; }
    const after: Summary = { ...design, refine: { status: 'requested', revision, requestedAt: at, contentHash, changedPages } as unknown as AttrValue };
    const contactsReplaced = changed.reduce((n, c) => n + c.prepared.replaced, 0);
    const result = { revision, contentHash, changedPageCount: changedPages.length, contactsReplaced };
    const ops: TxOp[] = [
      // series pinned: a concurrent import (it does not bump metaRev) moves a page curSha / creates HEAD => 409
      { op: 'Check', table: 'main', key: headKey(e, info.root), cond: head ? { kind: 'exists' } : { kind: 'notExists' }, label: 'state:refine-head' },
      ...pages.map((pg, i): TxOp => ({ op: 'Check', table: 'main', key: pageKeyOf(e, info.root, pg.pageKey), cond: pgs[i] ? { kind: 'attrEquals', attr: 'curSha', value: pgs[i]!.curSha as string } : { kind: 'notExists' }, label: 'state:refine-page' })),
      { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:design-version', item: { ...K(org, p, 'DESIGN', 'V', String(revision)), entity: 'DESIGN_VERSION', schema_version: SCHEMA_VERSION, ver: 1, ...(manifest as unknown as Record<string, AttrValue>) } },
      ...(await approvalOps(e, { kind: 'design', rev: revision, action: 'submit', payload: { contentHash, source: 'studio-ai', versionKind: 'refine', changedPageCount: changedPages.length, pageCount: pages.length, sitemapRevision: smOk?.revision ?? 0 } })),
      metaStageOp(e, 'design', design, after),
      { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:refine-ack', item: { ...K(org, p, 'REFINE', `r${info.root}`, 'ACK', `r${revision}`), entity: 'REFINE_ACK', schema_version: SCHEMA_VERSION, revision, acks: changed.map((c) => ({ pageKey: c.page.pageKey, sha: c.page.curSha })), byUid: ctx.actor.sub, at } },
      jobCreateOp({ orgId: org, actorSub: ctx.actor.sub, now: ctx.now }, p, jobId, 'design.refine.submit', { state: 'succeeded', result: result as unknown as AttrValue }),
    ];
    ctx.log.info('design.refine.submit', { orgId: org, projectId: p, revision, root: info.root, pages: pages.length, changed: changedPages.length, images: imgs.length, contactsReplaced }); // ids and counts only: never the html
    return { ops, response: { statusCode: 202, body: { jobId, kind: 'design.refine.submit', statusUrl: statusUrl(p, jobId) } as unknown as AttrValue } };
  });
  return fromIdem(r);
};

// ---- withdraw / approve / proxyApprove -------------------------------------------------------------------------------------------
type TAct = 'withdraw' | 'approve' | 'proxyApprove';
const KEYS: Record<TAct, readonly string[]> = { withdraw: ['revision', 'note'], approve: ['revision', 'contentHash', 'variant'], proxyApprove: ['revision', 'contentHash', 'variant', 'note'] };

function transitionH(action: TAct): Handler {
  const approving = action !== 'withdraw';
  return async (ctx) => {
    const b = strictBody(ctx.body, KEYS[action], KEYS[action]);
    const revision = intIn(b.revision, 'revision', 1, MAX_REVISION);
    let contentHash = '', variant = '';
    if (approving) {
      if (typeof b.contentHash !== 'string' || !HEX64.test(b.contentHash)) throw bad('contentHash');
      if (typeof b.variant !== 'string' || !VARIANT_RE.test(b.variant)) throw bad('variant');
      contentHash = b.contentHash; variant = b.variant;
    }
    const note = action === 'approve' ? undefined : noteOf(b.note);
    const e0 = await loadEnv(ctx);
    const flags = flagsOf(ctx); // withdraw passes with the switches off (P-21: a pending re-approval must never block the build for ever)
    const id = approving ? `design#r${revision}#approve` : `design#r${revision}#withdraw`;

    const r = await ctx.idem(e0.t, e0.org, async (): Promise<IdemWork> => {
      const meta = (await e0.t.get('main', META(e0.org, e0.p))) ?? e0.meta;
      const e: ProjEnv = { ...e0, meta };
      const sum = summaryOf(meta, 'design') ?? {};
      const refine = designRefineOf(sum.refine);
      const pol = refinePolicy({ op: action, role: ctx.actor.role, affiliation: ctx.actor.affiliation, assigned: true, mode: modeOf(flags.htmlIo), studioMode: modeOf(flags.studioMode), archived: meta.archived === true, design: { status: sum.status, refine: sum.refine }, customerVisible: true });

      // an existing record with this id: same actor / content and the summary already moved on => a quiet duplicate (no write); anything else is a conflict
      const rec = await e.t.get('audit', recKey(e.org, e.p, id));
      if (rec) {
        if (approving && !flagsOn(flags)) throw refineError('disabled');
        const sameRec = rec.kind === 'design' && rec.action === (approving ? 'approve' : 'withdraw') && rec.revision === revision && rec.actorUid === ctx.actor.sub && rec.versionKind === 'refine'
          && (!approving || (rec.contentHash === contentHash && rec.variant === variant && (action === 'proxyApprove') === (rec.approvedVia === 'proxy')));
        const moved = refine?.status === 'none' && refine.revision === revision
          && (!approving || (sum.revision === revision && sum.approvedRevision === revision && sum.approvalId === id && sum.selected === variant && sum.contentHash === contentHash));
        if (!sameRec || !moved) throw new ApiError('CONFLICT', { details: { reason: 'state' } });
        ctx.log.warn('design.refine.transition.duplicate', { projectId: e.p, action, revision });
        return { ops: [], response: { statusCode: 200, body: { revision, refineStatus: 'none', duplicate: true } } };
      }

      if (!pol.ok) throw refineError(pol.reason);
      if (!refine || refine.status !== 'requested') throw pre('state');
      if (refine.revision !== revision) throw pre('revision');
      // approve: the requested version r{M} must exist and be a 'refine' version. Withdraw passes even when it is missing (never block the build)
      const v = approving ? await e.t.get('main', K(e.org, e.p, 'DESIGN', 'V', String(revision))) : null;
      if (approving && (!v || v.kind !== 'refine' || v.source !== 'studio-ai' || v.revision !== revision)) throw pre('state');
      if (typeof sum.approvedRevision !== 'number' || refine.revision <= sum.approvedRevision) throw pre('state');
      let changedPageCount = refine.changedPages.length;
      if (approving && v) {
        if (action === 'approve' && v.customerVisible !== true) throw refineError('not-customer-visible'); // SO-INT: internal-only versions are never approvable by the customer (the proxy may)
        if (summaryOf(meta, 'requirements')?.status !== 'approved') throw pre('requirements-not-approved');
        const sm = summaryOf(meta, 'sitemap');
        if (sm?.status !== 'approved') throw pre('sitemap-not-approved');
        if (sm.revision !== sum.sitemapRevision) throw pre('sitemap-version-mismatch'); // E-6
        if (v.contentHash !== contentHash || refine.contentHash !== contentHash) throw pre('changed'); // input, version and summary agree
        if (!Array.isArray(v.offered) || v.offered.length !== 1 || v.offered[0] !== sum.selected || variant !== sum.selected) throw bad('variant'); // the chosen design never moves
        if (v.prevApprovedRevision !== sum.approvedRevision) throw pre('state');
        if (Array.isArray(v.changedPages)) changedPageCount = v.changedPages.length;
      }
      // refine keeps {status:'none', revision} (the next version number); approve also moves the approved marks, design.status / selected / sitemapRevision stay
      const after: Summary = { ...sum, refine: { status: 'none', revision } as unknown as AttrValue };
      if (approving) {
        Object.assign(after, { revision, contentHash, approvedRevision: revision, approvedAt: iso(ctx.now), approvedBy: ctx.actor.sub, approvalId: id });
        if (action === 'proxyApprove') after.approvedVia = 'proxy'; else delete after.approvedVia;
      }
      const payload: Record<string, AttrValue> = { versionKind: 'refine', changedPageCount, ...(approving ? { contentHash, variant, source: 'studio-ai' } : { note: note as string }) };
      const ops: TxOp[] = [
        ...(await approvalOps(e, { kind: 'design', rev: revision, action: approving ? 'approve' : 'withdraw', payload, ...(action === 'proxyApprove' ? { proxyNote: note as string } : {}) })),
        metaStageOp(e, 'design', sum, after),
      ];
      ctx.log.info('design.refine.transition', { projectId: e.p, action, revision });
      return { ops, response: { statusCode: 200, body: { revision, refineStatus: 'none' } } };
    });
    return fromIdem(r);
  };
}

export const refineApprovalHandlers: Record<string, Handler> = {
  'projects.design.refine.submit': submitH,
  'projects.design.refine.withdraw': transitionH('withdraw'),
  'projects.design.refine.approve': transitionH('approve'),
  'projects.design.refine.proxyApprove': transitionH('proxyApprove'),
};
