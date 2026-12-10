import { Box, Button, Dialog, Drawer, FormControlLabel, IconButton, LinearProgress, Stack, Switch, Tooltip, Typography } from '@mui/material';
import { CheckCheck, Ban, RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import type { QualityCategory, QualityCheck, QualityItem } from '@/types';
import { QUALITY_ITEMS } from '@/data/quality';
import { useBreakpoints } from '@/hooks/useMediaQueries';
import { tokens } from '@/theme/tokens';
import { LANDSCAPE_PHONE } from '@/theme/media';
import { CheckToggle } from './CheckToggle';
import { computeStats, isComplete, type BulkGroup } from './qualityStats';
import { ItemSpec, KindChip, NaBadge, NaReasonDialog, TimingChip } from './QualityItemParts';

export function PriorityChip({ priority }: { priority: 'A' | 'B' }) {
  const isA = priority === 'A';
  return (
    <Tooltip title={isA ? 'A区分：数値・設定など機械的に確認できる項目' : 'B区分：目視や判断が必要な項目'}>
      <Box
        component="span"
        tabIndex={0}
        aria-label={isA ? 'A区分（機械的に確認）' : 'B区分（判断が必要）'}
        sx={{
          width: 24, height: 24, borderRadius: '7px', display: 'inline-grid', placeItems: 'center', flexShrink: 0,
          fontSize: 12, fontWeight: 750,
          bgcolor: isA ? tokens.color.infoSoft : tokens.color.accentSoft, color: isA ? tokens.color.infoInk : tokens.color.accentInk,
        }}
      >
        {priority}
      </Box>
    </Tooltip>
  );
}

function SideBar({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
        <Typography variant="caption" sx={{ fontWeight: 600 }}>{label}</Typography>
        <Typography variant="caption" sx={{ fontWeight: 700, color: tokens.color.ink, fontVariantNumeric: 'tabular-nums' }}>{Math.round(value)}%</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={value} sx={{ '& .MuiLinearProgress-bar': { bgcolor: color } }} aria-label={`${label} ${Math.round(value)}%`} />
    </Box>
  );
}

/** 品質カテゴリの詳細。props だけで描く View（P0-Q。ストア・useDemo には触れない。値と操作は入れ物 CategoryDetail が渡す） */
export interface CategoryDetailViewProps {
  category: QualityCategory | null;
  onClose: () => void;
  /** 項目 id → チェック */
  checks: Record<string, QualityCheck>;
  /** お客様が品質チェックを完了済み（アフロ側も変更不可） */
  locked: boolean;
  /** 変更できない理由の文言（live が理由ごとに渡す。省略は demo の「お客様が完了済み」） */
  lockedText?: string;
  /** A / B 区分の一括チェック（アフロ側） */
  onBulk: (side: 'afro', priority: 'A' | 'B') => void;
  /** アフロ側のチェックの切り替え */
  onToggleAfro: (itemId: string) => void;
  /** 項目の表（省略は demo の 110 問。live は v1 の 161 項目を渡す） */
  items?: QualityItem[];
  /** 章の表（省略は demo の 12 カテゴリ。「カテゴリ N / 12」の分母に使う） */
  categories?: QualityCategory[];
  /** 区分ごとの一括チェック（live の v1。省略は demo の A / B）。押したら onBulkGroup(key) */
  bulkGroups?: BulkGroup[];
  onBulkGroup?: (key: string) => void;
  /** 対象外の付け外し（アフロ側の担当だけ渡す。reason が null なら外す。失敗は throw）。省略すると対象外の操作を出さない */
  onSetNa?: (itemIds: string[], reason: string | null) => Promise<void>;
}

export function CategoryDetailView(props: CategoryDetailViewProps) {
  const { category, onClose } = props;
  const { isMobile } = useBreakpoints();
  const open = !!category;
  const body = category ? <DetailBody {...props} category={category} /> : null;
  if (isMobile) {
    return (
      <Dialog open={open} onClose={onClose} fullScreen aria-labelledby="qc-detail-title" PaperProps={{ sx: { borderRadius: 0, border: 'none' } }}>
        {body}
      </Dialog>
    );
  }
  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: 560, maxWidth: '100vw', bgcolor: tokens.color.bg, borderLeft: `1px solid ${tokens.color.border}` } }}>
      {body}
    </Drawer>
  );
}

