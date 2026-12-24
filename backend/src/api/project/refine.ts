// U3e part 1b: design refine (hand-edit loop) routes projects.design.refine.export / .import (staff only, D-39). Ported from afro-cms-demo functions/src/design/refine.ts (8e94c35);
// the pure rules (policy, normalize, safety gate, export file) are the vendored shared files in src/shared/vendor/.
// Data layout = studio-present-tables.md 2.9 (tenant partition T#{org}#P#{pid}, main table):
//   REFINE#r{N}#HEAD  REFINE#r{N}#PG#{pageKey}  REFINE#r{N}#PC#{pageKey}#REV#{k 4 digits}  REFINE#r{N}#REQ#q-{hex40} (ttl 30 d)  REFINE#RATE   + audit APPROVAL#designRefine#r{N}#import#{pageKey}#{k}
//   S3 (tenant credential): t/{org}/p/{pid}/design/refine/r{N}/html/{sha}.html (content-addressed, create-only); the root version's html / img: .../design/versions/r{N}/{html|img}/{sha}...
// Idempotency (D3): the Idempotency-Key header (ctx.idem) AND the frozen body requestId (REQ item, fp = op:pageKey:htmlSha). The HTML never enters logs, errors or audit (SO-SEC-HIO-18).
import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import { auditAppendOp } from '../../platform/audit.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Ctx, Handler } from '../common/pipeline.ts';
import { fromIdem } from '../identity/util.ts';
import { CMS_TAG, OBJ } from '../cms/objects.ts';
import type { ObjectStore } from '../cms/services.ts';
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import { K, META, iso, loadEnv, metaStageCheck, pre, strictBody, summaryOf, withArchivedGuard } from './common.ts';
import type { ProjEnv } from './common.ts';
import { designVersionSource } from '../../shared/vendor/studioDesignVersion.ts';
import { REFINE_LIMITS, REFINE_SCHEMA_VERSION, refineExportFileName, refinePolicy, refineRootOf } from '../../shared/vendor/studioRefine.ts';
import type { RefineMode, RefineOp, RefinePolicyInput, RefineReason } from '../../shared/vendor/studioRefine.ts';
import { buildExportFile, normalizeRefineImport, refineStoreGate } from '../../shared/vendor/studioRefineHtml.ts';
import type { ExportImage } from '../../shared/vendor/studioRefineHtml.ts';
import { sniffStudioImageMime, STUDIO_IMAGE_LIMITS, studioImageRefs } from '../../shared/vendor/studioAiImages.ts';
import { unsafeAfterHtml } from '../../shared/vendor/afterHtml.ts';

/** Services.refine: absent => both routes answer 503 FEATURE_OFF (fail closed). `flags()` is read on every call (STUDIO_HTML_IO / STUDIO_AI_MODE; unknown value = off). */
export interface RefineServices {
  objects: (orgId: string) => ObjectStore;
  flags: () => { htmlIo: RefineMode; studioMode: RefineMode };
}
export const modeOf = (v: unknown): RefineMode => (v === 'on' || v === 'internal' ? v : 'off');

export const HEX64 = /^[0-9a-f]{64}$/;
export const PAGE_KEY_RE = /^a-[a-z0-9-]{1,40}$/;
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const EXPORT_URL_SEC = 120; // short: the file is a one-shot download
const REQ_TTL_SEC = 30 * 86_400;
type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
export const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;
export const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const k4 = (k: number): string => String(k).padStart(4, '0');
const bad = (field: string, code = 'shape'): ApiError => new ApiError('VALIDATION_FAILED', { details: { field, code } });

// ---- reason -> HTTP -------------------------------------------------------------------------------------------------------------
const VALIDATION: readonly RefineReason[] = ['shape', 'too-large', 'too-complex', 'not-confirmed', 'unsafe-html', 'no-csp', 'image-new', 'image-missing'];
export function refineError(reason: RefineReason, extra: Record<string, string | number | boolean> = {}): ApiError {
  if (reason === 'permission-denied') return new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
  if (reason === 'disabled') return new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
  if (reason === 'rate-limited') return new ApiError('RATE_LIMITED', { details: { reason } });
  return new ApiError(VALIDATION.includes(reason) ? 'VALIDATION_FAILED' : 'CONFLICT', { details: { reason, ...extra } });
}

