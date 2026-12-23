// Cognito CUSTOM_AUTH triggers (login lock, design B; REQ-AWS-205 (a)-(f)). Pure functions over injected ports: no AWS SDK import here.
// NEVER log: challengeAnswer, the whole event, a Cognito session string, TOTP, password, e-mail. Only the allowed fields below (name-hash prefix, outcome kind, counts, duration, error NAME).
import { randomBytes } from 'node:crypto';
import type { Logger } from '../../../platform/redact.ts';
import { MAX_FAILURES, claimSessionTotp, isLocked, nameHash, readSessionMfa, recordSessionMfa, registerFailure, registerSuccess } from './lockStore.ts';
import type { CounterStore } from './lockStore.ts';

export type AdminAuthResult =
  | { kind: 'tokens' } | { kind: 'mfa'; session: string }
  | { kind: 'badCredentials' } | { kind: 'unknownUser' }
  | { kind: 'cognitoLocked' } // Cognito's own lock (PasswordAttemptsExceeded): same text to the user, NOT added to our count (REQ-AWS-205 (b))
  | { kind: 'error'; name: string };
export interface CognitoAuthPort {
  adminInitiateAuth(username: string, password: string): Promise<AdminAuthResult>;
  adminRespondTotp(username: string, session: string, code: string): Promise<{ kind: 'tokens' } | { kind: 'bad' } | { kind: 'error'; name: string }>;
  adminUserGlobalSignOut(username: string): Promise<void>;
  /** MFA enrolment per Cognito (UserMFASettingList contains SOFTWARE_TOKEN_MFA). */
  mfaEnrolled(username: string): Promise<boolean>;
  /** AdminGetUser by USERNAME -> e-mail attribute (mail destination). null = no user / no e-mail. */
  userEmail(username: string): Promise<string | null>;
}
export interface LockMailer { lockNotice(username: string, level: 'locked' | 'hardLocked'): Promise<void> } // to the user; hard lock also notifies admins (D-36)
export interface AuthDeps { store: CounterStore; cognito: CognitoAuthPort; mailer: LockMailer; now(): number; sleep(ms: number): Promise<void>; log: Logger; floorMs: number; suppressAdminScope: boolean }
export const DEFAULT_FAILURE_FLOOR_MS = 800; // [TARGET] re-measure the p95 of a normal failure in stg (U3a done-condition)

interface SessEntry { challengeName: string; challengeResult: boolean; challengeMetadata?: string }
interface DefineEvent { userName?: string; request: { session?: SessEntry[] }; response: { issueTokens?: boolean; failAuthentication?: boolean; challengeName?: string } }
interface CreateEvent { userName?: string; request: { session?: SessEntry[]; [k: string]: unknown }; response: { publicChallengeParameters?: Record<string, string>; privateChallengeParameters?: Record<string, string>; challengeMetadata?: string } }
interface VerifyEvent { userName?: string; request: { challengeAnswer?: unknown; privateChallengeParameters?: Record<string, string> }; response: { answerCorrect?: boolean } }

const idOf = (e: { userName?: string }): string => nameHash(e.userName ?? '');
/** challengeMetadata is `<kind>:<nonce>`; it is written only by Create and kept by Cognito inside THIS login session. */
const parseMeta = (m: string | undefined): { kind: 'password' | 'totp'; nonce: string } | null => {
  const [k, n, ...rest] = (m ?? '').split(':');
  return (k === 'password' || k === 'totp') && n && /^[0-9a-f]{32}$/.test(n) && rest.length === 0 ? { kind: k, nonce: n } : null;
};
const done = (s: SessEntry[]): SessEntry[] => s.filter((x) => x.challengeName !== 'SRP_A');

