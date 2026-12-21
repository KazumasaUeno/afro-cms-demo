// Reconcile (runbook §7): counts, sha256 inverse check, old uid 0, S3 content, expired exclusion, mig_run, item size. Reports counts only.
import { dynamoItemSize, DDB_ITEM_LIMIT } from './itemsize.ts';
import { AFRO_ORG_ID } from './keys.ts';
import { invert, ruleOf, srcSha, type Out, type S3Obj, type SrcDoc } from './transform.ts';
import { classifyFirestore, templateOf } from './targets.ts';
import { sha256Hex, normalizedSha256, stringifyTyped, type Typed } from './typed.ts';
import { chainsOfAudit, chainsOfSource, compareChains } from './chain.ts';

export interface Target { items: Out[]; s3: Map<string, Buffer>; /** sha256 recorded when the object was written (S3 metadata) */ s3sha?: Map<string, string> }
export interface Reconciliation { ok: boolean; failures: string[]; perTemplate: Record<string, { expected: number; found: number; missing: number; extra: number }>; checked: { inverse: number; s3: number } }

const META = new Set(['PK', 'SK', 'entity', 'schema_version', 'mig_run', 'mig_src', 'mig_ts', 'mig_blobs', 'mig_src_sha256', 'mig_derived', 'ttl', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK', 'old_uid', 'email_lc', 'user_id']);

/** blob-carrying fields of the source (template -> fields). Their content must exist in S3 (independent of the transform's own bookkeeping). */
const BLOB_FIELDS: Record<string, Array<[string, 'utf8' | 'bytes']>> = {
  'projects/{pid}/designVersions/{id}/aiHtml/{id}': [['html', 'utf8']], 'projects/{pid}/designVersions/{id}/aiImg/{id}': [['data', 'bytes']], 'projects/{pid}/designRefine/{id}/html/{id}': [['html', 'utf8']],
  'projects/{pid}/studioAiPages/{id}/studioAiVariants/{id}': [['html', 'utf8']], 'projects/{pid}/studioAiPages/{id}/studioAiImages/{id}': [['data', 'bytes']],
  'presentRuns/{id}/presentVariants/{id}': [['html', 'utf8'], ['afterHtml', 'utf8']],
};

export function reconcile(source: SrcDoc[], target: Target, o: { runId: string; asOf: number; oldUids: Set<string>; reverseUid: Map<string, string>; storageBodies?: Buffer[]; org?: string }): Reconciliation {
  const fail: string[] = []; const per: Reconciliation['perTemplate'] = {};
  const byPath = new Map(source.map((d) => [d.path, d]));
  const main = target.items.filter((x) => x.table === 'cms-main' && !x.item.mig_derived);
  const audit = target.items.filter((x) => x.table === 'cms-audit');
  // expired exclusion (REQ-AWS-414): same rule as the transform, applied independently to the source
  const expired = (d: SrcDoc) => d.path.startsWith('presentRuns/') && ((typeof d.d.expireAt === 'number' && (d.d.expireAt as number) <= o.asOf) || (() => { const r = byPath.get(`presentRuns/${d.path.split('/')[1]}`); return !!r && typeof r.d.expireAt === 'number' && (r.d.expireAt as number) <= o.asOf; })());
  // found is tracked per destination: a present audit row must never mask a missing main row (and the other way round)
  const foundMain = new Map<string, number>(); const foundAudit = new Map<string, number>();
  const countSrc = (m: Map<string, number>, x: Out) => { if (x.item.mig_src && x.item.mig_src !== 'synth') m.set(x.item.mig_src, (m.get(x.item.mig_src) ?? 0) + 1); };
  for (const x of [...main, ...audit]) { if (x.item.mig_run !== o.runId) fail.push('MIG_RUN_MISMATCH'); countSrc(x.table === 'cms-main' ? foundMain : foundAudit, x); if (dynamoItemSize(x.item) > DDB_ITEM_LIMIT) fail.push('ITEM_OVER_400KB'); }
  const bumpT = (t: string, f: 'expected' | 'found' | 'missing' | 'extra') => { (per[t] ??= { expected: 0, found: 0, missing: 0, extra: 0 })[f]++; };
  // which destinations a source doc needs comes from the transform's own rule (not from what happens to be in the target)
  const org = o.org ?? AFRO_ORG_ID;
  const destsOf = (d: SrcDoc): { main: boolean; audit: boolean } => {
    try { const v: any = ruleOf(d.path, d.d, org, (u) => u, () => 0); return { main: !v.auditOnly, audit: !!v.audit }; } catch { return { main: true, audit: false }; }
  };
  for (const d of source) {
    const t = templateOf(d.path); const disp = classifyFirestore(t).disposition;
    if (disp === 'skip' || disp === 'check-only' || disp === 's3-only' || disp === 'unmapped' || t === 'accounts/{id}' || /presentParts|presentBlobs/.test(t)) continue;
    if (disp === 'partial' && !d.path.endsWith('/brief')) continue; // studioAiParts non-brief ids are UNMAPPED (transform blocks the load)
    if (/\/design\/memo$/.test(d.path)) continue; // UNMAPPED pending data-backend-architect
    if (expired(d)) { if (foundMain.has(d.path) || foundAudit.has(d.path)) fail.push(`EXPIRED_PRESENT:${t}`); continue; }
    const w = destsOf(d);
    if (w.main) { bumpT(t, 'expected'); if (foundMain.has(d.path)) bumpT(t, 'found'); else bumpT(t, 'missing'); }
    if (w.audit) { const ta = `${t} [audit]`; bumpT(ta, 'expected'); if (foundAudit.has(d.path)) bumpT(ta, 'found'); else bumpT(ta, 'missing'); }
  }
  for (const p of foundMain.keys()) if (!byPath.has(p)) bumpT(templateOf(p), 'extra');
  for (const p of foundAudit.keys()) if (!byPath.has(p)) bumpT(`${templateOf(p)} [audit]`, 'extra');
  for (const [t, c] of Object.entries(per)) if (c.missing || c.extra) fail.push(`COUNT:${t}:missing=${c.missing},extra=${c.extra}`);
  // accounts: users
  const nAcc = source.filter((d) => templateOf(d.path) === 'accounts/{id}').length;
  if (target.items.filter((x) => x.item.entity === 'USER').length !== nAcc) fail.push('COUNT:users');
  if (target.items.filter((x) => x.item.entity === 'OLDUID').length !== nAcc) fail.push('COUNT:olduid');
  // inverse sha256 for 1:1 items
  let inv = 0;
  for (const x of main) {
    const it = x.item; const src = byPath.get(it.mig_src); if (!src || it.mig_src === 'synth') continue;
    const attrs: any = {}; for (const [kk, v] of Object.entries(it)) if (!META.has(kk) && !(it.mig_blobs ?? []).some((b: any) => b.ptr === kk)) attrs[kk] = v;
    for (const b of it.mig_blobs ?? []) { const body = target.s3.get(b.key); if (!body) { fail.push('S3_MISSING'); continue; } if (sha256Hex(body) !== b.sha256 || body.length !== b.bytes) fail.push('S3_CONTENT'); attrs[b.field] = b.enc === 'utf8' ? body.toString('utf8') : { $bytes: body.toString('base64') }; }
    if (it.entity === 'USER') delete attrs.email_lc;
    const back = invert(attrs, it.mig_ts ?? [], o.reverseUid);
    const sha = normalizedSha256(back);
    if (sha !== it.mig_src_sha256 || sha !== srcSha(it.mig_src, src.d)) fail.push(`INVERSE_SHA:${templateOf(it.mig_src)}`);
    inv++;
  }
  // audit originals byte-for-byte
  // the original must equal the serialisation of the SOURCE doc (not only its own hash), and the source doc must exist
  for (const x of audit) {
    const src = byPath.get(x.item.mig_src);
    if (!src) { fail.push('AUDIT_SRC_MISSING'); continue; }
    const want = stringifyTyped(src.d as Typed);
    if (x.item.orig !== want || x.item.orig_sha256 !== sha256Hex(want)) fail.push('AUDIT_ORIG_SHA');
  }
  // old uid = 0 in business data (set membership, not shape). Audit rows, OLDUID rows and users.old_uid are the allowed places.
  const walk = (v: any): boolean => (typeof v === 'string' ? o.oldUids.has(v) : Array.isArray(v) ? v.some(walk) : v && typeof v === 'object' ? Object.entries(v).some(([kk, y]) => o.oldUids.has(kk) || walk(y)) : false);
  for (const x of main) if (x.item.entity !== 'OLDUID') { const { old_uid: _o, mig_src: _s, PK, SK, ...rest } = x.item; if (walk(rest) || (x.item.entity !== 'OLDUID' && [...o.oldUids].some((u) => PK.includes(u) || SK.includes(u)))) fail.push(`OLD_UID:${x.item.entity}`); }
  for (const key of target.s3.keys()) if ([...o.oldUids].some((u) => key.split('/').includes(u))) fail.push('OLD_UID:s3key');
  // S3: body sha256 == sha256 recorded at write time; every source blob (and Storage object) content is present in S3
  const bodies = new Set<string>();
  for (const [key, body] of target.s3) { const h = sha256Hex(body); bodies.add(h); const rec = target.s3sha?.get(key); if (rec && rec !== h) fail.push('S3_CONTENT'); }
  for (const d of source) if (!expired(d)) for (const [f, enc] of BLOB_FIELDS[templateOf(d.path)] ?? []) { const v = d.d[f]; if (v === undefined || v === null) continue; const body = enc === 'utf8' ? Buffer.from(v as string, 'utf8') : Buffer.from((v as { $bytes: string }).$bytes, 'base64'); if (!bodies.has(sha256Hex(body))) fail.push(`S3_SOURCE_MISSING:${templateOf(d.path)}`); }
  for (const b of o.storageBodies ?? []) if (!bodies.has(sha256Hex(b))) fail.push('S3_STORAGE_MISSING');
  // approval chain (runbook §8): source originals vs the migrated cms-audit originals
  fail.push(...compareChains(chainsOfSource(source), chainsOfAudit(audit.map((x) => x.item))));
  // studioUsage: the per-project rows must add up to the month total (transformed rows are checked against the source total)
  fail.push(...studioUsageSums(source, main.map((x) => x.item)));
  return { ok: fail.length === 0, failures: [...new Set(fail)].sort(), perTemplate: per, checked: { inverse: inv, s3: target.s3.size } };
}

const USAGE_FIELDS = ['spentJpy', 'reservedJpy', 'stitchUnits'];
/** studioUsage/{ym} total == sum of studioUsage/{ym}/byProject/* in the source, and == sum of the migrated USAGE#{ym}#studio#P# rows */
export function studioUsageSums(source: SrcDoc[], mainItems: Array<Record<string, any>>): string[] {
  const fail: string[] = []; const totals = new Map<string, Record<string, Typed>>(); const by = new Map<string, Array<Record<string, Typed>>>();
  for (const d of source) { const s = d.path.split('/'); if (s[0] !== 'studioUsage') continue; if (s.length === 2) totals.set(s[1], d.d); else if (s.length === 4 && s[2] === 'byProject') (by.get(s[1]) ?? by.set(s[1], []).get(s[1])!).push(d.d); }
  for (const [ym, total] of totals) for (const f of USAGE_FIELDS) {
    if (typeof total[f] !== 'number') continue;
    const srcSum = (by.get(ym) ?? []).reduce((a, x) => a + (typeof x[f] === 'number' ? (x[f] as number) : 0), 0);
    if (srcSum !== total[f]) fail.push(`STUDIO_USAGE_SUM_SOURCE:${f}`);
    const tgtSum = mainItems.filter((i) => typeof i.SK === 'string' && i.SK.startsWith(`USAGE#${ym}#studio#P#`)).reduce((a, i) => a + (typeof i[f] === 'number' ? i[f] : 0), 0);
    if (tgtSum !== total[f]) fail.push(`STUDIO_USAGE_SUM_TARGET:${f}`);
  }
  return fail;
}

/** S3 objects built from several source docs: independent recomputation from the source chunks */
export function reconcileComposite(source: SrcDoc[], s3: Map<string, Buffer>, org: string, asOf: number): string[] {
  const fail: string[] = []; const groups = new Map<string, Buffer[]>();
  // same expiry rule as the transform: an expired run (or part) is not migrated, so its Before is not expected
  const gone = (x: SrcDoc) => typeof x.d.expireAt === 'number' && (x.d.expireAt as number) <= asOf;
  const expiredRuns = new Set(source.filter((x) => x.path.split('/').length === 2 && x.path.startsWith('presentRuns/') && gone(x)).map((x) => x.path.split('/')[1]));
  for (const d of source) { const s = d.path.split('/'); if (s[0] === 'presentRuns' && !expiredRuns.has(s[1]) && !gone(d) && s[2] === 'presentParts' && /^before(-\d+)?$/.test(s[3])) { const key = `before|${s[1]}`; const a = groups.get(key) ?? []; a[s[3] === 'before' ? 0 : Number(s[3].slice(7))] = Buffer.from(String(d.d.html), 'utf8'); groups.set(key, a); } }
  for (const [g, chunks] of groups) { const run = g.split('|')[1]; const want = sha256Hex(Buffer.concat(chunks)); const got = s3.get(`t/${org}/present/${run}/before.html`); if (!got || sha256Hex(got) !== want) fail.push('COMPOSITE_BEFORE'); }
  return fail;
}
export type { S3Obj, Typed };
