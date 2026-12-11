import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography, useMediaQuery } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { checkPinText, type DesignPinDevice, type DesignPinVariant } from '@/shared/ai/designPins';
import {
  anchorY, moveByKey, overlapShifts, pinsAt, PIN_TAP_SLOP, scrollTopForPin, toLogical, visibleCenter,
} from './pinModel';
import { pinDeletedAnnounce, pinPositionSpeech, pinSavedAnnounce, PIN_TEXT } from './pinText';
import { PinCard, PinPopover } from './PinPopover';
import { PinDeleteDialog } from './PinDeleteDialog';
import { PinMarker } from './PinMarker';

const visuallyHidden = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const;
import type { PinUi } from './usePinUi';
import type { DesignPin, DesignPinBinding, DesignPinDraft } from './types';

// 見本の拡大縮小する箱の中に描く層（DESIGN_PINS_UX §3〜§5・PLAN §4.4）。大きさ 0 の錨で、印・吹き出しは論理座標へ絶対配置（箱と一緒にスクロールする）。
// 入力中の文字・吹き出しの開閉・保存中は ここ（PinLayer）の state（binding・親へ毎打鍵で上げない）。クリックは箱の native listener で受ける
// （層に面積が無いので見本の中身の操作を奪わない。押せる物は previews に無い＝UX §1）

export interface PinLayerProps {
  frame: { scale: number; width: number; height: number; box: HTMLElement };
  ui: PinUi;
  binding: DesignPinBinding;
  variant: DesignPinVariant;
  device: DesignPinDevice;
  pageKey: string;
  pageLabel: string;
  /** 版が変わったので再読み込みする（version-changed の［再読み込み］）。無ければボタンを出さない */
  onReload?: () => void;
}

interface Draft { x: number; y: number; stage: 'position' | 'input'; fromKeyboard: boolean }
const hasInput = (el: Element | null) => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable);

