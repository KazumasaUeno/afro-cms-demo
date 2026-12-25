// projects.design.submit: the in-house (template) design review request. Ported from afro-cms-demo functions/src/design/submit.ts @ origin/main (handleSubmitDesign; client call
// src/live/repositories.tsx:1093 designCall('submitDesign', designSubmitInput(...))). Version builder = functions/src/design/version.ts (buildDesignVersion), vendored pure code.
// Permission: route clause ADM|DEVi (= assertInHouseDesignEditor; partner developer / client => 403 in the pipeline). Then (after permission, so a non-staff caller never learns the switch)
// STUDIO_AI_MODE=on => 409 legacy-flow (the only request path is design:submitStudio).
// Data: the version is DESIGN#V#{N} (immutable, source key absent = template version, copySource rule|ai). ONE Tx (+IDEM#): version + approval record (design#r{N}#submit) + META.design -> requested;
// the design answers (and the ai copy when used) are pinned by `ver` Checks, META by metaRev (any stage that moved => 409). N = nextDesignRevision(design) (server decides; expectRevision is only compared).
// Deltas vs Firebase: (1) editSeq = DESIGN#ANSWERS `ver` (0 when absent); (2) the hearing is the `answers` of the requirements approval record (audit APPROVAL#requirements#r{rev}#approve);
// (3) AWS stores the approved sitemap as a flat `pages` list (no graph): the `after` graph is derived (home -> every other `a-` node, one level) [INFERENCE: flat pages carry no edges];
// (4) copy 'ai' reads DESIGN#INTERNAL {aiCopy, basis, aiRequestId, promptVersion}: no AWS worker writes it yet (the AWS designCopy draft has another shape) => 409 ai-copy-stale until one does;
// (5) designAMissing uses the vendored per-question rules (stricter than the shape-only answers.put); (6) AI job running = AIDRAFT#designCopy job lease live.
import { ApiError } from '../../platform/errors.ts';
import { sk, tenantPk } from '../../platform/keys.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../common/pipeline.ts';
import { fromIdem } from '../identity/util.ts';
import { designAMissing } from '../../shared/vendor/designRules.ts';
import { designDraftVariants } from '../../shared/vendor/designCopyFold.ts';
import { DesignVersionError, designContentHashOf, toDesignVersion } from '../../shared/vendor/designVersion.ts';
import { expectedRevisionBase, nextDesignRevision } from '../../shared/vendor/studioRefine.ts';
import { jobIsLive } from '../../jobs/ai/store.ts';
import { afterNodesOf } from '../../jobs/studio/targets.ts';
import { K, MAX_REVISION, META, approvalOps, bad, intIn, iso, metaStageOp, pre, sha256, stable, strictBody, summaryOf } from './common.ts';
import type { ProjEnv, Summary } from './common.ts';
import { loadEnv } from './common.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^[0-9a-f]{64}$/;
const rsn = (reason: string, extra: Record<string, string | number | boolean> = {}): ApiError => new ApiError('CONFLICT', { details: { reason, ...extra } });
const pin = (key: { PK: string; SK: string }, it: Item | null, label: string): TxOp => ({ op: 'Check', table: 'main', key, cond: it ? { kind: 'attrEquals', attr: 'ver', value: Number(it.ver ?? 1) } : { kind: 'notExists' }, label });
const recKey = (o: string, p: string, tail: string) => ({ PK: tenantPk(o, 'P', p), SK: sk('APPROVAL', tail) });
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Flat approved pages -> the `after` graph the vendored rules read (home on top, every other after-node one level below). */
export function afterGraphOf(pages: unknown): { nodes: Obj[]; edges: Obj[] } {
  const raw = Array.isArray(pages) ? (pages as unknown[]).filter(isObj) : [];
  const src = new Map(raw.map((n) => [str(n.id), isObj(n.data) ? n.data : n]));
  const nodes = afterNodesOf(pages).map((n) => ({ id: n.id, data: { label: n.label, path: n.path, kind: n.kind, ...(typeof src.get(n.id)?.reason === 'string' ? { reason: src.get(n.id)!.reason as string } : {}) } }));
  const home = nodes.find((n) => (n.data as Obj).kind === 'home');
  const edges = home ? nodes.filter((n) => n.id !== home.id).map((n) => ({ id: `${home.id}>${n.id}`, source: home.id, target: n.id })) : [];
  return { nodes, edges };
}