// ---- state loading ----------------------------------------------------------------------------------------------------------------
export interface RootInfo { basis: Obj; approvedRev: number; root: number; selected: string; pages: { pageKey: string; label: string; path: string; sha: string; prevSha: string }[]; imgHashes: Set<string>; approvedSource: 'template' | 'studio-ai' | 'unknown' }
export type RootResult = { ok: true; info: RootInfo } | { ok: false; reason: RefineReason; approvedSource: RootInfo['approvedSource'] | null };

const getItem = (e: ProjEnv, ...sk: string[]): Promise<Item | null> => e.t.get('main', K(e.org, e.p, ...sk));

/** approved design version item -> root version item (immutable docs). Pages carry the selected variant's sha. */
export async function loadRoot(e: ProjEnv): Promise<RootResult> {
  const design = summaryOf(e.meta, 'design') ?? {};
  const approvedRev = design.approvedRevision;
  if (!isInt(approvedRev, 1)) return { ok: false, reason: 'not-approved', approvedSource: null };
  const a = await getItem(e, 'DESIGN', 'V', String(approvedRev));
  if (!a) return { ok: false, reason: 'not-approved', approvedSource: null };
  const approvedSource = designVersionSource(a);
  const r = refineRootOf(a);
  if (!r.ok) return { ok: false, reason: r.reason, approvedSource };
  const m = r.root === approvedRev ? a : await getItem(e, 'DESIGN', 'V', String(r.root));
  const selected = design.selected;
  if (!m || m.source !== 'studio-ai' || m.kind !== undefined || m.revision !== r.root) return { ok: false, reason: 'not-approved', approvedSource };
  if (typeof selected !== 'string' || !Array.isArray(m.offered) || !m.offered.includes(selected) || !Array.isArray(m.pages)) return { ok: false, reason: 'not-approved', approvedSource };
  const shaOf = (pg: unknown): string | null => {
    const h = isObj(pg) && isObj(pg.html) ? pg.html[selected] : undefined;
    return isObj(h) && typeof h.sha === 'string' && HEX64.test(h.sha) ? h.sha : null;
  };
  const prevByKey = new Map<string, string>();
  if (Array.isArray(a.pages)) for (const pg of a.pages as unknown[]) { const s = shaOf(pg); if (isObj(pg) && typeof pg.pageKey === 'string' && s) prevByKey.set(pg.pageKey, s); }
  const pages: RootInfo['pages'] = [];
  for (const pg of m.pages as unknown[]) {
    const sha = shaOf(pg);
    if (!isObj(pg) || typeof pg.pageKey !== 'string' || !PAGE_KEY_RE.test(pg.pageKey) || !sha) return { ok: false, reason: 'not-approved', approvedSource };
    const prevSha = r.root === approvedRev ? sha : prevByKey.get(pg.pageKey);
    if (!prevSha) return { ok: false, reason: 'not-approved', approvedSource };
    pages.push({ pageKey: pg.pageKey, label: typeof pg.label === 'string' ? pg.label : pg.pageKey, path: typeof pg.path === 'string' ? pg.path : '', sha, prevSha });
  }
  const imgHashes = new Set<string>(Array.isArray(m.imgHashes) ? (m.imgHashes as unknown[]).filter((x): x is string => typeof x === 'string' && HEX64.test(x)) : []);
  return { ok: true, info: { basis: isObj(m.basis) ? m.basis : {}, approvedRev, root: r.root, selected, pages, imgHashes, approvedSource } };
}
/** Root revision number only (reads): null when there is no studio-ai approved version. */
export async function refineRootNumber(e: ProjEnv): Promise<number | null> {
  const r = await loadRoot(e);
  return r.ok ? r.info.root : null;
}

export const headKey = (e: ProjEnv, root: number) => K(e.org, e.p, 'REFINE', `r${root}`, 'HEAD');
export const pageKeyOf = (e: ProjEnv, root: number, pageKey: string) => K(e.org, e.p, 'REFINE', `r${root}`, 'PG', pageKey);
const revKeyOf = (e: ProjEnv, root: number, pageKey: string, k: number) => K(e.org, e.p, 'REFINE', `r${root}`, 'PC', pageKey, 'REV', k4(k));
const reqKeyOf = (e: ProjEnv, root: number, qHex: string) => K(e.org, e.p, 'REFINE', `r${root}`, 'REQ', `q-${qHex}`);
const rateKey = (e: ProjEnv) => K(e.org, e.p, 'REFINE', 'RATE');

