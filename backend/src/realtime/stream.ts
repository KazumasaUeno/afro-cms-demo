// DynamoDB Streams (cms-main + cms-audit) -> content-free signals on AppSync Events. REQ-AWS-601/602/603.
// Rules: org comes from the SOURCE PK only; the project must map (PROJ#{p}) to the SAME org (else dropped, N1); the channel generation is
// read with a STRONG read at send time (sender rule 3); unknown keys are dropped (fail closed); same (channel, kind) in one batch is coalesced
// (idempotent, max ver); a transient publish failure is reported with ReportBatchItemFailures (Lambda retries from that record on; signals are idempotent).
import type { DataPorts } from '../api/common/data.ts';
import { G } from '../api/common/model.ts';
import { channelName, readPermGen } from '../platform/permgen.ts';
import type { Logger } from '../platform/redact.ts';
import type { TableKey } from '../platform/ports.ts';
import { PublishError, MAX_EVENTS_PER_PUBLISH } from './publisher.ts';
import type { PublisherPort } from './publisher.ts';
import { classify } from './registry.ts';
import { encodeSignal } from './signal.ts';
import type { Signal } from './signal.ts';
import { classifyUser, encodeUserSignal, userChannelName } from './userChannel.ts';
import type { UserSignal } from './userChannel.ts';

type Attrs = Record<string, { S?: string; N?: string } | undefined>;
export interface StreamRecord { eventName?: string; eventSourceARN?: string; dynamodb?: { SequenceNumber?: string; Keys?: Attrs; NewImage?: Attrs; OldImage?: Attrs } }
export interface StreamEvent { Records: StreamRecord[] }
export interface StreamDeps { ports: DataPorts; publisher: PublisherPort; tableNames: { main: string; audit: string }; log: Logger }
export interface StreamResult { batchItemFailures: { itemIdentifier: string }[]; published: number; dropped: number }

const num = (a: { N?: string } | undefined): number | undefined => { const n = a?.N === undefined ? undefined : Number(a.N); return n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined; };
const tableOf = (arn: string | undefined, t: StreamDeps['tableNames']): TableKey | null => {
  const m = /:table\/([^/]+)\/stream\//.exec(arn ?? '');
  return m?.[1] === t.main ? 'main' : m?.[1] === t.audit ? 'audit' : null;
};
const seqLess = (a: string, b: string): boolean => { try { return BigInt(a) < BigInt(b); } catch { return a < b; } };

/** Content-free signal for a `user` channel (no project, no generation). */
interface PlannedUser { channel: string; signal: UserSignal; seq: string }
interface Planned { orgId: string; projectId: string; audiences: ('internal' | 'customer')[]; signal: Signal; fixedGen?: number; seq: string; /** nudge for /user/admins, emitted only AFTER the PROJ# map check (security L2) */ adminSignal?: UserSignal }

/** Pure: records -> planned signals (no I/O). Exported for tests. */
export function plan(records: StreamRecord[], tableNames: StreamDeps['tableNames']): { planned: Planned[]; userPlanned: PlannedUser[]; dropped: number } {
  const planned: Planned[] = [];
  const userPlanned: PlannedUser[] = [];
  let dropped = 0;
  for (const r of records) {
    const d = r.dynamodb;
    const table = tableOf(r.eventSourceARN, tableNames);
    const ev = r.eventName;
    const pk = (d?.Keys?.PK ?? d?.NewImage?.PK ?? d?.OldImage?.PK)?.S, sk = (d?.Keys?.SK ?? d?.NewImage?.SK ?? d?.OldImage?.SK)?.S;
    const seq = d?.SequenceNumber;
    if (!table || !seq || typeof pk !== 'string' || typeof sk !== 'string' || (ev !== 'INSERT' && ev !== 'MODIFY' && ev !== 'REMOVE')) { dropped++; continue; }
    const c = classify(table, pk, sk);
    if (!c) {
      // not a project item: maybe a per-user feed (USER# / INVITE# / PROJ# map). Unknown => dropped (fail closed).
      const ur = classifyUser(table, pk, sk);
      if (ur.length === 0) { dropped++; continue; }
      const uv = ev === 'REMOVE' ? undefined : num(d?.NewImage?.ver);
      for (const x of ur) userPlanned.push({ channel: userChannelName(x.channelId), signal: { kind: x.kind, ...(uv !== undefined ? { ver: uv } : {}) }, seq });
      continue;
    }
    if (c.row === 'PERMGEN') {
      // The generation moved: tell the OLD channels (both audiences) once; the new channels get nothing (clients re-subscribe after re-authorization).
      const oldGen = num(d?.OldImage?.gen) ?? 0, newGen = num(d?.NewImage?.gen);
      if (ev === 'REMOVE' || newGen === undefined || newGen <= oldGen) { dropped++; continue; }
      planned.push({ orgId: c.orgId, projectId: c.projectId, audiences: ['internal', 'customer'], fixedGen: oldGen, seq, signal: { kind: 'perm', projectId: c.projectId, ver: newGen } });
      continue;
    }
    if (c.row.only === 'INSERT' && ev !== 'INSERT') { dropped++; continue; }
    const ver = ev === 'REMOVE' ? undefined : num(d?.NewImage?.ver);
    // the admin project list (repositories.tsx:106) re-reads when a project's META changes (nudge is added by handleStream once the project is known to be mapped to the org)
    planned.push({ orgId: c.orgId, projectId: c.projectId, audiences: [c.row.audience], seq, signal: { kind: c.row.kind, projectId: c.projectId, ...(ver !== undefined ? { ver } : {}) }, ...(c.row.kind === 'project' ? { adminSignal: { kind: 'projects', ...(ver !== undefined ? { ver } : {}) } as UserSignal } : {}) });
  }
  return { planned, userPlanned, dropped };
}

