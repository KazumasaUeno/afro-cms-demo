// U3e part 2 (SEC M-B): ONE global cap on RUNNING studio + present runs (AI cost / abuse bound; RUN_CONCURRENCY_CAP, default 3).
// Key design (Q-307): tenant credentials cannot write global keys and the flow workers hold tenant credentials only, so the counter is a GLOBAL item RUNCAP#all/META written ONLY by the API start path
// (api-identity / api-admin hold the global role; infra must allow the RUNCAP# partition for it). It holds `slots`: runId -> {kind, org, pk, sk, at, until}. It can never leak:
//   - `until` (the run's lock / lease end) frees a slot by expiry;
//   - on every acquire, each live slot is RECONCILED against the run item itself (read with the slot's own org tenant port, org taken from the server-written slot, never from input): a run that finished / failed /
//     was deleted frees its slot (= release by finish / fail, lazily at the next start); a slot whose run item never appeared (the start Tx failed) is freed after GRACE_MS;
//   - the API frees it at once when the flow cannot be enqueued (release()).
import { ApiError } from '../platform/errors.ts';
import { runTx } from '../platform/tx.ts';
import type { AttrValue, Item, TxOp } from '../platform/ports.ts';
import type { DataPorts } from '../api/common/data.ts';
import type { Logger } from '../platform/redact.ts';

export const RUNCAP_KEY = { PK: 'RUNCAP#all', SK: 'META' } as const;
export const DEFAULT_RUN_CAP = 3;
const GRACE_MS = 60_000;
const MAX_TRIES = 5;
export type RunKind = 'studio' | 'present';
interface Slot { kind: RunKind; org: string; pk: string; sk: string; at: number; until: number }
export interface RunRef { kind: RunKind; org: string; runId: string; pk: string; sk: string; until: number }
interface Deps { ports: DataPorts; now: number; log: Logger }

export const runCap = (env: Record<string, string | undefined> = process.env): number => { const n = Number(env.RUN_CONCURRENCY_CAP); return Number.isInteger(n) && n >= 1 && n <= 100 ? n : DEFAULT_RUN_CAP; };
const retryable = (e: unknown): boolean => e instanceof ApiError && (e.code === 'CONFLICT' || e.code === 'VERSION_CONFLICT' || e.code === 'ALREADY_EXISTS');
const isLive = (kind: RunKind, run: Item): boolean => (kind === 'studio' ? run.state === 'queued' || run.state === 'running' : run.state === 'generating' && run.deleting !== true);
const slotsOf = (it: Item | null): Record<string, Slot> => (it && it.slots && typeof it.slots === 'object' && !Array.isArray(it.slots) ? (it.slots as unknown as Record<string, Slot>) : {});

async function stillRunning(d: Deps, s: Slot): Promise<boolean> {
  if (!(s.until > d.now)) return false;
  try {
    const run = await d.ports.tenant(s.org).get('main', { PK: s.pk, SK: s.sk });
    if (!run) return d.now - s.at < GRACE_MS;
    return isLive(s.kind, run);
  } catch { d.log.warn('runcap.reconcile_failed', { fn: 'runcap' }); return true; } // cannot tell: keep the slot (fail closed), its `until` still frees it
}
async function write(d: Deps, cur: Item | null, slots: Record<string, Slot>): Promise<void> {
  const at = new Date(d.now).toISOString();
  const op: TxOp = cur
    ? { op: 'Update', table: 'main', key: RUNCAP_KEY, set: { slots: slots as unknown as AttrValue, ver: Number(cur.ver ?? 1) + 1, updatedAt: at }, cond: { kind: 'attrEquals', attr: 'ver', value: Number(cur.ver ?? 1) }, label: 'version:runcap' }
    : { op: 'Put', table: 'main', item: { ...RUNCAP_KEY, entity: 'RUNCAP', slots: slots as unknown as AttrValue, ver: 1, schema_version: 1, createdAt: at, updatedAt: at }, cond: { kind: 'notExists' }, label: 'create:runcap' };
  await runTx(d.ports.global(), [op]);
}

/** Takes a slot for `ref` (idempotent per runId) or throws 429 BUSY when `cap` live runs already hold one. Call AFTER the start preconditions passed and BEFORE the start Tx / flow. */
export async function acquireRun(d: Deps, ref: RunRef, cap = runCap()): Promise<void> {
  for (let i = 0; i < MAX_TRIES; i++) {
    const g = d.ports.global();
    const cur = await g.get('main', RUNCAP_KEY);
    const slots = { ...slotsOf(cur) };
    for (const [id, s] of Object.entries(slots)) if (id !== ref.runId && !(await stillRunning(d, s))) delete slots[id];
    if (!slots[ref.runId] && Object.keys(slots).length >= cap) { d.log.warn('runcap.busy', { fn: 'runcap', cap }); throw new ApiError('RATE_LIMITED', { details: { reason: 'BUSY' }, retryAfter: 60 }); }
    slots[ref.runId] = { kind: ref.kind, org: ref.org, pk: ref.pk, sk: ref.sk, at: d.now, until: ref.until };
    try { await write(d, cur, slots); return; } catch (e) { if (!retryable(e) || i === MAX_TRIES - 1) throw e; }
  }
}
/** Frees the slot of a run the API knows is over (enqueue failure). A failure here only leaves the slot to its expiry / reconcile: it never masks the caller's error. */
export async function releaseRun(d: Deps, runId: string): Promise<void> {
  for (let i = 0; i < MAX_TRIES; i++) {
    try {
      const cur = await d.ports.global().get('main', RUNCAP_KEY);
      const slots = { ...slotsOf(cur) };
      if (!cur || !slots[runId]) return;
      delete slots[runId];
      await write(d, cur, slots); return;
    } catch (e) { if (!retryable(e)) { d.log.warn('runcap.release_failed', { fn: 'runcap' }); return; } }
  }
}
