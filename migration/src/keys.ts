// PROVISIONAL -- single source of every DynamoDB / S3 key the migration writes.
// Source: index.html #keys, studio-present-tables.md §2/§8, PLAN_FIREBASE_PREP §9.5.
// Becomes authoritative only after the U1 table review (data-backend-architect). U1 must import THIS file (or replace it
// and re-run the transform tests). Nothing else in migration/ may build a key string by hand.
import { v5 as uuidv5 } from 'uuid';

export const KEYS_STATUS = 'PROVISIONAL' as const;

export const AFRO_ORG_ID = 'AFRO'; // D-31: every existing project belongs to the company "AFRO"
export const SCHEMA_VERSION = 1;
export const TABLES = { main: 'cms-main', audit: 'cms-audit' } as const;
/** Fixed namespace for deterministic user ids (UUIDv5). Changing it changes every id: never change after a stg load. */
export const USER_ID_NAMESPACE = 'b7c2f3a0-6d1e-5c8a-9f42-3a1d0e7b5c10';
/** The 5 per-project permission flags (index.html / authz-mapping). Existing customers get all true. */
export const PERMISSION_FLAGS = ['can_view', 'can_chat', 'can_approve', 'can_edit_cms', 'can_view_forms'] as const;

/** Partition keys that are NOT tenant-prefixed (PLAN §9.5). Everything else starts with `T#{org}`. */
export const GLOBAL_PK_PREFIXES = ['USER#', 'INVITE#', 'SITEKEY#', 'ORG#', 'RATE#', 'OLDUID#'] as const;
export const isGlobalPk = (pk: string): boolean => GLOBAL_PK_PREFIXES.some((p) => pk.startsWith(p));
/** Throws if a key breaks the global/tenant rule. Called for every item by the transform. */
export function assertKeyScope(pk: string, org: string): void {
  const tenant = pk === `T#${org}` || pk.startsWith(`T#${org}#`);
  if (isGlobalPk(pk) === tenant) throw new Error(`key scope violation: ${pk.split('#')[0]}# is ${isGlobalPk(pk) ? 'global' : 'not tenant-prefixed for ' + org}`);
}

export interface Key { PK: string; SK: string }
const T = (org: string, rest?: string): string => (rest ? `T#${org}#${rest}` : `T#${org}`);
const pad13 = (ms: number): string => String(Math.max(0, Math.floor(ms))).padStart(13, '0');

export const newUserId = (oldUid: string): string => uuidv5(oldUid, USER_ID_NAMESPACE);

