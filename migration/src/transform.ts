// F4 transform: export (typed JSONL docs) -> DynamoDB items (cms-main / cms-audit) + S3 objects. Pure and deterministic (RH-03).
// Keys come ONLY from keys.ts (PROVISIONAL). Types not in targets.ts are UNMAPPED and block loading.
import { AFRO_ORG_ID, PERMISSION_FLAGS, SCHEMA_VERSION, TABLES, assertKeyScope, auditKey, extForMime, k, newUserId, s3, sniffMime, type Key } from './keys.ts';
import { overItemLimit } from './itemsize.ts';
import { classifyFirestore, templateOf } from './targets.ts';
import { normalizedSha256, sha256Hex, stringifyTyped, tsMillis, typedTag, type Typed } from './typed.ts';

export interface SrcDoc { path: string; d: Record<string, Typed> }
export interface AuthRec { uid: string; email: string; disabled?: boolean }
export interface StorageObj { name: string; body: Buffer }
export type Item = Record<string, any> & { PK: string; SK: string };
export interface Out { table: 'cms-main' | 'cms-audit'; item: Item }
export interface S3Obj { key: string; body: Buffer; sha256: string; bytes: number }
export interface TransformResult {
  out: Out[]; s3: S3Obj[]; uidMap: Map<string, string>;
  excluded: Array<{ template: string; reason: string; count: number }>;
  unmapped: Array<{ template: string; reason: string; count: number }>;
  errors: string[];
  counts: Record<string, { source: number; migrated: number; skipped: number; excluded: number }>;
}
/** bump when the mapping/key/serialisation rules change: a run record pins it (resume with a different version is refused) */
export const TRANSFORM_VERSION = 'f4-r1';
export interface TransformOpts { runId: string; asOf: number; org?: string }

const isoOf = (t: Typed) => new Date(tsMillis(t)).toISOString();
const unesc = (key: string) => (key.startsWith('$$') ? key.slice(1) : key);
const esc = (key: string) => (key.startsWith('$') ? `$${key}` : key);
type Path = Array<string | number>;

/** typed doc -> plain attributes (Timestamp -> ISO ms string, uid -> new id). Records ts paths. */
export function convert(v: Typed, uidMap: Map<string, string>, ts: Path[] = [], path: Path = [], errs: string[] = []): any {
  const tag = typedTag(v);
  if (tag === '$ts') { ts.push(path); return isoOf(v); }
  if (tag) { errs.push(`UNSUPPORTED_TYPE:${tag}`); return null; }
  if (typeof v === 'string') return uidMap.get(v) ?? replaceUidInPath(v, uidMap);
  if (Array.isArray(v)) return v.map((x, i) => convert(x, uidMap, ts, [...path, i], errs));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, x]) => { const key = unesc(kk); const ok = uidMap.get(key) ?? key; return [ok, convert(x, uidMap, ts, [...path, ok], errs)]; }));
  return v;
}
function replaceUidInPath(s: string, uidMap: Map<string, string>): string {
  const seg = s.split('/');
  if (seg[0] === 'cms-uploads' && seg.length >= 4 && uidMap.has(seg[2])) { seg[2] = uidMap.get(seg[2])!; return seg.join('/'); }
  return s;
}
/** inverse of convert (used by reconcile): needs the ts paths and the reverse uid map */
export function invert(a: any, ts: Path[], rev: Map<string, string>): Typed {
  const clone = (x: any): any => (Array.isArray(x) ? x.map(clone) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([kk, y]) => [kk, clone(y)])) : x);
  const root = clone(a);
  for (const p of ts) { // restore timestamps first (paths are in converted key space)
    let o = root; for (let i = 0; i < p.length - 1; i++) o = o[p[i] as any];
    const last = p[p.length - 1] as any; const ms = Date.parse(o[last]);
    o[last] = { $ts: [Math.floor(ms / 1000), (ms % 1000) * 1e6] };
  }
  const back = (x: any): Typed => {
    if (typeof x === 'string') { const r = rev.get(x); if (r) return r; const seg = x.split('/'); if (seg[0] === 'cms-uploads' && seg.length >= 4 && rev.has(seg[2])) { seg[2] = rev.get(seg[2])!; return seg.join('/'); } return x; }
    if (Array.isArray(x)) return x.map(back);
    if (x && typeof x === 'object') { if (typedTag(x as Typed)) return x; return Object.fromEntries(Object.entries(x).map(([kk, y]) => [esc(rev.get(kk) ?? kk), back(y)])); }
    return x;
  };
  return back(root);
}

