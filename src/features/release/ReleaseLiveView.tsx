import { Box, Button, Link, Stack, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, ExternalLink, Rocket } from 'lucide-react';
import { Link as RouterLink } from 'react-router-dom';
import { PageHeader, SectionTitle, StatusPill, Surface } from '@/components/ui';
import { formatDateTime } from '@/services/time';
import { ymdText } from '@/features/requirements/requirementsDoc';
import { tokens } from '@/theme/tokens';
import { LIVE_RELEASE_NOTE, type LiveReleaseView } from '@/live/release';

/**
 * リリース（公開）の画面の live 版（2026-12-15 ユーザー指示「リリース公開画面がない」）。demo の ReleasePage と同じ見た目で、読み取り専用。
 * live は公開の承認を持たない（納品検収のあと運用へ）ので、承認の依頼・公開のボタンは出さない。store を読まない（値は入れ物が props で渡す）
 */
export function ReleaseLiveView({ siteName, view, releaseDate, detailTo, qualityTo }: {
  siteName: string; view: LiveReleaseView; releaseDate: string | null; detailTo: string; qualityTo: string;
}) {
  const done = view.conditions.filter((c) => c.done).length;
  return (
    <>
      <Button component={RouterLink} to={detailTo} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>
        プロジェクト詳細
      </Button>
      <PageHeader
        eyebrow="⑥ リリース（公開）"
        icon={<Rocket size={15} />}
        title="リリース"
        description="公開までの条件と進み具合を確認します（この画面は見るだけです）。"
      />
      <Stack spacing={{ xs: 2, md: 2.5 }}>
        <Surface>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">{siteName}</Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                <StatusPill tone={view.status.tone}>{view.status.text}</StatusPill>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{LIVE_RELEASE_NOTE}</Typography>
            </Box>
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, auto))', columnGap: 3, rowGap: 0.5, minWidth: 0 }}>
              <Typography component="dt" variant="caption" color="text.secondary">公開予定日</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 650 }}>{releaseDate ? ymdText(releaseDate) : '未入力'}</Typography>
              <Typography component="dt" variant="caption" color="text.secondary">制作中のサイト</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 650, minWidth: 0, overflowWrap: 'anywhere' }}>
                {view.stagingUrl ? (
                  <Link href={view.stagingUrl} target="_blank" rel="noopener noreferrer" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                    {view.stagingUrl} <ExternalLink size={14} aria-hidden />
                  </Link>
                ) : '未登録'}
              </Typography>
            </Box>
          </Stack>
        </Surface>

        <Surface>
          <SectionTitle title="公開までの条件" sub={<Typography variant="caption">{done} / {view.conditions.length} 済み</Typography>} />
          <Stack component="ol" spacing={0} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {view.conditions.map((c, i) => (
              <Stack component="li" key={c.label} direction="row" spacing={1.5} alignItems="flex-start" sx={{ py: 1.25, borderTop: i ? `1px solid ${tokens.color.border}` : 'none' }}>
                <Box sx={{ pt: 0.25, color: c.done ? tokens.color.success : tokens.color.faint, flexShrink: 0 }}>
                  {c.done ? <CheckCircle2 size={18} aria-label="済み" /> : <Circle size={18} aria-label="まだ" />}
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography variant="body2" sx={{ fontWeight: 650 }}>{c.label}</Typography>
                  <Typography variant="caption" color="text.secondary">{c.done ? (c.at ? `済み（${formatDateTime(c.at)}）` : '済み') : c.todo}</Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
          <Box sx={{ mt: 1.5 }}>
            <Button size="small" component={RouterLink} to={qualityTo} endIcon={<ArrowRight size={15} />}>品質チェックを開く</Button>
          </Box>
        </Surface>
      </Stack>
    </>
  );
}
