import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Surface } from '@/components/ui';
import { BrandLogoPlate } from '@/components/layout/BrandLogoPlate';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { EMAIL_RE } from '@/data/users';
import { useToast } from '@/hooks/useToast';
import { tokens } from '@/theme/tokens';
import { authErrorMessage, useLiveAuth } from '../auth';
import { ROLE_HOME } from '../session';
import { BACKEND_AWS } from '@/aws/config';
import { TotpStepBody } from '@/aws/auth/TotpStep';
import { resetConfirmMessage, resetStartMessage } from '@/aws/auth/passwordReset';
import { awsPasswordOk, AWS_PASSWORD_TEXT } from '@/aws/auth/passwordPolicy';
import { signUpMessage } from '@/aws/auth/signup';

const LOGIN_PATHS = ['/login', '/dev/login', '/portal/login'];

/** 戻り先はこのアプリの中のパスだけ（外部 URL・ログイン画面へは戻さない） */
function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  try {
    const url = new URL(next, 'https://app.invalid');
    if (url.origin !== 'https://app.invalid' || LOGIN_PATHS.includes(url.pathname)) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', px: 2, py: 4, bgcolor: tokens.color.bg }}>
      <Surface padding={{ xs: 2.5, sm: 4 }} sx={{ width: '100%', maxWidth: 420 }}>
        <Stack spacing={1.5} alignItems="flex-start" sx={{ mb: 2.5 }}>
          <Box sx={{ '& > div': { height: { xs: 64, sm: 80 } } }}><BrandLogoPlate /></Box>
          <Typography variant="h3" component="h1">{title}</Typography>
        </Stack>
        {children}
      </Surface>
    </Box>
  );
}

/**
 * live のログイン（/login・/dev/login・/portal/login は同じ画面。役割は accounts で決まる）。
 * - ログインだけ（この画面からの登録は無い。アカウントは招待のときに作られ、本人はパスワード設定のメールでパスワードを決める。§2.4）
 * - 確認待ち: 確認メールの再送・「確認した」・ログアウト（パスワード設定を経ずに作られた等、メールが未確認のアカウントだけ）
 * - 招待が無い: 案内とログアウト（どのメールが招待済みかを推測させない文言にする）
 */
