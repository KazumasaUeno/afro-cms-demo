import { Alert, Box, Button, CircularProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { RotateCcw, Undo2, UserCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { StatusPill, Surface } from '@/components/ui';
import { tokens } from '@/theme/tokens';
import { LiveFrame } from '@/features/present/live/LiveFrame';
import { RequestApprovalAction } from '@/features/portal/RequestApprovalButtonView';
import { MEMO_VARIANTS, type DesignMemoNotes } from '@/features/design/designMemo';
import { PinsSection, type PinsSectionProps } from './pins/PinsSection';
import { studioImageView, type LoadedStudioImage } from './studioImages';
import type { AiManifestView, AiVersionPageRead } from '@/features/design/aiVersionRead';
import { STUDIO_AI_VARIANT_NAME, STUDIO_APPROVAL_TEXT as T } from './studioAiUi';

/**
 * デザインスタジオの承認の区画（IMPL_PLAN_STUDIO_AI_ONLY U8。REQ-SO §6.1・§6.3・§6.4）。見た目だけ（Firestore・callable に触れない）。
 * AI の状態取得が失敗・off でも出す（出さないのは生成ボタンだけ）。依頼中・承認済みは依頼した版の中身を、AI 版は LiveFrame kind="after"
 * （sandbox="" ＋ CSP meta）だけで描く（アプリの DOM には入れない）。旧版は読むだけ（旧版の描画は呼び出し側が渡す）
 */
export interface StudioApprovalAreaProps {
  /** 要約の状態（null＝まだ依頼していない） */
  status: 'draft' | 'requested' | 'approved' | null;
  /** 承認済みの本人／代理・案・日時の 1 行（あれば） */
  approvedText?: string;
  sitemapNote?: string | null;
  /** 依頼した版の中身（AI 版・旧版・読み込み中・失敗・不明のどれかを呼び出し側が組む） */
  version?: ReactNode;
  /** 依頼後に作り直したページがある */
  differs: boolean;
  request: { show: boolean; blocks: string[]; busy: boolean; onClick: () => void };
  actions: { withdraw: (() => void) | null; proxy: (() => void) | null; reopen: (() => void) | null; busy: boolean };
  /** 未解決のピンの件数（社内だけ。null / 未指定なら出さない。U10） */
  unresolvedPins?: number | null;
  /** 承認済みの AI 版の下に置く区画（採用デザインの手直し。U10。出さないときは未指定） */
  after?: ReactNode;
}

export function StudioApprovalArea(p: StudioApprovalAreaProps) {
  return (
    <Surface sx={{ mt: 3 }} data-testid="studio-approval-area" id="studio-approval">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1 }}>
        <Box>
          <Typography variant="h4" component="h2">{T.title}</Typography>
          <Typography variant="body2" color="text.secondary">{T.lead}</Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {p.request.show && <RequestApprovalAction busy={p.request.busy} blockedReason={p.request.blocks[0]} onClick={p.request.onClick} />}
          {p.actions.withdraw && <Button variant="outlined" startIcon={<Undo2 size={16} />} disabled={p.actions.busy} onClick={p.actions.withdraw}>依頼を取り下げる</Button>}
          {p.actions.proxy && <Button variant="outlined" startIcon={<UserCheck size={16} />} disabled={p.actions.busy} onClick={p.actions.proxy}>代理で承認</Button>}
          {p.actions.reopen && <Button variant="outlined" startIcon={<RotateCcw size={16} />} disabled={p.actions.busy} onClick={p.actions.reopen}>下書きに戻す</Button>}
        </Stack>
      </Stack>
      <Box sx={{ mb: 1.5 }}>
        <StatusPill tone={p.status === 'approved' ? 'success' : p.status === 'requested' ? 'info' : 'neutral'}>
          {p.status === 'approved' ? '承認済み' : p.status === 'requested' ? T.requested : T.none}
        </StatusPill>
      </Box>
      {p.approvedText && <Typography variant="body2" role="status" sx={{ mb: 1.5 }}>{p.approvedText}</Typography>}
      {p.sitemapNote && <Alert severity="warning" sx={{ mb: 1.5 }}>{p.sitemapNote}</Alert>}
      {p.request.show && p.request.blocks.length > 0 && (
        <Box role="note" data-testid="studio-request-blocks" sx={{ mb: 1.5 }}>
          <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>いまは依頼できません。次を確かめてください</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {p.request.blocks.map((b) => <Typography key={b} component="li" variant="caption">{b}</Typography>)}
          </Box>
        </Box>
      )}
      {typeof p.unresolvedPins === 'number' && <Typography variant="body2" role="status" data-testid="studio-pins-unresolved" sx={{ mb: 1.5 }}>未解決のピン {p.unresolvedPins} 件</Typography>}
      {p.differs && <Alert severity="info" sx={{ mb: 1.5 }} data-testid="studio-version-differs">{T.differs}</Alert>}
      {p.version}
      {p.after}
    </Surface>
  );
}

