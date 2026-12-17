import { Box } from '@mui/material';
import type { ReactNode } from 'react';
import { M } from './mockTheme';

/** 案内役の女性（2026-12-17 ユーザー提供「パールの女性プレゼンター」。背景透過・400×316 の webp に縮小して public/media に置く） */
export const DESIGNER_PRESENTER_FILE = 'media/designer-presenter.webp';
const PRESENTER_SRC = `${import.meta.env.BASE_URL}${DESIGNER_PRESENTER_FILE}`;

/**
 * 2026-12-17 ユーザー指示: 「AI DESIGNER'S COMMENT」と「AI DESIGNER / 改善ポイント」の右下に女性の画像を置き、その人が話しているように見せる。
 * 中身（children）を吹き出しにし、右のしっぽを女性（手のひらで吹き出しを示している）へ向ける。画像は飾り（alt 空・aria-hidden）＝読み上げは中身だけ。
 */
export function DesignerSpeaker({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <Box data-testid={testId} sx={{ display: 'flex', alignItems: 'flex-end', gap: { xs: 1, sm: 1.5 }, my: 2 }}>
      <Box
        sx={{
          position: 'relative', flex: 1, minWidth: 0, bgcolor: M.soft, border: `1px solid ${M.softBorder}`, borderRadius: '12px', p: '18px',
          // 吹き出しのしっぽ（右下・女性の方へ）
          '&::before, &::after': { content: '""', position: 'absolute', right: -12, bottom: 36, width: 0, height: 0, borderStyle: 'solid', borderWidth: '9px 0 9px 12px' },
          '&::before': { borderColor: `transparent transparent transparent ${M.softBorder}`, right: -13 },
          '&::after': { borderColor: `transparent transparent transparent ${M.soft}` },
        }}
      >
        {children}
      </Box>
      <Box
        component="img" src={PRESENTER_SRC} alt="" aria-hidden loading="lazy" decoding="async" width={400} height={316}
        sx={{ flex: 'none', display: 'block', width: { xs: 104, sm: 170 }, height: 'auto' }}
      />
    </Box>
  );
}
