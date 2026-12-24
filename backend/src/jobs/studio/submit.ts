// U3e part 2b: projects.design.submitStudio (studio AI design -> review request). Ported from afro-cms-demo functions/src/design/submitStudio.ts @ origin/main (handleSubmitStudioDesign; evaluate :93-175, pageWhy :179-194,
// readSlotMeta :339-363, copyOne :369-376, copyImages :389-410, tx body :269-313). Permission: route clause ADM|DEVi (= assertInHouseDesignEditor :100; partner dev / client => 403 in the pipeline), then the switch (:102, internal|on, else 503 FEATURE_OFF).
// Data: the version is DESIGN#V#{M} (manifest from the vendored buildStudioDesignManifest, source 'studio-ai', no `kind` = a ROOT version: refine reads it), HTML / images are S3 design/versions/r{M}/{html|img}/{sha} (create-only, written BEFORE the Tx).
// Approval record = approvalOps (same helper as refine submit). ONE Tx (+IDEM#): META guarded by metaRev (any stage that moved => 409); every target page item, the lock, targets, style and design answers are pinned by `ver` Checks; version + record + ack create-only.
// Deltas vs Firebase: (1) a stale page is decided on the page basis {sitemapRevision, sitemapContentHash, reqRevision, answersSeq, styleVersion} (no nodeHash: a node-level hash is not stored by the generate flow; a sitemap change = stale, stricter);
// (2) designAMissing (per-question rules) is NOT vendored: "answers-missing" = no stored design answers (same shape-only gap as design.answers.put, U8); (3) the check-notes ack is ONE item STUDIO#ACK#r{M} (<= 60 pages must fit 100 Tx ops);
// (4) no inner retry on a moved state: a 409 is returned and the client re-reads; (5) the answer is 202 JobRef whose job is already 'succeeded' (result {revision, contentHash}); S3 + reads run inline (concurrency 6).
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { sk, tenantPk } from '../../platform/keys.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../../api/common/pipeline.ts';
import { fromIdem } from '../../api/identity/util.ts';
import { OBJ } from '../../api/cms/objects.ts';
import { HEX64, setup } from '../../api/project/refine.ts';
import { prepareVersionHtml, putOnce, imageContentType, verifiedImage } from '../../api/project/versionCopy.ts';
import { K, MAX_REVISION, META, approvalOps, bad, intIn, iso, metaStageOp, pre, strictBody, summaryOf } from '../../api/project/common.ts';
import type { ProjEnv, Summary } from '../../api/project/common.ts';
import { deriveJobId, jobCreateOp } from '../ai/store.ts';
import { expectedRevisionBase, nextDesignRevision } from '../../shared/vendor/studioRefine.ts';
import { StudioDesignVersionError, buildStudioDesignManifest, studioDesignContentHashOf, studioDesignVariantMetas, studioDesignWorkHash } from '../../shared/vendor/studioDesignVersion.ts';
import type { StudioDesignManifestPage } from '../../shared/vendor/studioDesignVersion.ts';
import { OFFERED_DESIGN_IDS } from '../../shared/vendor/designVariants.ts';
import { STUDIO_OBJ, studioKeys } from './model.ts';
import { afterNodesOf, overridesOf, studioTargetOn } from './targets.ts';

type Obj = Record<string, unknown>;
const VARIANTS = [...OFFERED_DESIGN_IDS] as string[];
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const rsn = (reason: string, extra: Record<string, string | number | boolean> = {}): ApiError => new ApiError('CONFLICT', { details: { reason, ...extra } });
const statusUrl = (p: string, jobId: string): string => `/projects/${p}/jobs/${jobId}`;
const EXTS = ['webp', 'png', 'jpg'] as const;
const CONCURRENCY = 6;

async function pool<T>(items: readonly T[], fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => { for (;;) { const x = items[i++]; if (x === undefined) return; await fn(x); } }));
}
/** Pin an item that may be absent: its ver (present) or absence. */
const pin = (table: 'main', key: { PK: string; SK: string }, it: Item | null, label: string): TxOp => ({ op: 'Check', table, key, cond: it ? { kind: 'attrEquals', attr: 'ver', value: Number(it.ver ?? 1) } : { kind: 'notExists' }, label });