/** AI 版の中身（依頼した版のページ × 3 案）。LiveFrame kind="after" だけで描く。読めない案は「表示できません」 */
export function StudioAiVersionView(p: {
  view: AiManifestView; pageKey: string; onPage: (k: string) => void; read: { loading: true; read: null } | { loading: false; read: AiVersionPageRead };
  /** 版の画像（検査済み。U7）。無ければ画像の枠はプレースホルダー */
  images?: ReadonlyMap<string, LoadedStudioImage>;
  /** ピン（U10）。渡さなければ出さない */
  pins?: Omit<PinsSectionProps, 'ctx' | 'pageKey' | 'variants'>;
}) {
  return (
    <Box data-testid="studio-ai-version">
      <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>{T.versionTitle(p.view.revision)}</Typography>
      <ToggleButtonGroup
        exclusive size="small" value={p.pageKey} aria-label="依頼した版のページ" onChange={(_, v: string | null) => v && p.onPage(v)}
        sx={{ flexWrap: 'wrap', gap: 0.5, mb: 2, '& .MuiToggleButton-root': { borderRadius: 2, border: `1px solid ${tokens.color.border}`, textTransform: 'none' } }}
      >
        {p.view.pages.map((pg) => <ToggleButton key={pg.pageKey} value={pg.pageKey}>{pg.label}</ToggleButton>)}
      </ToggleButtonGroup>
      {p.read.loading || !p.read.read ? (
        <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={22} aria-label={T.versionLoading} /></Stack>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 2 }}>
          {p.view.offered.map((id) => {
            const v = p.read.read?.variants[id];
            const iv = v?.ok ? studioImageView(v.html, p.images) : null;
            return (
              <Box key={id} data-testid={`studio-version-variant-${id}`}>
                <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>{STUDIO_AI_VARIANT_NAME[id]}</Typography>
                {v?.ok ? (
                  <Box sx={{ height: { xs: 320, md: 420 }, border: `1px solid ${tokens.color.border}`, borderRadius: 2, overflow: 'hidden' }}>
                    <LiveFrame html={iv?.html ?? v.html} kind="after" title={`${STUDIO_AI_VARIANT_NAME[id]}の案`} />
                  </Box>
                ) : (
                  <Box sx={{ display: 'grid', placeItems: 'center', height: 120, border: `1px dashed ${tokens.color.border}`, borderRadius: 2, p: 1.5 }}>
                    <Typography variant="caption" role="status">{T.variantUnreadable}</Typography>
                  </Box>
                )}
                {iv?.label && <Typography variant="caption" data-testid={`studio-version-image-label-${id}`} sx={{ display: 'block', mt: 0.5 }}>{iv.label}</Typography>}
              </Box>
            );
          })}
        </Box>
      )}
      {p.pins && !p.read.loading && p.read.read && (
        <PinsSection
          {...p.pins} ctx={`r${p.view.revision}`} pageKey={p.pageKey} testId="studio-version-pins"
          variants={p.view.offered.map((id) => {
            const v = p.read.read?.variants[id];
            return { id, name: STUDIO_AI_VARIANT_NAME[id], html: v?.ok ? studioImageView(v.html, p.images).html : null, curSha: v?.ok ? v.sha : null };
          })}
        />
      )}
    </Box>
  );
}

/** 以前のメモ（読むだけ・折りたたみ。U10・AC-P-01）。メモは書けなくなった（ピンに置き換え）が、書かれた内容は消さずに読める。本文は文字としてだけ出す */
export function PastMemosView(p: { notes: DesignMemoNotes | null | undefined; loading?: boolean; unavailable?: boolean }) {
  const items = MEMO_VARIANTS.map((id) => ({ id, text: p.notes?.[id] ?? '' })).filter((x) => x.text.trim().length > 0);
  return (
    <Surface sx={{ mt: 3 }} data-testid="studio-past-memos">
      <Box component="details">
        <Box component="summary" sx={{ cursor: 'pointer', fontWeight: 700, minHeight: 32, display: 'flex', alignItems: 'center' }}>以前のメモ（読むだけ）</Box>
        {p.loading ? <Typography variant="body2" role="status" sx={{ mt: 1 }}>読み込んでいます…</Typography>
          : p.unavailable ? <Typography variant="body2" role="status" sx={{ mt: 1 }}>以前のメモを読み込めませんでした。</Typography>
          : items.length === 0 ? <Typography variant="body2" sx={{ mt: 1 }}>以前のメモはありません。</Typography>
          : items.map((x) => (
            <Box key={x.id} sx={{ mt: 1.5 }}>
              <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>{STUDIO_AI_VARIANT_NAME[x.id]}</Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{x.text}</Typography>
            </Box>
          ))}
        <Typography variant="caption" sx={{ display: 'block', mt: 1.5 }}>メモは新しく書けなくなりました。修正の依頼は、案の上に「ピンを見る / 置く」で置いてください。</Typography>
      </Box>
    </Surface>
  );
}
