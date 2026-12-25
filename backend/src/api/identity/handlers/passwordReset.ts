// public.auth.passwordReset.start / .confirm (amend-5; Firebase parity: src/live/auth.tsx resetPassword = sendPasswordResetEmail, "same screen for unknown e-mails").
// Design: backend-generated 6-digit code mailed through SES (our template), stored only as sha256 on the counter table (PK PWR#<namehash>, 15 min, single use, 5 tries);
// the new password is set with AdminSetUserPassword (the pool policy decides). Cognito's own ForgotPassword is NOT used: its mail text/rate limits are not ours and it ignores our lock.
// No enumeration: start answers the same 200 for every valid e-mail; confirm answers the same 400 for every failure; both wait the same 800 ms floor. Locked accounts get no code and cannot confirm.
// NEVER log the e-mail, code, password or the IP.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../../../platform/errors.ts';
import type { Handler } from '../../common/pipeline.ts';
import { normalizeEmail, usernameOf } from '../../common/model.ts';
import { COUNTER_TTL_SECONDS, isLocked, nameHash } from '../auth/lockStore.ts';
import type { CounterItem, CounterStore } from '../auth/lockStore.ts';
import { DEFAULT_FAILURE_FLOOR_MS } from '../auth/triggers.ts';
import { bad, ok, reqEmail } from '../util.ts';

export const PWR_LIMITS = { codeTtlMs: 15 * 60_000, maxTries: 5, sendsPer15Min: 3, ipOpsPerHour: 30, failsPer24h: 10 } as const; // failsPer24h: cumulative wrong guesses per account (all codes); then no new code and no confirm for the rest of the window
const WINDOW_15 = 15 * 60_000, WINDOW_1H = 3600_000, WINDOW_24H = 24 * 3600_000;
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const keyOf = (username: string): string => `PWR#${nameHash(username)}`;
const ipKeyOf = (ip: string): string => `PWRIP#${sha(ip || 'unknown')}`;
const blank = (PK: string): CounterItem => ({ PK, failCount: 0, lockEvents: [], lockLog: [], ver: 0, pwr: { sends: [] } });
const withTtl = (c: CounterItem, now: number): CounterItem => ({ ...c, ttl: Math.floor(now / 1000) + Math.min(COUNTER_TTL_SECONDS, c.pwr?.fails?.length ? 25 * 3600 : 3600) }); // the fail log must outlive its 24 h window
const recentFails = (c: CounterItem | null | undefined, now: number): number[] => (c?.pwr?.fails ?? []).filter((t) => t > now - WINDOW_24H);
/** Eligible = Cognito user CONFIRMED + not locked + the app account is active. Same work for every address (start and confirm). */
async function eligible(ctx: Parameters<Handler>[0], email: string, username: string, now: number): Promise<boolean> {
  const { cognito } = ctx.deps.services;
  const lockItem = await ctx.deps.counter.get(nameHash(username));
  const u = cognito ? await cognito.findByUsername(username) : null;
  const holder = u && u.status === 'CONFIRMED' && !isLocked(lockItem, now)
    ? await ctx.ports.global().query({ table: 'main', index: 'GSI1', pk: `EMAIL#${normalizeEmail(email)}`, limit: 1 })
    : null;
  return !!holder?.items.length && holder.items[0]!.status === 'active';
}

async function update(store: CounterStore, key: string, f: (c: CounterItem) => CounterItem | null): Promise<boolean> {
  for (let i = 0; i < 4; i++) {
    const cur = await store.get(key);
    const next = f(cur ?? blank(key));
    if (next === null) return false;
    if (await store.put({ ...next, ver: (cur?.ver ?? 0) + 1 }, cur ? cur.ver : null)) return true;
  }
  throw new Error('password reset: too many write conflicts');
}
/** Count one operation of this IP in the last hour; false = over the limit (the operation is not counted twice). */
const ipAllowed = (store: CounterStore, ip: string, now: number): Promise<boolean> => {
  let allowed = false;
  return update(store, ipKeyOf(ip), (c) => {
    const ops = (c.pwr?.sends ?? []).filter((t) => t > now - WINDOW_1H);
    allowed = ops.length < PWR_LIMITS.ipOpsPerHour;
    return withTtl({ ...c, pwr: { sends: allowed ? [...ops, now] : ops } }, now);
  }).then(() => allowed);
};

