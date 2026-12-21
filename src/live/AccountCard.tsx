import { Box, Button, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { tokens } from '@/theme/tokens';
import { privacyNavItem } from './liveNav';
import type { LiveAccount, LiveRole } from './session';

export const ROLE_LABEL: Record<LiveRole, string> = { admin: '管理者', developer: '開発者', client: 'お客様' };

/** ログイン中の人（ドロワーの下・レールの Popover）。下にプライバシーポリシーへのリンク（2026-12-21 ユーザー「会社ボタンの中に」） */
export function AccountCard({ account, onNavigate }: { account: LiveAccount; onNavigate?: () => void }) {
  const privacy = privacyNavItem(account.role);
  const PrivacyIcon = privacy.icon;
  return (
    <>
    <Box sx={{ p: 1.5, borderRadius: 3, border: `1px solid ${tokens.color.border}`, bgcolor: tokens.color.surface }}>
      <Typography variant="overline" sx={{ display: 'block', lineHeight: 1.4 }}>ログイン中</Typography>
      <Typography variant="body2" sx={{ fontWeight: 650, mt: 0.5, overflowWrap: 'anywhere' }}>{account.name}</Typography>
      <Typography variant="caption" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
        {ROLE_LABEL[account.role]}{account.company ? `・${account.company}` : ''}
      </Typography>
    </Box>
    <Button component={RouterLink} to={privacy.to} onClick={onNavigate} startIcon={<PrivacyIcon size={18} />} sx={{ justifyContent: 'flex-start', minHeight: 44 }}>
      {privacy.label}
    </Button>
    </>
  );
}
