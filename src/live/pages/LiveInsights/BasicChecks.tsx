import { Box, Stack, Typography } from '@mui/material';
import { StatusPill } from '@/components/ui';
import {
  DIAG_CATEGORIES, DIAG_CATEGORY_LABELS, diagRuleLabelOf,
  type DiagCategoryId, type DiagRuleLabel, type DiagRulePriority,
} from '../../../shared/diagnosis/ruleLabels';
import type { DiagnosisReport } from '../../diagnosis';

type Check = DiagnosisReport['checks'][number];
interface Row { c: Check; name: DiagRuleLabel | null; i: number }

const PRIORITY_RANK: Record<DiagRulePriority, number> = { high: 0, medium: 1, low: 2 };
const PRIORITY_TEXT: Record<DiagRulePriority, string> = { high: '優先 高', medium: '優先 中', low: '優先 低' };

/** 分野ごとの 良好 / 対象（ok が null の項目は数えない）。項目の無い分野は出さない */
function categoryStats(rows: Row[]): { id: DiagCategoryId; ok: number; total: number }[] {
  return DIAG_CATEGORIES.flatMap((id) => {
    const inCat = rows.filter((r) => r.name?.categoryId === id && r.c.ok !== null);
    return inCat.length === 0 ? [] : [{ id, ok: inCat.filter((r) => r.c.ok === true).length, total: inCat.length }];
  });
}

/**
 * 基本診断（決まった確認項目）の結果。2026-12-21 ユーザー「意味が分からず、しょぼい」で作り直し。
 * - 冒頭の要約 → 分野ごとの結果 → 直すとよいこと（優先度・今の状態・なぜ大事か・どう直すか）→ 問題なし（折りたたみ）
 * - 文は AI ではなく ruleLabels.ts の決まった文（AI 診断が off でも同じ形）。id で引き、知らない id は名前なしで出す
 * - display（保存された値）は文字としてだけ描く
 */
