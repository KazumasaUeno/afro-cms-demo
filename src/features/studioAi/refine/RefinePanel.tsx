import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { PencilRuler } from 'lucide-react';
import { useMemo } from 'react';
import { Surface, StatusPill } from '@/components/ui';
import { tokens } from '@/theme/tokens';
import type { RefineHtmlReader, RefineRevView, RefineStatusView } from '@/live/designRefineRead';
import type { FetchStudioImage } from '../studioImages';
import { RefinePageView } from './RefinePageView';
import { RefineRequestArea, type RefineRequestAreaProps } from './RefineRequestArea';
import { REFINE_TEXT as T, refineButtons, refinePageRows, type RefineViewer } from './refineUi';

/**
 * 採用デザインの手直しの区画（IMPL_PLAN_STUDIO_HTML_IO U9。REQ §12）。承認済みの表示の中（StudioApprovalArea の after）に置く。
 * ページ一覧（押せない理由は文字で出す）→ 選んだページの手直し（RefinePageView）→ 再承認の依頼（RefineRequestArea）。
 * 見た目だけ（Firestore・callable に触れない。呼び出し側 LiveRefineSection が配線する）。協力会社（viewer = 'view'）には書き出し・取り込み・依頼を 1 つも出さない
 */

export interface RefinePanelProps {
  viewer: RefineViewer;
  admin: boolean;
  status: RefineStatusView;
  pageLabelOf: (pageKey: string) => string;
  selectedKey: string | null;
  onSelect: (pageKey: string) => void;
  reader: RefineHtmlReader | null;
  fetchImage: FetchStudioImage | null;
  imageScope: string;
  busy: boolean;
  revs: readonly RefineRevView[];
  revsBad: number;
  revsLoading: boolean;
  revsError: boolean;
  pending: RefineRequestAreaProps['pending'];
  request: Omit<RefineRequestAreaProps, 'buttons' | 'usable' | 'reason' | 'pending' | 'busy' | 'revisionsLeft'>;
  onExport: (pageKey: string, k: number, sha: string) => void;
  onImport: (pageKey: string) => void;
  onRevert: (pageKey: string, toRev: number, sha: string) => Promise<void>;
  /** 結果の通知（aria-live の 1 行。書き出し・戻す・依頼の結果） */
  notice: string | null;
}

export function RefinePanel(p: RefinePanelProps) {
  const pending = p.pending !== null;
  const buttons = refineButtons({ viewer: p.viewer, admin: p.admin, pending });
  const rows = useMemo(() => refinePageRows(p.status.pages, p.pageLabelOf), [p.status.pages, p.pageLabelOf]);
  const page = p.status.pages.find((x) => x.pageKey === p.selectedKey) ?? null;
  const selected = page ? rows.find((r) => r.pageKey === page.pageKey) : undefined;

  return (
    <Surface sx={{ mt: 3 }} data-testid="refine-panel" id="studio-refine">
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5, flexWrap: 'wrap', rowGap: 1 }}>
        <PencilRuler size={18} aria-hidden />
        <Typography variant="h4" component="h3">{T.title}</Typography>
        {pending && <StatusPill tone="info">{T.pendingTitle}</StatusPill>}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{T.lead}</Typography>
      {p.viewer === 'view' && <Alert severity="info" sx={{ mb: 1.5 }} data-testid="refine-view-only">{T.viewOnly}</Alert>}
      <Box role="status" aria-live="polite" data-testid="refine-notice" sx={{ minHeight: p.notice ? undefined : 0 }}>
        {p.notice && <Alert severity="success" sx={{ mb: 1.5 }}>{p.notice}</Alert>}
      </Box>

      {rows.length === 0 ? (
        <Typography variant="body2" role="status">{T.noPages}</Typography>
      ) : (
        <>
          <Typography variant="caption" component="div" id="refine-pages-label" sx={{ fontWeight: 700, mb: 0.5 }}>{T.pagesLabel}</Typography>
          <Box component="ul" aria-labelledby="refine-pages-label" sx={{ m: 0, p: 0, mb: 2, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            {rows.map((r) => (
              <Box component="li" key={r.pageKey}>
                <Button
                  size="small" variant={r.pageKey === p.selectedKey ? 'contained' : 'outlined'} aria-pressed={r.pageKey === p.selectedKey} data-testid={`refine-page-${r.pageKey}`}
                  onClick={() => p.onSelect(r.pageKey)} sx={{ textTransform: 'none', borderRadius: 2, borderColor: tokens.color.border }}
                >
                  {r.label}
                  <Typography component="span" variant="caption" sx={{ ml: 1, opacity: 0.85 }}>{r.text}</Typography>
                </Button>
              </Box>
            ))}
          </Box>
          {page && selected && (
            <RefinePageView
              key={page.pageKey}
              label={selected.label} page={page} reader={p.reader} fetchImage={p.fetchImage} imageScope={`${p.imageScope}:${page.pageKey}`}
              buttons={buttons} usable={p.status.usable} reason={p.status.reason} busy={p.busy}
              revs={p.revs} revsBad={p.revsBad} revsLoading={p.revsLoading} revsError={p.revsError}
              onExport={(k, sha) => p.onExport(page.pageKey, k, sha)} onImport={() => p.onImport(page.pageKey)} onRevert={(to, sha) => p.onRevert(page.pageKey, to, sha)}
            />
          )}
        </>
      )}
      {(buttons.request || pending) && (
        <RefineRequestArea
          {...p.request} buttons={buttons} usable={p.status.usable} reason={p.status.reason} pending={p.pending} busy={p.busy} revisionsLeft={p.status.revisionsLeft}
        />
      )}
    </Surface>
  );
}
