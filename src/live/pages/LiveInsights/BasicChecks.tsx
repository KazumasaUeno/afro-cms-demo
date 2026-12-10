import { Box, Stack, Typography } from '@mui/material';
import { StatusPill } from '@/components/ui';
import type { DiagnosisReport } from '../../diagnosis';

/** 基本診断（決まった確認項目）の結果。display は文字としてだけ描く */
export function BasicChecks({ report }: { report: DiagnosisReport }) {
  // 古い形・途中で止まった診断は checks が無いことがある（Firestore の値は型の保証が無い）
  const checks = Array.isArray(report.checks) ? report.checks : [];
  if (checks.length === 0) return <Typography variant="body2" color="text.secondary">基本診断の結果はありません。</Typography>;
  return (
    <Box>
      <Typography variant="h5" sx={{ mb: 1 }}>基本診断{report.basic && report.basic.total != null ? `（${report.basic.passed ?? '—'} / ${report.basic.total} 項目が良好）` : ''}</Typography>
      <Stack spacing={0.75}>
        {checks.map((c) => (
          <Stack key={c.id} direction="row" spacing={1} alignItems="center">
            <StatusPill tone={c.ok === true ? 'success' : c.ok === false ? 'warning' : 'neutral'}>{c.ok === true ? '良好' : c.ok === false ? '要確認' : '未確認'}</StatusPill>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{c.display}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
