import { Box, type SxProps, type Theme } from '@mui/material';
import { frameAttrs } from './presentLiveModel';

/**
 * Before（今のページ）の安全化済み HTML を出す iframe（§7・§15）。アプリの DOM には入れない。
 * sandbox=""（スクリプト・フォーム・同一オリジンなし）＋ CSP meta。live の親 CSP（img-src 'self' data: blob:）を継承するので、
 * 画像はサーバーが data: に埋め込んだものだけが出る（§15 決定 C）。デザイン案は iframe で出さず、スクリーンショットの <img> で出す
 */
export function LiveFrame({ html, title, sx }: { html: string; title: string; sx?: SxProps<Theme> }) {
  const a = frameAttrs('before', html, title);
  return (
    <Box
      component="iframe" sandbox={a.sandbox} srcDoc={a.srcDoc} title={a.title} referrerPolicy={a.referrerPolicy} loading={a.loading}
      sx={{ display: 'block', width: '100%', height: '100%', border: 0, bgcolor: '#fff', ...sx }}
    />
  );
}