export async function handleStream(deps: StreamDeps, ev: StreamEvent): Promise<StreamResult> {
  const { planned, userPlanned, dropped: d0 } = plan(ev.Records ?? [], deps.tableNames);
  let dropped = d0;
  let firstFail: string | null = null;
  const fail = (seq: string): void => { if (firstFail === null || seqLess(seq, firstFail)) firstFail = seq; };

  // project -> org must agree with the PROJ# map (N1); null = drop. One read per project per batch.
  const mapOk = new Map<string, Promise<boolean>>();
  const gens = new Map<string, Promise<number>>();
  const isMapped = (org: string, p: string): Promise<boolean> => {
    const k = `${org}|${p}`;
    if (!mapOk.has(k)) mapOk.set(k, deps.ports.global().get('main', G.projMap(p)).then((m) => m?.orgId === org));
    return mapOk.get(k) as Promise<boolean>;
  };
  const genOf = (org: string, p: string): Promise<number> => {
    const k = `${org}|${p}`;
    if (!gens.has(k)) gens.set(k, readPermGen(deps.ports.tenant(org), org, p));
    return gens.get(k) as Promise<number>;
  };

  // channel -> kind -> {event, min seq}
  const out = new Map<string, Map<string, { signal: Signal | UserSignal; seq: string }>>();
  for (const pl of planned) {
    try {
      if (!(await isMapped(pl.orgId, pl.projectId))) { dropped++; deps.log.warn('signal dropped: project not mapped to org', { orgId: pl.orgId, projectId: pl.projectId }); continue; }
      if (pl.adminSignal) userPlanned.push({ channel: userChannelName('admins'), signal: pl.adminSignal, seq: pl.seq });
      const gen = pl.fixedGen ?? (await genOf(pl.orgId, pl.projectId));
      for (const aud of pl.audiences) {
        const ch = channelName(aud, pl.projectId, gen);
        const byKind = out.get(ch) ?? out.set(ch, new Map()).get(ch)!;
        const cur = byKind.get(pl.signal.kind);
        if (!cur) byKind.set(pl.signal.kind, { signal: pl.signal, seq: pl.seq });
        else byKind.set(pl.signal.kind, { signal: { ...cur.signal, ...(Math.max(cur.signal.ver ?? -1, pl.signal.ver ?? -1) >= 0 ? { ver: Math.max(cur.signal.ver ?? -1, pl.signal.ver ?? -1) } : {}) }, seq: seqLess(pl.seq, cur.seq) ? pl.seq : cur.seq });
      }
    } catch (e) {
      deps.log.error('signal plan failed (will retry)', { orgId: pl.orgId, projectId: pl.projectId, why: e instanceof Error ? e.name : 'error' });
      fail(pl.seq);
    }
  }

  for (const up of userPlanned) {
    const byKind = out.get(up.channel) ?? out.set(up.channel, new Map()).get(up.channel)!;
    const cur = byKind.get(up.signal.kind);
    if (!cur) byKind.set(up.signal.kind, { signal: up.signal, seq: up.seq });
    else byKind.set(up.signal.kind, { signal: { ...cur.signal, ...(Math.max(cur.signal.ver ?? -1, up.signal.ver ?? -1) >= 0 ? { ver: Math.max(cur.signal.ver ?? -1, up.signal.ver ?? -1) } : {}) } as UserSignal, seq: seqLess(up.seq, cur.seq) ? up.seq : cur.seq });
  }

  let published = 0;
  for (const [channel, byKind] of out) {
    const items = [...byKind.values()];
    for (let i = 0; i < items.length; i += MAX_EVENTS_PER_PUBLISH) {
      const chunk = items.slice(i, i + MAX_EVENTS_PER_PUBLISH);
      try {
        await deps.publisher.publish(channel, chunk.map((x) => ('projectId' in x.signal ? encodeSignal(x.signal) : encodeUserSignal(x.signal))));
        published += chunk.length;
      } catch (e) {
        const retry = !(e instanceof PublishError) || e.retryable;
        deps.log.error(retry ? 'publish failed (will retry)' : 'publish rejected (dropped; check the Events API config)', { count: chunk.length, why: e instanceof Error ? e.message : 'error' });
        if (retry) for (const x of chunk) fail(x.seq); else dropped += chunk.length;
      }
    }
  }
  deps.log.info('stream batch', { count: ev.Records?.length ?? 0, published, dropped });
  return { batchItemFailures: firstFail === null ? [] : [{ itemIdentifier: firstFail }], published, dropped };
}
