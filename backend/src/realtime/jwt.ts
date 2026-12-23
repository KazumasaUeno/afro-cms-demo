// Cognito JWT verification for the AppSync Events Lambda authorizer (no dependency: node:crypto RS256 + JWKS).
// Returns the claims or null. Never throws on a bad token (a bad token is an authorization result, not an error).
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';

export interface Jwk { kty: string; kid: string; n: string; e: string; alg?: string; use?: string }
/** `username` = the `cognito:username` claim (ID tokens; == the lowercase e-mail). It is the lock-counter key. Empty when absent: the authorizer then DENIES (fail closed). */
export interface JwtClaims { sub: string; email: string; username: string; emailVerified: boolean; mfaEnrolled: boolean }
export interface JwtVerifier { verify(token: string): Promise<JwtClaims | null> }

export interface JwtCfg {
  issuer: string; // https://cognito-idp.{region}.amazonaws.com/{userPoolId}
  clientIds: readonly string[]; // the app client ids (aud for id tokens, client_id for access tokens)
  now(): number; // epoch ms
  /** JWKS for `kid`; implementations cache and may refetch ONCE on an unknown kid (rate limited). */
  getKey(kid: string): Promise<Jwk | null>;
  /** Allowed clock skew, seconds. */
  skewSec?: number;
}
const b64 = (s: string): Buffer => Buffer.from(s, 'base64url');
const parse = (s: string): Record<string, unknown> | null => { try { const v = JSON.parse(b64(s).toString('utf8')) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null; } catch { return null; } };

export function jwtVerifier(cfg: JwtCfg): JwtVerifier {
  return {
    async verify(raw) {
      const token = raw.startsWith('Bearer ') ? raw.slice(7) : raw;
      const parts = token.split('.');
      if (parts.length !== 3 || token.length > 8192) return null;
      const [h, p, s] = parts as [string, string, string];
      const header = parse(h), claims = parse(p);
      if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') return null; // alg is pinned: never trust `none`/HS*
      const jwk = await cfg.getKey(header.kid);
      if (!jwk || jwk.kty !== 'RSA' || (jwk.use !== undefined && jwk.use !== 'sig')) return null; // a key published for encryption is not a signing key
      let ok = false;
      try { ok = cryptoVerify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }), b64(s)); } catch { return null; }
      if (!ok) return null;
      const nowS = Math.floor(cfg.now() / 1000), skew = cfg.skewSec ?? 30;
      if (claims.iss !== cfg.issuer) return null;
      if (typeof claims.exp !== 'number' || claims.exp + skew < nowS) return null;
      if (typeof claims.nbf === 'number' && claims.nbf - skew > nowS) return null;
      const use = claims.token_use;
      const client = use === 'access' ? claims.client_id : use === 'id' ? claims.aud : undefined;
      if (typeof client !== 'string' || !cfg.clientIds.includes(client)) return null;
      if (typeof claims.sub !== 'string' || !claims.sub) return null;
      return {
        sub: claims.sub, email: typeof claims.email === 'string' ? claims.email : '',
        username: typeof claims['cognito:username'] === 'string' ? claims['cognito:username'] : '',
        emailVerified: claims.email_verified === true || claims.email_verified === 'true',
        mfaEnrolled: claims.mfa_enrolled === true || claims.mfa_enrolled === 'true',
      };
    },
  };
}

/** JWKS cache: one fetch per cold start; an unknown kid refetches at most once per `minRefetchMs`. */
export function jwksKeyStore(url: string, now: () => number, doFetch: typeof fetch = fetch, minRefetchMs = 60_000): (kid: string) => Promise<Jwk | null> {
  let keys = new Map<string, Jwk>(), at = -Infinity;
  return async (kid) => {
    const hit = keys.get(kid);
    if (hit) return hit;
    if (now() - at < minRefetchMs) return null;
    at = now();
    const res = await doFetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { keys?: Jwk[] };
    keys = new Map((j.keys ?? []).filter((k) => typeof k.kid === 'string').map((k) => [k.kid, k]));
    return keys.get(kid) ?? null;
  };
}
