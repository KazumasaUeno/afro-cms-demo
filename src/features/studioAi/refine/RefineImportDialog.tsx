import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, Typography } from '@mui/material';
import { useMemo, useRef, useState } from 'react';
import { tokens } from '@/theme/tokens';
import { LiveFrame } from '@/features/present/live/LiveFrame';
import { REFINE_LIMITS, parseExportMark } from '@/shared/ai/studioRefine';
import { normalizeRefineImport, unembedForImport, type RefineNormalizeOk } from '@/shared/ai/studioRefineHtml';
import { studioImageView, type FetchStudioImage } from '../studioImages';
import { useRefineImages } from './useRefineHtml';
import {
  REFINE_MARK_REJECT, REFINE_TEXT as T, refineCodeText, refineDroppedFile, refineFixedText, refineMarkCheck, refinePrecheck, refineReasonText, type RefineFailureView,
} from './refineUi';

/**
 * 取り込みのダイアログ（IMPL_PLAN_STUDIO_HTML_IO U9。REQ §7.1・§7.2 B-1〜B-6・§12-7）。
 * 流れ: ファイルを選ぶ → 事前の検査（B-1〜B-4・印 B-6）→ 画像を参照へ戻す（B-5）→ 共有の normalizeRefineImport → **通った物（ok の html）だけ**をプレビュー（SO-SEC-HIO-03）→ 確認 → 取り込む。
 * 画面の検査は使いやすさのため（安全の根拠にしない。サーバーが全部やり直す）。プレビューは LiveFrame kind="after"（sandbox="" ＋ CSP）だけ。
 * ファイルの中身を DOM へ挿入しない・Blob URL で表示しない。キーボードだけで操作できる（ファイル選択は標準の input）。結果は aria-live で読まれる
 */

export type RefineImportOutcome = { ok: true; k: number; unchanged: boolean } | ({ ok: false } & RefineFailureView);

export interface RefineImportDialogProps {
  label: string;
  pageKey: string;
  curSha: string;
  rootRevision: number | null;
  /** 今の手直しの HTML（比べて見せる。読めなければ null） */
  curHtml: string | null;
  fetchImage: FetchStudioImage | null;
  imageScope: string;
  /** 取り込める画像の sha（根の版の画像。画面の B-5 の照合用。最終の判定はサーバー） */
  loadKnownImages: () => Promise<string[]>;
  onSubmit: (a: { html: string; confirmReviewed: true }) => Promise<RefineImportOutcome>;
  onClose: (done: boolean) => void;
}

type Prepared =
  | { kind: 'ng'; lines: string[] }
  | { kind: 'ok'; norm: RefineNormalizeOk; sendHtml: string; needOverwrite: boolean };

const MAX_LINES = 6;

