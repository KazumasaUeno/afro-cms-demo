import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { normalizeEmail } from '@/data/users';
import { AuthContext, type AuthState, type AuthValue, type LoginExtra } from '@/live/authContext';
import type { LiveAccount } from '@/live/session';
import { AwsOrgContext, pickActiveOrg, type AwsOrg, type AwsOrgValue } from '../org';
import { createApiClient, type ApiClient } from '../api/client';
import { AwsApiError, type SessionEnd } from '../api/errors';
import { readAwsConfig } from '../config';
import { confirmPasswordReset, startPasswordReset } from './passwordReset';
import { dataBus } from '../data/bus';
import { CognitoError, createCognito, otpauthUri, type Challenge, type Cognito, type Tokens } from './cognito';
import { afterPassword, afterTotp, isSixDigits, type LoginStep, type MfaStatus } from './machine';
import { createTokenStore, needsRefresh, SESSION_END_TEXT, type TokenStore } from './tokenStore';
import { setApiClient, setTokenGetter } from './apiHolder';

/**
 * AWS 版のログイン（VITE_BACKEND=aws のビルドだけが使う。live/auth.tsx の LiveAuthProvider と同じ AuthContext に同じ形の値を入れる）。
 * - Cognito CUSTOM_AUTH（パスワード → 認証アプリの 6 桁）。失敗の文言は 1 種類（authErrorMessage の 'auth/invalid-credential' と同じ）
 * - 初回（MFA 未登録のスタッフ）は同じログイン枠の中で登録の段を 1 つ足す（QR は依存が無いため、キーと otpauth の URI を出す）
 * - 401 / 一定時間操作なし / ロック → 入力を端末に残して signOut(理由)。戻り先は LiveShell の ?next=
 */

function ioError(code: string): Error { return Object.assign(new Error(code), { code }); }

interface Built { cognito: Cognito; api: ApiClient; store: TokenStore }

