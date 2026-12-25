// Cognito IdP JSON API over fetch (no SDK). Targets allowed for a user token by the WAF: InitiateAuth, RespondToAuthChallenge, RevokeToken,
// AssociateSoftwareToken, VerifySoftwareToken, SetUserMFAPreference, GlobalSignOut (infra/lib/stacks/auth-stack.ts ALLOWED_TARGETS).
// Challenge protocol (backend/src/api/identity/auth/triggers.ts): InitiateAuth CUSTOM_AUTH(USERNAME) -> CUSTOM_CHALLENGE kind=password ->
// answer = password -> (kind=totp -> answer = 6 digits | tokens). Every failure is NotAuthorizedException: the UI shows ONE message (P0-9).
export interface Tokens { idToken: string; accessToken: string; refreshToken?: string; expiresAt: number }
export type ChallengeKind = 'password' | 'totp';
export interface Challenge { session: string; kind: ChallengeKind }
export type Step = { kind: 'challenge'; challenge: Challenge } | { kind: 'tokens'; tokens: Tokens };

/** 'network' = no answer (offline); 'rejected' = any answer from Cognito that is not a success (wrong password, unknown name, locked, wrong code: all the same). */
export class CognitoError extends Error {
  kind: 'network' | 'rejected';
  awsType: string;
  constructor(kind: 'network' | 'rejected', awsType = '') { super(kind); this.name = 'CognitoError'; this.kind = kind; this.awsType = awsType; }
}

export interface CognitoDeps { region: string; clientId: string; /** signup-only app client (SignUp / ConfirmSignUp / ResendConfirmationCode) */ signupClientId?: string; fetchFn?: typeof fetch; now?(): number }

export function createCognito(d: CognitoDeps) {
  const f = d.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const now = d.now ?? Date.now;
  async function call(target: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await f(`https://cognito-idp.${d.region}.amazonaws.com/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${target}` },
        body: JSON.stringify(payload),
      });
    } catch { throw new CognitoError('network'); }
    const text = await res.text().catch(() => '');
    let body: Record<string, unknown> = {};
    try { body = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { body = {}; }
    if (!res.ok) throw new CognitoError('rejected', typeof body.__type === 'string' ? body.__type.split('#').pop() ?? '' : '');
    return body;
  }
  const toTokens = (r: unknown, keepRefresh?: string): Tokens => {
    const a = (r ?? {}) as { IdToken?: string; AccessToken?: string; RefreshToken?: string; ExpiresIn?: number };
    if (!a.IdToken || !a.AccessToken) throw new CognitoError('rejected', 'NoTokens');
    const t: Tokens = { idToken: a.IdToken, accessToken: a.AccessToken, expiresAt: now() + (a.ExpiresIn ?? 3600) * 1000 };
    const rt = a.RefreshToken ?? keepRefresh;
    if (rt) t.refreshToken = rt;
    return t;
  };
  const toStep = (b: Record<string, unknown>): Step => {
    if (b.AuthenticationResult) return { kind: 'tokens', tokens: toTokens(b.AuthenticationResult) };
    const p = (b.ChallengeParameters ?? {}) as { kind?: string };
    if (b.ChallengeName === 'CUSTOM_CHALLENGE' && typeof b.Session === 'string' && (p.kind === 'password' || p.kind === 'totp')) return { kind: 'challenge', challenge: { session: b.Session, kind: p.kind } };
    throw new CognitoError('rejected', 'UnexpectedChallenge');
  };
  return {
    /** Step 1: ask for the first challenge (always the password). */
    async start(username: string): Promise<Challenge> {
      const s = toStep(await call('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: d.clientId, AuthParameters: { USERNAME: username } }));
      if (s.kind !== 'challenge' || s.challenge.kind !== 'password') throw new CognitoError('rejected', 'UnexpectedChallenge');
      return s.challenge;
    },
    /** Answer the current challenge (password or 6-digit code). */
    async answer(username: string, c: Challenge, answer: string): Promise<Step> {
      return toStep(await call('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: d.clientId, Session: c.session, ChallengeResponses: { USERNAME: username, ANSWER: answer } }));
    },
    async refresh(refreshToken: string): Promise<Tokens> {
      const b = await call('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: d.clientId, AuthParameters: { REFRESH_TOKEN: refreshToken } });
      return toTokens(b.AuthenticationResult, refreshToken);
    },
    /** Self sign-up for an invited address (PreSignUp checks INVITE#; Cognito mails a 6-digit code). username = normalized email. */
    async signUp(email: string, name: string, password: string): Promise<void> {
      await call('SignUp', { ClientId: d.signupClientId ?? '', Username: email, Password: password, UserAttributes: [{ Name: 'email', Value: email }, { Name: 'name', Value: name }] });
    },
    async confirmSignUp(email: string, code: string): Promise<void> { await call('ConfirmSignUp', { ClientId: d.signupClientId ?? '', Username: email, ConfirmationCode: code }); },
    async resendCode(email: string): Promise<void> { await call('ResendConfirmationCode', { ClientId: d.signupClientId ?? '', Username: email }); },
    async revoke(refreshToken: string): Promise<void> { await call('RevokeToken', { ClientId: d.clientId, Token: refreshToken }).catch(() => undefined); },
    /** TOTP enrolment (access token with the self-service scope, only while not yet enrolled). */
    async associateTotp(accessToken: string): Promise<string> {
      const b = await call('AssociateSoftwareToken', { AccessToken: accessToken });
      if (typeof b.SecretCode !== 'string') throw new CognitoError('rejected', 'NoSecret');
      return b.SecretCode;
    },
    async verifyTotp(accessToken: string, code: string): Promise<void> {
      const b = await call('VerifySoftwareToken', { AccessToken: accessToken, UserCode: code, FriendlyDeviceName: 'authenticator' });
      if (b.Status !== 'SUCCESS') throw new CognitoError('rejected', 'WrongCode');
      // enrolment counts only when it is the user's MFA preference (backend mfaEnrolled reads UserMFASettingList)
      await call('SetUserMFAPreference', { AccessToken: accessToken, SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true } });
    },
  };
}
export type Cognito = ReturnType<typeof createCognito>;

/** otpauth:// URI for the authenticator app (the QR content / manual entry). */
export function otpauthUri(secret: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
