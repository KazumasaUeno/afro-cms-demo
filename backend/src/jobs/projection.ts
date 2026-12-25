// Streams projection runner (security U2 ruling 1): cms-main / cms-audit stream records -> global feed items (PROJ#{p} FEED/APPROVAL#, USER#{uid} ORG#{org}).
// The decision (what to write, org from the SOURCE PK, allow-listed scalars) is platform/projection.ts `project`; this file only does the I/O around it.
// A record that fails is reported with ReportBatchItemFailures (Lambda retries from that record on); every write is a full Put / Delete of a derived item = idempotent.
// Source records with no feed meaning are skipped silently (counted). NEVER logs item contents.
import { unmarshall } from '../api/identity/handlers/signup.ts';
import type { Logger } from '../platform/redact.ts';
import type { Item, Key, TableKey } from '../platform/ports.ts';
import { project } from '../platform/projection.ts';
import type { ProjMap } from '../platform/projection.ts';

type Img = Parameters<typeof unmarshall>[0];
export interface ProjStreamRecord { eventName?: string; eventSourceARN?: string; dynamodb?: { SequenceNumber?: string; NewImage?: Img; OldImage?: Img } }
export interface ProjStreamEvent { Records: ProjStreamRecord[] }
/** The projection role's own capabilities: strong GetItem of PROJ#{p}/MAP, Put/Delete of global feed keys. */
export interface ProjectionIo { getMap(p: string): Promise<Item | null>; put(item: Item): Promise<void>; del(key: Key): Promise<void> }
export interface ProjectionDeps { io: ProjectionIo; tableNames: { main: string; audit: string }; log: Logger }
export interface ProjectionResult { batchItemFailures: { itemIdentifier: string }[]; written: number; deleted: number; skipped: number }

const tableOf = (arn: string | undefined, t: ProjectionDeps['tableNames']): TableKey | null => {
  const m = /:table\/([^/]+)\/stream\//.exec(arn ?? '');
  return m?.[1] === t.main ? 'main' : m?.[1] === t.audit ? 'audit' : null;
};
const projectIdOf = (pk: unknown): string | null => { const m = /^T#[^#]+#P#([^#]+)$/.exec(typeof pk === 'string' ? pk : ''); return m ? m[1]! : null; };

export async function handleProjection(d: ProjectionDeps, ev: ProjStreamEvent): Promise<ProjectionResult> {
  const out: ProjectionResult = { batchItemFailures: [], written: 0, deleted: 0, skipped: 0 };
  for (const r of ev.Records) {
    const seq = r.dynamodb?.SequenceNumber ?? '';
    const table = tableOf(r.eventSourceARN, d.tableNames);
    const name = r.eventName;
    if (!table || (name !== 'INSERT' && name !== 'MODIFY' && name !== 'REMOVE')) { out.skipped++; continue; }
    try {
      const newImage = r.dynamodb?.NewImage ? unmarshall(r.dynamodb.NewImage) : undefined;
      const oldImage = r.dynamodb?.OldImage ? unmarshall(r.dynamodb.OldImage) : undefined;
      const img = name === 'REMOVE' ? oldImage : newImage;
      const sk = typeof img?.SK === 'string' ? img.SK : '';
      const p = img && (sk === 'META' || sk.startsWith('APPROVAL#')) ? projectIdOf(img.PK) : null; // the map GetItem only for the two record kinds that need it (every other project item is skipped without I/O)
      let map: ProjMap | null = null;
      if (p) { // only project-scoped records need the server-side PROJ#{p} map (N1)
        const m = await d.io.getMap(p);
        if (m && typeof m.orgId === 'string' && (m.state === 'reserved' || m.state === 'active')) map = { orgId: m.orgId, state: m.state };
      }
      const w = project({ table, eventName: name, ...(newImage ? { newImage } : {}), ...(oldImage ? { oldImage } : {}) }, map);
      if (!w) { out.skipped++; continue; }
      if (w.op === 'put') { await d.io.put(w.item); out.written++; } else { await d.io.del(w.key); out.deleted++; }
    } catch (e) {
      d.log.error('projection failed', { errorName: e instanceof Error ? e.name : 'unknown' });
      if (seq) out.batchItemFailures.push({ itemIdentifier: seq });
      break; // stream order per shard: stop here, Lambda retries from this record
    }
  }
  d.log.info('projection batch', { written: out.written, deleted: out.deleted, skipped: out.skipped, failed: out.batchItemFailures.length });
  return out;
}

const earliest = (seqs: string[], idx: number[]): { batchItemFailures: { itemIdentifier: string }[] } => {
  if (!idx.length) return { batchItemFailures: [] };
  const first = Math.min(...idx);
  return { batchItemFailures: seqs[first] ? [{ itemIdentifier: seqs[first]! }] : [] };
};
const errName = (e: unknown): string => (e instanceof Error ? e.name : 'unknown');

/** cms-main stream consumer shared by stream-invite and projection (one reader on the shard). Each part is error-isolated: a failure in one never skips the other.
 *  The invite part runs PER RECORD (one bad record never drops the later ones); the failure is logged by error name only (no e-mail / record contents).
 *  Failure => ReportBatchItemFailures with the earliest failing record (Lambda retries from there; both parts are idempotent). */
export async function handleMainStream(
  parts: { invite(ev: ProjStreamEvent): Promise<unknown>; projection(ev: ProjStreamEvent): Promise<ProjectionResult> },
  ev: ProjStreamEvent,
  log?: Logger,
): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> {
  const seqs = ev.Records.map((r) => r.dynamodb?.SequenceNumber ?? '');
  const idx: number[] = [];
  const inviteAll = async (): Promise<void> => {
    for (let i = 0; i < ev.Records.length; i++) {
      try { await parts.invite({ Records: [ev.Records[i]!] }); } catch (e) { log?.error('invite revoke failed', { errorName: errName(e) }); idx.push(i); }
    }
  };
  const [, prj] = await Promise.all([inviteAll(), parts.projection(ev).then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }))]);
  if (!prj.ok) { log?.error('projection part failed', { errorName: errName(prj.e) }); idx.push(0); }
  else for (const f of prj.v.batchItemFailures) { const i = seqs.indexOf(f.itemIdentifier); if (i >= 0) idx.push(i); }
  return earliest(seqs, idx);
}