export function AwsAuthProvider({ children, deps }: { children: ReactNode; deps?: Partial<Built> }) {
  const cfg = useMemo(() => readAwsConfig(), []);
  const [state, setState] = useState<AuthState>({ kind: 'loading' });
  const [step, setStep] = useState<LoginStep>({ kind: 'credentials' });
  const [orgs, setOrgs] = useState<AwsOrg[]>([]);
  const [activeOrg, setActive] = useState<string | undefined>(undefined);
  const tokens = useRef<Tokens | null>(null);
  const remember = useRef(false);
  const refreshing = useRef<Promise<Tokens | null> | null>(null);
  const org = useRef<string | undefined>(undefined);
  const email = useRef('');

  const built = useMemo<Built>(() => {
    const store = deps?.store ?? createTokenStore(window.localStorage, window.sessionStorage);
    const cognito = deps?.cognito ?? createCognito({ region: cfg.region, clientId: cfg.clientId, signupClientId: cfg.signupClientId });
    const api = deps?.api ?? createApiClient({
      baseUrl: cfg.apiBase,
      getToken: () => getToken(),
      getActiveOrg: () => org.current,
      onSessionEnd: (why, req) => { store.stashPending(req); void endSession(why); },
      onMfaRequired: () => { void goEnroll(); },
    });
    return { store, cognito, api };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, deps]);
  const { store, cognito, api } = built;

  const applyTokens = useCallback((t: Tokens | null) => {
    tokens.current = t;
    if (t) store.save(t, remember.current); else store.clear();
  }, [store]);

  const doRefresh = useCallback(async (): Promise<Tokens | null> => {
    const cur = tokens.current;
    if (!cur?.refreshToken) return null;
    if (!refreshing.current) {
      refreshing.current = cognito.refresh(cur.refreshToken).then((t) => { applyTokens(t); return t; }).catch(() => null).finally(() => { refreshing.current = null; });
    }
    return refreshing.current;
  }, [cognito, applyTokens]);

  async function getToken(): Promise<string | null> {
    const cur = tokens.current;
    if (!cur) return null;
    if (!needsRefresh(cur, Date.now())) return cur.idToken;
    const t = await doRefresh();
    return t?.idToken ?? null; // null -> the call goes without a token -> 401 -> onSessionEnd('expired')
  }

  const signOut = useCallback(async (why?: string) => {
    const rt = tokens.current?.refreshToken;
    applyTokens(null);
    setApiClient(null);
    setTokenGetter(null);
    setStep({ kind: 'credentials' });
    setOrgs([]); setActive(undefined); org.current = undefined;
    setState({ kind: 'signedOut', reason: why });
    if (rt) await cognito.revoke(rt);
  }, [applyTokens, cognito]);

  async function endSession(why: SessionEnd): Promise<void> { await signOut(SESSION_END_TEXT[why]); }

  /** tokens are in `tokens.current`: load MFA status, the account and the company list. */
  const enter = useCallback(async (): Promise<void> => {
    try {
      const mfa = (await api.get<MfaStatus>('/me/mfa')).body;
      if (mfa.required && !mfa.enrolled) { setStep({ kind: 'enroll', email: email.current, tokens: tokens.current! }); setState({ kind: 'signedOut' }); return; }
      const me = (await api.get<Record<string, unknown>>('/me')).body;
      const list = ((await api.get<{ items?: AwsOrg[] }>('/me/orgs')).body.items ?? []);
      const picked = pickActiveOrg(list, store.loadOrg());
      org.current = picked; setOrgs(list); setActive(picked); store.saveOrg(picked);
      const role = me.role === 'admin' || me.role === 'developer' ? me.role : 'client';
      const str = (k: string) => (typeof me[k] === 'string' ? (me[k] as string) : undefined);
      const account: LiveAccount = {
        uid: String(me.sub ?? ''), role, status: me.status === 'active' ? 'active' : 'disabled', email: String(me.email ?? email.current), name: String(me.name ?? ''),
        company: role === 'client' ? list.find((o) => o.orgId === picked)?.name : undefined,
        partnerCompany: str('partnerCompany'), devRole: str('devRole'),
        affiliation: me.affiliation === 'internal' || me.affiliation === 'partner' ? me.affiliation : undefined,
      };
      if (account.status !== 'active') { await signOut('このアカウントは管理者が無効にしました。アフロの担当者にお問い合わせください'); return; }
      setApiClient(api);
      setTokenGetter(getToken);
      setStep({ kind: 'credentials' });
      setState({ kind: 'active', session: { uid: account.uid, email: account.email, account } });
      // the write that was cut by the session end: replay it once as the same person (a fresh key; version / state checks on the server still guard it), then re-read everything
      const pending = store.takePending();
      if (pending && pending.method !== 'GET') {
        void api.send(pending.method as 'POST', pending.path, { body: pending.body }).then(() => dataBus.emit('*'), () => dataBus.emit('*'));
      }
    } catch (e) {
      if (e instanceof AwsApiError && e.sessionEnd) return; // onSessionEnd already signs out
      if (e instanceof AwsApiError && e.reason === 'MFA_REQUIRED') { setStep({ kind: 'enroll', email: email.current, tokens: tokens.current! }); setState({ kind: 'signedOut' }); return; }
      await signOut('ログイン情報を確認できなかったためログアウトしました。もう一度ログインしてください');
    }
  }, [api, signOut, store]);

  async function goEnroll(): Promise<void> { if (tokens.current) setStep({ kind: 'enroll', email: email.current, tokens: tokens.current }); }

  // 起動時: 端末に残ったトークンがあれば続きから
  useEffect(() => {
    setApiClient(null);
    const saved = store.load();
    if (!saved) { setState({ kind: 'signedOut' }); return; }
    remember.current = saved.remember;
    tokens.current = saved.tokens;
    void (async () => {
      if (needsRefresh(saved.tokens, Date.now()) && !(await doRefresh())) { applyTokens(null); setState({ kind: 'signedOut', reason: SESSION_END_TEXT.expired }); return; }
      await enter();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = useCallback(async (s: LoginStep) => {
    if (s.kind === 'done') { applyTokens(s.tokens); await enter(); return; }
    if (s.kind === 'enroll') { applyTokens(null); tokens.current = s.tokens; setApiClient(null); }
    setStep(s);
  }, [applyTokens, enter]);

  const login = useMemo<LoginExtra | null>(() => {
    if (step.kind === 'credentials' || step.kind === 'done') return null;
    const e = step.email;
    if (step.kind === 'totp') {
      const challenge: Challenge = step.challenge;
      return {
        step: 'totp', email: e,
        submitCode: async (code) => {
          if (!isSixDigits(code)) throw ioError('aws/bad-code');
          try { await finish(afterTotp(await cognito.answer(e, challenge, code))); } catch (err) { throw toLoginError(err, 'aws/bad-code'); }
        },
        startEnroll: async () => undefined, confirmEnroll: async () => undefined,
        cancel: () => { setStep({ kind: 'credentials' }); },
      };
    }
    const t = step.tokens;
    return {
      step: 'enroll', email: e, secret: step.secret, otpauthUri: step.secret ? otpauthUri(step.secret, e, cfg.issuer) : undefined,
      submitCode: async () => undefined,
      startEnroll: async () => {
        try { const secret = await cognito.associateTotp(t.accessToken); setStep({ ...step, secret }); } catch (err) { throw toLoginError(err, 'aws/enroll-failed'); }
      },
      confirmEnroll: async (code) => {
        if (!isSixDigits(code)) throw ioError('aws/bad-code');
        try {
          await cognito.verifyTotp(t.accessToken, code);
          // the claim mfa_enrolled is read when a token is issued: take a new one, then go in
          const fresh = t.refreshToken ? await cognito.refresh(t.refreshToken) : t;
          await finish({ kind: 'done', tokens: fresh });
        } catch (err) { throw toLoginError(err, 'aws/bad-code'); }
      },
      cancel: () => { applyTokens(null); setStep({ kind: 'credentials' }); },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, cognito, cfg.issuer, finish]);

  const value = useMemo<AuthValue>(() => ({
    state, login,
    signIn: async (mail, password, rem = false) => {
      remember.current = rem;
      const name = normalizeEmail(mail);
      email.current = name;
      try {
        const c = await cognito.start(name);
        const s = await cognito.answer(name, c, password);
        if (s.kind === 'tokens') {
          // tokens are held in memory first: the MFA status decides between 'done' and 'enroll'
          tokens.current = s.tokens;
          setApiClient(null);
          const mfa = (await api.get<MfaStatus>('/me/mfa')).body;
          await finish(afterPassword(name, s, mfa));
          return;
        }
        await finish(afterPassword(name, s));
      } catch (err) { throw toLoginError(err, 'auth/invalid-credential'); }
    },
    resendVerification: async () => undefined,
    // POST /public/auth/password-reset:start {email}: always 200 (no account enumeration); the existing screen shows its "sent if registered" notice
    resetPassword: async (email) => { await startPasswordReset(cfg.apiBase, email); },
    confirmReset: async (email, code, newPassword) => { await confirmPasswordReset(cfg.apiBase, { email, code, newPassword }); },
    // invited self sign-up: CognitoError is thrown as is (the screen maps awsType with signUpMessage); then the normal signIn (password -> TOTP enrolment)
    signUp: cfg.signupClientId ? {
      start: (mail, name, password) => cognito.signUp(normalizeEmail(mail), name.trim(), password),
      confirm: (mail, code) => cognito.confirmSignUp(normalizeEmail(mail), code),
      resend: (mail) => cognito.resendCode(normalizeEmail(mail)),
    } : undefined,
    recheck: async () => undefined,
    signOut,
  }), [state, login, cognito, api, finish, signOut]);

  const orgValue = useMemo<AwsOrgValue>(() => ({
    orgs, activeOrg,
    setActiveOrg: (id) => { org.current = id; setActive(id); store.saveOrg(id); window.location.assign('/'); }, // every screen's data is per org: reload from the top
  }), [orgs, activeOrg, store]);

  return <AuthContext.Provider value={value}><AwsOrgContext.Provider value={orgValue}>{children}</AwsOrgContext.Provider></AuthContext.Provider>;
}

/** Cognito failures -> Error with a code authErrorMessage already understands ('auth/invalid-credential' = the single text; network). */
function toLoginError(err: unknown, code: string): Error {
  if (err instanceof CognitoError && err.kind === 'network') return ioError('auth/network-request-failed');
  if (err instanceof AwsApiError && err.code === 'unavailable') return ioError('auth/network-request-failed');
  return ioError(code);
}
