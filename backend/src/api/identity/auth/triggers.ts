// Cognito CUSTOM_AUTH triggers (login lock, design B; REQ-AWS-205 (a)-(f)). Pure functions over injected ports: no AWS SDK import here.
// NEVER log: challengeAnswer, the whole event, a Cognito session string, TOTP, password, e-mail. Only the allowed fields below (name-hash prefix, outcome kind, counts, duration, error NAME).
import type { Logger } from '../../../platform/redact.ts';
import { MAX_FAILURES, clearMfaPending, isLocked, nameHash, pendingMfa, registerFailure, registerSuccess, setMfaPending } from './lockStore.ts';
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

interface DefineEvent { userName?: string; request: { session?: { challengeName: string; challengeResult: boolean }[] }; response: { issueTokens?: boolean; failAuthentication?: boolean; challengeName?: string } }
interface CreateEvent { userName?: string; request: Record<string, unknown>; response: { publicChallengeParameters?: Record<string, string>; privateChallengeParameters?: Record<string, string>; challengeMetadata?: string } }
interface VerifyEvent { userName?: string; request: { challengeAnswer?: unknown; privateChallengeParameters?: Record<string, string> }; response: { answerCorrect?: boolean } }

const idOf = (e: { userName?: string }): string => nameHash(e.userName ?? '');

/** Define: first call (empty or SRP_A session) -> password challenge. A correct answer -> TOTP challenge while MFA is pending, else tokens. Any wrong answer or a long session -> fail. */
export async function defineAuthChallenge(d: AuthDeps, e: DefineEvent): Promise<DefineEvent> {
  const s = e.request.session ?? [];
  const last = s.at(-1);
  if (s.length > 3 || (last && last.challengeName === 'CUSTOM_CHALLENGE' && last.challengeResult === false)) { e.response.failAuthentication = true; e.response.issueTokens = false; return e; }
  if (!last || last.challengeName === 'SRP_A') { e.response.challengeName = 'CUSTOM_CHALLENGE'; e.response.issueTokens = false; e.response.failAuthentication = false; return e; }
  const pending = pendingMfa(await d.store.get(idOf(e)), d.now());
  if (pending) { e.response.challengeName = 'CUSTOM_CHALLENGE'; e.response.issueTokens = false; e.response.failAuthentication = false; }
  else { e.response.issueTokens = true; e.response.failAuthentication = false; }
  return e;
}
/** Create: which question is asked ('password' or 'totp'). Nothing secret is returned. Unknown names get the same shape. */
export async function createAuthChallenge(d: AuthDeps, e: CreateEvent): Promise<CreateEvent> {
  const kind = pendingMfa(await d.store.get(idOf(e)), d.now()) ? 'totp' : 'password';
  e.response.publicChallengeParameters = { kind };
  e.response.privateChallengeParameters = { kind };
  e.response.challengeMetadata = kind;
  return e;
}

/** Verify. Every failure (wrong password/TOTP, unknown name, locked, internal error) answers `false` only after the SAME floor time. A locked name never reaches Cognito (no oracle). */
export async function verifyAuthChallenge(d: AuthDeps, e: VerifyEvent): Promise<VerifyEvent> {
  const t0 = d.now();
  const id = idOf(e);
  const answer = typeof e.request.challengeAnswer === 'string' ? e.request.challengeAnswer : '';
  const kind = e.request.privateChallengeParameters?.kind === 'totp' ? 'totp' : 'password';
  const info: Record<string, unknown> = { fn: 'auth-verify', id8: id.slice(0, 8), kind };
  let ok = false;
  try {
    ok = await decide(d, e.userName ?? '', id, kind, answer, info);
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

async function decide(d: AuthDeps, username: string, id: string, kind: 'password' | 'totp', answer: string, info: Record<string, unknown>): Promise<boolean> {
  const now = d.now();
  const cur = await d.store.get(id);
  if (isLocked(cur, now)) { info.outcome = 'locked'; return false; } // no Cognito call; not counted, not extended
  if (answer.length === 0 || answer.length > 256) return fail(d, username, id, info);
  if (kind === 'totp') {
    const session = pendingMfa(cur, now);
    await clearMfaPending(d.store, id, now); // one try per pending session: Define fails the attempt on a wrong answer anyway
    if (!session) { info.outcome = 'no_pending_mfa'; return false; }
    const r = await d.cognito.adminRespondTotp(username, session, answer);
    if (r.kind === 'tokens') { await registerSuccess(d.store, id, d.now()); return true; }
    if (r.kind === 'error') { info.outcome = 'cognito_error'; info.errorName = r.name; return false; }
    return fail(d, username, id, info);
  }
  const r = await d.cognito.adminInitiateAuth(username, answer);
  if (r.kind === 'tokens') { await registerSuccess(d.store, id, d.now()); return true; }
  if (r.kind === 'mfa') { await setMfaPending(d.store, id, r.session, d.now()); info.outcome = 'password_ok_mfa_pending'; return true; }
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