/** Define decides ONLY from this login session's own history (request.session) + the per-session MFA item. First challenge: password. After a correct password: TOTP when the session's item says pending, tokens when it says 'none'. After a correct TOTP in this same session: tokens. Anything else: fail. */
export async function defineAuthChallenge(d: AuthDeps, e: DefineEvent): Promise<DefineEvent> {
  const s = e.request.session ?? [];
  const fail = (): DefineEvent => { e.response.failAuthentication = true; e.response.issueTokens = false; return e; };
  const ask = (): DefineEvent => { e.response.challengeName = 'CUSTOM_CHALLENGE'; e.response.issueTokens = false; e.response.failAuthentication = false; return e; };
  const last = s.at(-1);
  if (s.length > 3 || (last && last.challengeName === 'CUSTOM_CHALLENGE' && last.challengeResult === false)) return fail();
  if (!last || last.challengeName === 'SRP_A') return ask();
  const custom = done(s);
  if (custom.some((x) => x.challengeName !== 'CUSTOM_CHALLENGE' || x.challengeResult !== true)) return fail();
  const first = parseMeta(custom[0]?.challengeMetadata);
  if (!first || first.kind !== 'password') return fail(); // first challenge is always the password
  if (custom.length === 1) {
    const st = await readSessionMfa(d.store, idOf(e), first.nonce, d.now());
    if (st === 'pending') return ask();
    if (st === 'none') { e.response.issueTokens = true; e.response.failAuthentication = false; return e; }
    return fail();
  }
  const second = parseMeta(custom[1]?.challengeMetadata);
  if (custom.length === 2 && second?.kind === 'totp' && second.nonce === first.nonce) { e.response.issueTokens = true; e.response.failAuthentication = false; return e; } // TOTP answered correctly in THIS session
  return fail();
}
/** Create: which question is asked ('password' or 'totp'), from this session's history only. Nothing secret is returned. Unknown names get the same shape. */
export async function createAuthChallenge(_d: AuthDeps, e: CreateEvent): Promise<CreateEvent> {
  const custom = done(e.request.session ?? []);
  const prev = custom.length === 1 && custom[0]!.challengeResult === true ? parseMeta(custom[0]!.challengeMetadata) : null;
  const kind = prev?.kind === 'password' ? 'totp' : 'password';
  const nonce = prev?.kind === 'password' ? prev.nonce : randomBytes(16).toString('hex');
  e.response.publicChallengeParameters = { kind };
  e.response.privateChallengeParameters = { kind, nonce };
  e.response.challengeMetadata = `${kind}:${nonce}`;
  return e;
}

/** Verify. Every failure (wrong password/TOTP, unknown name, locked, internal error) answers `false` only after the SAME floor time. A locked name never reaches Cognito (no oracle). */
export async function verifyAuthChallenge(d: AuthDeps, e: VerifyEvent): Promise<VerifyEvent> {
  const t0 = d.now();
  const id = idOf(e);
  const answer = typeof e.request.challengeAnswer === 'string' ? e.request.challengeAnswer : '';
  const kind = e.request.privateChallengeParameters?.kind === 'totp' ? 'totp' : 'password';
  const nonce = e.request.privateChallengeParameters?.nonce ?? '';
  const info: Record<string, unknown> = { fn: 'auth-verify', id8: id.slice(0, 8), kind };
  let ok = false;
  try {
    ok = await decide(d, e.userName ?? '', id, kind, nonce, answer, info);
  } catch (err) {
    info.outcome = 'internal_error'; info.errorName = err instanceof Error ? err.name : 'unknown'; // fail closed
    d.log.error('verify failed', info);
  }
  if (!ok) { const wait = d.floorMs - (d.now() - t0); if (wait > 0) await d.sleep(wait); }
  info.durationMs = d.now() - t0;
  d.log.info('verify done', { ...info, outcome: info.outcome ?? (ok ? 'ok' : 'wrong') });
  e.response.answerCorrect = ok;
  return e;
}