export function RefineImportDialog(p: RefineImportDialogProps) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [checking, setChecking] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string[] | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement | null>(null);

  const norm = prepared?.kind === 'ok' ? prepared.norm : null;
  // プレビューに使うのは正規化と検査を通った html だけ（norm.html）。ファイルの生の中身は使わない
  const htmls = useMemo(() => [norm?.html ?? null, p.curHtml], [norm, p.curHtml]);
  const images = useRefineImages(htmls, p.fetchImage, p.imageScope);
  const afterView = norm ? studioImageView(norm.html, images) : null;
  const curView = p.curHtml ? studioImageView(p.curHtml, images) : null;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const my = ++seq.current;
    setFileName(file.name);
    setPrepared(null);
    setConfirmed(false);
    setOverwrite(false);
    setFailure(null);
    setDone(null);
    setChecking(true);
    const finish = (r: Prepared) => { if (seq.current === my) { setPrepared(r); setChecking(false); } };
    try {
      if (file.size > REFINE_LIMITS.fileBytes) return finish({ kind: 'ng', lines: ['ファイルが大きすぎます（10MB まで）'] });
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pre = refinePrecheck(file.name, bytes);
      if (!pre.ok) return finish({ kind: 'ng', lines: [pre.message] });
      const mark = parseExportMark(pre.text);
      const mc = refineMarkCheck(mark, { rootRevision: p.rootRevision, pageKey: p.pageKey, curSha: p.curSha });
      if (mc === 'reject-page' || mc === 'reject-root') return finish({ kind: 'ng', lines: [REFINE_MARK_REJECT[mc]] });
      let known: string[] = [];
      try { known = await p.loadKnownImages(); } catch { known = []; }
      const un = await unembedForImport(pre.text, known);
      const n = await normalizeRefineImport(un.html);
      if (!n.ok) {
        const lines = n.reason === 'unsafe-html' && n.codes.length > 0 ? [...new Set(n.codes)].slice(0, MAX_LINES).map(refineCodeText) : [refineReasonText(n.reason) ?? T.importFailedFallback, ...[...new Set(n.codes)].slice(0, MAX_LINES).map(refineCodeText)];
        return finish({ kind: 'ng', lines });
      }
      return finish({ kind: 'ok', norm: n, sendHtml: un.html, needOverwrite: mc === 'confirm' && n.sha !== p.curSha });
    } catch {
      return finish({ kind: 'ng', lines: ['HTML として読めません'] });
    }
  };

  const go = async () => {
    if (!prepared || prepared.kind !== 'ok' || busy) return;
    setBusy(true);
    setFailure(null);
    const r = await p.onSubmit({ html: prepared.sendHtml, confirmReviewed: true }).catch((): RefineImportOutcome => ({ ok: false, reason: null, codes: [], network: true }));
    setBusy(false);
    if (r.ok) {
      setDone(r.unchanged ? T.importDoneSame : T.importDone(r.k));
      return;
    }
    const head = r.network ? T.importNetwork : refineReasonText(r.reason);
    const codes = [...new Set(r.codes)].slice(0, MAX_LINES).map(refineCodeText);
    setFailure(r.network ? [T.importNetwork] : r.reason === 'unsafe-html' && codes.length > 0 ? codes : [head ?? T.importFailedFallback, ...codes]);
  };

  const same = norm?.sha === p.curSha;
  const canGo = !!norm && confirmed && (!prepared || prepared.kind !== 'ok' || !prepared.needOverwrite || overwrite) && !busy && !done;

  return (
    <Dialog open onClose={() => !busy && p.onClose(!!done)} maxWidth="lg" fullWidth aria-labelledby="refine-import-title">
      <DialogContent sx={{ pt: 3 }}>
        <Typography id="refine-import-title" variant="h3" sx={{ mb: 1 }}>{T.importTitle(p.label)}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{T.importPickHint}</Typography>
        {/* ドラッグ＆ドロップ（ファイル選択と同じ pick を通す＝検査は同じ。処理中・取り込み後は受け付けない） */}
        <Box
          data-testid="refine-import-drop"
          onDragOver={(e) => { if (busy || done) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (busy || done) return;
            const r = refineDroppedFile(e.dataTransfer.files);
            if (r.ok) void pick(r.file);
            else { ++seq.current; setChecking(false); setFileName(null); setConfirmed(false); setPrepared({ kind: 'ng', lines: [r.message] }); }
          }}
          sx={{ mb: 1.5, p: 1.5, border: `1px dashed ${dragging ? tokens.color.primary : tokens.color.border}`, borderRadius: 2, bgcolor: dragging ? tokens.color.primarySoft : 'transparent' }}
        >
          <input
            ref={input} type="file" accept=".html,.htm,text/html" hidden data-testid="refine-import-file" aria-label={T.importPick}
            onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }}
          />
          <Button variant="outlined" disabled={busy || !!done} onClick={() => input.current?.click()}>{T.importPick}</Button>
          {fileName && <Typography component="span" variant="body2" sx={{ ml: 1.5, overflowWrap: 'anywhere' }}>{fileName}</Typography>}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{T.importDrop}</Typography>
        </Box>

        <Box role="status" aria-live="polite" data-testid="refine-import-status">
          {checking && <Typography variant="body2">{T.importChecking}</Typography>}
          {prepared?.kind === 'ng' && (
            <Alert severity="error" sx={{ mb: 1.5 }} data-testid="refine-import-ng">
              {prepared.lines.map((l) => <Box key={l}>{l}</Box>)}
            </Alert>
          )}
          {failure && <Alert severity="error" sx={{ mb: 1.5 }} data-testid="refine-import-failed">{failure.map((l) => <Box key={l}>{l}</Box>)}</Alert>}
          {done && <Alert severity="success" sx={{ mb: 1.5 }} data-testid="refine-import-done">{done}</Alert>}
        </Box>

        {norm && afterView && !done && (
          <Box data-testid="refine-import-preview">
            <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>{T.importPreviewTitle}</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: curView ? 'repeat(2, minmax(0, 1fr))' : '1fr' }, gap: 2, mb: 1.5 }}>
              {curView && (
                <Box>
                  <Typography variant="caption" sx={{ fontWeight: 700 }}>{T.importBefore}</Typography>
                  <Box sx={{ height: 360, border: `1px solid ${tokens.color.border}`, borderRadius: 2, overflow: 'hidden' }}>
                    <LiveFrame html={curView.html} kind="after" title={T.importBefore} />
                  </Box>
                </Box>
              )}
              <Box>
                <Typography variant="caption" sx={{ fontWeight: 700 }}>{T.importAfter}</Typography>
                <Box sx={{ height: 360, border: `1px solid ${tokens.color.border}`, borderRadius: 2, overflow: 'hidden' }}>
                  <LiveFrame html={afterView.html} kind="after" title={T.importAfter} />
                </Box>
              </Box>
            </Box>
            {norm.fixed.length > 0 && (
              <Box sx={{ mb: 1 }} data-testid="refine-import-fixed">
                <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>{T.importFixed}</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{norm.fixed.map((f) => <Typography key={f} component="li" variant="caption">{refineFixedText(f)}</Typography>)}</Box>
              </Box>
            )}
            {norm.contacts > 0 && <Alert severity="info" sx={{ mb: 1 }} data-testid="refine-import-contacts">{T.importContacts(norm.contacts)}</Alert>}
            <Typography variant="body2" sx={{ mb: 1 }} data-testid="refine-import-noai">{T.importNoAi}</Typography>
            {same && <Alert severity="info" sx={{ mb: 1 }}>{T.importSame}</Alert>}
            {prepared?.kind === 'ok' && prepared.needOverwrite && (
              <FormControlLabel control={<Checkbox checked={overwrite} disabled={busy} onChange={(e) => setOverwrite(e.target.checked)} />} label={T.importMarkOld} sx={{ display: 'flex' }} />
            )}
            <FormControlLabel control={<Checkbox checked={confirmed} disabled={busy} onChange={(e) => setConfirmed(e.target.checked)} />} label={T.importConfirm} sx={{ display: 'flex' }} />
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button variant="outlined" disabled={busy} onClick={() => p.onClose(!!done)}>{done ? T.close : T.cancel}</Button>
        {!done && <Button variant="contained" disabled={!canGo} onClick={() => { void go(); }}>{busy ? T.importBusy : T.importGo}</Button>}
      </DialogActions>
    </Dialog>
  );
}
