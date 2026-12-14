import { Alert, Box, CircularProgress, Stack, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PinDeviceId, PinVariant } from '@/shared/ai/designPins';
import { PinComposer, PinCoordForm, PinList, PinReadOnlyNotice } from './PinList';
import { PinStage } from './PinStage';
import { PIN_NO_SHA_TEXT, buildPinOpInput, newPinRequestId, pinErrorText, pinRowOps, splitPins, type PinAccess, type PinView } from './pinGeometry';
import { pinFailureReason, type DesignPinsPort } from './pinPort';

/**
 * ピンの舞台・一覧・入力をまとめる部品（U9。U10 が port と access を渡して配線する）。状態: 読み込み中 / 空 / 失敗 / 読むだけ（協力会社・版が閉じている等）。
 * 作成の requestId は下書きごとに 1 つ（再送は同じ値＝冪等）。work では expectHtmlSha に今の sha を渡す（案が変わっていたら html-changed）
 */
export interface PinWorkspaceProps {
  port: DesignPinsPort;
  projectId: string;
  ctx: string;
  pageKey: string;
  variant: PinVariant;
  /** 差し込み済みの HTML と、その sha（work は ページ文書の curSha、版は目録の sha）。HTML が無いときは null */
  html: string | null;
  curSha: string | null;
  access: PinAccess;
  device: PinDeviceId;
  onDeviceChange: (d: PinDeviceId) => void;
  title: string;
  /** 前の版のピンを出すか（社内だけ） */
  showPrevious?: boolean;
  /** 変更の後（件数の再計算などに） */
  onChanged?: () => void;
}

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; pins: PinView[]; previous: PinView[] };

