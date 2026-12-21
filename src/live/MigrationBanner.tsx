import { Stack, Typography } from '@mui/material';
import { Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { tokens } from '@/theme/tokens';
import { installMigrationWatch, MIGRATION_EVENT, MIGRATION_NOTICE_TEXT, migrationNoticeFlag } from './migrationNotice';

/** 「移行作業中」の読み取り専用の案内（F-1）。フラグが on か、callable が移行中の応答を返したときだけ出る（それ以外は何も描かない） */
export function MigrationBanner() {
  const [shown, setShown] = useState(migrationNoticeFlag());
  useEffect(() => {
    const on = () => setShown(true);
    window.addEventListener(MIGRATION_EVENT, on);
    const restore = installMigrationWatch();
    return () => { window.removeEventListener(MIGRATION_EVENT, on); restore(); };
  }, []);
  if (!shown) return null;
  return (
    <Stack
      direction="row" spacing={1} alignItems="center" role="status" data-testid="migration-notice"
      sx={{ position: 'sticky', top: tokens.layout.topbar, zIndex: 14, px: { xs: 2, md: 4 }, py: 0.75, bgcolor: tokens.color.warningSoft, color: tokens.color.warningInk }}
    >
      <Wrench size={16} style={{ flexShrink: 0 }} />
      <Typography variant="caption" sx={{ color: 'inherit', fontWeight: 650 }}>{MIGRATION_NOTICE_TEXT}</Typography>
    </Stack>
  );
}
