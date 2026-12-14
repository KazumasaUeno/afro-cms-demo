import type { ReactNode } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { Surface } from '@/components/ui';
import { tokens } from '@/theme/tokens';
import { LiveFrame } from '@/features/present/live/LiveFrame';
import type { StudioAiVariantId } from '@/shared/ai/studioAiVariants';
import {
  STUDIO_AI_STALE_LABEL, STUDIO_AI_STATUS_LABEL, STUDIO_AI_TEXT as T, STUDIO_AI_VARIANT_LAST_LABEL, STUDIO_AI_VARIANT_NAME,
  studioAiCheckNote, studioAiErrorText, studioAiImageNoteLines, studioAiStitchLevel, studioAiVariantMood,
  type StudioAiPageRow, type StudioAiPageState, type StudioImageNote, type StudioAiRunButtons, type StudioAiUsage, type StudioAiVariantLast, type StudioAiVariantDoc,
} from './studioAiUi';

/** 1 案の表示（html が null なら枠は出さず理由を書く） */
export interface StudioAiVariantShown {
  id: StudioAiVariantId;
  last: StudioAiVariantLast | null;
  errorCode: string | null;
  /** 検査を通った HTML（LiveFrame kind="after" で出す） */
  html: string | null;
  /** 保存はあるが検査を通らなかった（表示しない） */
  invalid: boolean;
  /** 前回の案を出している（作り直しの失敗で今の案が前回のまま） */
  hasPrev: boolean;
  /** Claude チェックの結果（社内の画面だけ。html を出している案のとき。REQ §11.8） */
  check?: Pick<StudioAiVariantDoc, 'checkStatus' | 'checkCodes' | 'check'> | null;
  /** 「イメージ画像（AI 生成）を含みます」（その案が生成画像を使うときだけ。U7・AC-I-12） */
  imageLabel?: string | null;
  /** 画像の注記（社内の画面だけ。お客様の画面には渡らない） */
  imageNotes?: readonly StudioImageNote[];
}

