// U3c common: error mapping (Firebase code -> contract ApiError), small pure helpers, item key builders. Pure; no AWS/Firebase imports.
// Parity source: functions/src/cms/common.ts. Keys only via platform/keys.ts builders (REQ-AWS-305).
import { createHash } from 'node:crypto';
import { ApiError, forbidden } from '../../platform/errors.ts';
import { sk, TenantKeys } from '../../platform/keys.ts';
import type { Key } from '../../platform/ports.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Rec = Record<string, any>;
export type Role = 'admin' | 'developer' | 'client';
/** The caller as the planners see it. role/uid/name come from the server-side user record, never from a body. */
export interface CmsCaller { uid: string; role: Role; name: string; email: string }
export interface CmsProject { id: string; stage: string; archived: boolean; excludedPaths: string[]; publishMode?: string }

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const OPERATION_STAGES = ['operation', 'improvement'];
export const MAX_VERSIONS = 50;

/** Planner failure vocabulary (same words as the Firebase code, mapped once here). Messages never echo values: only a short fixed `reason` goes to details.field. */
export function fail(kind: 'invalid' | 'precondition' | 'denied' | 'conflict' | 'exists' | 'notfound' | 'exhausted', reason?: string): never {
  const details = reason ? { field: reason.slice(0, 120) } : undefined;
  switch (kind) {
    case 'invalid': throw new ApiError('VALIDATION_FAILED', details ? { details } : {});
    case 'precondition': throw new ApiError('CONFLICT', details ? { details } : {});
    case 'denied': throw forbidden('NOT_PERMITTED');
    case 'conflict': throw new ApiError('VERSION_CONFLICT');
    case 'exists': throw new ApiError('ALREADY_EXISTS', details ? { details } : {});
    case 'notfound': throw new ApiError('NOT_FOUND');
    default: throw new ApiError('VALIDATION_FAILED', details ? { details } : {});
  }
}

/** operation | improvement only when requirements + design are approved and quality is completed (parity: stage58 laterStageOf/stageOf, the parts that decide 'operation'). */
export function projectStageOf(meta: Rec): string {
  const approved = (x: unknown): boolean => (x as { status?: unknown } | null | undefined)?.status === 'approved';
  if (!approved(meta.requirements) || !approved(meta.design)) return '';
  if (meta.quality?.status !== 'completed') return '';
  return (meta.operation?.diagnosis?.count ?? 0) >= 1 ? 'improvement' : 'operation';
}
export const stageOk = (p: CmsProject): boolean => !p.archived && OPERATION_STAGES.includes(p.stage);
export const cpLen = (s: string): number => [...s].length;
export const hasControl = (s: string): boolean => /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s);

export function clean<T extends Rec>(o: T): T {
  const r: Rec = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) r[k] = v;
  return r as T;
}

export interface HistoryEntry { seq: number; kind: string; at: string; byUid: string; byName: string }
/**
 * Version history (max 50). The light list lives on the page meta (`history`), the snapshot in its own item CMSVER#{pageId}#{seq}.
 * Over the cap the OLDEST snapshot is deleted (only versions; audit events are never deleted - ST-01). Seqs are contiguous.
 */
export function appendVersion(history: readonly HistoryEntry[], entry: { kind: string; at: string; byUid: string; byName: string }): { seq: number; history: HistoryEntry[]; deleteSeq: number | undefined } {
  const last = history.length ? (history[history.length - 1] as HistoryEntry).seq : 0;
  const seq = last + 1;
  const next = [...history, { seq, ...entry }];
  let deleteSeq: number | undefined;
  if (next.length > MAX_VERSIONS) deleteSeq = (next.shift() as HistoryEntry).seq;
  return { seq, history: next, deleteSeq };
}

// ---- draft fingerprint (approval is for the version that was seen: AC-O06). Verbatim algorithm of functions/src/cms/hash.ts ----
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
export function draftHash(d: { title?: unknown; doc?: unknown; seoTitle?: string; seoDescription?: string; coverAssetId?: string | null }): string {
  return createHash('sha256').update(canonical({ title: d.title, doc: d.doc, seoTitle: d.seoTitle ?? '', seoDescription: d.seoDescription ?? '', coverAssetId: d.coverAssetId ?? null })).digest('hex');
}

/** doc is stored as a JSON STRING (DynamoDB map encoding of a 200 KB doc would approach the 400 KB item limit). */
export const packDoc = (doc: unknown): string => JSON.stringify(doc);
export function unpackDoc(v: unknown): unknown {
  if (typeof v !== 'string') return undefined;
  try { return JSON.parse(v); } catch { return undefined; }
}

export const pad = (n: number): string => String(n).padStart(6, '0');

// ---- keys (all tenant: T#{org}#P#{p}) ----
export const K = {
  page: (o: string, p: string, id: string): Key => TenantKeys.projectItem(o, p, 'CMSPAGE', id),
  draft: (o: string, p: string, id: string): Key => TenantKeys.projectItem(o, p, 'CMSDRAFT', id),
  published: (o: string, p: string, id: string): Key => TenantKeys.projectItem(o, p, 'CMSPUB', id),
  /** per-page delivery state (CR-M2): its own item, so a delivery finishing and a page save never overwrite each other */
  delivery: (o: string, p: string, id: string): Key => TenantKeys.projectItem(o, p, 'CMSDELIV', id),
  version: (o: string, p: string, id: string, seq: number): Key => TenantKeys.projectItem(o, p, 'CMSVER', id, pad(seq)),
  slug: (o: string, p: string, slugKey: string): Key => ({ PK: TenantKeys.project(o, p).PK, SK: sk('CMSSLUG', slugKey) }),
  asset: (o: string, p: string, id: string): Key => TenantKeys.projectItem(o, p, 'CMSASSET', id),
  upload: (o: string, p: string, uid: string, uploadId: string): Key => TenantKeys.projectItem(o, p, 'CMSUPLOAD', uid, uploadId),
  job: (o: string, p: string, id: string): Key => TenantKeys.projectItem(o, p, 'CMSJOB', id),
  target: (o: string, p: string): Key => TenantKeys.projectItem(o, p, 'CMSTARGET'),
  reviews: (o: string, p: string): Key => TenantKeys.projectItem(o, p, 'CMSREVIEWS'),
  tick: (o: string, p: string): Key => TenantKeys.projectItem(o, p, 'CMSTICK'),
  /** prefixes for Query */
  pagePrefix: 'CMSPAGE#', deliveryPrefix: 'CMSDELIV#', jobPrefix: 'CMSJOB#', assetPrefix: 'CMSASSET#', evtPrefix: 'CMSEVT#',
};

export const isoOf = (v: unknown): string => (typeof v === 'string' ? v : '');
