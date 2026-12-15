import { Box, Button, Link, Stack, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, ExternalLink, Rocket } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { PageHeader, SectionTitle, StatusPill, Surface } from '@/components/ui';
import { formatDateTime } from '@/services/time';
import { ymdText } from '@/features/requirements/requirementsDoc';
import { tokens } from '@/theme/tokens';

/**
 * リリース（公開）の画面の見た目（demo の ReleasePage と live の LiveReleasePage が同じ部品を使う。2026-12-15 CR Minor「ReleaseLiveView は複製」）。
 * 見た目だけ（store・Firestore・callable に触れない）。値と操作のボタンは入れ物が props で渡す
 */

export interface ReleaseViewCondition { label: string; done: boolean; at?: string; todo: string }

export const RELEASE_NOT_YET_TEXT = 'この案件はまだリリースの段階ではありません。品質管理・納品検収が終わると公開の準備に進みます。';

export interface ReleaseViewProps {
  siteName: string;
  status: { tone: 'success' | 'primary' | 'neutral' | 'warning'; text: string };
  /** 状態の下に出す注記（live: 公開の承認なし） */
  note?: string;
  description: string;
  /** 見出しの右のボタン（サイトの確認・承認の依頼・公開） */
  actions?: ReactNode;
  deliveryDate: string | null;
  releaseDate: string | null;
  /** 制作中のサイトの URL（live。undefined なら行を出さない＝demo） */
  stagingUrl?: string | null;
  conditions: readonly ReleaseViewCondition[];
  detailTo: string;
  qualityTo: string;
  /** リリースの段階の前（段階前の説明文を出す） */
  notYet: boolean;
  /** 段階前の説明文（既定は demo の文。live は運用へ進む文を渡す） */
  notYetText?: string;
}

export function ReleaseView(p: ReleaseViewProps) {
  const done = p.conditions.filter((c) => c.done).length;
  return (
    <>
      <Button component={RouterLink} to={p.detailTo} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>
        プロジェクト詳細
      </Button>
      <PageHeader eyebrow="⑥ リリース（公開）" icon={<Rocket size={15} />} title="リリース" description={p.description} actions={p.actions} />

      <Stack spacing={{ xs: 2, md: 2.5 }}>
        <Surface>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">{p.siteName}</Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                <StatusPill tone={p.status.tone}>{p.status.text}</StatusPill>
              </Stack>
              {p.note && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{p.note}</Typography>}
            </Box>
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, auto))', columnGap: 3, rowGap: 0.5, minWidth: 0 }}>
              <Typography component="dt" variant="caption" color="text.secondary">納品予定日</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 650 }}>{p.deliveryDate ? ymdText(p.deliveryDate) : '未入力'}</Typography>
              <Typography component="dt" variant="caption" color="text.secondary">公開予定日</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 650 }}>{p.releaseDate ? ymdText(p.releaseDate) : '未入力'}</Typography>
              {p.stagingUrl !== undefined && (
                <>
                  <Typography component="dt" variant="caption" color="text.secondary">制作中のサイト</Typography>
                  <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 650, minWidth: 0, overflowWrap: 'anywhere' }}>
                    {p.stagingUrl ? (
                      <Link href={p.stagingUrl} target="_blank" rel="noopener noreferrer" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                        {p.stagingUrl} <ExternalLink size={14} aria-hidden />
                      </Link>
                    ) : '未登録'}
                  </Typography>
                </>
              )}
            </Box>
          </Stack>
        </Surface>

        <Surface>
          <SectionTitle title="公開までの条件" sub={<Typography variant="caption">{done} / {p.conditions.length} 済み</Typography>} />
          <Stack component="ol" spacing={0} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {p.conditions.map((c, i) => (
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
            <Button size="small" component={RouterLink} to={p.qualityTo} endIcon={<ArrowRight size={15} />}>品質チェックを開く</Button>
          </Box>
        </Surface>

        {p.notYet && <Typography variant="body2" color="text.secondary">{p.notYetText ?? RELEASE_NOT_YET_TEXT}</Typography>}
      </Stack>
    </>
  );
}