export interface StudioAiSectionProps {
  rows: StudioAiPageRow[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  stateOf: (key: string) => StudioAiPageState;
  variants: StudioAiVariantShown[];
  variantsLoading: boolean;
  siteText: 'read' | 'none' | 'failed' | null;
  buttons: StudioAiRunButtons;
  /** 今月の使用量（管理者だけ値が入る。null なら出さない。AC-29） */
  usage?: StudioAiUsage | null;
  busy: boolean;
  canResetStyle: boolean;
  /** 管理者だけ: 案件の AI 案をすべて削除（保存期間の約束＝案件の削除まで保持の、削除の入り口） */
  canPurge: boolean;
  /** 管理者だけに「AI 案を作る」が出る（見るだけの人には案と状態だけ） */
  onCreate: (scope: 'all' | 'failed') => void;
  onDelete: () => void;
  onResetStyle: () => void;
  onPurge: () => void;
  /** ピンの入り口（U10。選んだページの案の下。本番の画面だけが渡す） */
  pins?: ReactNode;
}

const TONE: Record<string, 'default' | 'info' | 'success' | 'warning' | 'error'> = {
  none: 'default', running: 'info', ready: 'success', partial: 'warning', failed: 'error',
};

/**
 * デザインスタジオの AI 区画（ページごと。U6）。見た目だけ（Firestore・callable に触れない）。
 * 案は LiveFrame kind="after"（sandbox="" ＋ PRESENT_AFTER_CSP）だけで出す。アプリの DOM には入れない（T-08）
 */
export function StudioAiSectionView(p: StudioAiSectionProps) {
  const cur = p.rows.find((r) => r.pageKey === p.selectedKey) ?? null;
  const state = cur ? p.stateOf(cur.pageKey) : null;
  const hasAny = p.variants.some((v) => v.html !== null);
  return (
    <Surface sx={{ mt: 3 }} data-testid="studio-ai-section">
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Sparkles size={18} color={tokens.color.primary} aria-hidden />
        <Typography variant="h4" component="h2">{T.sectionTitle}</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary">{T.sectionLead}</Typography>
      <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>{T.external}</Typography>
      <Typography variant="caption" sx={{ display: 'block', mb: 2 }}>{T.stitchRemains}</Typography>

      {p.usage && (p.usage.monthJpy !== null || p.usage.stitch !== null) && (() => {
        const lv = studioAiStitchLevel(p.usage.stitch);
        return (
          <Box data-testid="studio-ai-usage" data-level={lv} role="status" sx={{ mb: 2, px: 2, py: 1.25, borderRadius: 3, bgcolor: lv === 'ok' ? 'action.hover' : tokens.color.warningSoft, color: lv === 'ok' ? 'text.primary' : tokens.color.warningInk }}>
            {p.usage.monthJpy !== null && <Typography variant="body2">{T.usageTitle}：{T.usageJpy(p.usage.monthJpy)}</Typography>}
            {p.usage.stitch && (
              <Typography variant="body2" sx={{ fontWeight: lv === 'ok' ? 400 : 650 }}>
                {T.usageStitch(p.usage.stitch.total, p.usage.stitch.ceiling, p.usage.stitch.studio)}{lv === 'warn' ? `　${T.usageWarn}` : ''}
              </Typography>
            )}
          </Box>
        );
      })()}

      {p.rows.length === 0 ? (
        <Typography variant="body2" role="status" sx={{ py: 2 }}>
          対象のページがありません。サイトマップがお客様に承認されると、「デザインを作る」がオンのページがここに並びます。
        </Typography>
      ) : (
        <>
          <ToggleButtonGroup
            exclusive size="small" value={p.selectedKey} aria-label="AI 案を見るページ"
            onChange={(_, v: string | null) => v && p.onSelect(v)}
            sx={{ flexWrap: 'wrap', gap: 0.5, mb: 2, '& .MuiToggleButton-root': { borderRadius: 2, border: `1px solid ${tokens.color.border}` } }}
          >
            {p.rows.map((r) => {
              const st = p.stateOf(r.pageKey);
              return (
                <ToggleButton key={r.pageKey} value={r.pageKey} sx={{ textTransform: 'none', gap: 0.75 }}>
                  {r.label}
                  <Box component="span" sx={{ fontSize: 11, color: tokens.color.muted }}>
                    {r.target === 'on' ? STUDIO_AI_STATUS_LABEL[st.status] : r.target === 'off' ? '対象外' : 'マップ外'}{st.stale && st.status !== 'none' ? '・古い' : ''}
                  </Box>
                </ToggleButton>
              );
            })}
          </ToggleButtonGroup>

          {cur && state && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                    <Typography variant="h5" component="h3">{cur.label}</Typography>
                    {cur.path && <Typography variant="caption" sx={{ fontFamily: tokens.font.mono }}>{cur.path}</Typography>}
                    <Chip size="small" color={TONE[state.status]} label={STUDIO_AI_STATUS_LABEL[state.status]} role="status" />
                    {state.stale && state.status !== 'none' && <Chip size="small" variant="outlined" color="warning" label={STUDIO_AI_STALE_LABEL} />}
                  </Stack>
                  {cur.target === 'off' && <Typography variant="caption" sx={{ display: 'block' }}>{T.offTarget}</Typography>}
                  {cur.target === 'orphan' && <Typography variant="caption" sx={{ display: 'block' }}>{T.orphan}</Typography>}
                </Box>
                {p.buttons.show && (
                  <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                    <Button variant="contained" size="small" startIcon={<Sparkles size={16} />} disabled={p.buttons.disabled} onClick={() => p.onCreate('all')}>
                      {p.buttons.kind === 'create' ? T.create : T.recreate}
                    </Button>
                    {p.buttons.canRetryFailed && (
                      <Button variant="outlined" size="small" startIcon={<RefreshCw size={16} />} disabled={p.busy} onClick={() => p.onCreate('failed')}>{T.retryFailed}</Button>
                    )}
                    {p.buttons.canDelete && (
                      <Button variant="outlined" color="error" size="small" startIcon={<Trash2 size={16} />} disabled={p.busy} onClick={p.onDelete}>{T.deletePage}</Button>
                    )}
                  </Stack>
                )}
              </Stack>
              {p.buttons.show && p.buttons.reason && <Typography variant="caption" role="note" sx={{ display: 'block', mb: 1.5 }}>{p.buttons.reason}</Typography>}

              {state.status === 'running' && (
                <Stack direction="row" spacing={1.5} alignItems="center" role="status" sx={{ mb: 2, px: 2, py: 1.5, borderRadius: 3, bgcolor: 'action.hover' }}>
                  <CircularProgress size={18} aria-hidden />
                  <Typography variant="body2">{T.running}</Typography>
                </Stack>
              )}
              {state.expired && <Alert severity="warning" sx={{ mb: 2 }}>{studioAiErrorText('lease-expired')}</Alert>}
              {state.stale && state.status !== 'none' && <Alert severity="info" sx={{ mb: 2 }}>{T.stale}</Alert>}
              {p.siteText && p.siteText !== 'read' && state.status !== 'none' && <Alert severity="info" sx={{ mb: 2 }}>{T.siteTextNone}</Alert>}

              {p.variantsLoading && state.status !== 'none' ? (
                <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={22} aria-label="案を読み込んでいます" /></Stack>
              ) : state.status === 'none' || (!hasAny && p.variants.every((v) => v.html === null && !v.invalid && v.last === null)) ? (
                <Box role="status" sx={{ py: 2 }}>
                  <Typography variant="body2" sx={{ fontWeight: 650 }}>{T.noAi}</Typography>
                  <Typography variant="caption">{T.noAiTemplate}</Typography>
                </Box>
              ) : (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 2 }}>
                  {p.variants.map((v) => (
                    <Box key={v.id} data-testid={`studio-ai-variant-${v.id}`}>
                      <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mb: 0.5, flexWrap: 'wrap' }}>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>{STUDIO_AI_VARIANT_NAME[v.id]}</Typography>
                        <Typography variant="caption">{studioAiVariantMood(v.id)}</Typography>
                      </Stack>
                      {v.html !== null ? (
                        <Box sx={{ height: { xs: 320, md: 420 }, border: `1px solid ${tokens.color.border}`, borderRadius: 2, overflow: 'hidden' }}>
                          <LiveFrame html={v.html} kind="after" title={`${STUDIO_AI_VARIANT_NAME[v.id]}のAI案`} />
                        </Box>
                      ) : (
                        <Box sx={{ display: 'grid', placeItems: 'center', height: 120, border: `1px dashed ${tokens.color.border}`, borderRadius: 2, p: 1.5, textAlign: 'center' }}>
                          <Typography variant="caption">{v.invalid ? T.invalidVariant : v.last === 'queued' || v.last === 'generating' || v.last === 'checking' ? STUDIO_AI_VARIANT_LAST_LABEL[v.last] : T.variantNone}</Typography>
                        </Box>
                      )}
                      {v.html !== null && v.imageLabel && (
                        <Typography variant="caption" data-testid={`studio-ai-image-label-${v.id}`} sx={{ display: 'block', mt: 0.5 }}>{v.imageLabel}</Typography>
                      )}
                      {v.html !== null && studioAiImageNoteLines(v.imageNotes).length > 0 && (
                        <Box data-testid={`studio-ai-image-notes-${v.id}`} role="note" sx={{ mt: 0.5 }}>
                          {studioAiImageNoteLines(v.imageNotes).map((t) => (
                            <Typography key={t} variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>{t}</Typography>
                          ))}
                        </Box>
                      )}
                      {v.html !== null && v.check && (() => {
                        const n = studioAiCheckNote(v.check);
                        return (
                          <Box data-testid={`studio-ai-check-${v.id}`} data-tone={n.tone} role="note" sx={{ mt: 0.5 }}>
                            {n.summary.map((t) => (
                              <Typography key={t} variant="caption" sx={{ display: 'block', color: n.tone === 'warn' ? tokens.color.warningInk : 'text.secondary' }}>{t}</Typography>
                            ))}
                            {n.toggle && (
                              <Box component="details" data-testid={`studio-ai-check-items-${v.id}`} sx={{ mt: 0.5 }}>
                                <Box component="summary" sx={{ cursor: 'pointer', color: tokens.color.primary, fontWeight: 600, fontSize: 12, minHeight: 28, display: 'flex', alignItems: 'center', '&:focus-visible': { boxShadow: tokens.shadow.focus } }}>{n.toggle}</Box>
                                {n.items.map((t) => (
                                  <Typography key={t} variant="caption" sx={{ display: 'block', color: tokens.color.warningInk, mt: 0.25 }}>{t}</Typography>
                                ))}
                              </Box>
                            )}
                          </Box>
                        );
                      })()}
                      {v.last === 'failed' && (
                        <Typography variant="caption" role="status" sx={{ display: 'block', mt: 0.5, color: tokens.color.dangerLine }}>
                          {studioAiErrorText(v.errorCode)}{v.html !== null && v.hasPrev ? `（${T.prevNote}）` : ''}
                        </Typography>
                      )}
                    </Box>
                  ))}
                </Box>
              )}
              {p.pins}
            </>
          )}
        </>
      )}
      {p.canResetStyle && (
        <Box sx={{ mt: 2 }}>
          <Button variant="text" size="small" disabled={p.busy} onClick={p.onResetStyle}>{T.resetStyle}</Button>
        </Box>
      )}
      {p.canPurge && (
        <Box sx={{ mt: 2 }}>
          <Button variant="outlined" color="error" size="small" startIcon={<Trash2 size={16} />} disabled={p.busy} onClick={p.onPurge}>{T.purgeButton}</Button>
        </Box>
      )}
    </Surface>
  );
}