/** page item shape (cur = 0 => curSha = rootSha). A forged / half-written series is a 409 `state`. */
export function pageDocOk(d: Item, pageKey: string, rootSha: string): boolean {
  if (d.pageKey !== pageKey || d.rootSha !== rootSha || !isInt(d.cur, 0) || d.cur > REFINE_LIMITS.maxHistory) return false;
  if (typeof d.curSha !== 'string' || !HEX64.test(d.curSha)) return false;
  return d.cur !== 0 || d.curSha === rootSha;
}

export interface Setup { ctx: Ctx; e: ProjEnv; svc: RefineServices; store: ObjectStore; flags: ReturnType<RefineServices['flags']> }
export async function setup(ctx: Ctx): Promise<Setup> {
  const svc = ctx.deps.services.refine;
  if (!svc) throw new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
  const e = await loadEnv(ctx);
  return { ctx, e, svc, store: svc.objects(e.org), flags: svc.flags() };
}
function policyBase(s: Setup, e: ProjEnv, op: RefineOp, root: RootResult, pageKey: string): RefinePolicyInput {
  const design = summaryOf(e.meta, 'design') ?? {};
  return {
    op, role: s.ctx.actor.role, affiliation: s.ctx.actor.affiliation, assigned: true /* the route's DEVi clause already checked the assignment */,
    mode: s.flags.htmlIo, studioMode: s.flags.studioMode, archived: e.meta.archived === true, design,
    approvedSource: root.ok ? root.info.approvedSource : root.approvedSource, buildStatus: summaryOf(e.meta, 'build')?.status, baseApproved: true,
    pageKnown: root.ok ? root.info.pages.some((p) => p.pageKey === pageKey) : undefined,
  };
}
/** Early rejections (permission -> page -> flags -> state), shared by export and import. */
function early(s: Setup, op: RefineOp, root: RootResult, pageKey: string, headExists: boolean): RootInfo {
  const design = summaryOf(s.e.meta, 'design') ?? {};
  if (root.ok && op !== 'export' && design.status !== 'approved' && headExists) throw refineError('base-not-approved');
  const pol = refinePolicy(policyBase(s, s.e, op, root, pageKey));
  if (!pol.ok) throw refineError(pol.reason);
  if (!root.ok) throw refineError(root.reason);
  return root.info;
}

// ---- export ----------------------------------------------------------------------------------------------------------------------
const EXTS = ['webp', 'png', 'jpg'] as const;
/** Embeds the version's images (best effort: missing ones stay as references; the importer restores references, not bytes). */
async function loadImages(s: Setup, root: number, refs: string[]): Promise<Map<string, ExportImage>> {
  const out = new Map<string, ExportImage>();
  for (const sha of refs.slice(0, STUDIO_IMAGE_LIMITS.perRun)) {
    for (const ext of EXTS) {
      const o = await s.store.get(OBJ.versionImg(s.e.org, s.e.p, root, sha, ext));
      if (!o) continue;
      const mime = o.body.length <= STUDIO_IMAGE_LIMITS.eachBytes ? sniffStudioImageMime(o.body) : null;
      if (mime) out.set(sha, { mime, data: o.body });
      break;
    }
  }
  return out;
}
/** HTML body of one sha: the series copy first, else the root version's (revision 0). The sha is recomputed: the content must be what the index says. */
async function readHtml(s: Setup, root: number, sha: string): Promise<string> {
  const o = (await s.store.get(OBJ.refineHtml(s.e.org, s.e.p, root, sha))) ?? (await s.store.get(OBJ.versionHtml(s.e.org, s.e.p, root, sha)));
  const html = o ? Buffer.from(o.body).toString('utf8') : null;
  if (html === null || sha256(html) !== sha) throw pre('state');
  return html;
}

