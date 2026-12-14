import { Alert, Box, Button, Dialog, DialogActions, DialogContent, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { Download, History, RotateCcw, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { tokens } from '@/theme/tokens';
import { LiveFrame } from '@/features/present/live/LiveFrame';
import type { RefineReason } from '@/shared/ai/studioRefine';
import type { RefineHtmlRead, RefineHtmlReader, RefineRevView } from '@/live/designRefineRead';
import { studioImageView, type FetchStudioImage } from '../studioImages';
import { useRefineHtml, useRefineImages, type RefineHtmlState } from './useRefineHtml';
import { REFINE_TEXT as T, refineAtText, refineReasonText, refineRevLabel, type RefineButtons } from './refineUi';

/**
 * 1 ページの手直し（IMPL_PLAN_STUDIO_HTML_IO U9。REQ §12-3）。今の手直しを LiveFrame kind="after"（sandbox="" ＋ CSP。アプリの DOM には入れない）だけで描く。
 * HTML は読み口（sha の再計算＋保存の関所）を通った物だけ。読めない・落ちた物は「表示できません」（html を持たない）。
 * 見た目だけ（Firestore・callable に触れない）。協力会社（buttons が全部 false）には書き出し・取り込み・戻すを出さない
 */

const DEVICES = [
  { id: 'pc', label: 'パソコン', width: undefined },
  { id: 'tablet', label: 'タブレット', width: 768 },
  { id: 'sp', label: 'スマホ', width: 390 },
] as const;
type DeviceId = (typeof DEVICES)[number]['id'];

export interface RefinePageViewProps {
  label: string;
  page: { pageKey: string; cur: number; curSha: string; rootSha: string; prevSha: string };
  reader: RefineHtmlReader | null;
  fetchImage: FetchStudioImage | null;
  imageScope: string;
  buttons: RefineButtons;
  usable: boolean;
  reason: RefineReason | null;
  busy: boolean;
  revs: readonly RefineRevView[];
  revsBad: number;
  revsLoading: boolean;
  revsError: boolean;
  onExport: (k: number, sha: string) => void;
  onImport: () => void;
  onRevert: (toRev: number, sha: string) => Promise<void>;
}

function readNote(s: RefineHtmlState): string | null {
  if (s.state === 'loading') return T.loading;
  if (s.state !== 'done' || s.read.ok) return null;
  return s.read.reason === 'missing' ? T.readMissing : s.read.reason === 'fetch-failed' ? T.readFetchFailed : T.readFailed;
}

const okHtml = (s: RefineHtmlState): string | null => (s.state === 'done' && s.read.ok ? (s.read as Extract<RefineHtmlRead, { ok: true }>).html : null);

function Frame({ title, state, images, width, label }: { title: string; state: RefineHtmlState; images: ReturnType<typeof useRefineImages>; width?: number; label?: string }) {
  const html = okHtml(state);
  const view = html ? studioImageView(html, images) : null;
  const note = readNote(state);
  return (
    <Box data-testid="refine-frame">
      <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>{title}</Typography>
      {view ? (
        <Box sx={{ height: { xs: 360, md: 480 }, border: `1px solid ${tokens.color.border}`, borderRadius: 2, overflow: 'hidden' }}>
          <LiveFrame key={width ?? 'pc'} html={view.html} kind="after" title={title} fixedWidth={width} />
        </Box>
      ) : (
        <Box sx={{ display: 'grid', placeItems: 'center', height: 140, border: `1px dashed ${tokens.color.border}`, borderRadius: 2, p: 1.5 }}>
          <Typography variant="caption" role="status">{note ?? T.loading}</Typography>
        </Box>
      )}
      {view?.label && <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>{view.label}</Typography>}
      {label && <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>{label}</Typography>}
    </Box>
  );
}

export function RefinePageView(p: RefinePageViewProps) {
  const [device, setDevice] = useState<DeviceId>('pc');
  const [compare, setCompare] = useState(false);
  const [revert, setRevert] = useState<{ k: number; sha: string } | null>(null);
  const [revertBusy, setRevertBusy] = useState(false);
  const width = DEVICES.find((d) => d.id === device)?.width;
  const cur = useRefineHtml(p.reader, p.page.curSha);
  const approved = useRefineHtml(p.reader, compare ? p.page.prevSha : null); // 比べる相手は今の承認版（最新の承認）
  const htmls = useMemo(() => [okHtml(cur), okHtml(approved)], [cur, approved]);
  const images = useRefineImages(htmls, p.fetchImage, p.imageScope);
  const changed = p.page.curSha !== p.page.prevSha;
  const blockText = !p.usable ? refineReasonText(p.reason) : null;
  const canAct = p.usable && !p.busy;
  const rows = useMemo(() => [{ k: 0, sha: p.page.rootSha, label: T.historyBase, at: '' }, ...p.revs.map((r) => ({ k: r.k, sha: r.htmlSha, label: refineRevLabel(r), at: refineAtText(r.at) }))], [p.revs, p.page.rootSha]);
  const lastK = p.page.cur;

  return (
    <Box data-testid="refine-page-view">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
        <ToggleButtonGroup
          exclusive size="small" value={device} aria-label={T.deviceLabel} onChange={(_, v: DeviceId | null) => v && setDevice(v)}
          sx={{ '& .MuiToggleButton-root': { borderRadius: 2, border: `1px solid ${tokens.color.border}`, textTransform: 'none' } }}
        >
          {DEVICES.map((d) => <ToggleButton key={d.id} value={d.id}>{d.label}</ToggleButton>)}
        </ToggleButtonGroup>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {changed && <Button variant="outlined" size="small" aria-pressed={compare} onClick={() => setCompare((v) => !v)}>{compare ? T.compareOff : T.compare}</Button>}
          {p.buttons.export && <Button variant="outlined" size="small" startIcon={<Download size={16} />} disabled={p.busy || !okHtml(cur)} onClick={() => p.onExport(p.page.cur, p.page.curSha)}>{T.exportBtn}</Button>}
          {p.buttons.import && <Button variant="contained" size="small" startIcon={<Upload size={16} />} disabled={!canAct} onClick={p.onImport}>{T.importBtn}</Button>}
        </Stack>
      </Stack>
      {p.buttons.export && <Typography variant="caption" role="note" sx={{ display: 'block', mb: 0.5 }}>{T.secretNote}</Typography>}
      {p.buttons.import && <Typography variant="caption" role="note" sx={{ display: 'block', mb: 1 }}>{T.tailwindNote}</Typography>}
      {blockText && p.buttons.import && <Typography variant="caption" role="status" data-testid="refine-block-reason" sx={{ display: 'block', mb: 1, fontWeight: 700 }}>{blockText}</Typography>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: compare ? 'repeat(2, minmax(0, 1fr))' : '1fr' }, gap: 2 }}>
        {compare && <Frame title={T.approvedVersion} state={approved} images={images} width={width} />}
        <Frame title={`${T.current}（${p.page.cur === 0 ? T.unchanged : T.changed(p.page.cur)}）`} state={cur} images={images} width={width} />
      </Box>

      <Box component="section" aria-label={T.historyTitle} sx={{ mt: 2.5 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.5 }}>
          <History size={16} aria-hidden />
          <Typography variant="body2" sx={{ fontWeight: 700 }} component="h4">{T.historyTitle}</Typography>
        </Stack>
        {p.revsError && <Alert severity="warning" sx={{ mb: 1 }}>{T.historyFailed}</Alert>}
        {p.revsBad > 0 && <Typography variant="caption" role="status" sx={{ display: 'block', mb: 0.5 }}>{T.historyBad(p.revsBad)}</Typography>}
        {p.revsLoading && <Typography variant="caption" role="status">{T.loading}</Typography>}
        {!p.revsLoading && p.revs.length === 0 && !p.revsError && <Typography variant="caption" sx={{ display: 'block', mb: 0.5 }}>{T.historyEmpty}</Typography>}
        <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
          {[...rows].reverse().map((r) => {
            const isNow = r.sha === p.page.curSha && (r.k === lastK || (lastK === 0 && r.k === 0));
            return (
              <Box component="li" key={r.k} data-testid={`refine-rev-${r.k}`} sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, py: 0.75, borderTop: `1px solid ${tokens.color.border}` }}>
                <Typography variant="body2" sx={{ flex: '1 1 200px', overflowWrap: 'anywhere' }}>
                  {r.label}{isNow ? `（${T.nowTag}）` : ''}{r.at ? <Typography component="span" variant="caption" sx={{ ml: 1 }}>{r.at}</Typography> : null}
                </Typography>
                {p.buttons.export && <Button size="small" variant="text" startIcon={<Download size={14} />} disabled={p.busy} onClick={() => p.onExport(r.k, r.sha)}>{T.exportBtn}</Button>}
                {p.buttons.revert && !isNow && r.sha !== p.page.curSha && (
                  <Button size="small" variant="outlined" startIcon={<RotateCcw size={14} />} disabled={!canAct} onClick={() => setRevert({ k: r.k, sha: r.sha })}>{T.revertBtn}</Button>
                )}
              </Box>
            );
          })}
        </Box>
      </Box>

      {revert && (
        <Dialog open onClose={() => !revertBusy && setRevert(null)} maxWidth="xs" fullWidth aria-labelledby="refine-revert-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="refine-revert-title" variant="h3" sx={{ mb: 1 }}>{T.revertTitle}</Typography>
            <Typography variant="body2" color="text.secondary">{T.revertBody}</Typography>
            <Typography variant="body2" sx={{ mt: 1.5, fontWeight: 700 }}>{revert.k === 0 ? T.historyBase : T.changed(revert.k)}</Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" disabled={revertBusy} onClick={() => setRevert(null)}>{T.cancel}</Button>
            <Button
              variant="contained" disabled={revertBusy}
              onClick={() => { setRevertBusy(true); void p.onRevert(revert.k, revert.sha).finally(() => { setRevertBusy(false); setRevert(null); }); }}
            >{T.revertGo}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}