export function BasicChecks({ report }: { report: DiagnosisReport }) {
  // 古い形・途中で止まった診断は checks が無いことがある（Firestore の値は型の保証が無い）
  const checks = Array.isArray(report.checks) ? report.checks : [];
  if (checks.length === 0) return <Typography variant="body2" color="text.secondary">基本診断の結果はありません。</Typography>;
  const rows: Row[] = checks.map((c, i) => ({ c, name: diagRuleLabelOf(c.id), i }));
  const warn = rows.filter((r) => r.c.ok === false)
    .sort((a, b) => PRIORITY_RANK[a.name?.priority ?? 'low'] - PRIORITY_RANK[b.name?.priority ?? 'low'] || a.i - b.i);
  const unknown = rows.filter((r) => r.c.ok !== true && r.c.ok !== false);
  const good = rows.filter((r) => r.c.ok === true);
  const stats = categoryStats(rows);
  const total = report.basic?.total ?? null;
  const passed = report.basic?.passed ?? null;
  // 伸びしろの分野＝要確認がいちばん多い分野（同数は DIAG_CATEGORIES の並び）
  const weakest = stats.filter((s) => s.ok < s.total).sort((a, b) => (b.total - b.ok) - (a.total - a.ok))[0];

  return (
    <Box data-testid="basic-checks">
      <Box sx={{ p: 2, mb: 2.5, borderRadius: 3, bgcolor: 'action.hover' }}>
        <Typography variant="h5" sx={{ mb: 0.5 }}>基本診断のまとめ</Typography>
        <Typography variant="body2" sx={{ lineHeight: 1.8 }} data-testid="basic-checks-summary">
          {warn.length === 0
            ? <>サイトの土台はしっかりしています{total != null ? `（${total} 項目すべて良好）` : ''}。今のところ直すべき点は見つかりませんでした。</>
            : <>
                {total != null && passed != null ? `${total} 項目中 ${passed} 項目が良好です。` : ''}
                {weakest ? <>伸びしろは <Box component="span" sx={{ fontWeight: 700 }}>「{DIAG_CATEGORY_LABELS[weakest.id]}」</Box>。</> : null}
                直すとよいことが <Box component="span" sx={{ fontWeight: 700 }}>{warn.length} 件</Box> あります。
              </>}
        </Typography>
      </Box>

      {stats.length > 0 ? (
        <Box sx={{ mb: 3 }}>
          <Typography variant="h6" sx={{ mb: 1 }}>分野ごとの結果</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1 }}>
            {stats.map((s) => {
              const full = s.ok === s.total;
              return (
                <Box key={s.id} data-testid={`basic-cat-${s.id}`} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary">{DIAG_CATEGORY_LABELS[s.id]}</Typography>
                  <Typography variant="h6" sx={{ color: full ? 'text.primary' : 'warning.dark' }}>{s.ok} / {s.total}</Typography>
                  <Box role="img" aria-label={`${DIAG_CATEGORY_LABELS[s.id]} ${s.total} 項目中 ${s.ok} 項目が良好`} sx={{ mt: 0.5, height: 6, borderRadius: 3, bgcolor: 'action.selected', overflow: 'hidden' }}>
                    <Box sx={{ width: `${Math.round((s.ok / s.total) * 100)}%`, height: '100%', bgcolor: full ? 'success.main' : 'warning.main' }} />
                  </Box>
                </Box>
              );
            })}
          </Box>
        </Box>
      ) : null}

      {warn.length > 0 ? (
        <Box sx={{ mb: 3 }}>
          <Typography variant="h6" sx={{ mb: 1 }}>直すとよいこと（{warn.length} 件）</Typography>
          <Stack spacing={1.25}>
            {warn.map(({ c, name }) => (
              <Box key={c.id} data-testid={`basic-check-${c.id}`} sx={{ p: 2, borderRadius: 2, border: 1, borderColor: 'warning.light', bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(237,108,2,0.12)' : '#fff6ef') }}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, flexWrap: 'wrap' }}>
                  <StatusPill tone={name?.priority === 'high' ? 'danger' : 'warning'}>{PRIORITY_TEXT[name?.priority ?? 'low']}</StatusPill>
                  {name ? <Typography variant="caption" color="text.secondary">{DIAG_CATEGORY_LABELS[name.categoryId]}</Typography> : null}
                </Stack>
                <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.75, overflowWrap: 'anywhere' }}>{name ? name.issue : c.display}</Typography>
                <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '6em 1fr', rowGap: 0.5, columnGap: 1.5, typography: 'body2' }}>
                  <Box component="dt" sx={{ color: 'text.secondary' }}>今の状態</Box>
                  <Box component="dd" sx={{ m: 0, fontWeight: 700, color: 'warning.dark', overflowWrap: 'anywhere' }}>{c.display}</Box>
                  {name ? <>
                    <Box component="dt" sx={{ color: 'text.secondary' }}>なぜ大事か</Box>
                    <Box component="dd" sx={{ m: 0 }}>{name.why}</Box>
                    <Box component="dt" sx={{ color: 'text.secondary' }}>どう直すか</Box>
                    <Box component="dd" sx={{ m: 0 }}>{name.fix}</Box>
                  </> : null}
                </Box>
              </Box>
            ))}
          </Stack>
        </Box>
      ) : null}

      {unknown.length > 0 ? (
        <Box sx={{ mb: 3 }}>
          <Typography variant="h6" sx={{ mb: 1 }}>確認できなかった項目（{unknown.length} 件）</Typography>
          <CheckList rows={unknown} mark="—" />
        </Box>
      ) : null}

      {good.length > 0 ? (
        <Box component="details" sx={{ border: 1, borderColor: 'divider', borderRadius: 2, px: 2 }}>
          <Box component="summary" sx={{ cursor: 'pointer', py: 1.25, typography: 'subtitle2' }}>問題なし（{good.length} 件）を見る</Box>
          <CheckList rows={good} mark="✓" />
        </Box>
      ) : null}

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        基本診断は、トップページの作りを機械的に確認したものです。文章のわかりやすさなどの評価（AI 診断）は含みません。
      </Typography>
    </Box>
  );
}

function CheckList({ rows, mark }: { rows: Row[]; mark: string }) {
  return (
    <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {rows.map(({ c, name }) => (
        <Box component="li" key={c.id} data-testid={`basic-check-${c.id}`} sx={{ display: 'grid', gridTemplateColumns: '1.5em 1fr auto', columnGap: 1, py: 0.9, borderTop: 1, borderColor: 'divider' }}>
          <Typography variant="body2" aria-hidden sx={{ color: mark === '✓' ? 'success.main' : 'text.secondary', fontWeight: 700 }}>{mark}</Typography>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2">{name ? name.label : c.id}</Typography>
            {name ? <Typography variant="caption" color="text.secondary">{name.hint}</Typography> : null}
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'right', overflowWrap: 'anywhere', maxWidth: '12em' }}>{c.display}</Typography>
        </Box>
      ))}
    </Stack>
  );
}