export function PinLayer({ frame, ui, binding, variant, device, pageKey, pageLabel, onReload }: PinLayerProps) {
  const { scale, width, box } = frame;
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const sheet = useMediaQuery('(max-width:599.95px)');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [baseSeq, setBaseSeq] = useState(1);
  const [opt, setOpt] = useState<Record<string, boolean>>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [pulseId, setPulseId] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(box.scrollTop);
  const [viewH, setViewH] = useState(box.clientHeight);
  const [contentH, setContentH] = useState(0);
  const tentativeRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const draftObj = useRef<DesignPinDraft | null>(null);
  const pendingCreate = useRef<Set<string> | null>(null);
  const speechTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPin = useRef<DesignPin | null>(null);
  const canWrite = binding.canWrite;
  const loc = ui.loc;

  const openPin = ui.openId ? ui.pins.find((p) => p.id === ui.openId) ?? null : null;
  if (openPin) lastPin.current = openPin;
  const shown = pinsAt(ui.pins, loc, ui.onlyUnresolved, ui.openId);
  const shifts = useMemo(() => overlapShifts(shown, scale), [shown, scale]);

  // 箱の大きさ・中身の高さ（ANC-4）・スクロール
  useEffect(() => {
    const measure = () => {
      setViewH(box.clientHeight);
      let h = 0;
      for (const c of Array.from(box.children)) if (!c.hasAttribute('data-pin-layer')) h = Math.max(h, (c as HTMLElement).offsetTop + (c as HTMLElement).offsetHeight);
      setContentH(h);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    for (const c of Array.from(box.children)) if (!c.hasAttribute('data-pin-layer')) ro.observe(c);
    return () => ro.disconnect();
  }, [box, pageKey, device, variant]);
  const cardOpen = !!draft || !!ui.openId;
  useEffect(() => {
    if (!cardOpen) return;
    const on = () => setScrollTop(box.scrollTop);
    on();
    box.addEventListener('scroll', on, { passive: true });
    return () => box.removeEventListener('scroll', on);
  }, [box, cardOpen]);

  const say = useCallback((m: string) => { setAnnounce(''); setTimeout(() => setAnnounce(m), 30); }, []);

  // モード中のカーソル
  useEffect(() => {
    if (!ui.mode) return;
    const prev = box.style.cursor;
    box.style.cursor = 'crosshair';
    return () => { box.style.cursor = prev; };
  }, [box, ui.mode]);
  const modeWas = useRef(false);
  useEffect(() => {
    if (ui.mode && !modeWas.current) { say(PIN_TEXT.modeAnnounce); box.focus({ preventScroll: true }); }
    modeWas.current = ui.mode;
    if (!ui.mode && draft && !text.trim()) setDraft(null);
  }, [ui.mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetCard = useCallback(() => { setEditing(false); setFailure(null); setText(''); setBusy(false); setBaseSeq(1); }, []);
  // 吹き出しを閉じたら一覧の行へフォーカスを戻す
  const closePin = useCallback(() => {
    const id = ui.openId;
    ui.setOpenId(null); resetCard();
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-pin-row="${id}"]`)?.focus());
  }, [ui, resetCard]);
  useEffect(() => { resetCard(); }, [ui.openId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 仮のピンを置く（本文があれば移さず注意。UX §3.2）
  const placeAt = useCallback((x: number, y: number, fromKeyboard: boolean) => {
    if (!canWrite) return;
    if (draft && text.trim()) { setFailure('draft-pending'); return; }
    ui.setOpenId(null);
    setFailure(null);
    setDraft({ x, y, stage: fromKeyboard ? 'position' : 'input', fromKeyboard });
    if (sheet && !fromKeyboard) box.scrollTop = scrollTopForPin(y, box.clientHeight);
    if (fromKeyboard) requestAnimationFrame(() => tentativeRef.current?.focus());
  }, [canWrite, draft, text, ui, sheet, box]);

  // ポインタ（モード ON のときだけ。動きが 8px を超えたらスクロールでありタップではない）
  useEffect(() => {
    if (!ui.mode || !canWrite) return;
    let down: { x: number; y: number; id: number } | null = null;
    const onDown = (e: PointerEvent) => { down = (e.target as Element).closest('[data-pin-ui]') || e.button > 0 ? null : { x: e.clientX, y: e.clientY, id: e.pointerId }; };
    const onUp = (e: PointerEvent) => {
      const d = down; down = null;
      if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > PIN_TAP_SLOP) return;
      if ((e.target as Element).closest('[data-pin-ui]')) return;
      const rect = box.getBoundingClientRect();
      // スクロールバーの上は置かない
      if ((e.clientX - rect.left) / scale > box.clientWidth) return;
      const p = toLogical({ px: e.clientX - rect.left + box.scrollLeft * scale, py: e.clientY - rect.top + box.scrollTop * scale, scale, device });
      placeAt(p.x, p.y, false);
    };
    const onCancel = () => { down = null; };
    box.addEventListener('pointerdown', onDown);
    box.addEventListener('pointerup', onUp);
    box.addEventListener('pointercancel', onCancel);
    return () => { box.removeEventListener('pointerdown', onDown); box.removeEventListener('pointerup', onUp); box.removeEventListener('pointercancel', onCancel); };
  }, [box, ui.mode, canWrite, scale, device, placeAt]);

  // キーボード（箱にフォーカスがあるとき）: P でモード・Enter で中央に置く・Esc でモードをやめる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as Element;
      if (t.closest('[data-pin-ui]') || hasInput(t) || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.key === 'p' || e.key === 'P') && canWrite) { e.preventDefault(); ui.setMode(!ui.mode); return; }
      if (!ui.mode) return;
      if (e.key === 'Enter' && t === box && !draft) {
        e.preventDefault();
        const c = visibleCenter(device, box.scrollTop, box.clientHeight);
        placeAt(c.x, c.y, true);
      } else if (e.key === 'Escape' && !draft && !ui.openId) { ui.setMode(false); }
    };
    box.addEventListener('keydown', onKey);
    return () => box.removeEventListener('keydown', onKey);
  }, [box, ui, canWrite, draft, device, placeAt]);

  const moveDraft = useCallback((dx: -1 | 0 | 1, dy: -1 | 0 | 1, big = false) => {
    setDraft((d) => {
      if (!d) return d;
      const n = moveByKey(d, { dx, dy }, big, scale, device);
      // 見える範囲の外へ出たら箱を追従スクロール
      const vh = box.clientHeight;
      if (n.y < box.scrollTop) box.scrollTop = n.y - 8 / scale;
      else if (n.y > box.scrollTop + vh) box.scrollTop = n.y - vh + 8 / scale;
      if (speechTimer.current) clearTimeout(speechTimer.current);
      speechTimer.current = setTimeout(() => say(pinPositionSpeech(n.x, n.y)), 1000);
      return { ...d, ...n };
    });
  }, [scale, device, box, say]);
  useEffect(() => () => { if (speechTimer.current) clearTimeout(speechTimer.current); }, []);

  const onTentativeKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    const arrows: Record<string, [-1 | 0 | 1, -1 | 0 | 1]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const a = arrows[e.key];
    if (a) { e.preventDefault(); e.stopPropagation(); moveDraft(a[0], a[1], e.shiftKey); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); setDraft((d) => (d ? { ...d, stage: 'input' } : d)); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); setText(''); box.focus({ preventScroll: true }); }
  };
  // 仮のピンのドラッグ（保存前だけ動かせる）
  const dragRef = useRef<number | null>(null);
  const onTentativeDown = (e: React.PointerEvent) => { dragRef.current = e.pointerId; (e.currentTarget as Element).setPointerCapture?.(e.pointerId); };
  const onTentativeMove = (e: React.PointerEvent) => {
    if (dragRef.current !== e.pointerId) return;
    const rect = box.getBoundingClientRect();
    const p = toLogical({ px: e.clientX - rect.left + box.scrollLeft * scale, py: e.clientY - rect.top + box.scrollTop * scale, scale, device });
    setDraft((d) => (d ? { ...d, ...p } : d));
  };
  const onTentativeUp = () => { dragRef.current = null; };

  // 破棄・戻る（Esc は 1 段ずつ。入力 → 位置合わせ → モードをやめる）
  const backFromDraft = useCallback(() => {
    if (text.trim()) { setConfirmDiscard(true); return; }
    if (draft?.stage === 'input' && draft.fromKeyboard) { setDraft({ ...draft, stage: 'position' }); requestAnimationFrame(() => tentativeRef.current?.focus()); return; }
    setDraft(null); setText(''); setFailure(null);
  }, [text, draft]);
  const cancelEdit = useCallback(() => {
    if (editing && openPin && text.trim() !== openPin.text.trim()) { setConfirmDiscard(true); return; }
    setEditing(false); setText(''); setFailure(null);
  }, [editing, openPin, text]);
  const doDiscard = () => {
    setConfirmDiscard(false);
    if (draft) { setDraft(null); setText(''); setFailure(null); box.focus({ preventScroll: true }); }
    else { setEditing(false); setText(''); setFailure(null); }
  };

  // 保存
  const save = async () => {
    if (busy || !canWrite || failure === 'version-changed') return;
    const chk = checkPinText(text);
    if (!chk.ok) return;
    setBusy(true); setFailure(null);
    try {
      if (draft) {
        const prev = draftObj.current;
        // 再送（［もう一度保存］）は同じ値なら同じオブジェクトを渡す（binding が同じ requestId を使えるように）
        const d: DesignPinDraft = prev && prev.variant === variant && prev.device === device && prev.pageKey === pageKey && prev.x === draft.x && prev.y === draft.y && prev.text === chk.text
          ? prev : { variant, pageKey, device, x: draft.x, y: draft.y, text: chk.text };
        draftObj.current = d;
        pendingCreate.current = new Set(ui.pins.map((p) => p.id));
        const r = await binding.onCreate(d);
        if (r.ok) { draftObj.current = null; setDraft(null); setText(''); box.focus({ preventScroll: true }); }
        else { pendingCreate.current = null; setFailure(r.reason); }
      } else if (openPin && editing) {
        const r = await binding.onEdit(openPin.id, baseSeq, chk.text);
        if (r.ok) { setEditing(false); setText(''); say(PIN_TEXT.saved); }
        else {
          // 同時編集: 最新の内容を見せ、次の保存はいまの editSeq を基準にして置き換える
          if (r.reason === 'conflict' || r.reason === 'aborted') setBaseSeq(ui.pins.find((p) => p.id === openPin.id)?.editSeq ?? baseSeq);
          setFailure(r.reason);
        }
      }
    } catch {
      setFailure('other');
    } finally { setBusy(false); }
  };
  // 作成後: 新しいピンが購読に届いたら、読む表示で開く
  useEffect(() => {
    const before = pendingCreate.current;
    if (!before) return;
    const fresh = ui.pins.filter((p) => !before.has(p.id) && p.side === binding.side);
    const mine = fresh.sort((a, b) => b.pinNo - a.pinNo)[0];
    if (mine) { pendingCreate.current = null; ui.setOpenId(mine.id); say(pinSavedAnnounce(mine.pinNo)); }
  }, [ui.pins]); // eslint-disable-line react-hooks/exhaustive-deps

  // 版・状態が変わったとき、書きかけは送らず version-changed の案内を出す（OP-7・R-6）
  const firstRev = useRef(`${binding.revision}:${binding.status}`);
  useEffect(() => {
    const k = `${binding.revision}:${binding.status}`;
    if (k === firstRev.current) return;
    firstRev.current = k;
    if ((draft && text.trim()) || (editing && text.trim())) setFailure('version-changed');
    else if (draft || editing || ui.openId) { setDraft(null); setEditing(false); ui.setOpenId(null); setText(''); }
  }, [binding.revision, binding.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const resolve = async (target: boolean) => {
    if (!openPin) return;
    const id = openPin.id;
    setOpt((o) => ({ ...o, [id]: target })); setFailure(null);
    try {
      const r = await binding.onResolve(id, target);
      if (!r.ok) { setOpt((o) => { const n = { ...o }; delete n[id]; return n; }); setFailure(r.reason); }
    } catch { setOpt((o) => { const n = { ...o }; delete n[id]; return n; }); setFailure('other'); }
  };
  useEffect(() => {
    setOpt((o) => {
      const keys = Object.keys(o).filter((id) => ui.pins.find((p) => p.id === id)?.resolved === o[id]);
      if (keys.length === 0) return o;
      const n = { ...o }; for (const k of keys) delete n[k]; return n;
    });
  }, [ui.pins]);
  const doDelete = async () => {
    if (!openPin) return;
    setDeleteBusy(true); setDeleteError(null);
    try {
      const r = await binding.onDelete(openPin.id);
      if (r.ok) { setDeleteOpen(false); say(pinDeletedAnnounce(openPin.pinNo)); ui.setOpenId(null); }
      else setDeleteError(r.reason === 'not-found' ? PIN_TEXT.failNotFoundRead : r.reason);
    } catch { setDeleteError(PIN_TEXT.failOther); } finally { setDeleteBusy(false); }
  };

  // 一覧から飛ぶ（見える範囲の上 1/3・脈打ち・吹き出しへフォーカス）
  useEffect(() => {
    const j = ui.jump;
    if (!j) return;
    const p = ui.pins.find((q) => q.id === j.id);
    if (!p || p.variant !== variant || p.device !== device || p.pageKey !== pageKey) return;
    box.scrollTo({ top: scrollTopForPin(p.y, box.clientHeight), behavior: reduced ? 'auto' : 'smooth' });
    setPulseId(p.id);
    const t = setTimeout(() => setPulseId(null), 1200);
    const f = requestAnimationFrame(() => cardRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }));
    return () => { clearTimeout(t); cancelAnimationFrame(f); };
  }, [ui.jump]); // eslint-disable-line react-hooks/exhaustive-deps

  // 他の人の新着（aria-live。件数の増加だけ 1 回）
  const seenIds = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(ui.pins.map((p) => p.id));
    if (seenIds.current) {
      const n = ui.pins.filter((p) => !seenIds.current!.has(p.id) && p.side !== binding.side).length;
      if (n > 0) say(`新しいピンが ${n} 件あります`);
    }
    seenIds.current = ids;
  }, [ui.pins, binding.side, say]);

  const cardFailure = failure;
  const goneCard = !!ui.openId && !openPin && lastPin.current?.id === ui.openId;
  const readPin = openPin ?? (goneCard ? lastPin.current : null);
  const smallScale = scale < 0.5;
  const viewW = width;
  const onCardKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    if (draft) backFromDraft(); else if (editing) cancelEdit(); else closePin();
  };

  const popover = draft && draft.stage === 'input' ? (
    <PinPopover x={draft.x} y={draft.y} scale={scale} scrollTop={scrollTop} viewWidth={viewW} viewHeight={viewH} label={PIN_TEXT.modeButton}>
      <Box ref={cardRef} onKeyDown={onCardKey}>
        <PinCard
          kind="new" mySide={binding.side} canWrite={canWrite} device={device} pageLabel={pageLabel} text={text} onText={setText} busy={busy} failure={cardFailure}
          smallScale={smallScale} showMoveRow={sheet} onMove={(dx, dy) => moveDraft(dx, dy)} drifted={anchorY(draft.y, contentH).drifted}
          onSave={save} onCancel={backFromDraft} onClose={backFromDraft} onStartEdit={() => {}} onResolve={() => {}} onDelete={() => {}} onReload={onReload}
        />
      </Box>
    </PinPopover>
  ) : readPin ? (
    <PinPopover x={readPin.x} y={anchorY(readPin.y, contentH).y} scale={scale} scrollTop={scrollTop} viewWidth={viewW} viewHeight={viewH} label={`ピン ${readPin.pinNo}`}>
      <Box ref={cardRef} onKeyDown={onCardKey}>
        <PinCard
          kind={editing ? 'edit' : 'read'} pin={{ ...readPin, resolved: opt[readPin.id] ?? readPin.resolved }} mySide={binding.side} canWrite={canWrite && !goneCard}
          device={device} pageLabel={pageLabel} text={text} onText={setText} busy={busy} failure={goneCard ? 'not-found-read' : cardFailure}
          latestText={editing && openPin && cardFailure && (cardFailure === 'conflict' || cardFailure === 'aborted') ? openPin.text : undefined}
          drifted={anchorY(readPin.y, contentH).drifted}
          onSave={save} onCancel={cancelEdit} onClose={closePin}
          onStartEdit={() => { setText(readPin.text); setBaseSeq(readPin.editSeq); setFailure(null); setEditing(true); }}
          onResolve={resolve} onDelete={() => { setDeleteError(null); setDeleteOpen(true); }} onReload={onReload}
        />
      </Box>
    </PinPopover>
  ) : null;

  return (
    <Box data-pin-layer sx={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'visible' }}>
      {!binding.loading && !binding.error && shown.map((p) => {
        const a = anchorY(p.y, contentH);
        return (
          <PinMarker
            key={p.id} x={p.x} y={a.y} scale={scale} no={p.pinNo} side={p.side} resolved={opt[p.id] ?? p.resolved} text={p.text}
            selected={ui.openId === p.id} pulsing={pulseId === p.id} reducedMotion={reduced} drifted={a.drifted} shift={shifts[p.id]}
            onClick={() => {
              if (draft && text.trim()) { setFailure('draft-pending'); return; }
              setDraft(null); ui.setOpenId(p.id);
            }}
          />
        );
      })}
      {draft && (
        <PinMarker
          tentative x={draft.x} y={draft.y} scale={scale} no={0} side={binding.side} selected focusable buttonRef={tentativeRef}
          onKeyDown={onTentativeKey} pointerHandlers={{ onPointerDown: onTentativeDown, onPointerMove: onTentativeMove, onPointerUp: onTentativeUp }}
        />
      )}
      {popover}
      <Box role="status" aria-live="polite" sx={visuallyHidden}>{announce}</Box>
      <PinDeleteDialog open={deleteOpen} no={openPin?.pinNo ?? 0} busy={deleteBusy} error={deleteError} onCancel={() => setDeleteOpen(false)} onConfirm={doDelete} />
      <Dialog open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{PIN_TEXT.discardTitle}</DialogTitle>
        <DialogContent><Typography variant="body2">{PIN_TEXT.discardBody}</Typography></DialogContent>
        <DialogActions>
          <Button variant="outlined" onClick={() => setConfirmDiscard(false)}>{PIN_TEXT.keepWriting}</Button>
          <Button variant="contained" color="error" onClick={doDiscard}>{PIN_TEXT.discard}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
