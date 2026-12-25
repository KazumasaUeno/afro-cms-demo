import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState, type FormEvent } from 'react';
import type { LoginExtra } from '@/live/authContext';
import { authErrorMessage } from '@/live/authErrors';
import { tokens } from '@/theme/tokens';
import { TOTP_HELP_TEXT } from './machine';

/** 4 characters per group (easier to type from the screen; authenticator apps ignore the spaces). */
const groupKey = (s: string): string => s.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
const mono = { fontFamily: tokens.font.mono, fontVariantNumeric: 'tabular-nums' } as const;

/** ログインの枠の中身（デモの二段階認証の欄と同じ 6 桁の入力。LiveLoginPage の Frame の中で使う）。初回だけ「登録」の 1 段が前に付く */
export function TotpStepBody({ login }: { login: LoginExtra }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enroll = login.step === 'enroll';
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(authErrorMessage(e)); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => (enroll ? login.confirmEnroll(code) : login.submitCode(code)));
  };
  return (
    <Box component="form" noValidate onSubmit={submit}>
      <Stack spacing={2}>
        {enroll && !login.secret && (
          <>
            <Typography variant="body2">二段階認証の設定が必要です。スマートフォンの認証アプリ（Google Authenticator など）に、このアカウントを登録します。</Typography>
            <Button variant="contained" size="large" disabled={busy} onClick={() => { void run(login.startEnroll); }}>{busy ? '準備しています…' : '設定を始める'}</Button>
          </>
        )}
        {(!enroll || login.secret) && (
          <>
            {enroll && (
              <Box>
                <Typography variant="body2" sx={{ mb: 1 }}>認証アプリで QR コードを読み取るか、「キーを入力」で次のキーを登録してください（アカウント名は自由です）。</Typography>
                <QrImage uri={login.otpauthUri} />
                <Box sx={{ p: 1.5, borderRadius: `${tokens.radius.sm}px`, bgcolor: tokens.color.infoSoft, color: tokens.color.ink, overflowWrap: 'anywhere', userSelect: 'all', ...mono }} >{groupKey(login.secret ?? '')}</Box>
              </Box>
            )}
            <Typography variant="body2">{enroll ? '登録したら、認証アプリに表示された 6 桁のコードを入力してください。' : TOTP_HELP_TEXT}</Typography>
            <TextField
              label="確認コード（6 桁）" name="code" fullWidth autoFocus value={code}
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); if (error) setError(null); }}
              placeholder="000000" error={!!error}
              inputProps={{ autoComplete: 'one-time-code', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 6, sx: { ...mono, fontSize: 20, letterSpacing: '0.3em' } }}
            />
          </>
        )}
        {error && <Alert severity="error" role="alert">{error}</Alert>}
        {(!enroll || login.secret) && <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? '処理しています…' : enroll ? '設定を完了してログイン' : 'ログイン'}</Button>}
        <Button variant="text" disabled={busy} onClick={login.cancel}>ログインへ戻る</Button>
      </Stack>
    </Box>
  );
}

/** otpauth URI -> QR (the `qrcode` package is loaded only here, on the enrol step; failure = the secret text below stays the way in). */
function QrImage({ uri }: { uri?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!uri) return undefined;
    let alive = true;
    import('qrcode').then((m) => m.toDataURL(uri, { margin: 1, width: 192 })).then((d) => { if (alive) setSrc(d); }, () => { if (alive) setSrc(null); });
    return () => { alive = false; };
  }, [uri]);
  if (!src) return null;
  return <Box component="img" src={src} alt="認証アプリで読み取る QR コード" sx={{ display: 'block', width: 192, height: 192, mb: 1, bgcolor: '#fff' }} />;
}
