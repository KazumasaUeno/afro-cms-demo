import { Box, Dialog, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { tokens } from '@/theme/tokens';

const c = tokens.color;

/**
 * 全画面の表示（0.57.3。2026-12-02 ユーザー指示「大きく見る」を画面いっぱいに・Before/After にも全画面）。
 * MUI Dialog fullScreen（100vw × 100vh・フォーカスは中に閉じる・Esc で閉じる）。← → で前後（onPrev / onNext があるときだけ）。
 * 見出しは省略せず折り返す（2026-12-08: 案の説明を全文）。最初のフォーカスは「閉じる」。actions は見出しの右（閉じるの前）に出す小さな操作（Before の「ページを開く」）
 */
export function FullView({ open, title, onClose, onPrev, onNext, actions, children }: {
  open: boolean; title: string; onClose: () => void; onPrev?: (() => void) | null; onNext?: (() => void) | null; actions?: ReactNode; children: ReactNode;
}) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' && onPrev) { e.preventDefault(); onPrev(); }
    else if (e.key === 'ArrowRight' && onNext) { e.preventDefault(); onNext(); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullScreen aria-labelledby="live-full-title" onKeyDown={onKey}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: { xs: 1, md: 2 }, py: 1, minHeight: 56, flexShrink: 0, borderBottom: `1px solid ${c.border}`, bgcolor: c.bg }}>
        <Typography id="live-full-title" sx={{ fontWeight: 700, flex: 1, minWidth: 0, fontSize: { xs: 14, md: 16 }, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{title}</Typography>
        {actions}
        {onPrev && <Tooltip title="前の案（←）"><IconButton onClick={onPrev} aria-label="前の案を表示"><ChevronLeft size={20} /></IconButton></Tooltip>}
        {onNext && <Tooltip title="次の案（→）"><IconButton onClick={onNext} aria-label="次の案を表示"><ChevronRight size={20} /></IconButton></Tooltip>}
        <Tooltip title="閉じる（Esc）"><IconButton onClick={onClose} aria-label="全画面を閉じる" autoFocus><X size={20} /></IconButton></Tooltip>
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0, bgcolor: '#fff' }}>{children}</Box>
    </Dialog>
  );
}
