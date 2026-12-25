// Token + pending-input persistence. remember=true -> localStorage (survives closing the browser); false -> sessionStorage (same rule as the Firebase path).
// The pending input (one entry) is what the user was saving when the session ended: screens restore it after login (part 2).
import type { Tokens } from './cognito';

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const KEY = 'aws.tokens';
const PENDING = 'aws.pendingInput';
const ORG = 'aws.activeOrg';

export function createTokenStore(local: StorageLike, session: StorageLike) {
  return {
    save(t: Tokens, remember: boolean): void {
      const [on, off] = remember ? [local, session] : [session, local];
      off.removeItem(KEY);
      on.setItem(KEY, JSON.stringify(t));
    },
    /** Which store holds the tokens (so a refresh keeps the user's "remember" choice). */
    load(): { tokens: Tokens; remember: boolean } | null {
      for (const [st, remember] of [[local, true], [session, false]] as const) {
        const raw = st.getItem(KEY);
        if (!raw) continue;
        try {
          const t = JSON.parse(raw) as Tokens;
          if (typeof t.idToken === 'string' && typeof t.accessToken === 'string' && typeof t.expiresAt === 'number') return { tokens: t, remember };
        } catch { /* fall through: treated as no tokens */ }
        st.removeItem(KEY);
      }
      return null;
    },
    clear(): void { local.removeItem(KEY); session.removeItem(KEY); },
    stashPending(p: { method: string; path: string; body?: unknown }): void {
      try { session.setItem(PENDING, JSON.stringify(p)); } catch { /* storage full / private mode: the input is lost, the logout still happens */ }
    },
    takePending(): { method: string; path: string; body?: unknown } | null {
      const raw = session.getItem(PENDING);
      if (!raw) return null;
      session.removeItem(PENDING);
      try { return JSON.parse(raw) as { method: string; path: string; body?: unknown }; } catch { return null; }
    },
    saveOrg(id: string | undefined): void { if (id) local.setItem(ORG, id); else local.removeItem(ORG); },
    loadOrg(): string | undefined { return local.getItem(ORG) ?? undefined; },
  };
}
export type TokenStore = ReturnType<typeof createTokenStore>;

/** Refresh when the ID token has less than this left. */
export const REFRESH_MARGIN_MS = 60_000;
export const needsRefresh = (t: Tokens, now: number): boolean => t.expiresAt - now < REFRESH_MARGIN_MS;

export const SESSION_END_TEXT = {
  expired: 'ログインの有効期限が切れました。もう一度ログインすると、元の画面に戻ります。',
  idle: 'しばらく操作がなかったため、安全のためログアウトしました。もう一度ログインすると、元の画面に戻ります。',
  locked: '安全のためログアウトしました。届いたメールのご案内をご確認ください。',
} as const;