export function PinWorkspace(p: PinWorkspaceProps) {
  const { port, ctx, pageKey, variant, device, access } = p;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scrollToId, setScrollToId] = useState<string | null>(null);
  /** 下書きは置いた時点の sha（work の expectHtmlSha）を持つ。表示中の案が変わったら捨てる */
  const [draft, setDraft] = useState<{ x: number; y: number; sha: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef<string>('');
  const seqRef = useRef(0);

  const reload = useCallback(async () => {
    const my = ++seqRef.current;
    setLoad((l) => (l.state === 'ready' ? l : { state: 'loading' }));
    try {
      const [pins, previous] = await Promise.all([
        port.list({ ctx, pageKey, variant, device }),
        p.showPrevious ? port.listPrevious({ pageKey, variant, device }).catch(() => []) : Promise.resolve([] as PinView[]),
      ]);
      if (my === seqRef.current) setLoad({ state: 'ready', pins, previous });
    } catch {
      if (my === seqRef.current) setLoad({ state: 'error' });
    }
  }, [port, ctx, pageKey, variant, device, p.showPrevious]);
  useEffect(() => { setDraft(null); setError(null); setNotice(null); void reload(); }, [reload]);
  // 下書きの途中で表示中の案の sha が変わったら（作り直された等）、古い案に置いた下書きを捨てて知らせる
  useEffect(() => {
    if (draft && ctx === 'work' && draft.sha !== p.curSha) {
      setDraft(null);
      setNotice('案が作り直されたため、書きかけのピンを破棄しました。もう一度置いてください');
    }
  }, [p.curSha, ctx, draft]);

  /** 作業中の案で sha が分からない（古い案）ときは置けない。版では sha を送らない */
  const noSha = ctx === 'work' && !p.curSha;
  const canPlace = access.canCreate && !noSha;
  const startDraft = (pos: { x: number; y: number }) => { if (!canPlace) return; reqId.current = newPinRequestId(); setError(null); setNotice(null); setDraft({ ...pos, sha: ctx === 'work' ? p.curSha : null }); };

  const run = async (fn: () => Promise<void>, id?: string) => {
    setError(null); setBusy(true); setBusyId(id ?? null);
    try { await fn(); await reload(); p.onChanged?.(); return true; } catch (e) { setError(pinErrorText(pinFailureReason(e))); return false; } finally { setBusy(false); setBusyId(null); }
  };
  const submitDraft = async (text: string) => {
    if (!draft) return;
    const ok = await run(() => port.call({
      projectId: p.projectId, op: 'create', ctx, pageKey, variant, device, x: draft.x, y: draft.y, text, requestId: reqId.current,
      ...(ctx === 'work' && draft.sha ? { expectHtmlSha: draft.sha } : {}),
    }));
    if (ok) setDraft(null);
  };
  /** 編集: 成功なら null・失敗なら画面に出す文言（入力欄は呼び出し側が開いたまま保つ） */
  const editPin = async (pin: PinView, text: string): Promise<string | null> => {
    setBusy(true); setBusyId(pin.id);
    try { await port.call(buildPinOpInput('edit', { projectId: p.projectId, pin, text })); await reload(); p.onChanged?.(); return null; }
    catch (e) { return pinErrorText(pinFailureReason(e)); }
    finally { setBusy(false); setBusyId(null); }
  };
  const doOp = (op: 'resolve' | 'reopen' | 'delete', pin: PinView) =>
    void run(() => port.call(buildPinOpInput(op, { projectId: p.projectId, pin })), pin.id);

  if (!p.html) return <Alert severity="info" data-testid="pin-no-html">この案はまだ表示できません。</Alert>;
  const pins = load.state === 'ready' ? splitPins(load.pins, { pageKey, variant, device, curSha: p.curSha }) : { current: [], previous: [] };
  const previous = load.state === 'ready' ? [...pins.previous, ...splitPins(load.previous, { pageKey, variant, device, curSha: '' }).previous] : [];

  return (
    <Stack spacing={2}>
      {access.readOnlyReason ? <PinReadOnlyNotice reason={access.readOnlyReason} /> : null}
      {load.state === 'error' ? <Alert severity="error" action={<Box component="button" type="button" onClick={() => void reload()}>再読み込み</Box>} data-testid="pin-error">ピンを読み込めませんでした。</Alert> : null}
      {load.state === 'loading' ? <Stack direction="row" spacing={1} alignItems="center" data-testid="pin-loading"><CircularProgress size={18} /><Typography variant="body2">ピンを読み込んでいます…</Typography></Stack> : null}
      <PinStage
        html={p.html} title={p.title} device={device} onDeviceChange={p.onDeviceChange} pins={pins.current} selectedId={selectedId}
        onSelect={(id) => setSelectedId(id)} onPlace={canPlace && !busy ? startDraft : undefined} scrollToId={scrollToId} draft={draft}
      />
      {noSha && access.canCreate ? <Alert severity="info" data-testid="pin-no-sha">{PIN_NO_SHA_TEXT}</Alert> : null}
      {notice ? <Alert severity="warning" data-testid="pin-draft-discarded">{notice}</Alert> : null}
      {canPlace && !draft ? <PinCoordForm device={device} onPlace={startDraft} disabled={busy} /> : null}
      {draft ? <PinComposer onSubmit={(t) => void submitDraft(t)} onCancel={() => { setDraft(null); setError(null); }} busy={busy} error={error} /> : (error ? <Alert severity="error">{error}</Alert> : null)}
      {load.state === 'ready' ? (
        <PinList
          pins={pins.current} previous={previous} selectedId={selectedId} onSelect={setSelectedId} onJump={(id) => { setScrollToId(null); setTimeout(() => setScrollToId(id), 0); }}
          busyId={busyId}
          opsFor={(pin) => pinRowOps(access, pin, ctx, p.curSha)}
          onToggleResolved={(pin) => doOp(pin.status === 'resolved' ? 'reopen' : 'resolve', pin)}
          onDelete={(pin) => doOp('delete', pin)}
          onEdit={editPin}
        />
      ) : null}
    </Stack>
  );
}
