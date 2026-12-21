import { Box, Stack, Typography } from '@mui/material';
import { StatusPill } from '@/components/ui';
import { diagRuleLabelOf } from '../../../shared/diagnosis/ruleLabels';
import type { DiagnosisReport } from '../../diagnosis';

type Check = DiagnosisReport['checks'][number];

// 要確認 → 未確認 → 良好 の順（同じ状態の中は保存された順のまま）。2026-12-21 ユーザー「結果がよくわからない」
const rank = (c: Check): number => (c.ok === false ? 0 : c.ok === true ? 2 : 1);

/** 基本診断（決まった確認項目）の結果。項目名と説明は id で ruleLabels.ts から引く。display は文字としてだけ描く */
export function BasicChecks({ report }: { report: DiagnosisReport }) {
  // 古い形・途中で止まった診断は checks が無いことがある（Firestore の値は型の保証が無い）
  const checks = Array.isArray(report.checks) ? report.checks : [];
  if (checks.length === 0) return <Typography variant="body2" color="text.secondary">基本診断の結果はありません。</Typography>;
  const sorted = checks.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
  return (
    <Box>
      <Typography variant="h5" sx={{ mb: 1 }}>基本診断{report.basic && report.basic.total != null ? `（${report.basic.passed ?? '—'} / ${report.basic.total} 項目が良好）` : ''}</Typography>
      <Stack spacing={1}>
        {sorted.map((c) => {
          const name = diagRuleLabelOf(c.id);
          return (
            <Stack key={c.id} direction="row" spacing={1} alignItems="flex-start" data-testid={`basic-check-${c.id}`}>
              <Box sx={{ flexShrink: 0, pt: '2px' }}>
                <StatusPill tone={c.ok === true ? 'success' : c.ok === false ? 'warning' : 'neutral'}>{c.ok === true ? '良好' : c.ok === false ? '要確認' : '未確認'}</StatusPill>
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  {name ? <Box component="span" sx={{ fontWeight: 600 }}>{name.label}</Box> : null}
                  {name ? '：' : ''}
                  {c.display}
                </Typography>
                {name ? <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{name.hint}</Typography> : null}
              </Box>
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
}
