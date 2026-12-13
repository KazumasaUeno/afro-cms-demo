import { Alert, Box, Button, CircularProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { RotateCcw, Undo2, UserCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { StatusPill, Surface } from '@/components/ui';
import { tokens } from '@/theme/tokens';
import { LiveFrame } from '@/features/present/live/LiveFrame';
import { RequestApprovalAction } from '@/features/portal/RequestApprovalButtonView';
import { DesignMemoPanel, type DesignMemoBinding } from '@/features/design/DesignMemoPanel';
import { MEMO_VARIANTS } from '@/features/design/designMemo';
import type { AiManifestView, AiVersionPageRead } from '@/features/design/aiVersionRead';
import type { DesignId } from '@/types';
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
      {p.differs && <Alert severity="info" sx={{ mb: 1.5 }} data-testid="studio-version-differs">{T.differs}</Alert>}
      {p.version}
    </Surface>
  );
}

/** AI 版の中身（依頼した版のページ × 3 案）。LiveFrame kind="after" だけで描く。読めない案は「表示できません」 */
export function StudioAiVersionView(p: {
  view: AiManifestView; pageKey: string; onPage: (k: string) => void; read: { loading: true; read: null } | { loading: false; read: AiVersionPageRead };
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
            return (
              <Box key={id} data-testid={`studio-version-variant-${id}`}>
                <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>{STUDIO_AI_VARIANT_NAME[id]}</Typography>
                {v?.ok ? (
                  <Box sx={{ height: { xs: 320, md: 420 }, border: `1px solid ${tokens.color.border}`, borderRadius: 2, overflow: 'hidden' }}>
                    <LiveFrame html={v.html} kind="after" title={`${STUDIO_AI_VARIANT_NAME[id]}の案`} />
                  </Box>
                ) : (
                  <Box sx={{ display: 'grid', placeItems: 'center', height: 120, border: `1px dashed ${tokens.color.border}`, borderRadius: 2, p: 1.5 }}>
                    <Typography variant="caption" role="status">{T.variantUnreadable}</Typography>
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}

/** メモ欄（案 id ごと・案件ごと。今の鍵のまま。AI の状態に関係なく常に出す） */
export function StudioMemoSection(p: { memo: DesignMemoBinding; variant: DesignId; onVariant: (v: DesignId) => void }) {
  return (
    <Surface sx={{ mt: 3 }} data-testid="studio-memo-section">
      <Typography variant="h4" component="h2" sx={{ mb: 1 }}>案のメモ</Typography>
      <ToggleButtonGroup exclusive size="small" value={p.variant} aria-label="メモを書く案" onChange={(_, v: DesignId | null) => v && p.onVariant(v)} sx={{ mb: 1.5 }}>
        {MEMO_VARIANTS.map((id) => <ToggleButton key={id} value={id} sx={{ textTransform: 'none' }}>{STUDIO_AI_VARIANT_NAME[id]}</ToggleButton>)}
      </ToggleButtonGroup>
      <DesignMemoPanel variant={p.variant} variantName={STUDIO_AI_VARIANT_NAME[p.variant]} memo={p.memo} />
    </Surface>
  );
}