/** fields the migration deliberately does not copy (per template). reconcile applies the same list before comparing. */
export const DROPPED: Record<string, string[]> = { 'presentUsage/{id}': ['startsByUidHour'] };
export function srcSha(path: string, d: Record<string, Typed>): string {
  const drop = DROPPED[templateOf(path)] ?? [];
  return normalizedSha256(Object.fromEntries(Object.entries(d).filter(([kk]) => !drop.includes(kk))));
}
const b64 = (v: Typed): Buffer => Buffer.from((v as { $bytes: string }).$bytes, 'base64');
const num = (v: Typed | undefined, dflt = 0) => (typeof v === 'number' ? v : dflt);
const str = (v: Typed | undefined, dflt = '') => (typeof v === 'string' ? v : dflt);
const RESERVED = new Set(['PK', 'SK', 'entity', 'schema_version', 'mig_run', 'mig_src', 'mig_ts', 'mig_blobs', 'mig_src_sha256', 'mig_derived', 'ttl', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK', 'old_uid']);

interface Blob { field: string; key: string; enc: 'utf8' | 'bytes'; ptr?: string }
interface Rule { key: Key & { GSI1PK?: string; GSI1SK?: string; GSI2PK?: string; GSI2SK?: string }; entity: string; blobs?: Blob[]; audit?: { src: string; ord: number | string; pid: string }; auditOnly?: boolean; extra?: Record<string, any> }
type Verdict = Rule | { skip: string } | { check: string } | { s3only: Blob & { sha?: string } } | { unmapped: string } | { fragment: { group: string; n: number; kind: 'before' | 'shot'; run: string; vi?: string } };

const m = (seg: string[], pat: string[]): string[] | null => { if (seg.length !== pat.length) return null; const c: string[] = []; for (let i = 0; i < pat.length; i++) { if (pat[i] === '*') c.push(seg[i]); else if (pat[i] !== seg[i]) return null; } return c; };

/** one rule per target-table row. `d` is the typed doc (not yet converted). */
export function ruleOf(path: string, d: Record<string, Typed>, org: string, uidOf: (u: string) => string, attemptOf: (run: string, vi: string) => number): Verdict {
  const seg = path.split('/'); let c: string[] | null;
  const P = (pid: string, sk: string): Key => k.proj(org, pid, sk);
  if ((c = m(seg, ['accounts', '*']))) return { skip: 'handled by synthesize()' };
  if ((c = m(seg, ['invites', '*']))) return { key: k.invite(c[0].toLowerCase()), entity: 'INVITE' };
  if ((c = m(seg, ['siteKeys', '*']))) return { key: k.siteKey(c[0]), entity: 'SITEKEY' };
  if ((c = m(seg, ['projects', '*']))) return { key: { ...P(c[0], k.sk.meta), ...{ GSI1PK: `ORG#${org}`, GSI1SK: `P#${c[0]}`, GSI2PK: 'PROJECTS', GSI2SK: String(d.updatedAt && typedTag(d.updatedAt) ? tsMillis(d.updatedAt) : 0).padStart(13, '0') } }, entity: 'PROJECT' };
  const pj = seg[0] === 'projects' ? seg[1] : '';
  const sub = seg.slice(2);
  if (pj) {
    if ((c = m(sub, ['requirements', '*']))) return { key: P(pj, k.sk.req), entity: 'REQ' };
    if ((c = m(sub, ['approvals', '*']))) {
      const mm = /^(.+)-r(\d+)-(.+)$/.exec(c[0]);
      const sk = mm ? k.sk.approval(mm[1], mm[2], mm[3]) : k.sk.approvalRaw(c[0]);
      return { key: P(pj, sk), entity: 'APPROVAL', audit: { src: 'approvals', ord: typeof d.chainSeq === 'number' ? d.chainSeq : d.at ? tsMillis(d.at) : 0, pid: pj } };
    }
    if ((c = m(sub, ['tasks', '*']))) return { key: P(pj, k.sk.task(c[0])), entity: 'TASK' };
    if ((c = m(sub, ['messages', '*']))) return { key: P(pj, k.sk.msg(c[0])), entity: 'MSG' };
    if ((c = m(sub, ['schedule', '*']))) return { key: P(pj, k.sk.sched(c[0])), entity: 'SCHED' };
    if ((c = m(sub, ['sitemap', '*']))) return { key: P(pj, k.sk.smap), entity: 'SMAP' };
    if ((c = m(sub, ['sitemapVersions', '*']))) return { key: P(pj, k.sk.smapV(c[0])), entity: 'SMAPV' };
    if ((c = m(sub, ['design', '*']))) return c[0] === 'memo' ? { unmapped: 'design/memo (code says "not migrated"; data-backend-architect to decide)' } : { key: P(pj, k.sk.dsgn(c[0])), entity: 'DSGN' };
    if ((c = m(sub, ['designVersions', '*']))) return { key: P(pj, k.sk.dsgnV(c[0])), entity: 'DSGNV' };
    if ((c = m(sub, ['designVersions', '*', 'aiHtml', '*']))) return { s3only: { field: 'html', key: s3.versionHtml(org, pj, c[0], c[1]), enc: 'utf8' } };
    if ((c = m(sub, ['designVersions', '*', 'aiImg', '*']))) { const mime = str(d.mime); return { s3only: { field: 'data', key: s3.versionImg(org, pj, c[0], c[1], extForMime(mime)), enc: 'bytes' } }; }
    if ((c = m(sub, ['designVersions', '*', 'revs', '*']))) return { key: P(pj, k.sk.dsgnVRev(c[0], c[1])), entity: 'DSGNVREV' };
    if ((c = m(sub, ['designVersions', '*', 'designPins', '*']))) return { key: P(pj, k.sk.pin(c[0], c[1])), entity: 'PIN' };
    if ((c = m(sub, ['designPins', '*']))) return { key: P(pj, k.sk.pin('work', c[0])), entity: 'PIN' };
    if ((c = m(sub, ['designPinEvents', '*']))) return { key: P(pj, k.sk.pinEvt(c[0])), entity: 'PINEVT' };
    if ((c = m(sub, ['designPinStats', '*']))) return { key: P(pj, k.sk.pinStat(c[0])), entity: 'PINSTAT' };
    if ((c = m(sub, ['designPinMeta', '*']))) return { key: P(pj, k.sk.pinMeta), entity: 'PINMETA' };
    if ((c = m(sub, ['designPinRate', '*']))) return { skip: 'temporary rate window' };
    if ((c = m(sub, ['aiDrafts', '*']))) return { key: P(pj, k.sk.aiDraft(c[0])), entity: 'AIDRAFT' };
    if ((c = m(sub, ['quality', '*']))) return { key: P(pj, k.sk.qual), entity: 'QUAL' };
    if ((c = m(sub, ['diagnoses', '*']))) return { key: P(pj, k.sk.diag(c[0])), entity: 'DIAG' };
    if ((c = m(sub, ['reports', '*']))) return { skip: 'table dropped' };
    if ((c = m(sub, ['followUps', '*']))) return { key: P(pj, k.sk.followUp(c[0])), entity: 'FOLLOWUP' };
    if ((c = m(sub, ['cmsPages', '*']))) return { key: P(pj, k.sk.page(c[0])), entity: 'PAGE' };
    if ((c = m(sub, ['cmsPages', '*', 'body', '*']))) return { key: P(pj, k.sk.pageBody(c[0], c[1])), entity: 'PAGEBODY' };
    if ((c = m(sub, ['cmsPages', '*', 'versions', '*']))) return { key: P(pj, k.sk.pageVer(c[0], c[1])), entity: 'PAGEVER' };
    if ((c = m(sub, ['cmsAssets', '*']))) return { key: P(pj, k.sk.asset(c[0])), entity: 'ASSET' };
    if ((c = m(sub, ['cmsEvents', '*']))) return { key: P(pj, k.sk.cmsEvt(c[0])), entity: 'CMSEVT', audit: { src: 'cmsEvents', ord: d.at ? tsMillis(d.at) : 0, pid: pj } };
    if ((c = m(sub, ['cmsSlugs', '*']))) { const i = c[0].indexOf(':'); return { key: P(pj, i < 0 ? `SLUG#${c[0]}` : k.sk.slug(c[0].slice(0, i), c[0].slice(i + 1))), entity: 'SLUG' }; }
    if ((c = m(sub, ['publishJobs', '*']))) return { key: P(pj, k.sk.pubJob(c[0])), entity: 'PUBJOB' };
    if ((c = m(sub, ['studioAi', '*']))) return { key: P(pj, k.sk.studioMeta(c[0].toUpperCase())), entity: 'STUDIOMETA' };
    if ((c = m(sub, ['studioAiPages', '*']))) return { key: P(pj, k.sk.studioPage(c[0])), entity: 'STUDIOPG' };
    if ((c = m(sub, ['studioAiPages', '*', 'studioAiVariants', '*']))) {
      const v = /^(.+)-([ab])$/.exec(c[1]); if (!v) return { unmapped: 'studioAiVariants id not {variant}-{a|b}' };
      return { key: P(pj, k.sk.studioVariant(c[0], v[1], v[2])), entity: 'STUDIOVAR', blobs: [{ field: 'html', key: s3.studioHtml(org, pj, c[0], v[1], num(d.gen)), enc: 'utf8', ptr: 'htmlS3Key' }] };
    }
    if ((c = m(sub, ['studioAiPages', '*', 'studioAiParts', '*']))) return c[1] === 'brief' ? { key: P(pj, k.sk.studioBrief(c[0])), entity: 'STUDIOBRIEF' } : { unmapped: `studioAiParts/${c[1].replace(/\d+/g, 'N')} has no key (PLAN §9.5)` };
    if ((c = m(sub, ['studioAiPages', '*', 'studioAiImages', '*']))) return { key: P(pj, k.sk.studioImg(c[0], c[1])), entity: 'STUDIOIMG', blobs: [{ field: 'data', key: s3.studioImg(org, pj, c[0], c[1], extForMime(str(d.mime))), enc: 'bytes', ptr: 's3Key' }] };
    if ((c = m(sub, ['studioAiRuns', '*']))) { const pk = str(d.pageKey); return { key: P(pj, k.sk.studioRun(pk, c[0])), entity: 'STUDIORUN' }; }
    if ((c = m(sub, ['studioAiRuns', '*', 'studioAiReservations', '*']))) return { key: P(pj, `STUDIO#RES#${c[0]}#${c[1]}`), entity: 'STUDIORES' };
    if ((c = m(sub, ['studioAiTargetLog', '*']))) return { key: P(pj, ''), entity: 'AUDITONLY', auditOnly: true, audit: { src: 'studioAiTargetLog', ord: d.at ? tsMillis(d.at) : 0, pid: pj } };
    if ((c = m(sub, ['designRefine', '*']))) return { key: P(pj, k.sk.refineHead(c[0])), entity: 'REFINEHEAD' };
    if ((c = m(sub, ['designRefine', '*', 'pages', '*']))) return { key: P(pj, k.sk.refinePg(c[0], c[1])), entity: 'REFINEPG' };
    if ((c = m(sub, ['designRefine', '*', 'pages', '*', 'revs', '*']))) return { key: P(pj, k.sk.refineRev(c[0], c[1], c[2])), entity: 'REFINEREV' };
    if ((c = m(sub, ['designRefine', '*', 'html', '*']))) return { s3only: { field: 'html', key: s3.refineHtml(org, pj, c[0], c[1]), enc: 'utf8' } };
    if ((c = m(sub, ['designRefine', '*', 'audit', '*']))) return { key: P(pj, ''), entity: 'AUDITONLY', auditOnly: true, audit: { src: 'refineAudit', ord: d.at ? tsMillis(d.at) : 0, pid: pj } };
    if ((c = m(sub, ['designRefine', '*', 'req', '*']))) return { key: P(pj, k.sk.refineReq(c[0], c[1])), entity: 'REFINEREQ' };
    if ((c = m(sub, ['designRefine', '*', 'ack', '*']))) return { key: P(pj, k.sk.refineAck(c[0], c[1])), entity: 'REFINEACK' };
    if ((c = m(sub, ['designRefineMeta', '*']))) return { key: P(pj, k.sk.refineRate), entity: 'REFINERATE' };
  }
  if ((c = m(seg, ['publishTargets', '*']))) return { key: P(c[0], k.sk.target), entity: 'TARGET' };
  if ((c = m(seg, ['aiUsage', '*']))) return { key: k.usage(org, c[0], 'ai'), entity: 'USAGE' };
  if ((c = m(seg, ['aiDiagnosisUsage', '*']))) return { key: k.usage(org, c[0], 'diag'), entity: 'USAGE' };
  if ((c = m(seg, ['presentUsage', '*']))) return { key: k.usage(org, c[0], 'present'), entity: 'USAGE' };
  if ((c = m(seg, ['studioUsage', '*']))) return { check: 'sum of byProject' };
  if ((c = m(seg, ['studioUsage', '*', 'byProject', '*']))) return { key: k.usage(org, c[0], 'studio', c[1]), entity: 'USAGE' };
  if ((c = m(seg, ['system', '*'])) || (c = m(seg, ['aiPurgeState', '*']))) return { skip: 'scheduler state' };
  if ((c = m(seg, ['presentRuns', '*']))) {
    const exp = typeof d.expireAt === 'number' ? { ttl: Math.floor(d.expireAt / 1000) } : {};
    const by = uidOf(str(d.by));
    return { key: { ...k.prun(org, c[0], 'META'), ...k.prunBy(org, by, num(d.createdAt)) }, entity: 'PRUN', extra: exp };
  }
  if ((c = m(seg, ['presentRuns', '*', 'presentParts', '*']))) {
    if (c[1] === 'before' || /^before-\d+$/.test(c[1])) return { fragment: { group: s3.presentBefore(org, c[0]), n: c[1] === 'before' ? 0 : Number(c[1].slice(7)), kind: 'before', run: c[0] } };
    const ph = /^photo-(\d+)$/.exec(c[1]); if (ph) return { s3only: { field: 'data', key: s3.presentPhoto(org, c[0], ph[1], extForMime(str(d.mime))), enc: 'bytes' } };
    return { unmapped: `presentParts/${c[1].replace(/\d+/g, 'N')}` };
  }
  if ((c = m(seg, ['presentRuns', '*', 'presentVariants', '*']))) {
    const vi = c[1]; const at = num(d.attempt);
    return { key: k.prun(org, c[0], k.presentSk.variant(vi)), entity: 'PRUNV', blobs: [{ field: 'html', key: s3.presentHtml(org, c[0], vi, at, false), enc: 'utf8', ptr: 'htmlS3Key' }, { field: 'afterHtml', key: s3.presentHtml(org, c[0], vi, at, true), enc: 'utf8', ptr: 'afterHtmlS3Key' }] };
  }
  if ((c = m(seg, ['presentRuns', '*', 'presentBlobs', '*']))) {
    const mm = /^(m?\d+)-(\d+)$/.exec(c[1]); if (!mm) return { unmapped: 'presentBlobs id' };
    return { fragment: { group: `${c[0]}|${mm[1]}`, n: Number(mm[2]), kind: 'shot', run: c[0], vi: mm[1] } };
  }
  if ((c = m(seg, ['presentRuns', '*', 'presentReservations', '*']))) return { key: k.prun(org, c[0], k.presentSk.res(c[1])), entity: 'PRUNRES' };
  void attemptOf;
  return { unmapped: 'not in target table' };
}

export function transform(docs: SrcDoc[], auth: AuthRec[], storage: StorageObj[], opts: TransformOpts): TransformResult {
  const org = opts.org ?? AFRO_ORG_ID;
  const res: TransformResult = { out: [], s3: [], uidMap: new Map(), excluded: [], unmapped: [], errors: [], counts: {} };
  const bump = (tpl: string, f: 'source' | 'migrated' | 'skipped' | 'excluded') => { const c = (res.counts[tpl] ??= { source: 0, migrated: 0, skipped: 0, excluded: 0 }); c[f]++; };
  const note = (arr: Array<{ template: string; reason: string; count: number }>, template: string, reason: string) => { const e = arr.find((x) => x.template === template && x.reason === reason); if (e) e.count++; else arr.push({ template, reason, count: 1 }); };
  const seen = new Set<string>();
  const put = (table: Out['table'], item: Item, src: string) => {
    assertKeyScope(item.PK, org);
    const id = `${table}|${item.PK}|${item.SK}`;
    if (seen.has(id)) res.errors.push(`KEY_COLLISION:${table}:${src === 'synth' ? 'synth' : templateOf(src)}->${item.PK.split('#')[0]}#/${item.SK.split('#')[0]}#`);
    seen.add(id);
    for (const kk of Object.keys(item)) if (item[kk] === undefined) delete item[kk];
    if (overItemLimit(item)) res.errors.push(`ITEM_OVER_400KB:${table}:${src === 'synth' ? 'synth' : templateOf(src)}`);
    res.out.push({ table, item });
  };
  // ---- users / emails (P-03/P-04): stop on duplicate or empty ----
  const accounts = docs.filter((x) => templateOf(x.path) === 'accounts/{id}');
  const authBy = new Map(auth.map((a) => [a.uid, a]));
  const emailOf = (uid: string, d: Record<string, Typed>) => (str(d.email) || authBy.get(uid)?.email || '').trim().toLowerCase();
  const emails = new Map<string, number>();
  for (const a of accounts) {
    const uid = a.path.split('/')[1]; res.uidMap.set(uid, newUserId(uid));
    const e = emailOf(uid, a.d); if (!e) res.errors.push('EMAIL_EMPTY'); else emails.set(e, (emails.get(e) ?? 0) + 1);
  }
  for (const a of auth) if (!res.uidMap.has(a.uid)) res.uidMap.set(a.uid, newUserId(a.uid));
  for (const [, n] of emails) if (n > 1) res.errors.push('EMAIL_DUPLICATE');
  const uidOf = (u: string) => res.uidMap.get(u) ?? u;
  const base = (rule: { entity: string }, src: string, d: Record<string, Typed>, drop: string[] = [], full: Record<string, Typed> = d): Item | null => {
    const ts: Path[] = []; const errs: string[] = [];
    const attrs = convert(d, res.uidMap, ts, [], errs);
    for (const x of drop) delete attrs[x];
    for (const e of errs) res.errors.push(`${e}@${templateOf(src)}`);
    for (const kk of Object.keys(attrs)) if (RESERVED.has(kk)) res.errors.push(`RESERVED_ATTR:${kk}@${templateOf(src)}`);
    return { ...attrs, entity: rule.entity, schema_version: SCHEMA_VERSION, mig_run: opts.runId, mig_src: src, mig_src_sha256: srcSha(src, full), ...(ts.length ? { mig_ts: ts } : {}) } as Item;
  };
  const s3Keys = new Set<string>();
  const addS3 = (key: string, body: Buffer) => { if (s3Keys.has(key)) res.errors.push('S3_KEY_COLLISION'); s3Keys.add(key); res.s3.push({ key, body, sha256: sha256Hex(body), bytes: body.length }); };

  // ---- expiry: expired present runs and their children are excluded (REQ-AWS-414) ----
  const expiredRuns = new Set(docs.filter((x) => x.path.split('/').length === 2 && x.path.startsWith('presentRuns/') && typeof x.d.expireAt === 'number' && (x.d.expireAt as number) <= opts.asOf).map((x) => x.path.split('/')[1]));
  const frags = new Map<string, Array<{ n: number; body: Buffer; run: string; vi?: string; kind: string }>>();
  const variantAttempt = new Map<string, number>();
  for (const x of docs) { const s = x.path.split('/'); if (s[0] === 'presentRuns' && s[2] === 'presentVariants') variantAttempt.set(`${s[1]}|${s[3]}`, num(x.d.attempt)); }
  const accountsByProject = new Map<string, string[]>();

  for (const x of docs) {
    const tpl = templateOf(x.path); bump(tpl, 'source');
    const s = x.path.split('/');
    if (s[0] === 'presentRuns' && (expiredRuns.has(s[1]) || (typeof x.d.expireAt === 'number' && (x.d.expireAt as number) <= opts.asOf))) { bump(tpl, 'excluded'); note(res.excluded, tpl, 'expired'); continue; }
    if (classifyFirestore(tpl).disposition === 'unmapped') { note(res.unmapped, tpl, classifyFirestore(tpl).note); continue; }
    const v = ruleOf(x.path, x.d, org, uidOf, (r, vi) => variantAttempt.get(`${r}|${vi}`) ?? 0);
    if ('skip' in v) { bump(tpl, 'skipped'); continue; }
    if ('check' in v) { bump(tpl, 'skipped'); continue; }
    if ('unmapped' in v) { note(res.unmapped, tpl, v.unmapped); continue; }
    if ('s3only' in v) { const f = x.d[v.s3only.field]; if (f === undefined || f === null) { res.errors.push(`S3ONLY_EMPTY@${tpl}`); continue; } addS3(v.s3only.key, v.s3only.enc === 'utf8' ? Buffer.from(f as string, 'utf8') : b64(f)); bump(tpl, 'migrated'); continue; }
    if ('fragment' in v) { const g = frags.get(v.fragment.group) ?? []; frags.set(v.fragment.group, g); const body = v.fragment.kind === 'before' ? Buffer.from(str(x.d.html), 'utf8') : b64(x.d.data); g.push({ n: v.fragment.n, body, run: v.fragment.run, vi: v.fragment.vi, kind: v.fragment.kind }); bump(tpl, 'migrated'); continue; }
    // ordinary item (+ blobs, + audit)
    const d = { ...x.d }; const blobs: any[] = [];
    for (const b of v.blobs ?? []) {
      const f = d[b.field]; if (f === undefined || f === null) continue;
      const body = b.enc === 'utf8' ? Buffer.from(f as string, 'utf8') : b64(f);
      addS3(b.key, body); blobs.push({ field: b.field, key: b.key, enc: b.enc, sha256: sha256Hex(body), bytes: body.length, ptr: b.ptr ?? null }); delete d[b.field];
    }
    const drop = DROPPED[tpl];
    if (v.audit) {
      const orig = stringifyTyped(x.d as Typed);
      const ak = auditKey(org, v.audit.pid, v.audit.src, v.audit.ord, s[s.length - 1]);
      put(TABLES.audit, { ...ak, entity: 'AUDIT', schema_version: SCHEMA_VERSION, mig_run: opts.runId, mig_src: x.path, src: v.audit.src, doc_id: s[s.length - 1], orig, orig_sha256: sha256Hex(orig) }, x.path);
    }
    if (v.auditOnly) { bump(tpl, 'migrated'); continue; }
    const it = base(v, x.path, d, drop, x.d);
    if (!it) continue;
    Object.assign(it, v.key, v.extra ?? {});
    if (blobs.length) { it.mig_blobs = blobs; for (const bb of blobs) if (bb.ptr) it[bb.ptr] = bb.key; }
    if (v.entity === 'STUDIORUN' && d.v && typeof d.v === 'object') { // derived per-variant items (the run item keeps the whole doc: invertible)
      for (const [vn, vv] of Object.entries(d.v as Record<string, Typed>)) put(TABLES.main, { ...k.proj(org, s[1], k.sk.studioRunV(str(d.pageKey), s[3], vn)), entity: 'STUDIORUNV', schema_version: SCHEMA_VERSION, mig_run: opts.runId, mig_src: x.path, mig_derived: true, ...convert(vv, res.uidMap) }, x.path);
    }
    put(TABLES.main, it, x.path);
    if (v.entity === 'PROJECT') { const ms = (x.d.memberUids as string[] | undefined) ?? []; accountsByProject.set(s[1], [...ms]); }
    bump(tpl, 'migrated');
  }
  // ---- composite S3 objects (concatenation in chunk order; keys from keys.ts) ----
  for (const [group, parts] of [...frags.entries()].sort()) {
    parts.sort((a, b) => a.n - b.n);
    if (parts.some((p, i) => p.n !== i)) { res.errors.push(`CHUNK_GAP@${parts[0].kind}`); continue; }
    const body = Buffer.concat(parts.map((p) => p.body));
    if (parts[0].kind === 'before') { addS3(group, body); continue; }
    const vi = parts[0].vi!; const var0 = docs.find((d) => d.path === `presentRuns/${parts[0].run}/presentVariants/${vi}`);
    const shot = var0?.d.screenshot as Record<string, Typed> | null | undefined;
    if (!shot || typeof shot !== 'object') { res.errors.push('SHOT_WITHOUT_VARIANT'); continue; }
    if (num(shot.bytes) !== body.length) res.errors.push(`SHOT_LENGTH_MISMATCH:${num(shot.bytes)}!=${body.length}`);
    const mime = sniffMime(body); if (!mime) res.errors.push('SHOT_MIME_UNKNOWN');
    addS3(s3.presentShot(org, parts[0].run, vi, num(var0!.d.attempt), extForMime(mime)), body);
  }
  // ---- Storage objects ----
  for (const o of storage) {
    const seg = o.name.split('/'); let rel = o.name;
    if (seg[0] === 'cms-uploads' && seg.length >= 4) { if (!res.uidMap.has(seg[2])) { res.errors.push('STORAGE_UID_UNMAPPED'); continue; } rel = [seg[0], seg[1], res.uidMap.get(seg[2])!, ...seg.slice(3)].join('/'); }
    else if (!(seg[0] === 'cms' || seg[0] === 'cms-dryrun')) { note(res.unmapped, 'other/...', 'storage prefix not in target table'); continue; }
    addS3(s3.storage(org, rel), o.body);
  }
  // ---- synthesized rows (org, users, members) ----
  put(TABLES.main, { ...k.org(org), entity: 'ORG', schema_version: SCHEMA_VERSION, mig_run: opts.runId, mig_src: 'synth', name: org }, 'synth');
  for (const a of accounts) {
    const uid = a.path.split('/')[1]; const id = uidOf(uid); const e = emailOf(uid, a.d);
    const it = base({ entity: 'USER' }, a.path, a.d)!;
    put(TABLES.main, { ...it, ...k.user(id), old_uid: uid, email_lc: e, GSI1PK: `EMAIL#${e}`, GSI1SK: 'USER' }, a.path);
    put(TABLES.main, { ...k.oldUid(uid), entity: 'OLDUID', schema_version: SCHEMA_VERSION, mig_run: opts.runId, mig_src: 'synth', user_id: id }, a.path);
    put(TABLES.main, { ...k.orgMember(org, id), entity: 'ORGMEMBER', schema_version: SCHEMA_VERSION, mig_run: opts.runId, mig_src: 'synth', user_id: id, role: str(a.d.role) }, a.path);
    bump('accounts/{id}', 'migrated');
    if (str(a.d.role) === 'client' && str(a.d.projectId)) { const l = accountsByProject.get(str(a.d.projectId)) ?? []; accountsByProject.set(str(a.d.projectId), [...l, uid]); }
  }
  const projIds = new Set(docs.filter((x) => /^projects\/[^/]+$/.test(x.path)).map((x) => x.path.split('/')[1]));
  const isClient = (uid: string) => str(accounts.find((a) => a.path === `accounts/${uid}`)?.d.role) === 'client';
  for (const [pid, uids] of accountsByProject) {
    if (!projIds.has(pid)) continue;
    for (const uid of new Set(uids)) {
      if (!res.uidMap.has(uid)) { res.errors.push('MEMBER_UID_UNMAPPED'); continue; }
      const id = uidOf(uid); const flags = isClient(uid) ? Object.fromEntries(PERMISSION_FLAGS.map((f) => [f, true])) : { staff: true };
      const common = { entity: 'PMEMBER', schema_version: SCHEMA_VERSION, mig_run: opts.runId, mig_src: 'synth', user_id: id, project_id: pid, ...flags };
      put(TABLES.main, { ...k.projMember(org, pid, id), ...common }, 'synth');
      put(TABLES.main, { ...k.userProject(id, pid), ...common }, 'synth');
    }
  }
  return res;
}