export default function LiveLoginPage() {
  const auth = useLiveAuth();
  const { state } = auth;
  const [params] = useSearchParams();
  const toast = useToast();
  // パスワードの再設定（ログインのタブから開く。送信後は、登録の有無にかかわらず同じ案内を出す）
  const [resetting, setResetting] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [email, setEmail] = useState('');
  // AWS 版だけ: 再設定のメールに届く 6 桁のコードと新しいパスワード（Firebase 版はメールのリンクで決める）
  const [code, setCode] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [resetDone, setResetDone] = useState(false);
  const [password, setPassword] = useState('');
  // AWS 版だけ: 招待を受けた方の初回登録（form -> メールの 6 桁 code）。Firebase 版は招待メールのリンクでパスワードを決める
  const [signingUp, setSigningUp] = useState<null | 'form' | 'code'>(null);
  const [fullName, setFullName] = useState('');
  /** 2026-12-18 ユーザー: ログインしたままにする（既定は外す＝共用のパソコンに残さない。BACKEND_FIREBASE §28.8） */
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // AWS 版だけ: 初回登録のあと認証アプリの登録の段（auth.login）から「ログインへ戻る」で戻ったとき、登録の途中の画面（signingUp）を残さない
  const hadLogin = useRef(false);
  useEffect(() => {
    if (auth.login) { hadLogin.current = true; return; }
    if (hadLogin.current) { hadLogin.current = false; setSigningUp(null); setCode(''); setNewPw(''); setNewPw2(''); setFullName(''); }
  }, [auth.login]);

  const run = async (fn: () => Promise<void>, done?: string, mapError: (e: unknown) => string = authErrorMessage) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      setError(mapError(e));
    } finally {
      setBusy(false);
    }
  };

  if (state.kind === 'loading') return <RouteLoader label="ログイン情報" />;
  if (state.kind === 'active') {
    return <Navigate to={safeNext(params.get('next')) ?? ROLE_HOME[state.session.account.role]} replace />;
  }

  // AWS 版だけ: ログイン枠の中で 1 段増える（認証アプリの 6 桁・初回の登録）。Firebase 版では auth.login が無い
  if (BACKEND_AWS && auth.login) {
    return (
      <Frame title="二段階認証">
        <TotpStepBody login={auth.login} />
      </Frame>
    );
  }

  if (state.kind === 'unverified') {
    return (
      <Frame title="メールアドレスの確認">
        <Typography variant="body2" sx={{ mb: 2 }}>
          <b>{state.email}</b> に確認メールを送りました。メールのリンクを開いてから「確認した」を押してください。
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={1}>
          <Button variant="contained" disabled={busy} onClick={() => { void run(auth.recheck); }}>確認した</Button>
          <Button variant="outlined" disabled={busy} onClick={() => { void run(auth.resendVerification, '確認メールを送り直しました'); }}>確認メールを送り直す</Button>
          <Button variant="text" disabled={busy} onClick={() => { void auth.signOut(); }}>ログアウト</Button>
        </Stack>
      </Frame>
    );
  }

  if (state.kind === 'noInvite') {
    return (
      <Frame title="ご利用いただけません">
        <Typography variant="body2" sx={{ mb: 2 }}>
          <b>{state.email}</b> では利用できる招待が見つかりませんでした。招待を受けたメールアドレスでログインしているか確かめ、
          わからない場合はアフロの担当者にお問い合わせください。
        </Typography>
        <Button variant="contained" fullWidth onClick={() => { void auth.signOut(); }}>ログアウト</Button>
      </Frame>
    );
  }

  if (signingUp && auth.signUp) {
    const su = auth.signUp;
    const back = () => { setSigningUp(null); setError(null); setCode(''); setNewPw(''); setNewPw2(''); setFullName(''); };
    const start = (e: FormEvent) => {
      e.preventDefault();
      if (!EMAIL_RE.test(email.trim())) { setError('メールアドレスの形式を確認してください'); return; }
      if (!fullName.trim()) { setError('お名前を入力してください'); return; }
      if (BACKEND_AWS ? !awsPasswordOk(newPw) : newPw.length < 8) { setError(BACKEND_AWS ? AWS_PASSWORD_TEXT : 'パスワードは 8 文字以上で入力してください'); return; }
      if (newPw !== newPw2) { setError('確認用のパスワードが一致しません'); return; }
      if (busy) return;
      setBusy(true); setError(null);
      su.start(email, fullName, newPw).then(() => { setBusy(false); setSigningUp('code'); }, (err) => { setBusy(false); setError(signUpMessage(err)); });
    };
    const confirmCode = (e: FormEvent) => {
      e.preventDefault();
      if (!/^\d{6}$/.test(code.trim())) { setError('メールに届いた 6 桁のコードを入力してください'); return; }
      if (busy) return;
      setBusy(true); setError(null);
      // after confirmation: the normal login (password -> authenticator enrolment)
      su.confirm(email, code.trim()).then(
        () => auth.signIn(email, newPw, remember).then(() => setBusy(false), (err) => { setBusy(false); back(); setError(authErrorMessage(err)); }),
        (err) => { setBusy(false); setError(signUpMessage(err)); },
      );
    };
    const resend = () => {
      if (busy) return;
      setBusy(true); setError(null);
      su.resend(email).then(() => { setBusy(false); toast('確認コードを送り直しました'); }, (err) => { setBusy(false); setError(signUpMessage(err)); });
    };
    return (
      <Frame title="初回の登録">
        {signingUp === 'code' ? (
          <Box component="form" noValidate onSubmit={confirmCode}>
            <Stack spacing={2}>
              <Alert severity="success"><b>{email.trim()}</b> に確認コード（6 桁）をメールで送りました。コードを入力してください。届かない場合は、迷惑メールのフォルダを確かめてください。</Alert>
              <TextField label="確認コード（6 桁）" value={code} onChange={(e) => setCode(e.target.value)} fullWidth required autoFocus error={!!error} inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6, spellCheck: false }} />
              {error && <Alert severity="error" role="alert">{error}</Alert>}
              <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? '処理しています…' : '登録を完了する'}</Button>
              <Button variant="outlined" disabled={busy} onClick={resend}>確認コードを送り直す</Button>
              <Button variant="text" disabled={busy} onClick={back}>ログインへ戻る</Button>
            </Stack>
          </Box>
        ) : (
          <Box component="form" noValidate onSubmit={start}>
            <Stack spacing={2}>
              <Typography variant="body2">招待を受けたメールアドレスで登録します。登録後、メールに確認コードをお送りします。</Typography>
              <TextField label="メールアドレス" type="email" value={email} onChange={(e) => setEmail(e.target.value)} fullWidth required inputProps={{ inputMode: 'email', autoComplete: 'username', autoCapitalize: 'none', spellCheck: false }} />
              <TextField label="お名前" value={fullName} onChange={(e) => setFullName(e.target.value)} fullWidth required inputProps={{ autoComplete: 'name' }} />
              <TextField label="パスワード" type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} fullWidth required helperText={AWS_PASSWORD_TEXT} inputProps={{ autoComplete: 'new-password' }} />
              <TextField label="パスワード（確認）" type="password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} fullWidth required error={!!newPw2 && newPw !== newPw2} inputProps={{ autoComplete: 'new-password' }} />
              {error && <Alert severity="error" role="alert">{error}</Alert>}
              <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? '処理しています…' : '登録する'}</Button>
              <Button variant="text" disabled={busy} onClick={back}>ログインへ戻る</Button>
            </Stack>
          </Box>
        )}
      </Frame>
    );
  }

  if (resetting) {
    const send = (e: FormEvent) => {
      e.preventDefault();
      if (!EMAIL_RE.test(email.trim())) {
        setError('メールアドレスの形式を確認してください');
        return;
      }
      void run(async () => {
        await auth.resetPassword(email);
        setResetSent(true);
      }, undefined, BACKEND_AWS ? resetStartMessage : authErrorMessage);
    };
    const back = () => { setResetting(false); setResetSent(false); setError(null); setCode(''); setNewPw(''); setNewPw2(''); };
    const confirm = (e: FormEvent) => {
      e.preventDefault();
      if (!/^\d{6}$/.test(code.trim())) { setError('メールに届いた 6 桁のコードを入力してください'); return; }
      if (BACKEND_AWS ? !awsPasswordOk(newPw) : newPw.length < 8) { setError(BACKEND_AWS ? AWS_PASSWORD_TEXT : 'パスワードは 8 文字以上で入力してください'); return; }
      if (newPw !== newPw2) { setError('確認用のパスワードが一致しません'); return; }
      if (busy || !auth.confirmReset) return;
      setBusy(true);
      setError(null);
      auth.confirmReset(email, code.trim(), newPw).then(
        () => { setBusy(false); back(); setResetDone(true); },
        (err) => { setBusy(false); setError(resetConfirmMessage(err)); },
      );
    };
    return (
      <Frame title="パスワードの再設定">
        {resetSent && auth.confirmReset ? (
          <Box component="form" noValidate onSubmit={confirm}>
            <Stack spacing={2}>
              <Alert severity="success">
                <b>{email.trim()}</b> が登録されていれば、確認コード（6 桁）をメールで送りました。コードと新しいパスワードを入力してください。
                届かない場合は、迷惑メールのフォルダとメールアドレスを確かめてください。
              </Alert>
              <TextField label="確認コード（6 桁）" value={code} onChange={(e) => setCode(e.target.value)} fullWidth required autoFocus error={!!error} inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6, spellCheck: false }} />
              <TextField label="新しいパスワード" type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} fullWidth required helperText={BACKEND_AWS ? AWS_PASSWORD_TEXT : undefined} inputProps={{ autoComplete: 'new-password' }} />
              <TextField label="新しいパスワード（確認）" type="password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} fullWidth required error={!!newPw2 && newPw !== newPw2} inputProps={{ autoComplete: 'new-password' }} />
              {error && <Alert severity="error" role="alert">{error}</Alert>}
              <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? '処理しています…' : 'パスワードを変更する'}</Button>
              <Button variant="text" disabled={busy} onClick={back}>ログインへ戻る</Button>
            </Stack>
          </Box>
        ) : resetSent ? (
          <>
            <Alert severity="success" sx={{ mb: 2 }}>
              <b>{email.trim()}</b> が登録されていれば、パスワードを再設定するメールを送りました。メールのリンクから新しいパスワードを決めて、ログインしてください。
              届かない場合は、迷惑メールのフォルダとメールアドレスを確かめてください。
            </Alert>
            <Button variant="contained" fullWidth onClick={back}>ログインへ戻る</Button>
          </>
        ) : (
          <Box component="form" noValidate onSubmit={send}>
            <Stack spacing={2}>
              <Typography variant="body2">登録したメールアドレスを入力してください。パスワードを再設定するメールを送ります。</Typography>
              <TextField
                label="メールアドレス" type="email" value={email} onChange={(e) => setEmail(e.target.value)} fullWidth required
                inputProps={{ inputMode: 'email', autoComplete: 'email', autoCapitalize: 'none', spellCheck: false }}
              />
              {error && <Alert severity="error" role="alert">{error}</Alert>}
              <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? '処理しています…' : '再設定のメールを送る'}</Button>
              <Button variant="text" disabled={busy} onClick={back}>ログインへ戻る</Button>
            </Stack>
          </Box>
        )}
      </Frame>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) {
      setError('メールアドレスの形式を確認してください');
      return;
    }
    if (!password) {
      setError('パスワードを入力してください');
      return;
    }
    void run(() => auth.signIn(email, password, remember));
  };

  return (
    <Frame title="アフロCMS">
      {resetDone && <Alert severity="success" sx={{ mb: 2 }}>パスワードを変更しました。新しいパスワードでログインしてください。</Alert>}
      {state.reason && <Alert severity="warning" sx={{ mb: 2 }}>{state.reason}</Alert>}
      <Typography variant="caption" component="p" sx={{ mb: 2 }}>
        {BACKEND_AWS ? (
          <>
            {auth.signUp ? '初めての方は、下の「招待を受けた方（初回の登録）」から、招待を受けたメールアドレスで登録してください（メールに届く確認コードを使います）。' : '初めての方は、アフロの担当者から案内された手順で登録してください。'}
            パスワードを忘れた場合は「パスワードを忘れた方」から、メールに届くコードで再設定できます。
          </>
        ) : (
          <>
            初めての方は、招待のメール（パスワードの設定）のリンクからパスワードを決めてから、ログインしてください。
            メールのリンクの期限が切れた場合は「パスワードを忘れた方」から送り直せます。
          </>
        )}
      </Typography>
      <Box component="form" noValidate onSubmit={submit}>
        <Stack spacing={2}>
          <TextField
            label="メールアドレス" type="email" value={email} onChange={(e) => setEmail(e.target.value)} fullWidth required
            inputProps={{ inputMode: 'email', autoComplete: 'username', autoCapitalize: 'none', spellCheck: false }}
          />
          <TextField
            label="パスワード" type="password" value={password} onChange={(e) => setPassword(e.target.value)} fullWidth required
            inputProps={{ autoComplete: 'current-password' }}
          />
          <Box>
            <FormControlLabel
              control={<Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={busy} />}
              label="ログインしたままにする"
            />
            <Typography variant="caption" component="p" sx={{ color: 'text.secondary', mt: -0.5 }}>
              次回から入力なしで開けます。共用のパソコンではチェックしないでください（ログアウトで解除されます）
            </Typography>
          </Box>
          {error && <Alert severity="error" role="alert">{error}</Alert>}
          <Button type="submit" variant="contained" size="large" disabled={busy}>
            {busy ? '処理しています…' : 'ログイン'}
          </Button>
          <Button variant="text" size="small" disabled={busy} onClick={() => { setResetting(true); setResetSent(false); setResetDone(false); setError(null); }} sx={{ alignSelf: 'center' }}>
            パスワードを忘れた方
          </Button>
          {BACKEND_AWS && auth.signUp && (
            <Button variant="text" size="small" disabled={busy} onClick={() => { setSigningUp('form'); setNewPw(''); setNewPw2(''); setError(null); }} sx={{ alignSelf: 'center' }}>
              招待を受けた方（初回の登録）
            </Button>
          )}
        </Stack>
      </Box>
    </Frame>
  );
}
