import { Box } from '@mui/material';
import { tokens } from '@/theme/tokens';
import { LANDSCAPE_PHONE } from '@/theme/media';

/** 会社ロゴ（Afrofair Internet。public/ 直下。live の CSP img-src 'self' で読める） */
export const BRAND_LOGO_SRC = `${import.meta.env.BASE_URL}afrofair-logo-vertical.webp`;

/**
 * 提案画面（お客様に見せる画面）の左上に置く会社ロゴ。ロゴは白地なので、暗い背景でも読めるよう白い角丸の板に載せる。
 * パソコン 40px・スマホ／横向きスマホ 32px の高さ。管理・開発のアプリ枠・生成したサイト（After）には置かない
 */
export function BrandLogoPlate() {
  return (
    <Box
      sx={{
        flexShrink: 0, display: 'flex', alignItems: 'center', bgcolor: '#fff', borderRadius: `${tokens.radius.sm}px`,
        border: `1px solid ${tokens.color.border}`, px: 0.5, height: { xs: 32, md: 40 }, [LANDSCAPE_PHONE]: { height: 32 },
      }}
    >
      <Box component="img" src={BRAND_LOGO_SRC} alt="Afrofair Internet" width={299} height={172} sx={{ display: 'block', height: '100%', width: 'auto', py: '2px', boxSizing: 'border-box' }} />
    </Box>
  );
}
