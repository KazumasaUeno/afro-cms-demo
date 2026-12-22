import { Box, Stack, Typography } from '@mui/material';
import { tokens } from '@/theme/tokens';

/** 正方形のアフロのシルエット（public/afrofair-mark.png。ロゴ縦型の上部を切り出した白地・角丸）。装飾なので aria-hidden */
export const BRAND_MARK_SRC = `${import.meta.env.BASE_URL}afrofair-mark.png`;

export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <Box
      component="img" src={BRAND_MARK_SRC} alt="" aria-hidden width={size} height={size}
      sx={{ width: size, height: size, flexShrink: 0, display: 'block', borderRadius: `${Math.round((size * 9) / 32)}px`, bgcolor: '#fff', border: `1px solid ${tokens.color.border}`, boxSizing: 'border-box' }}
    />
  );
}

export function Logo({ collapsed }: { collapsed?: boolean }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
      <LogoMark />
      {!collapsed && (
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 750, fontSize: 15, letterSpacing: '-0.02em', lineHeight: 1.1 }}>
            アフロ <Box component="span" sx={{ color: tokens.color.primary }}>AI CMS</Box>
          </Typography>
          <Typography sx={{ fontSize: 12, color: tokens.color.muted, letterSpacing: '0.04em', lineHeight: 1.3 }}>AI Web Production</Typography>
        </Box>
      )}
    </Stack>
  );
}