export const k = {
  // ---- global ----
  org: (org: string): Key => ({ PK: `ORG#${org}`, SK: 'META' }),
  user: (id: string): Key => ({ PK: `USER#${id}`, SK: 'META' }),
  oldUid: (old: string): Key => ({ PK: `OLDUID#${old}`, SK: 'META' }),
  userProject: (id: string, pid: string): Key => ({ PK: `USER#${id}`, SK: `MEMBER#P#${pid}` }),
  invite: (email: string): Key => ({ PK: `INVITE#${email}`, SK: 'META' }),
  siteKey: (host: string): Key => ({ PK: `SITEKEY#${host}`, SK: 'META' }),
  // ---- tenant ----
  orgMember: (org: string, id: string): Key => ({ PK: T(org), SK: `MEMBER#${id}` }),
  projMember: (org: string, pid: string, id: string): Key => ({ PK: T(org, `P#${pid}`), SK: `MEMBER#${id}` }),
  proj: (org: string, pid: string, sk: string): Key => ({ PK: T(org, `P#${pid}`), SK: sk }),
  /** usage: `T#{org}` / `USAGE#{ym}#{kind}`; GSI2 groups all companies of a month (admin screen) */
  usage: (org: string, ym: string, kind: string, pid?: string): Key & { GSI2PK: string; GSI2SK: string } => ({ PK: T(org), SK: `USAGE#${ym}#${kind}${pid ? `#P#${pid}` : ''}`, GSI2PK: `USAGE#${ym}`, GSI2SK: `${kind}#${org}${pid ? `#${pid}` : ''}` }),
  prun: (org: string, runId: string, sk: string): Key => ({ PK: T(org, `PRUN#${runId}`), SK: sk }),
  prunBy: (org: string, uid: string, createdAtMs: number): { GSI1PK: string; GSI1SK: string } => ({ GSI1PK: T(org, `PRUNBY#${uid}`), GSI1SK: pad13(createdAtMs) }),
  // ---- project subtree sort keys ----
  sk: {
    meta: 'META', req: 'REQ', sched: (id: string) => `SCHED#${id}`, smap: 'SMAP', smapV: (n: string) => `SMAPV#${n}`, qual: 'QUAL',
    dsgn: (sid: string) => `DSGN#${sid}`, dsgnV: (n: string) => `DSGNV#${n}`, dsgnVRev: (n: string, id: string) => `DSGNV#${n}#REV#${id}`,
    pin: (ctx: string, id: string) => `PIN#${ctx}#${id}`, pinEvt: (id: string) => `PINEVT#${id}`, pinStat: (id: string) => `PINSTAT#${id}`, pinMeta: 'PINMETA',
    approval: (kind: string, rev: string, action: string) => `APPROVAL#${kind}#r${rev}#${action}`, approvalRaw: (id: string) => `APPROVAL#${id}`,
    task: (id: string) => `TASK#${id}`, msg: (id: string) => `MSG#${id}`, diag: (id: string) => `DIAG#${id}`, followUp: (id: string) => `FOLLOWUP#${id}`,
    aiDraft: (id: string) => `AIDRAFT#${id}`,
    page: (id: string) => `PAGE#${id}`, pageBody: (id: string, which: string) => `PAGE#${id}#BODY#${which}`, pageVer: (id: string, n: string) => `PAGE#${id}#V#${n}`,
    asset: (id: string) => `ASSET#${id}`, cmsEvt: (id: string) => `CMSEVT#${id}`, slug: (type: string, slug: string) => `SLUG#${type}#${slug}`, pubJob: (id: string) => `PUBJOB#${id}`, target: 'TARGET',
    // studio / refine (studio-present-tables.md §2)
    studioMeta: (n: string) => `STUDIO#META#${n}`, studioPage: (k: string) => `STUDIO#PG#${k}`, studioVariant: (pk: string, v: string, slot: string) => `STUDIO#PC#${pk}#V#${v}#${slot}`,
    studioBrief: (pk: string) => `STUDIO#PC#${pk}#BRIEF`, studioImg: (pk: string, sha: string) => `STUDIO#PC#${pk}#IMG#${sha}`,
    studioRun: (pk: string, run: string) => `STUDIO#PC#${pk}#RUN#${run}`, studioRunV: (pk: string, run: string, v: string) => `STUDIO#PC#${pk}#RUN#${run}#V#${v}`,
    studioRes: (pk: string, run: string, c: string) => `STUDIO#PC#${pk}#RUN#${run}#RES#${c}`,
    refineHead: (n: string) => `REFINE#${n}#HEAD`, refinePg: (n: string, pk: string) => `REFINE#${n}#PG#${pk}`, refineRev: (n: string, pk: string, rev: string) => `REFINE#${n}#PC#${pk}#REV#${rev.padStart(4, '0')}`,
    refineReq: (n: string, id: string) => `REFINE#${n}#REQ#${id}`, refineAck: (n: string, m: string) => `REFINE#${n}#ACK#${m}`, refineRate: 'REFINE#RATE',
  },
  // ---- present run children ----
  presentSk: { meta: 'META', variant: (i: string) => `V#${i}`, res: (c: string) => `RES#${c}` },
};

/** cms-audit (append only). PROVISIONAL (Q-308): PK `T#{org}#P#{pid}`, SK `{src}#{chainSeq|atMs}#{docId}` */
export function auditKey(org: string, pid: string, src: string, ord: number | string, docId: string): Key {
  return { PK: T(org, `P#${pid}`), SK: `${src}#${typeof ord === 'number' ? String(Math.floor(ord)).padStart(13, '0') : ord}#${docId}` };
}

// ---- S3 (bucket is config; keys under t/{org}/) ----
export const s3 = {
  root: (org: string) => `t/${org}/`,
  studioHtml: (org: string, pid: string, pk: string, variant: string, gen: number | string) => `t/${org}/p/${pid}/studio/pages/${pk}/html/${variant}-g${gen}.html`,
  studioImg: (org: string, pid: string, pk: string, sha: string, ext: string) => `t/${org}/p/${pid}/studio/pages/${pk}/img/${sha}.${ext}`,
  versionHtml: (org: string, pid: string, n: string, sha: string) => `t/${org}/p/${pid}/design/versions/${n}/html/${sha}.html`,
  versionImg: (org: string, pid: string, n: string, sha: string, ext: string) => `t/${org}/p/${pid}/design/versions/${n}/img/${sha}.${ext}`,
  refineHtml: (org: string, pid: string, n: string, sha: string) => `t/${org}/p/${pid}/design/refine/${n}/html/${sha}.html`,
  presentBefore: (org: string, run: string) => `t/${org}/present/${run}/before.html`,
  presentPhoto: (org: string, run: string, slot: string, ext: string) => `t/${org}/present/${run}/photo-${slot}.${ext}`,
  presentHtml: (org: string, run: string, vi: string, attempt: number | string, after: boolean) => `t/${org}/present/${run}/v${vi}-a${attempt}${after ? '.after' : ''}.html`,
  presentShot: (org: string, run: string, vi: string, attempt: number | string, ext: string) => `t/${org}/present/${run}/v${vi}-a${attempt}.shot.${ext}`,
  /** Storage objects keep their layout under the company prefix. cms-uploads/{pid}/{uid}/… gets the NEW user id. */
  storage: (org: string, rel: string) => `t/${org}/${rel}`,
  /** generic extraction of a field of a document (used when a document has a blob field with no dedicated rule) */
  field: (org: string, docPath: string, field: string) => `t/${org}/mig/${docPath}/${field}`,
  /** migration run records live in the migration bucket, not under t/ */
  runManifest: (runId: string) => `runs/${runId}/manifest.json`,
};

export const extForMime = (mime: string | null | undefined): string => (mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'bin');
/** First bytes decide the real type (PNG / JPEG / WEBP). */
export function sniffMime(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}