const exportH: Handler = async (ctx) => {
  const s = await setup(ctx);
  const b = strictBody(ctx.body, ['pageKey', 'k'], ['pageKey']);
  if (typeof b.pageKey !== 'string' || !PAGE_KEY_RE.test(b.pageKey)) throw bad('pageKey');
  if (b.k !== undefined && (!isInt(b.k, 0) || b.k > REFINE_LIMITS.maxHistory)) throw bad('k', 'range');
  const { e } = s;
  const root = await loadRoot(e);
  const info = early(s, 'export', root, b.pageKey, false);
  const page = info.pages.find((p) => p.pageKey === b.pageKey)!;
  const pg = await e.t.get('main', pageKeyOf(e, info.root, page.pageKey));
  let cur = 0, curSha = page.sha;
  if (pg) { if (!pageDocOk(pg, page.pageKey, page.sha)) throw pre('state'); cur = pg.cur as number; curSha = pg.curSha as string; }
  const k = b.k === undefined ? cur : (b.k as number);
  let sha = curSha;
  if (k !== cur) {
    if (k > cur) throw bad('k', 'range');
    if (k === 0) sha = page.sha;
    else {
      const r = await e.t.get('main', revKeyOf(e, info.root, page.pageKey, k));
      if (!r || typeof r.htmlSha !== 'string' || !HEX64.test(r.htmlSha)) throw bad('k', 'range');
      sha = r.htmlSha;
    }
  }
  const html = await readHtml(s, info.root, sha);
  const images = await loadImages(s, info.root, studioImageRefs(html));
  const file = buildExportFile(html, { rootRevision: info.root, pageKey: page.pageKey, k, sha }, images); // refineStoreGate inside: a file that fails the gate is never written
  if (!file.ok) throw refineError(file.reason, { codes: file.codes.join(',') });
  const key = OBJ.refineExport(e.org, e.p, ctx.actor.sub, randomBytes(16).toString('hex'));
  await s.store.put(key, new Uint8Array(Buffer.from(file.text, 'utf8')), 'text/html; charset=utf-8', CMS_TAG.refineExport);
  const url = await s.store.presignGet(key, EXPORT_URL_SEC, { contentDisposition: `attachment; filename="design-refine-k${Math.trunc(k)}.html"` }); // ASCII only; the readable name travels in the body (fileName)
  ctx.log.info('design.refine.export', { orgId: e.org, projectId: e.p, pageKey: page.pageKey, root: info.root, k, bytes: file.bytes, embedded: file.embedded, missing: file.missing.length }); // never the html
  return { statusCode: 200, body: { url, urlExpiresInSec: EXPORT_URL_SEC, fileName: refineExportFileName(page.label, k, new Date(ctx.now)), bytes: file.bytes, k, sha, rootRevision: info.root, embedded: file.embedded, missingImages: file.missing.length } };
};

// ---- import ----------------------------------------------------------------------------------------------------------------------
interface Prepared { sha: string; html: string; bytes: number; refs: string[]; fixed: string[]; contacts: number }
async function prepareImport(raw: string, info: RootInfo): Promise<Prepared> {
  const norm = await normalizeRefineImport(raw);
  if (!norm.ok) throw refineError(norm.reason, { codes: norm.codes.join(','), ...(norm.fixed.length ? { fixed: norm.fixed.join(',') } : {}) });
  // a second, independent gate right before storing (the checked bytes ARE the stored bytes)
  if (unsafeAfterHtml(norm.html)) throw refineError('unsafe-html');
  const gate = refineStoreGate(norm.html);
  if (!gate.ok) throw refineError(gate.reason, { codes: gate.codes.join(',') });
  if (norm.refs.length > STUDIO_IMAGE_LIMITS.perRun) throw refineError('too-complex', { count: norm.refs.length });
  const missing = norm.refs.filter((r) => !info.imgHashes.has(r)).length; // R-3: only the images of the root version's catalogue
  if (missing > 0) throw refineError('image-missing', { count: missing });
  return { sha: norm.sha, html: norm.html, bytes: norm.bytes, refs: norm.refs, fixed: norm.fixed, contacts: norm.contacts };
}

/** 20 per 10 minutes per project and per user (SO-SEC-HIO-07). Window resets when expired. null = limited. */
function nextRate(raw: Item | null, uid: string, now: number): { windowStartMs: number; count: number; byUid: Record<string, number>; rv: number } | null {
  const start = typeof raw?.windowStartMs === 'number' ? raw.windowStartMs : 0;
  const open = start > 0 && now - start >= 0 && now - start < REFINE_LIMITS.rateWindowMs;
  const count = open && typeof raw?.count === 'number' ? raw.count : 0;
  const byUid: Record<string, number> = open && isObj(raw?.byUid) ? Object.fromEntries(Object.entries(raw!.byUid as Obj).filter(([, v]) => typeof v === 'number')) as Record<string, number> : {};
  const mine = byUid[uid] ?? 0;
  if (count >= REFINE_LIMITS.rateMax || mine >= REFINE_LIMITS.rateMax) return null;
  return { windowStartMs: open ? start : now, count: count + 1, byUid: { ...byUid, [uid]: mine + 1 }, rv: (typeof raw?.rv === 'number' ? raw.rv : 0) + 1 };
}