async function floor(ctx: { now: number; deps: { now(): number; services: { sleep?: (ms: number) => Promise<void> } } }, t0: number): Promise<void> {
  const wait = DEFAULT_FAILURE_FLOOR_MS - (ctx.deps.now() - t0);
  if (wait > 0) await (ctx.deps.services.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(wait);
}
const GENERIC = (): ApiError => new ApiError('VALIDATION_FAILED', { details: { field: 'code' } }); // one answer for: no code, expired, wrong, used, locked, unknown user

const start: Handler = async (ctx) => {
  const t0 = ctx.deps.now();
  const email = reqEmail(ctx.body); // malformed e-mail is a plain 400 (reveals nothing about accounts)
  const username = usernameOf(email);
  try {
    const store = ctx.deps.counter;
    if (await ipAllowed(store, ctx.sourceIp ?? '', t0)) {
      let code: string | undefined;
      const { mailer } = ctx.deps.services;
      const canMail = await eligible(ctx, email, username, t0); // looked up for EVERY address before the bucket is written
      const sendable = await update(store, keyOf(username), (c) => { // the e-mail bucket is written for EVERY address (same work for unknown ones)
        code = undefined; // a retried closure must not keep a code from a lost attempt
        const sends = (c.pwr?.sends ?? []).filter((t) => t > t0 - WINDOW_15);
        const fails = recentFails(c, t0);
        if (sends.length >= PWR_LIMITS.sendsPer15Min || fails.length >= PWR_LIMITS.failsPer24h) return withTtl({ ...c, pwr: { ...c.pwr, sends, fails } }, t0); // over a limit: keep the current state, send nothing (same answer)
        // ineligible accounts get the hash of 32 random bytes: no code can ever match it, and the stored shape/work is the same as for a real code
        const real = String(randomInt(0, 1_000_000)).padStart(6, '0');
        if (canMail) code = real;
        const codeHash = canMail ? sha(`${keyOf(username)}:${real}`) : sha(randomBytes(32).toString('hex'));
        return withTtl({ ...c, pwr: { codeHash, until: t0 + PWR_LIMITS.codeTtlMs, tries: 0, sends: [...sends, t0], fails } }, t0);
      });
      if (sendable && code !== undefined) {
        if (mailer?.sendPasswordReset) await mailer.sendPasswordReset(email, code, PWR_LIMITS.codeTtlMs / 60_000);
      } else if (!canMail) ctx.log.info('password reset: no mail', { reason: 'not_eligible' }); // not an oracle: only the log differs
    } else ctx.log.warn('password reset: ip rate limit');
  } catch (e) {
    ctx.log.error('password reset start failed', { errorName: e instanceof Error ? e.name : 'unknown' }); // swallowed ON PURPOSE: the answer must not depend on the outcome
  }
  await floor(ctx, t0);
  return ok({ accepted: true });
};

const confirm: Handler = async (ctx) => {
  const t0 = ctx.deps.now();
  const email = reqEmail(ctx.body);
  const code = typeof ctx.body.code === 'string' ? ctx.body.code.trim() : '';
  const pw = ctx.body.newPassword;
  if (!/^\d{6}$/.test(code) || typeof pw !== 'string' || pw.length === 0 || pw.length > 256 || /[\u0000-\u001f]/.test(pw)) throw bad('code');
  const username = usernameOf(email);
  const key = keyOf(username);
  const { cognito } = ctx.deps.services;
  const store = ctx.deps.counter;
  let outcome: 'ok' | 'fail' | 'weak' = 'fail';
  try {
    if (cognito && (await ipAllowed(store, ctx.sourceIp ?? '', t0))) {
      const lockItem = await store.get(nameHash(username));
      const cur = await store.get(key);
      const live = !!cur?.pwr?.codeHash && (cur.pwr.until ?? 0) > t0 && (cur.pwr.tries ?? 0) < PWR_LIMITS.maxTries && !isLocked(lockItem, t0) && recentFails(cur, t0).length < PWR_LIMITS.failsPer24h;
      if (live && cur) {
        const expect = Buffer.from(cur.pwr!.codeHash!, 'hex'), got = Buffer.from(sha(`${key}:${code}`), 'hex');
        if (expect.length === got.length && timingSafeEqual(expect, got) && (await eligible(ctx, email, username, t0))) { // re-checked here: the account may have been locked / deactivated since the code was issued
          // consume first (conditional on the version we read): two concurrent confirms cannot both win
          const used = await store.put(withTtl({ ...cur, pwr: { sends: cur.pwr!.sends, tries: PWR_LIMITS.maxTries, fails: recentFails(cur, t0) }, ver: cur.ver + 1 }, t0), cur.ver);
          if (used) {
            let r: 'ok' | 'invalidPassword' | 'noUser';
            try { r = await cognito.setPassword(username, pw); } catch (e) { await restore(store, key, cur, t0); throw e; }
            if (r === 'ok') { outcome = 'ok'; await cognito.signOutAll(username).catch((e: unknown) => ctx.log.warn('password reset: global signout failed', { errorName: e instanceof Error ? e.name : 'unknown' })); }
            else if (r === 'invalidPassword') { outcome = 'weak'; await restore(store, key, cur, t0); } // the person knew the code: telling them the policy failed leaks nothing
          }
        } else await update(store, key, (c) => withTtl({ ...c, pwr: { ...c.pwr, sends: c.pwr?.sends ?? [], tries: (c.pwr?.tries ?? 0) + 1, fails: [...recentFails(c, t0), t0] } }, t0));
      }
    }
  } catch (e) {
    ctx.log.error('password reset confirm failed', { errorName: e instanceof Error ? e.name : 'unknown' });
    await floor(ctx, t0);
    throw new ApiError('INTERNAL'); // only reachable after the code was valid or the store is down
  }
  await floor(ctx, t0);
  ctx.log.info('password reset confirm', { outcome });
  if (outcome === 'weak') throw new ApiError('VALIDATION_FAILED', { details: { field: 'newPassword' } });
  if (outcome !== 'ok') throw GENERIC();
  return ok({ ok: true });
};
/** Give the code back (one more try counted) after a failed password change, so the person can choose another password within the 15 minutes. */
async function restore(store: CounterStore, key: string, before: CounterItem, now: number): Promise<void> {
  await update(store, key, (c) => withTtl({ ...c, pwr: { ...before.pwr!, tries: (before.pwr!.tries ?? 0) + 1, fails: recentFails(c, now) } }, now));
}

export const passwordResetHandlers: Record<string, Handler> = { 'public.auth.passwordReset.start': start, 'public.auth.passwordReset.confirm': confirm };
