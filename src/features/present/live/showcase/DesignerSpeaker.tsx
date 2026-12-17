import { Box } from '@mui/material';
import type { ReactNode } from 'react';
import { INTRO_VIDEO_POSTER } from '../presentLiveModel';
import { M } from './mockTheme';

/** 案内役の女性（紹介動画のポスター画像から顔の位置を切り出して使う。新しい画像は足さない） */
const FACE_SRC = `${import.meta.env.BASE_URL}${INTRO_VIDEO_POSTER}`;

/**
 * 2026-12-17 ユーザー指示: 「AI DESIGNER'S COMMENT」と「AI DESIGNER / 改善ポイント」の右下に女性の画像を置き、その人が話しているように見せる。
 * 中身（children）を吹き出しにし、右下のしっぽを女性の顔へ向ける。画像は飾り（aria-hidden）＝読み上げは中身だけ。
 */
export function DesignerSpeaker({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <Box data-testid={testId} sx={{ display: 'flex', alignItems: 'flex-end', gap: { xs: 1.25, sm: 2 }, my: 2 }}>
      <Box
        sx={{
          position: 'relative', flex: 1, minWidth: 0, bgcolor: M.soft, border: `1px solid ${M.softBorder}`, borderRadius: '12px', p: '18px',
          // 吹き出しのしっぽ（右下・女性の顔の方へ）
          '&::before, &::after': { content: '""', position: 'absolute', right: -12, bottom: 22, width: 0, height: 0, borderStyle: 'solid', borderWidth: '9px 0 9px 12px' },
          '&::before': { borderColor: `transparent transparent transparent ${M.softBorder}`, right: -13 },
          '&::after': { borderColor: `transparent transparent transparent ${M.soft}` },
        }}
      >
        {children}
      </Box>
      {/* 顔の切り出し: ポスター 1280×720 の x930–1230・y60–360（300px 四方）を円に合わせる。飾りなので読み上げない */}
      <Box
        aria-hidden
        sx={{
          flex: 'none', width: { xs: 56, sm: 84 }, height: { xs: 56, sm: 84 }, borderRadius: '50%',
          backgroundImage: `url("${FACE_SRC}")`, backgroundSize: `${(1280 / 300) * 100}% auto`, backgroundPosition: `${(930 / (1280 - 300)) * 100}% ${(60 / (720 - 300)) * 100}%`,
          backgroundRepeat: 'no-repeat', border: '3px solid #fff', boxShadow: '0 2px 10px #0002', bgcolor: M.soft,
        }}
      />
    </Box>
  );
}
