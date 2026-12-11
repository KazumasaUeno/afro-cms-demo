import { useEffect, useRef, useState } from 'react';
import { Button, Stack, Typography } from '@mui/material';
import { useRouteError } from 'react-router-dom';
import { tokens } from '@/theme/tokens';
import { claimAutoReload, errorSummary, isChunkLoadError } from './routeError';

function sessionStore(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}

/**
 * 画面のエラーの表示（React Router の errorElement。標準の英語の「Unexpected Application Error!」の代わり。2026-12-11）。
 * 新しい版への更新で画面のファイルが読めないときは 1 回だけ自動で再読み込みする（routeError.ts）
 */
export function RouteErrorPage() {
  const error = useRouteError();
  const chunk = isChunkLoadError(error);
  // 判定と記録は effect の中（描画中に記録すると、React が捨てた描画の分だけ「もう読み直した」ことになり自動で読み直さない）
  const [reloading, setReloading] = useState(chunk);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!chunk) return;
    if (claimAutoReload(sessionStore(), Date.now())) window.location.reload();
    else setReloading(false);
  }, [chunk]);

  // 読み上げ環境のために見出しへフォーカスを移す
  useEffect(() => {
    if (!reloading) heading.current?.focus();
  }, [reloading]);

  if (reloading) {
    return (
      <Stack role="status" alignItems="center" justifyContent="center" sx={{ minHeight: '100dvh', p: 3 }}>
        <Typography variant="body2" color="text.secondary">新しい版を読み込んでいます…</Typography>
      </Stack>
    );
  }

  const base = import.meta.env.BASE_URL || '/';
  return (
    <Stack role="alert" alignItems="center" justifyContent="center" spacing={2} sx={{ minHeight: '100dvh', p: 3, textAlign: 'center', bgcolor: tokens.color.bgSubtle }}>
      <Typography ref={heading} tabIndex={-1} variant="h3" component="h1" sx={{ outline: 'none' }}>
        {chunk ? 'アプリが新しい版に更新されました' : '画面を表示できませんでした'}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 480 }}>
        {chunk
          ? '再読み込みすると新しい版で開きます。保存済みの内容は消えません。開けないときは通信の状態を確かめてください。'
          : '再読み込みしても直らない場合は、下の 1 行を添えてアフロへお知らせください。'}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <Button variant="contained" onClick={() => window.location.reload()} sx={{ minHeight: 44 }}>再読み込み</Button>
        <Button variant="outlined" href={base} sx={{ minHeight: 44 }}>最初の画面へ</Button>
      </Stack>
      <Typography variant="caption" component="p" sx={{ color: tokens.color.muted }}>
        {errorSummary(error)}
      </Typography>
    </Stack>
  );
}
