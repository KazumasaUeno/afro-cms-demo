// Login-failure counter + lock state (REQ-AWS-205 design B, D-35/D-36). Table: cms-auth-counter (PK = sha256(lowercase username), TTL attr `ttl`). SoT for the lock.
// Conditional writes only (ver). Never stores a name, e-mail, password, TOTP or Cognito session except the short-lived mfaPending session (3 min).
import { createHash } from 'node:crypto';
import { adminUnlock, recordLock } from '../../../platform/authz.ts';
import type { LockState } from '../../../platform/authz.ts';

export const MAX_FAILURES = 5; // consecutive failures before a 15 min lock
export const COUNTER_TTL_SECONDS = 7 * 24 * 3600; // unknown names cannot grow the table without bound (spike F-6.6)
export const MFA_PENDING_SECONDS = 180; // REQ-AWS-205 (c) [TARGET 3 min]

export interface CounterItem extends LockState {
  PK: string;
  mfaPending?: { session: string; until: number };
  lockLog: { at: number; kind: 'locked' | 'hardLocked' | 'unlocked' }[]; // audit of lock events (no personal data). Capped.
  ttl?: number; // absent while adminLockAt is set: a hard lock never expires by itself (D-36)
}
export interface CounterStore {
  get(id: string): Promise<CounterItem | null>;
  /** Conditional write: expectVer null => attribute_not_exists(PK); else ver == expectVer. false = condition failed. */
  put(item: CounterItem, expectVer: number | null): Promise<boolean>;
}

/** Key = sha256 of the lowercase, trimmed username (the pool is case-insensitive). */
export const nameHash = (username: string): string => createHash('sha256').update(username.trim().toLowerCase()).digest('hex');
const fresh = (PK: string): CounterItem => ({ PK, failCount: 0, lockEvents: [], lockLog: [], ver: 0 });
const withTtl = (it: CounterItem, now: number): CounterItem => {
  const { ttl: _t, ...rest } = it;
  return it.adminLockAt === undefined ? { ...rest, ttl: Math.floor(now / 1000) + COUNTER_TTL_SECONDS } : rest;
};
const cap = <T>(a: T[]): T[] => a.slice(-20);
export const isLocked = (c: CounterItem | null, now: number): boolean => !!c && (c.adminLockAt !== undefined || (c.lockedUntil !== undefined && c.lockedUntil > now));
export const pendingMfa = (c: CounterItem | null, now: number): string | null => (c?.mfaPending && c.mfaPending.until > now ? c.mfaPending.session : null);

async function mutate<R>(store: CounterStore, id: string, f: (cur: CounterItem, existed: boolean) => { next: CounterItem | null; result: R }): Promise<R> {
  for (let i = 0; i < 6; i++) {
    const cur = await store.get(id);
    const { next, result } = f(cur ?? fresh(id), cur !== null);
    if (next === null) return result;
    if (await store.put(next, cur ? cur.ver : null)) return result;
  }
  throw new Error('counter: too many write conflicts'); // fail closed: caller answers "not correct"
}

export type FailureOutcome = { counted: false } | { counted: true; locked: boolean; hard: boolean };
/** One wrong answer. Failures during an active lock neither count nor extend it. The 5th failure locks 15 min; the 3rd lock in 24 h sets adminLockAt. */
export function registerFailure(store: CounterStore, id: string, now: number): Promise<FailureOutcome> {
  return mutate<FailureOutcome>(store, id, (cur) => {
    if (isLocked(cur, now)) return { next: null, result: { counted: false } };
    const { mfaPending: _m, ...base } = cur;
    if (cur.failCount + 1 < MAX_FAILURES) return { next: withTtl({ ...base, failCount: cur.failCount + 1, ver: cur.ver + 1 }, now), result: { counted: true, locked: false, hard: false } };
    const locked = recordLock(base, now);
    const hard = locked.adminLockAt !== undefined;
    const next = withTtl({ ...base, ...locked, lockLog: cap([...cur.lockLog, { at: now, kind: hard ? 'hardLocked' : 'locked' }]) } as CounterItem, now);
    return { next, result: { counted: true, locked: true, hard } };
  });
}
/** Full success (password and, when needed, TOTP): consecutive failures restart. 24 h lock events are NOT reset (D-36). */
export function registerSuccess(store: CounterStore, id: string, now: number): Promise<void> {
  return mutate(store, id, (cur, existed) => {
    if (!existed || (cur.failCount === 0 && !cur.mfaPending)) return { next: null, result: undefined };
    const { mfaPending: _m, ...base } = cur;
    return { next: withTtl({ ...base, failCount: 0, ver: cur.ver + 1 }, now), result: undefined };
  });
}
export function setMfaPending(store: CounterStore, id: string, session: string, now: number): Promise<void> {
  return mutate(store, id, (cur) => ({ next: withTtl({ ...cur, mfaPending: { session, until: now + MFA_PENDING_SECONDS * 1000 }, ver: cur.ver + 1 }, now), result: undefined }));
}
export function clearMfaPending(store: CounterStore, id: string, now: number): Promise<void> {
  return mutate(store, id, (cur, existed) => {
    if (!existed || !cur.mfaPending) return { next: null, result: undefined };
    const { mfaPending: _m, ...base } = cur;
    return { next: withTtl({ ...base, ver: cur.ver + 1 }, now), result: undefined };
  });
}
/** Admin unlock (users.unlock): the ONLY operation that clears adminLockAt. Also clears the counter explicitly (an admin password reset must too, spike F-6.7). Returns false when nothing was locked. */
export function adminUnlockCounter(store: CounterStore, id: string, now: number): Promise<boolean> {
  return mutate(store, id, (cur, existed) => {
    if (!existed || !(cur.adminLockAt !== undefined || (cur.lockedUntil !== undefined && cur.lockedUntil > now))) return { next: null, result: false };
    const { mfaPending: _m, ...rest } = cur;
    return { next: withTtl({ ...adminUnlock(rest as CounterItem), lockLog: cap([...cur.lockLog, { at: now, kind: 'unlocked' }]) } as CounterItem, now), result: true };
  });
}
