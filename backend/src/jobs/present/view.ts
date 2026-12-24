// CR-M2: a present run whose whole execution timed out (or whose fail step could not run) would stay `generating` forever. Its run-level lease (`leaseUntil`) is the proof: once it is past, READS show the run as the
// state the settle step would have written (failed / ready) and retryStage may restart it. Nothing is written here (idempotent: same input, same answer); the next retry's runGen + 1 discards the dead execution's late writes.
import type { Item } from '../../platform/ports.ts';

export const LEASE_EXPIRED = 'lease-expired';
export const leaseExpired = (run: Item, now: number): boolean => run.state === 'generating' && typeof run.leaseUntil === 'number' && run.leaseUntil <= now;
export interface EffectiveRun { state: string; errorCode: string | null; rows: Item[] }
/** `rows` = the V# items. Rows still queued / generating / checking under an expired run lease count as failed (lease-expired). */
export function effectiveRun(run: Item, rows: Item[], now: number): EffectiveRun {
  const code = typeof run.errorCode === 'string' ? run.errorCode : null;
  if (!leaseExpired(run, now)) return { state: String(run.state), errorCode: code, rows };
  const eff = rows.map((v) => (v.status === 'ready' || v.status === 'failed' ? v : { ...v, status: 'failed', errorCode: LEASE_EXPIRED }));
  if (run.stage === 'brief') return { state: 'failed', errorCode: LEASE_EXPIRED, rows: eff };
  const ready = eff.filter((v) => v.mobile !== true && v.status === 'ready').length;
  return ready > 0 ? { state: 'ready', errorCode: null, rows: eff } : { state: 'failed', errorCode: String(eff.find((v) => v.mobile !== true && typeof v.errorCode === 'string')?.errorCode ?? LEASE_EXPIRED), rows: eff };
}