function DetailBody({ category, onClose, checks, locked, lockedText, onBulk, onToggleAfro, items: allItems, categories, bulkGroups, onBulkGroup, onSetNa }: CategoryDetailViewProps & { category: QualityCategory }) {
  const [openOnly, setOpenOnly] = useState(false);
  const [naAsk, setNaAsk] = useState<null | { ids: string[]; title: string; body: string }>(null);
  const live = !!allItems;
  const items = (allItems ?? QUALITY_ITEMS).filter((i) => i.categoryId === category.id);
  const stats = computeStats(items, checks);
  const shown = openOnly ? items.filter((i) => !isComplete(checks[i.id])) : items;

  return (
    // 横向きのスマホは見出し部が高さを取りすぎるので、見出しごと全体をスクロールさせる
    <Stack sx={{ height: '100%', minHeight: 0, [LANDSCAPE_PHONE]: { overflowY: 'auto' } }}>
      <Box sx={{ p: { xs: 2, sm: 3 }, pb: 2, borderBottom: `1px solid ${tokens.color.border}`, bgcolor: tokens.color.surface }}>
        <Stack direction="row" alignItems="flex-start" spacing={1}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="overline">{live ? '章' : 'カテゴリ'} {category.no} / {categories?.length ?? 12}</Typography>
            <Typography id="qc-detail-title" variant="h3" component="h2">{category.title}</Typography>
            <Typography variant="caption">
              {live
                ? `${items.length}項目 ・ 完了 ${stats.complete}/${items.length}${stats.na > 0 ? `（対象外 ${stats.na}件を含む）` : ''}`
                : `資料上 ${category.questionCount}問 ・ デモ収録 ${items.length}問 ・ 完了 ${stats.complete}/${items.length}`}
            </Typography>
          </Box>
          <IconButton onClick={onClose} aria-label="閉じる"><X size={20} /></IconButton>
        </Stack>
        <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
          <SideBar label="アフロ確認" value={stats.afroRate} color={tokens.color.primary} />
          <SideBar label="顧客承認" value={stats.clientRate} color={tokens.color.success} />
        </Stack>
        {locked ? (
          <Typography variant="caption" sx={{ display: 'block', mt: 2 }}>{lockedText ?? 'お客様が品質チェックを完了済みのため、変更できません'}</Typography>
        ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 1, mt: 2 }}>
          {bulkGroups ? (
            <Stack direction="row" spacing={0.75} sx={{ p: 0.75, borderRadius: '12px', bgcolor: tokens.color.bgSubtle, flexWrap: 'wrap', rowGap: 0.75 }}>
              {bulkGroups.map((g) => (
                <Button
                  key={g.key} size="small" variant="outlined" onClick={() => onBulkGroup?.(g.key)} startIcon={<CheckCheck size={14} />}
                  sx={{ flex: '1 1 0', minWidth: 96, px: 1, fontSize: 12, whiteSpace: 'nowrap' }}
                  aria-label={`アフロ側で${g.label}区分（${g.hint}）を一括チェック`}
                >
                  {g.label}を一括
                </Button>
              ))}
            </Stack>
          ) : (['afro'] as const).map((side) => (
            <Stack key={side} direction="row" spacing={0.75} sx={{ p: 0.75, borderRadius: '12px', bgcolor: tokens.color.bgSubtle }}>
              {(['A', 'B'] as const).map((p) => (
                <Button
                  key={p} size="small" variant="outlined" fullWidth onClick={() => onBulk(side, p)}
                  startIcon={<CheckCheck size={14} />}
                  sx={{ minWidth: 0, px: 1, fontSize: 12, whiteSpace: 'nowrap' }}
                  aria-label={`${side === 'afro' ? 'アフロ' : '顧客'}側で${p}区分を一括チェック`}
                >
                  {side === 'afro' ? 'アフロ' : '顧客'} {p}一括
                </Button>
              ))}
            </Stack>
          ))}
          {onSetNa && (
            <Button
              size="small" variant="text" startIcon={<Ban size={14} />} disabled={items.every((i) => !!checks[i.id]?.na)}
              onClick={() => setNaAsk({ ids: items.filter((i) => !checks[i.id]?.na).map((i) => i.id), title: `この章（${items.filter((i) => !checks[i.id]?.na).length}項目）を対象外にしますか`, body: 'この章の確認しなくてよい項目を、同じ理由でまとめて対象外にします。理由はお客様にも表示されます。あとから 1 項目ずつ外せます。' })}
              sx={{ justifyContent: 'flex-start' }}
            >
              この章をまとめて対象外にする
            </Button>
          )}
        </Box>
        )}
      </Box>

      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: { xs: 2, sm: 3 }, py: 1 }}>
        <Typography variant="subtitle2">{shown.length}件を表示</Typography>
        <FormControlLabel
          control={<Switch size="small" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />}
          label={<Typography variant="body2">未完了のみ</Typography>}
          sx={{ mr: 0 }}
        />
      </Stack>

      <Box sx={{ flex: 1, overflowY: 'auto', px: { xs: 2, sm: 3 }, pb: 'calc(24px + env(safe-area-inset-bottom))', [LANDSCAPE_PHONE]: { flex: 'none', overflowY: 'visible' } }}>
        <Stack spacing={1}>
          {shown.length === 0 && (
            <Box sx={{ py: 6, textAlign: 'center' }}>
              <Typography variant="h5">このカテゴリはすべて完了しています</Typography>
              <Typography variant="caption">アフロ確認と顧客承認の両方が揃いました</Typography>
            </Box>
          )}
          {shown.map((item) => {
            const check = checks[item.id];
            const done = isComplete(check);
            return (
              <Box
                key={item.id}
                sx={{
                  p: 1.5, borderRadius: '14px', bgcolor: tokens.color.surface,
                  border: `1px solid ${done ? tokens.color.successLine : tokens.color.border}`,
                  transition: 'border-color .2s',
                }}
              >
                <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ mb: 1.25 }}>
                  {item.kind ? <KindChip kind={item.kind} /> : <PriorityChip priority={item.priority} />}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                      {live && <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', color: tokens.color.muted }}>{item.id}</Typography>}
                      <TimingChip timing={item.timing} />
                    </Stack>
                    <Typography variant="body2" sx={{ fontWeight: 550, pt: 0.25, color: tokens.color.ink, overflowWrap: 'anywhere' }}>{item.text}</Typography>
                    <ItemSpec item={item} />
                  </Box>
                </Stack>
                {check?.na ? (
                  <NaBadge na={check.na} />
                ) : (
                  /* スマホは2者のチェックを縦に並べ、日時と担当者を省略させない */
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <CheckToggle side="afro" check={check} itemText={item.text} readOnly={locked} onToggle={() => onToggleAfro(item.id)} />
                    <CheckToggle side="client" check={check} itemText={item.text} readOnly onToggle={() => undefined} />
                  </Stack>
                )}
                {onSetNa && !locked && (
                  <Box sx={{ mt: 0.75 }}>
                    {check?.na ? (
                      <Button size="small" startIcon={<RotateCcw size={14} />} onClick={() => void onSetNa([item.id], null).catch(() => undefined)} aria-label={`対象外を外す: ${item.text}`}>対象外を外す</Button>
                    ) : (
                      <Button size="small" startIcon={<Ban size={14} />} onClick={() => setNaAsk({ ids: [item.id], title: '対象外にしますか', body: `「${item.text}」を確認しなくてよい項目にします。理由はお客様にも表示されます。` })} aria-label={`対象外にする: ${item.text}`}>対象外にする</Button>
                    )}
                  </Box>
                )}
              </Box>
            );
          })}
        </Stack>
      </Box>
      {naAsk && onSetNa && (
        <NaReasonDialog title={naAsk.title} body={naAsk.body} onClose={() => setNaAsk(null)} onConfirm={(reason) => onSetNa(naAsk.ids, reason)} />
      )}
    </Stack>
  );
}
