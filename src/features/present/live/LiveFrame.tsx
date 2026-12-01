import { Box, type SxProps, type Theme } from '@mui/material';
import { frameAttrs, type FrameKind } from './presentLiveModel';

/**
 * Before / Stitch の HTML を出す iframe（§7）。アプリの DOM には入れない。
 * Stitch: sandbox="allow-scripts"（同一オリジン・フォーム・ポップアップ・遷移なし）＋ CSP connect-src 'none'。Before: sandbox=""（スクリプトも不可）。
 * thumb: カードの縮小表示（操作させない。1280px 幅で描いて縮める）
 */
export function LiveFrame({ kind, html, title, thumb, sx }: { kind: FrameKind; html: string; title: string; thumb?: boolean; sx?: SxProps<Theme> }) {
  const a = frameAttrs(kind, html, title);
  if (thumb) {
    return (
      <Box aria-hidden sx={{ position: 'relative', overflow: 'hidden', width: '100%', height: '100%', bgcolor: '#fff', ...sx }}>
        <Box
          component="iframe" sandbox={a.sandbox} srcDoc={a.srcDoc} title={a.title} referrerPolicy={a.referrerPolicy} loading={a.loading} tabIndex={-1}
          sx={{ position: 'absolute', top: 0, left: 0, width: '400%', height: '400%', border: 0, transform: 'scale(0.25)', transformOrigin: '0 0', pointerEvents: 'none' }}
        />
      </Box>
    );
  }
  return (
    <Box
      component="iframe" sandbox={a.sandbox} srcDoc={a.srcDoc} title={a.title} referrerPolicy={a.referrerPolicy} loading={a.loading}
      sx={{ display: 'block', width: '100%', height: '100%', border: 0, bgcolor: '#fff', ...sx }}
    />
  );
}