async function decide(d: AuthDeps, username: string, id: string, kind: 'password' | 'totp', nonce: string, answer: string, info: Record<string, unknown>): Promise<boolean> {
  const now = d.now();
  const cur = await d.store.get(id);
  if (isLocked(cur, now)) { info.outcome = 'locked'; return false; } // no Cognito call; not counted, not extended
  if (answer.length === 0 || answer.length > 256) return fail(d, username, id, info);
  if (kind === 'totp') {
    const session = nonce ? await claimSessionTotp(d.store, id, nonce, now) : null; // this login session's own item; one try (Define fails the attempt on a wrong answer anyway)
    if (!session) { info.outcome = 'no_pending_mfa'; return fail(d, username, id, info); } // counted as a failure
    const r = await d.cognito.adminRespondTotp(username, session, answer);
    if (r.kind === 'tokens') { await registerSuccess(d.store, id, d.now()); return true; }
    if (r.kind === 'error') { info.outcome = 'cognito_error'; info.errorName = r.name; return false; }
    return fail(d, username, id, info);
  }
  const r = await d.cognito.adminInitiateAuth(username, answer);
  if (r.kind === 'tokens') { if (!nonce || !(await recordSessionMfa(d.store, id, nonce, 'none', undefined, d.now()))) { info.outcome = 'no_session_nonce'; return false; } await registerSuccess(d.store, id, d.now()); return true; }
  if (r.kind === 'mfa') { if (!nonce || !(await recordSessionMfa(d.store, id, nonce, 'pending', r.session, d.now()))) { info.outcome = 'no_session_nonce'; return false; } info.outcome = 'password_ok_mfa_pending'; return true; }
  if (r.kind === 'cognitoLocked') { info.outcome = 'cognito_locked'; return false; }
  if (r.kind === 'error') { info.outcome = 'cognito_error'; info.errorName = r.name; return false; }
  info.exists = r.kind === 'badCredentials';
  return fail(d, username, id, info);
}
async function fail(d: AuthDeps, username: string, id: string, info: Record<string, unknown>): Promise<false> {
  const o = await registerFailure(d.store, id, d.now());
  info.counted = o.counted;
  if (o.counted && o.locked) {
    info.outcome = o.hard ? 'hard_locked' : 'locked_15m';
    if (o.hard) await d.cognito.adminUserGlobalSignOut(username).catch((e: unknown) => d.log.warn('global signout failed', { errorName: e instanceof Error ? e.name : 'unknown' })); // all devices only on the 3rd lock (REQ-AWS-205 (e))
    // mail only when the account exists (never mail an arbitrary address an attacker typed)
    if (info.exists === true) await d.mailer.lockNotice(username, o.hard ? 'hardLocked' : 'locked').catch((e: unknown) => d.log.warn('lock notice failed', { errorName: e instanceof Error ? e.name : 'unknown' }));
  } else if (o.counted) info.failCount = 'counted';
  return false;
}
export const LOCK_LIMITS = { MAX_FAILURES } as const;

interface PreTokenEvent { userName?: string; response: { claimsAndScopeOverrideDetails?: { idTokenGeneration?: { claimsToAddOrOverride: Record<string, string> }; accessTokenGeneration?: { claimsToAddOrOverride: Record<string, string>; scopesToSuppress?: string[] } } } }
const SIGNIN_ADMIN_SCOPE = 'aws.cognito.signin.user.admin';
/**
 * Pre Token Generation V2: `mfa_enrolled` (claim read by authz.ts P0). U1 review #2 (spike-in-code): once enrolled, the self-service admin scope is suppressed so the user's own token
 * cannot call SetUserMFAPreference/DeleteUser. While NOT enrolled the scope stays (enrolment AssociateSoftwareToken needs it). [DECISION PROPOSAL, needs security-engineer + stg verification: refresh path, enrolment still works]
 */
export async function preTokenGeneration(d: AuthDeps, e: PreTokenEvent): Promise<PreTokenEvent> {
  const enrolled = await d.cognito.mfaEnrolled(e.userName ?? '').catch(() => false); // fail closed: not enrolled => staff routes answer MFA_REQUIRED
  const claims = { mfa_enrolled: enrolled ? 'true' : 'false' };
  e.response.claimsAndScopeOverrideDetails = {
    idTokenGeneration: { claimsToAddOrOverride: claims },
    accessTokenGeneration: { claimsToAddOrOverride: claims, ...(enrolled && d.suppressAdminScope ? { scopesToSuppress: [SIGNIN_ADMIN_SCOPE] } : {}) },
  };
  return e;
}