/** cms-audit stream consumer shared by realtime-stream and the AUDIT projection (APPROVAL# -> PROJ#{p} feed, GSI2 APPROVALS). cms-audit already has 2 readers
 *  (audit-detector, realtime-stream); the projection is merged into realtime-stream rather than adding a 3rd. Error-isolated: a failure in one part never skips the other.
 *  Only cms-audit records are projected (main-table records belong to stream-invite's projection). Failure => earliest failing record. */
export async function handleAuditStream(
  parts: { realtime(ev: ProjStreamEvent): Promise<{ batchItemFailures: { itemIdentifier: string }[] }>; projection(ev: ProjStreamEvent): Promise<ProjectionResult> },
  ev: ProjStreamEvent,
  auditTable: string,
  log?: Logger,
): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> {
  const seqs = ev.Records.map((r) => r.dynamodb?.SequenceNumber ?? '');
  const idx: number[] = [];
  const auditOnly: ProjStreamEvent = { Records: ev.Records.filter((r) => (r.eventSourceARN ?? '').includes(`:table/${auditTable}/stream/`)) };
  const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
  const [rt, prj] = await Promise.all([settle(parts.realtime(ev)), auditOnly.Records.length ? settle(parts.projection(auditOnly)) : Promise.resolve(null)]);
  if (!rt.ok) { log?.error('realtime part failed', { errorName: errName(rt.e) }); idx.push(0); }
  else for (const f of rt.v.batchItemFailures) { const i = seqs.indexOf(f.itemIdentifier); if (i >= 0) idx.push(i); }
  if (prj) {
    if (!prj.ok) { log?.error('audit projection failed', { errorName: errName(prj.e) }); idx.push(0); }
    else for (const f of prj.v.batchItemFailures) { const i = seqs.indexOf(f.itemIdentifier); if (i >= 0) idx.push(i); }
  }
  return earliest(seqs, idx);
}