const importH: Handler = async (ctx) => {
  const s = await setup(ctx);
  const b = strictBody(ctx.body, ['pageKey', 'html', 'expectCurSha', 'requestId', 'confirmReviewed'], ['pageKey', 'html', 'expectCurSha', 'requestId', 'confirmReviewed']);
  if (typeof b.pageKey !== 'string' || !PAGE_KEY_RE.test(b.pageKey)) throw bad('pageKey');
  if (typeof b.expectCurSha !== 'string' || !HEX64.test(b.expectCurSha)) throw bad('expectCurSha');
  if (typeof b.requestId !== 'string' || !REQUEST_ID_RE.test(b.requestId)) throw bad('requestId');
  if (typeof b.html !== 'string') throw bad('html');
  if (typeof b.confirmReviewed !== 'boolean') throw bad('confirmReviewed');
  const pageKey = b.pageKey, expectCurSha = b.expectCurSha, requestId = b.requestId, raw = b.html;
  const { e: e0 } = s;
  const root0 = await loadRoot(e0);
  const head0 = root0.ok ? await e0.t.get('main', headKey(e0, root0.info.root)) : null;
  const info = early(s, 'import', root0, pageKey, head0 !== null);
  if (b.confirmReviewed !== true) throw refineError('not-confirmed');
  const prep = await prepareImport(raw, info); // outside the Tx: a retried Tx never normalizes again
  const page0 = info.pages.find((p) => p.pageKey === pageKey)!;
  const fp = sha256(`import:${pageKey}:${prep.sha}`);
  const qHex = sha256(`${ctx.actor.sub}:${requestId}`).slice(0, 40);
  const uid = ctx.actor.sub;

  const r = await ctx.idem(e0.t, e0.org, async () => {
    const meta = (await e0.t.get('main', META(e0.org, e0.p))) ?? e0.meta;
    const e: ProjEnv = { ...e0, meta };
    if (meta.archived === true) throw pre('archived');
    const sum = summaryOf(meta, 'design') ?? {};
    if (sum.approvedRevision !== info.approvedRev || sum.selected !== info.selected) throw refineError('state-moved'); // approval moved since the pre-read
    const [head, pg, rate, req] = await Promise.all([e.t.get('main', headKey(e, info.root)), e.t.get('main', pageKeyOf(e, info.root, pageKey)), e.t.get('main', rateKey(e)), e.t.get('main', reqKeyOf(e, info.root, qHex))]);
    if (sum.status !== 'approved' && head) throw refineError('base-not-approved');
    const pol1 = refinePolicy({ ...policyBase(s, e, 'import', { ok: true, info }, pageKey) });
    if (!pol1.ok) throw refineError(pol1.reason);
    if (head && (head.rootRevision !== info.root || head.variant !== info.selected)) throw pre('state');
    let cur = 0, curSha = page0.sha;
    if (pg) {
      if (!pageDocOk(pg, pageKey, page0.sha)) throw pre('state');
      cur = pg.cur as number; curSha = pg.curSha as string;
      if (cur > 0) { // cur and the latest revision must agree (series integrity)
        const last = await e.t.get('main', revKeyOf(e, info.root, pageKey, cur));
        if (!last || last.htmlSha !== curSha || last.k !== cur) throw pre('state');
      }
    }
    const outBase = { bytes: prep.bytes, fixed: prep.fixed, contacts: prep.contacts, refs: prep.refs.length, rootRevision: info.root };
    if (req) { // same requestId again: replay the first result (fp before expectCurSha: a resend never looks like "someone else was first")
      if (req.fp !== fp) throw new ApiError('IDEMPOTENCY_KEY_REUSED');
      if (!isInt(req.k, 1) || typeof req.sha !== 'string') throw pre('state');
      return { ops: [], response: { statusCode: 200, body: { ...outBase, k: req.k, sha: req.sha, unchanged: false, replayed: true } } };
    }
    if (prep.sha === curSha) return { ops: [], response: { statusCode: 200, body: { ...outBase, k: cur, sha: curSha, unchanged: true } } }; // writes nothing, not even a key
    const limited = nextRate(rate, uid, ctx.now);
    const pol2 = refinePolicy({ ...policyBase(s, e, 'import', { ok: true, info }, pageKey), historyFull: cur >= REFINE_LIMITS.maxHistory, expectCurMatches: expectCurSha === curSha, rateLimited: limited === null });
    if (!pol2.ok) throw refineError(pol2.reason);
    if (limited === null) throw refineError('rate-limited');

    // the body goes to S3 FIRST (content-addressed, create-only; an orphan after a failed Tx is harmless and the same sha is reused)
    const hkey = OBJ.refineHtml(e.org, e.p, info.root, prep.sha);
    if (!(await s.store.head(hkey))) await s.store.put(hkey, new Uint8Array(Buffer.from(prep.html, 'utf8')), 'text/html; charset=utf-8');

    const k = cur + 1, at = iso(ctx.now);
    const stamp = { schema_version: SCHEMA_VERSION, refineSchema: REFINE_SCHEMA_VERSION };
    const ops: TxOp[] = [metaStageCheck(e, 'design', sum)];
    if (!head) ops.push({ op: 'Put', table: 'main', item: { ...headKey(e, info.root), entity: 'REFINE_HEAD', ...stamp, rootRevision: info.root, variant: info.selected, pageKeys: info.pages.map((p) => p.pageKey), createdAt: at, ver: 1 }, cond: { kind: 'notExists' }, label: 'create:refine-head' });
    ops.push({ op: 'Put', table: 'main', item: { ...revKeyOf(e, info.root, pageKey, k), entity: 'REFINE_REV', ...stamp, k, htmlSha: prep.sha, bytes: prep.bytes, imgRefs: prep.refs, origin: 'import', prevSha: curSha, byUid: uid, at }, cond: { kind: 'notExists' }, label: 'create:refine-rev' });
    ops.push({ op: 'Put', table: 'main', item: { ...pageKeyOf(e, info.root, pageKey), entity: 'REFINE_PAGE', ...stamp, pageKey, rootSha: page0.sha, cur: k, curSha: prep.sha, updatedAt: at, updatedBy: uid, ver: k + 1 }, cond: pg ? { kind: 'attrEquals', attr: 'curSha', value: curSha } : { kind: 'notExists' }, label: pg ? 'state:refine-page' : 'create:refine-page' });
    ops.push({ op: 'Put', table: 'main', item: { ...rateKey(e), entity: 'REFINE_RATE', ...stamp, windowStartMs: limited.windowStartMs, count: limited.count, byUid: limited.byUid, rv: limited.rv }, cond: { kind: 'attrEqualsOrAbsent', attr: 'rv', value: typeof rate?.rv === 'number' ? rate.rv : 0 }, label: 'state:refine-rate' });
    ops.push({ op: 'Put', table: 'main', item: { ...reqKeyOf(e, info.root, qHex), entity: 'REFINE_REQ', ...stamp, op: 'import', pageKey, fp, k, sha: prep.sha, at, ttl: Math.floor(ctx.now / 1000) + REQ_TTL_SEC }, cond: { kind: 'notExists' }, label: 'create:refine-req' });
    const payload: Record<string, AttrValue> = { kind: 'designRefine', action: 'import', revision: info.root, pageKey, k, prevSha: curSha, sha: prep.sha, bytes: prep.bytes, refs: prep.refs.length, fixed: prep.fixed, contacts: prep.contacts, byName: ctx.actor.name ?? '', byEmail: ctx.actor.email, byRole: ctx.actor.role };
    ops.push(auditAppendOp({ kind: 'APPROVAL', orgId: e.org, projectId: e.p, skTail: `designRefine#r${info.root}#import#${pageKey}#${k4(k)}`, actorSub: uid, side: 'afro', now: ctx.now, payload }));
    return { ops: withArchivedGuard(e, ops), response: { statusCode: 200, body: { ...outBase, k, sha: prep.sha, unchanged: false } } };
  });
  ctx.log.info('design.refine.import', { orgId: e0.org, projectId: e0.p, pageKey, root: info.root, replayed: r.replayed }); // ids only: never the html, file name or text
  return fromIdem(r);
};

export const refineHandlers: Record<string, Handler> = { 'projects.design.refine.export': exportH, 'projects.design.refine.import': importH };