interface Target { pageKey: string; label: string; path: string; page: Item; cur: Record<string, [string, number, string]>; htmlKeys: Record<string, string>; codes: string[]; hasNotes: boolean }
const SM_HEX = (v: unknown): v is string => typeof v === 'string' && HEX64.test(v);

const submitStudio: Handler = async (ctx) => {
  const s = await setup(ctx); // 503 FEATURE_OFF when the service is unwired
  const b = strictBody(ctx.body, ['expectRevision', 'baseAnswersSeq', 'expectWorkHash', 'ackCheckNotes'], ['expectRevision', 'baseAnswersSeq', 'expectWorkHash', 'ackCheckNotes']);
  const expectRevision = intIn(b.expectRevision, 'expectRevision', 0, MAX_REVISION * 2);
  const baseAnswersSeq = intIn(b.baseAnswersSeq, 'baseAnswersSeq', 0, 1_000_000_000);
  if (typeof b.expectWorkHash !== 'string' || !HEX64.test(b.expectWorkHash)) throw bad('expectWorkHash');
  if (typeof b.ackCheckNotes !== 'boolean') throw bad('ackCheckNotes');
  const expectWorkHash = b.expectWorkHash, ackCheckNotes = b.ackCheckNotes;
  const mode = s.flags.studioMode;
  if (mode !== 'internal' && mode !== 'on') throw new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' }); // after the permission clause (the pipeline), so a non-staff caller never learns the switch
  const { e: e0, store } = s;
  const { org, p } = e0;
  const jobId = deriveJobId(org, p, 'projects.design.submitStudio', ctx.reqId as string);
  let created = 0;

  try {
    const r = await ctx.idem(e0.t, org, async () => {
      const meta = (await e0.t.get('main', META(org, p))) ?? e0.meta;
      const e: ProjEnv = { ...e0, meta };
      if (meta.archived === true) throw rsn('archived');
      const design = summaryOf(meta, 'design') ?? {};
      const st = typeof design.status === 'string' ? design.status : 'none';
      const curRev = st === 'none' ? 0 : design.revision;
      if (typeof curRev !== 'number' || !Number.isInteger(curRev) || !['none', 'draft', 'requested', 'approved'].includes(st)) throw rsn('state');
      const done = (result: Record<string, AttrValue>, ops: TxOp[]) => ({ ops: [...ops, jobCreateOp({ orgId: org, actorSub: ctx.actor.sub, now: ctx.now }, p, jobId, 'design.submitStudio', { state: 'succeeded', result: result as unknown as AttrValue })], response: { statusCode: 202, body: { jobId, kind: 'design.submitStudio', statusUrl: statusUrl(p, jobId) } as unknown as AttrValue } });

      // a resend of the SAME request (the answer was lost): nothing is written; another actor / another work state is a plain conflict
      if (st === 'requested' && curRev === expectedRevisionBase(design, expectRevision) + 1) {
        const [v, rec] = await Promise.all([e.t.get('main', K(org, p, 'DESIGN', 'V', String(curRev))), e.t.get('audit', { PK: tenantPk(org, 'P', p), SK: sk('APPROVAL', `design#r${curRev}#submit`) })]);
        const ch = design.contentHash;
        const same = SM_HEX(ch) && !!v && v.source === 'studio-ai' && v.kind === undefined && v.revision === curRev && v.contentHash === ch && v.workHash === expectWorkHash && obj(v.basis).answersSeq === baseAnswersSeq
          && !!rec && rec.kind === 'design' && rec.action === 'submit' && rec.revision === curRev && rec.actorUid === ctx.actor.sub && rec.contentHash === ch && rec.source === 'studio-ai';
        if (!same) throw rsn('state');
        ctx.log.warn('design.submitAi.duplicate', { projectId: p, revision: curRev });
        return done({ revision: curRev, contentHash: ch as string, duplicate: true }, []);
      }
      if (st !== 'none' && st !== 'draft') throw rsn('state');

      // requirements / sitemap: approved and the sitemap version matches the approved summary
      const req = summaryOf(meta, 'requirements');
      if (req?.status !== 'approved') throw rsn('req-not-approved');
      const reqRevision = typeof req.approvedRevision === 'number' ? req.approvedRevision : req.revision;
      const sm = summaryOf(meta, 'sitemap');
      if (!sm || sm.status !== 'approved' || !Number.isInteger(sm.approvedRevision) || !SM_HEX(sm.contentHash)) throw rsn('sitemap-not-approved');
      const smRev = sm.approvedRevision as number;
      const [smv, answers, targetsItem, style, lock, doneRec] = await Promise.all([
        e.t.get('main', K(org, p, 'SITEMAP', 'V', String(smRev))), e.t.get('main', K(org, p, 'DESIGN', 'ANSWERS')), e.t.get('main', K(org, p, 'STUDIO', 'META', 'TARGETS')),
        e.t.get('main', K(org, p, 'STUDIO', 'META', 'STYLE')), e.t.get('main', studioKeys.lock(org, p)), e.t.get('audit', { PK: tenantPk(org, 'P', p), SK: sk('APPROVAL', `design#r${nextDesignRevision(design)}#submit`) }),
      ]);
      if (!smv || smv.contentHash !== sm.contentHash) throw rsn('sitemap-not-approved');
      if (Object.keys(obj(answers?.answers)).length === 0) throw rsn('answers-missing', { count: 1 });
      const answersSeq = answers ? Number(answers.ver ?? 1) : 0;
      const styleVersion = style && typeof style.version === 'number' ? style.version : null;

      // target pages (approved after-nodes whose mark is ON), their page items and the project lock
      const nodes = afterNodesOf(smv.pages).filter((n) => studioTargetOn(n.kind, n.id, targetsItem?.overrides));
      if (nodes.length === 0) throw rsn('no-target-pages');
      const pages = await Promise.all(nodes.map((n) => e.t.get('main', studioKeys.page(org, p, n.id))));
      const lockLive = !!lock && typeof lock.activeRunId === 'string' && lock.activeRunId !== '' && typeof lock.lockUntil === 'number' && lock.lockUntil > ctx.now;
      if (lockLive || pages.some((x) => x?.status === 'running')) throw rsn('page-running');
      const want = { sitemapRevision: smRev, sitemapContentHash: sm.contentHash, reqRevision: typeof req.approvedRevision === 'number' ? req.approvedRevision : null, answersSeq, styleVersion };
      const notReady: { pageKey: string; why: string }[] = [];
      const targets: Target[] = [];
      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i]!, page = pages[i] ?? null;
        const why = await (async (): Promise<string | null> => {
          if (!page) return 'none';
          if (page.status === 'partial') return 'partial';
          if (page.status !== 'ready' || page.deleting === true) return 'failed';
          const pv = obj(page.variants);
          for (const v of VARIANTS) { const x = obj(pv[v]); if ((x.cur !== 'a' && x.cur !== 'b') || x.last !== 'ready' || (x.checkStatus !== 'ok' && x.checkStatus !== 'notes')) return 'failed'; }
          const pb = obj(page.basis);
          if (Object.keys(want).some((k) => pb[k] !== (want as Obj)[k])) return 'stale';
          return null;
        })();
        if (why) { notReady.push({ pageKey: n.id, why }); continue; }
        const pv = obj(page!.variants);
        const slots = await Promise.all(VARIANTS.map((v) => e.t.get('main', studioKeys.slot(org, p, n.id, v, obj(pv[v]).cur as 'a' | 'b'))));
        const cur: Target['cur'] = {}, htmlKeys: Record<string, string> = {}; let codes: string[] = []; let bad1 = false, notes = false;
        VARIANTS.forEach((v, k) => {
          const sl = slots[k], x = obj(pv[v]);
          const sha = sl?.htmlSha256;
          const okSlot = !!sl && sl.variant === v && sl.slot === x.cur && sl.runGen === x.curGen && typeof x.curGen === 'number' && SM_HEX(sha) && x.curSha === sha && typeof sl.htmlS3Key === 'string'
            && sl.htmlS3Key === STUDIO_OBJ.html(org, p, n.id, v, x.curGen as number, sha as string);
          if (!okSlot) { bad1 = true; return; }
          cur[v] = [x.cur as string, x.curGen as number, sha as string]; htmlKeys[v] = sl!.htmlS3Key as string;
          const c = Array.isArray(sl!.checkCodes) ? (sl!.checkCodes as unknown[]).filter((q): q is string => typeof q === 'string') : [];
          if (sl!.checkStatus !== 'ok' || c.length > 0) notes = true;
          codes = [...new Set([...codes, ...c])];
        });
        if (bad1) { notReady.push({ pageKey: n.id, why: 'unsafe' }); continue; }
        targets.push({ pageKey: n.id, label: n.label || n.id, path: n.path, page: page!, cur, htmlKeys, codes, hasNotes: notes });
      }
      if (notReady.length > 0) throw rsn('pages-not-ready', { count: notReady.length, pages: notReady.slice(0, 8).map((x) => `${x.pageKey}:${x.why}`).join(',') });
      const workHash = await studioDesignWorkHash(targets);
      if (curRev !== expectRevision || answersSeq !== baseAnswersSeq || workHash !== expectWorkHash) throw rsn('state-moved');
      const revision = nextDesignRevision(design);
      if (revision > MAX_REVISION) throw rsn('revision-limit');
      if (doneRec || (await e.t.get('main', K(org, p, 'DESIGN', 'V', String(revision))))) throw rsn('state');
      const withNotes = targets.filter((t) => t.hasNotes);
      if (withNotes.length > 0 && !ackCheckNotes) throw rsn('checks-unacknowledged', { count: withNotes.length });

      // HTML: stored page -> checks -> neutralize / contact replacement -> re-check -> S3 (create-only). The stored sha must be what the page item says.
      const copied = new Map<string, Record<string, { sha: string; bytes: number; refs: string[] }>>();
      const work = targets.flatMap((t) => VARIANTS.map((v) => ({ t, v })));
      let replaced = 0, bytesTotal = 0;
      await pool(work, async ({ t, v }) => {
        const o = await store.get(t.htmlKeys[v]!);
        const prepared = o ? await prepareVersionHtml(Buffer.from(o.body).toString('utf8'), v, t.cur[v]![0]) : null;
        if (!prepared || !prepared.ok || prepared.srcSha !== t.cur[v]![2]) {
          ctx.log.error('design.invariant', { fn: 'studio.submit', projectId: p, pageKey: t.pageKey, variant: v, why: prepared && !prepared.ok ? prepared.codes.join(',') : 'missing' });
          throw rsn('pages-not-ready', { count: 1, pages: `${t.pageKey}:unsafe` });
        }
        if (await putOnce(store, OBJ.versionHtml(org, p, revision, prepared.sha), new Uint8Array(Buffer.from(prepared.html, 'utf8')), 'text/html; charset=utf-8')) created += 1;
        replaced += prepared.replaced; bytesTotal += prepared.bytes;
        const row = copied.get(t.pageKey) ?? {}; row[v] = { sha: prepared.sha, bytes: prepared.bytes, refs: prepared.refs }; copied.set(t.pageKey, row);
      });
      // images referenced by the copied HTML: sha -> the first page that references it; re-verified from the stored bytes, never trusted
      const imgSrc = new Map<string, string>();
      for (const t of targets) for (const v of VARIANTS) for (const sha of copied.get(t.pageKey)![v]!.refs) if (!imgSrc.has(sha)) imgSrc.set(sha, t.pageKey);
      const imgHashes: string[] = [], missing: string[] = [];
      await pool([...imgSrc.entries()], async ([sha, k]) => {
        for (const ext of EXTS) {
          const o = await store.get(STUDIO_OBJ.img(org, p, k, sha, ext));
          if (!o) continue;
          const vx = verifiedImage(o.body, sha);
          if (vx) { if (await putOnce(store, OBJ.versionImg(org, p, revision, sha, vx), o.body, imageContentType(vx))) created += 1; imgHashes.push(sha); return; }
          break;
        }
        missing.push(sha);
      });
      if (missing.length > 0) { ctx.log.error('design.invariant', { fn: 'studio.submit', projectId: p, why: 'images-missing', count: missing.length }); throw rsn('images-missing', { count: missing.length }); }
      imgHashes.sort();

      // manifest (allow-list builder) + ONE Tx
      const customerVisible = mode === 'on'; // SO-INT: only an 'on' switch shows the version to the customer
      const mpages: StudioDesignManifestPage[] = targets.map((t) => {
        const row = copied.get(t.pageKey)!;
        return { pageKey: t.pageKey, label: t.label, path: t.path, html: Object.fromEntries(VARIANTS.map((v) => [v, { sha: row[v]!.sha, bytes: row[v]!.bytes }])), srcGen: Object.fromEntries(VARIANTS.map((v) => [v, t.cur[v]![1]])) };
      });
      const contentHash = await studioDesignContentHashOf({ offered: VARIANTS, variants: studioDesignVariantMetas(VARIANTS), pages: mpages, customerVisible });
      const at = iso(ctx.now);
      let manifest;
      try {
        manifest = buildStudioDesignManifest({ revision, pages: mpages, basis: { sitemapRevision: smRev, sitemapContentHash: sm.contentHash as string, reqRevision: reqRevision as number, answersSeq, styleVersion: styleVersion ?? 0 },
          workHash, contentHash, submittedAt: at, submittedBy: ctx.actor.sub, customerVisible, imgHashes });
      } catch (err) { if (err instanceof StudioDesignVersionError) throw bad('version'); throw err; }
      const after: Summary = { ...design, status: 'requested', revision, requestedAt: at, contentHash, sitemapRevision: smRev }; // the previous approval marks stay (the customer sees "adjusting (previously approved)")
      const ops: TxOp[] = [
        ...targets.map((t) => pin('main', studioKeys.page(org, p, t.pageKey), t.page, 'state:studio-page')),
        pin('main', studioKeys.lock(org, p), lock, 'state:studio-lock'), pin('main', K(org, p, 'STUDIO', 'META', 'TARGETS'), targetsItem, 'state:studio-targets'),
        pin('main', K(org, p, 'STUDIO', 'META', 'STYLE'), style, 'state:studio-style'), pin('main', K(org, p, 'DESIGN', 'ANSWERS'), answers, 'state:design-answers'),
        { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:design-version', item: { ...K(org, p, 'DESIGN', 'V', String(revision)), entity: 'DESIGN_VERSION', schema_version: SCHEMA_VERSION, ver: 1, ...(manifest as unknown as Record<string, AttrValue>) } },
        ...(await approvalOps(e, { kind: 'design', rev: revision, action: 'submit', payload: { contentHash, source: 'studio-ai', pageCount: mpages.length, sitemapRevision: smRev } })),
        metaStageOp(e, 'design', design, after),
        ...(ackCheckNotes && withNotes.length > 0 ? [{ op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:studio-ack', item: { ...K(org, p, 'STUDIO', 'ACK', `r${revision}`), entity: 'STUDIO_ACK', schema_version: SCHEMA_VERSION, revision, byUid: ctx.actor.sub, at, pages: withNotes.map((t) => ({ pageKey: t.pageKey, codes: t.codes })) } } as TxOp] : []),
      ];
      ctx.log.info('design.submitAi', { orgId: org, projectId: p, revision, pages: targets.length, htmlDocs: work.length, bytes: bytesTotal, images: imgHashes.length, objectsCreated: created, contactsReplaced: replaced, ack: withNotes.length > 0 && ackCheckNotes }); // ids and counts only
      return done({ revision, contentHash }, ops);
    });
    return fromIdem(r);
  } catch (err) {
    if (created > 0) ctx.log.warn('design.submitAi.orphan', { projectId: p, created }); // content-addressed orphans are harmless (the same sha is reused); counted so they can be reviewed
    throw err;
  }
};
export const submitStudioHandlers: Record<string, Handler> = { 'projects.design.submitStudio': submitStudio };