const submitDesign: Handler = async (ctx) => {
  const b = strictBody(ctx.body, ['expectRevision', 'baseAnswersSeq', 'copy'], ['expectRevision', 'baseAnswersSeq', 'copy']);
  const expectRevision = intIn(b.expectRevision, 'expectRevision', 0, MAX_REVISION * 2);
  const baseAnswersSeq = intIn(b.baseAnswersSeq, 'baseAnswersSeq', 0, 1_000_000_000);
  if (b.copy !== 'ai' && b.copy !== 'rule') throw bad('copy');
  const copy: 'ai' | 'rule' = b.copy;
  const e0 = await loadEnv(ctx);
  if (ctx.deps.services.refine?.flags().studioMode === 'on') throw rsn('legacy-flow');
  if (e0.meta.archived === true) throw rsn('archived');
  const { org, p } = e0;

  const r = await ctx.idem(e0.t, org, async () => {
    const meta = (await e0.t.get('main', META(org, p))) ?? e0.meta;
    const e: ProjEnv = { ...e0, meta };
    if (meta.archived === true) throw rsn('archived');
    const design: Summary = summaryOf(meta, 'design') ?? ({} as Summary);
    const st = typeof design.status === 'string' ? design.status : 'none';
    const curRev = st === 'none' ? 0 : design.revision;
    if (typeof curRev !== 'number' || !Number.isInteger(curRev) || !['none', 'draft', 'requested', 'approved'].includes(st)) throw pre('state');
    const key = { answers: K(org, p, 'DESIGN', 'ANSWERS'), internal: K(org, p, 'DESIGN', 'INTERNAL') };
    const [answers, internal] = await Promise.all([e.t.get('main', key.answers), e.t.get('main', key.internal)]);
    const editSeq = answers ? Number(answers.ver ?? 1) : 0;

    // a resend of the SAME request (the answer was lost): nothing is written; the version, the record and the summary must agree (hash + actor + copy source)
    if (st === 'requested' && curRev === expectedRevisionBase(design, expectRevision) + 1 && editSeq === baseAnswersSeq) {
      const [v, rec] = await Promise.all([e.t.get('main', K(org, p, 'DESIGN', 'V', String(curRev))), e.t.get('audit', recKey(org, p, `design#r${curRev}#submit`))]);
      const ch = design.contentHash;
      const same = typeof ch === 'string' && HEX.test(ch) && !!v && v.revision === curRev && v.contentHash === ch && v.source === undefined && v.kind === undefined
        && !!rec && rec.kind === 'design' && rec.action === 'submit' && rec.revision === curRev && rec.actorUid === ctx.actor.sub && rec.contentHash === ch && rec.copySource === copy;
      if (!same) throw pre('state');
      ctx.log.warn('design.submit.duplicate', { projectId: p, revision: curRev });
      return { ops: [], response: { statusCode: 200, body: { revision: curRev, contentHash: ch } } };
    }

    const req = summaryOf(meta, 'requirements');
    if (req?.status !== 'approved' || typeof req.approvedRevision !== 'number') throw rsn('req-not-approved');
    const sm = summaryOf(meta, 'sitemap');
    if (!sm || sm.status !== 'approved' || typeof sm.approvedRevision !== 'number' || typeof sm.contentHash !== 'string' || !HEX.test(sm.contentHash)) throw rsn('sitemap-not-approved');
    const draft = await e.t.get('main', K(org, p, 'AIDRAFT', 'designCopy'));
    if (draft && jobIsLive(draft.job, ctx.now)) throw rsn('job-running');
    if (st !== 'none' && st !== 'draft') throw pre('state');
    if (curRev !== expectRevision || editSeq !== baseAnswersSeq) throw rsn('state-moved');
    const ans = isObj(answers?.answers) ? (answers!.answers as Obj) : {};
    const missing = designAMissing(ans as never);
    if (missing.length > 0) throw rsn('answers-missing', { count: missing.length });
    const revision = nextDesignRevision(design);
    if (revision > MAX_REVISION) throw pre('revision-limit');

    const [apr, smv] = await Promise.all([e.t.get('audit', recKey(org, p, `requirements#r${req.approvedRevision}#approve`)), e.t.get('main', K(org, p, 'SITEMAP', 'V', String(sm.approvedRevision)))]);
    if (!apr || apr.kind !== 'requirements' || apr.action !== 'approve' || apr.revision !== req.approvedRevision) throw rsn('req-not-approved');
    if (!smv || smv.contentHash !== sm.contentHash || sha256(stable(smv.pages)) !== sm.contentHash) throw rsn('sitemap-not-approved');

    const basis: Record<string, AttrValue> = { sitemapRevision: sm.approvedRevision, sitemapContentHash: sm.contentHash, reqRevision: req.approvedRevision, answersSeq: editSeq };
    let aiCopy: unknown;
    if (copy === 'ai') {
      const ib = isObj(internal?.basis) ? (internal!.basis as Obj) : {};
      if (!isObj(internal?.aiCopy) || Object.keys(basis).some((k) => ib[k] !== basis[k])) throw rsn('ai-copy-stale');
      aiCopy = internal!.aiCopy;
      if (typeof internal!.aiRequestId === 'string') basis.aiRequestId = internal!.aiRequestId;
      if (typeof internal!.promptVersion === 'string') basis.promptVersion = internal!.promptVersion;
    }
    let doc, contentHash: string;
    try {
      const { variants } = designDraftVariants({
        projectId: p, project: { clientName: meta.clientName, siteName: meta.siteName, siteUrl: meta.siteUrl, industry: meta.industry, accent: meta.accent },
        hearing: apr.answers, designAnswers: ans, sitemapAfter: afterGraphOf(smv.pages), aiCopy: copy === 'ai' ? (aiCopy as never) : null,
      });
      const ctxBy: Record<string, unknown> = {}, metaBy: Record<string, unknown> = {};
      for (const v of variants) { metaBy[v.id] = v.variant; ctxBy[v.id] = v.ctx; }
      doc = toDesignVersion({ ctxByVariant: ctxBy as never, metaByVariant: metaBy as never, copySource: copy, basis: basis as never, revision });
      contentHash = await designContentHashOf(doc);
    } catch (err) { if (err instanceof DesignVersionError) throw bad('version'); throw err; }

    const at = iso(ctx.now);
    const after: Summary = { ...design, status: 'requested', revision, requestedAt: at, contentHash, sitemapRevision: sm.approvedRevision }; // previous approval marks stay ("adjusting (previously approved)")
    // JSON round trip drops `undefined` members (the vendored builders leave optional keys unset as undefined; DynamoDB items must not carry them)
    const body = JSON.parse(JSON.stringify(doc)) as Record<string, AttrValue>;
    const ops: TxOp[] = [
      pin(key.answers, answers, 'state:design-answers'),
      ...(copy === 'ai' ? [pin(key.internal, internal, 'state:design-internal')] : []),
      { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:design-version', item: { ...K(org, p, 'DESIGN', 'V', String(revision)), entity: 'DESIGN_VERSION', schema_version: 1, ver: 1, ...body, contentHash, submittedAt: at, submittedBy: ctx.actor.sub } },
      ...(await approvalOps(e, { kind: 'design', rev: revision, action: 'submit', payload: { contentHash, copySource: copy, sitemapRevision: sm.approvedRevision } })),
      metaStageOp(e, 'design', design, after),
    ];
    ctx.log.info('design.submit', { orgId: org, projectId: p, revision, copy });
    return { ops, response: { statusCode: 200, body: { revision, contentHash } } };
  });
  return fromIdem(r);
};
export const designSubmitHandlers: Record<string, Handler> = { 'projects.design.submit': submitDesign };
