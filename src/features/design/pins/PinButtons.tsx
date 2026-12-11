import { Box, Button, ToggleButton, Typography, useMediaQuery } from '@mui/material';
import { MapPin, MapPinPlus } from 'lucide-react';
import { tokens } from '@/theme/tokens';
import { pinListButtonLabel, PIN_TEXT } from './pinText';

// 帯のボタン・モードの案内（DESIGN_PINS_UX §3.1・§6.1）。置けない人にはモードのボタンを出さない（無効表示ではなく出さない）

/** 「ピンを置く」（ToggleButton・aria-pressed）。loading のあいだは無効＋横に caption「読み込み中」 */
export function PinModeButton({ active, onToggle, loading, disabled }: { active: boolean; onToggle: () => void; loading?: boolean; disabled?: boolean }) {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
      <ToggleButton
        value="pin" size="small" selected={active} aria-pressed={active} disabled={loading || disabled} onChange={onToggle}
        sx={{ gap: 0.75, textTransform: 'none', '&.Mui-selected, &.Mui-selected:hover': { bgcolor: tokens.color.primary, color: tokens.color.onPrimary } }}
      >
        <MapPinPlus size={15} aria-hidden />{PIN_TEXT.modeButton}
      </ToggleButton>
      {loading && <Typography variant="caption">{PIN_TEXT.loadingShort}</Typography>}
    </Box>
  );
}

/** 「ピン n」（一覧の開閉。帯用） */
export function PinListButton({ count, open, onClick }: { count: number; open: boolean; onClick: () => void }) {
  return (
    <Button variant="outlined" size="small" startIcon={<MapPin size={15} aria-hidden />} aria-expanded={open} onClick={onClick}>
      {pinListButtonLabel(count)}
    </Button>
  );
}

/** モード中の案内の帯（プレビューの上端。色だけに頼らず文でも伝える。タッチは「タップ」。2 行目にキーボードの手順を常に出す） */
export function PinModeBanner({ onCancel }: { onCancel: () => void }) {
  const coarse = useMediaQuery('(pointer: coarse)');
  return (
    <Box
      role="status"
      sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 1.5, py: 0.75, mb: 1, borderRadius: `${tokens.radius.sm}px`, bgcolor: tokens.color.primarySoft, color: tokens.color.ink }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 650 }}>{coarse ? PIN_TEXT.modeBannerTouch : PIN_TEXT.modeBannerPointer}</Typography>
        <Typography variant="caption" sx={{ display: 'block' }}>{PIN_TEXT.modeBannerKeyboard}</Typography>
      </Box>
      <Button size="small" variant="outlined" onClick={onCancel}>{PIN_TEXT.cancelMode}</Button>
    </Box>
  );
}
