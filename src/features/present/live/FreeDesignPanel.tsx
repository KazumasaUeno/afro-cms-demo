/**
 * 0.66.0 ヒアリングの「自由設計」の列（docs/design/PLAN_0.66.0_PRESENT_FREE_DESIGN_PHOTOS.md §5）。
 * - 自由記述（≤ textMax）は画面の状態だけ。送るのは「この内容で3案をつくる」の submit（freeDesign。空は省く）
 * - 写真は選んだ時点で圧縮して setPresentPhoto で送る（slot は空いている一番小さい番号）。
 *   callable はメタだけの更新ができない（data が無い＝削除）ので、種類を変えたとき・使い方の入力を離れたときに、手元の画像（base64）ごと送り直す。
 *   送り直していない変更は submit の前に flush で送る（失敗したら submit しない）
 * - 戻ったとき・開き直したとき: 自由記述は run.freeDesign、写真は run.photos と loadPhotos から作り直す
 * 部品はこのファイルの外側で定義する（描画のたびに作り直すと入力のフォーカスが外れる。LiveSteps の renderQ と同じ理由）
 */
import { Box, Button, CircularProgress, IconButton, Stack, TextField, Typography } from '@mui/material';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChipSelect } from '@/features/requirements/AnswerInput';
import { tokens } from '@/theme/tokens';
import { PRESENT_FREE_DESIGN_LIMITS, PRESENT_PHOTO_KINDS, presentFreeDesignOf, type PresentPhotoKind, type PresentPhotoMeta } from '@/shared/ai/presentContract';
import {
  FREE_DESIGN_TEMPLATE, FREE_DESIGN_TEXT, freeDesignCounter, freeDesignError, nextPhotoSlot, photoBase64Of, photoErrorMessage, photoNeedsResend, photoUsageError, type PhotoForm,
} from './freeDesignModel';
import { compressPhoto } from './photoCompress';
import { presentErrorFrom } from './presentLiveModel';
import type { PresentLivePort, PresentRunView } from './presentPort';

const c = tokens.color;

/** 画面だけの変更（送信中・失敗・まだ送っていない種類と使い方・送る前の画像） */
interface Draft {
  kind?: PresentPhotoKind;
  usage?: string;
  busy?: boolean;
  error?: string | null;
  /** 新しく選んで送信中の画像（サーバーの run.photos にまだ無い） */
  pending?: string;
}

export interface FreeDesignState {
  text: string;
  setText: (t: string) => void;
  forms: PhotoForm[];
  /** 選んだときの失敗（圧縮・送信） */
  addError: string | null;
  busy: boolean;
  add: (file: File) => void;
  setKind: (slot: number, kind: PresentPhotoKind) => void;
  setUsage: (slot: number, usage: string) => void;
  commitUsage: (slot: number) => void;
  remove: (slot: number) => void;
  /** submit の前に、送っていない種類・使い方を送る（すべて送れたら true） */
  flush: () => Promise<boolean>;
  /** slot → data URL（After と PDF の材料） */
  srcs: ReadonlyMap<number, string>;
  /** 自由記述を送れない理由（null = 送れる） */
  textError: string | null;
}

const EMPTY_SRCS: ReadonlyMap<number, string> = new Map();

const photosKeyOf = (photos: readonly PresentPhotoMeta[] | undefined): string => (photos ?? []).map((p) => `${p.slot}:${p.bytes}`).join(',');

export function useFreeDesign(port: PresentLivePort | null, run: PresentRunView | null): FreeDesignState {
  const runId = run?.id ?? null;
  const [text, setText] = useState('');
  const initFor = useRef<string | null>(null);
  /** 読み込んだ・送った画像（run ごと。別の run の画像を混ぜない） */
  const [loaded, setLoaded] = useState<{ runId: string | null; map: Map<number, string> }>(() => ({ runId: null, map: new Map() }));
  const srcs = useMemo(() => (loaded.runId === runId ? loaded.map : EMPTY_SRCS), [loaded, runId]);
  const setSrcs = useCallback((f: (cur: Map<number, string>) => Map<number, string>) => {
    setLoaded((cur) => (cur.runId === initFor.current ? { runId: cur.runId, map: f(cur.map) } : { runId: initFor.current, map: f(new Map()) }));
  }, []);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [addError, setAddError] = useState<string | null>(null);
  const meta = run?.photos;
  const photosKey = photosKeyOf(meta);

  // run が変わったら作り直す（自由記述は保存済みの値。新しい run は空）
  useEffect(() => {
    if (!run || initFor.current === run.id) return;
    initFor.current = run.id;
    setText(presentFreeDesignOf(run.freeDesign) || FREE_DESIGN_TEMPLATE);
    setLoaded({ runId: run.id, map: new Map() });
    setDrafts({});
    setAddError(null);
  }, [run]);

  // 保存済みの写真の画像を読む（まだ持っていない slot だけ）
  useEffect(() => {
    if (!port || !runId || loaded.runId !== runId || !meta || meta.length === 0) return;
    const missing = meta.filter((p) => !srcs.has(p.slot));
    if (missing.length === 0) return;
    let alive = true;
    port.loadPhotos(runId, missing).then((m) => {
      if (!alive || m.size === 0 || initFor.current !== runId) return;
      setSrcs((cur) => { const next = new Map(cur); for (const [k, v] of m) if (!next.has(k)) next.set(k, v); return next; });
    }, () => undefined);
    return () => { alive = false; };
    // srcs は読み込み済みの判定だけに使う（読み込みのたびに読み直さない）
  }, [port, runId, photosKey, loaded.runId]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchDraft = (slot: number, d: Draft | null) =>
    setDrafts((cur) => {
      const next = { ...cur };
      if (d === null) delete next[slot];
      else next[slot] = { ...cur[slot], ...d };
      return next;
    });

  const forms = useMemo<PhotoForm[]>(() => {
    const out: PhotoForm[] = [];
    const seen = new Set<number>();
    for (const p of [...(meta ?? [])].sort((a, b) => a.slot - b.slot)) {
      const d = drafts[p.slot] ?? {};
      seen.add(p.slot);
      out.push({ slot: p.slot, kind: d.kind ?? p.kind, usage: d.usage ?? p.usage, src: srcs.get(p.slot) ?? null, sentKind: p.kind, sentUsage: p.usage, busy: !!d.busy, error: d.error ?? null });
    }
    // 送信中・送った直後（購読の更新の前）の枠
    for (const [k, d] of Object.entries(drafts)) {
      const slot = Number(k);
      const src = d.pending ?? srcs.get(slot);
      if (seen.has(slot) || !src) continue;
      out.push({ slot, kind: d.kind ?? 'photo', usage: d.usage ?? '', src, sentKind: d.pending ? null : d.kind ?? 'photo', sentUsage: d.pending ? null : (d.usage ?? '').trim(), busy: !!d.busy, error: d.error ?? null });
    }
    return out.sort((a, b) => a.slot - b.slot);
  }, [meta, drafts, srcs]);

  /** 送る（失敗は枠に理由を残して日本語の理由を返す。成功は null） */
  const send = useCallback(async (slot: number, kind: PresentPhotoKind, usage: string, data: string | null): Promise<string | null> => {
    if (!port || !runId) return photoErrorMessage('internal');
    patchDraft(slot, { busy: true, error: null });
    try {
      await port.setPhoto(data === null ? { runId, slot, data: null } : { runId, slot, kind, usage: usage.trim(), data });
      patchDraft(slot, { busy: false });
      return null;
    } catch (e) {
      const message = photoErrorMessage(presentErrorFrom(e).code);
      patchDraft(slot, { busy: false, error: message });
      return message;
    }
  }, [port, runId]);

  const add = (file: File) => {
    const slot = nextPhotoSlot(forms);
    if (slot === null || !port || !runId) return;
    setAddError(null);
    patchDraft(slot, { busy: true, pending: undefined, kind: 'photo', usage: '' });
    void compressPhoto(file).then(async (r) => {
      if (!r.ok) { patchDraft(slot, null); setAddError(r.message); return; }
      patchDraft(slot, { pending: r.src });
      const failed = await send(slot, 'photo', '', r.data);
      if (failed === null) {
        setSrcs((cur) => new Map(cur).set(slot, r.src));
        patchDraft(slot, { pending: undefined });
      } else {
        // 新しい枠の送信の失敗は枠を残さない（理由は枠の外に出す）
        patchDraft(slot, null);
        setAddError(failed);
      }
    }, () => { patchDraft(slot, null); setAddError(photoErrorMessage('internal')); });
  };

  const resend = async (f: PhotoForm, kind: PresentPhotoKind, usage: string): Promise<boolean> => {
    if (photoUsageError(usage)) return false;
    const data = f.src ? photoBase64Of(f.src) : null;
    if (!data) { patchDraft(f.slot, { error: photoErrorMessage('bad-request') }); return false; }
    const ok = (await send(f.slot, kind, usage, data)) === null;
    // 送れたら画面の変更を捨てる（サーバーの値＝redact 済みが正）。送信中にさらに打った使い方は残す
    if (ok) setDrafts((cur) => { const d = cur[f.slot]; const next = { ...cur }; if (!d || d.usage === undefined || d.usage === usage) delete next[f.slot]; else next[f.slot] = { usage: d.usage }; return next; });
    return ok;
  };

  const setKind = (slot: number, kind: PresentPhotoKind) => {
    const f = forms.find((x) => x.slot === slot);
    if (!f || f.busy) return;
    patchDraft(slot, { kind });
    void resend(f, kind, f.usage);
  };
  const setUsage = (slot: number, usage: string) => patchDraft(slot, { usage, error: null });
  const commitUsage = (slot: number) => {
    const f = forms.find((x) => x.slot === slot);
    if (f && !f.busy && photoNeedsResend(f)) void resend(f, f.kind, f.usage);
  };
  const remove = (slot: number) => {
    const f = forms.find((x) => x.slot === slot);
    if (!f || f.busy) return;
    void send(slot, f.kind, f.usage, null).then((failed) => {
      if (failed !== null) return;
      setSrcs((cur) => { const next = new Map(cur); next.delete(slot); return next; });
      patchDraft(slot, null);
    });
  };
  const flush = async (): Promise<boolean> => {
    const todo = forms.filter((f) => !f.busy && photoNeedsResend(f));
    if (forms.some((f) => f.busy || (photoNeedsResend(f) && photoUsageError(f.usage)))) return false;
    const results = await Promise.all(todo.map((f) => resend(f, f.kind, f.usage)));
    return results.every(Boolean);
  };

  return {
    text, setText, forms, addError, busy: forms.some((f) => f.busy), add, setKind, setUsage, commitUsage, remove, flush, srcs, textError: freeDesignError(text),
  };
}

const KIND_OPTIONS = PRESENT_PHOTO_KINDS.map((k) => FREE_DESIGN_TEXT.kindLabels[k]);
const kindOfLabel = (label: string | undefined): PresentPhotoKind | null => PRESENT_PHOTO_KINDS.find((k) => FREE_DESIGN_TEXT.kindLabels[k] === label) ?? null;

function PhotoRow({ f, disabled, free }: { f: PhotoForm; disabled: boolean; free: FreeDesignState }) {
  const usageError = photoUsageError(f.usage);
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '72px 1fr auto', gap: 1.25, alignItems: 'start', p: 1.25, borderRadius: 2, border: `1px solid ${c.border}` }}>
      <Box sx={{ width: 72, height: 72, borderRadius: 1.5, overflow: 'hidden', bgcolor: c.surfaceMuted, display: 'grid', placeItems: 'center' }}>
        {f.src ? <Box component="img" src={f.src} alt={`${FREE_DESIGN_TEXT.kindLabels[f.kind]} ${f.slot + 1}`} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <CircularProgress size={18} />}
      </Box>
      <Stack spacing={1} sx={{ minWidth: 0 }}>
        <ChipSelect
          label={`写真 ${f.slot + 1} の種類`} options={KIND_OPTIONS} value={[FREE_DESIGN_TEXT.kindLabels[f.kind]]} multiple={false}
          onChange={(v) => { const k = kindOfLabel(v[v.length - 1]); if (k && k !== f.kind && !disabled) free.setKind(f.slot, k); }}
        />
        <TextField
          size="small" fullWidth value={f.usage} placeholder={FREE_DESIGN_TEXT.usageLabel} disabled={disabled}
          onChange={(e) => free.setUsage(f.slot, e.target.value)} onBlur={() => free.commitUsage(f.slot)}
          error={!!usageError} helperText={usageError ?? undefined}
          inputProps={{ maxLength: PRESENT_FREE_DESIGN_LIMITS.usageMax, 'aria-label': `写真 ${f.slot + 1} の使い方` }}
        />
        {f.busy && <Typography variant="caption" sx={{ color: c.muted }}>{FREE_DESIGN_TEXT.uploading}</Typography>}
        {f.error && <Typography variant="caption" role="alert" sx={{ color: c.dangerInk }}>{f.error}</Typography>}
      </Stack>
      <IconButton aria-label={`写真 ${f.slot + 1} を${FREE_DESIGN_TEXT.remove}`} onClick={() => free.remove(f.slot)} disabled={disabled || f.busy} size="small">
        <Trash2 size={18} />
      </IconButton>
    </Box>
  );
}

/** 自由設計の列の中身（HearingStep の Surface の中に置く） */
export function FreeDesignPanel({ free, disabled }: { free: FreeDesignState; disabled: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const full = nextPhotoSlot(free.forms) === null;
  const noticeId = useId();
  return (
    <Stack spacing={2}>
      <Box>
        <Typography component="div" sx={{ fontSize: 13, color: c.muted }}>{FREE_DESIGN_TEXT.hint}</Typography>
        <Typography component="div" id={noticeId} sx={{ fontSize: 13, fontWeight: 700, color: c.ink, mb: 0.75 }}>{FREE_DESIGN_TEXT.textNotice}</Typography>
        <TextField
          fullWidth multiline minRows={14} maxRows={40} value={free.text} onChange={(e) => free.setText(e.target.value)} disabled={disabled}
          error={!!free.textError} helperText={free.textError ?? freeDesignCounter(free.text)}
          inputProps={{ maxLength: PRESENT_FREE_DESIGN_LIMITS.textMax, 'aria-label': FREE_DESIGN_TEXT.title, 'aria-describedby': noticeId }}
        />
      </Box>
      <Box>
        <Typography component="div" sx={{ fontWeight: 700, fontSize: 14, mb: 0.5 }}>{FREE_DESIGN_TEXT.photosTitle}</Typography>
        <Typography variant="caption" sx={{ display: 'block', color: c.muted }}>{FREE_DESIGN_TEXT.photosHint}</Typography>
        <Typography variant="caption" sx={{ display: 'block', color: c.muted, mb: 1 }}>{FREE_DESIGN_TEXT.photosNotice}</Typography>
        <Stack spacing={1.25}>
          {free.forms.map((f) => <PhotoRow key={f.slot} f={f} disabled={disabled} free={free} />)}
        </Stack>
        {free.addError && <Typography variant="body2" role="alert" sx={{ mt: 1, color: c.dangerInk }}>{free.addError}</Typography>}
        <input
          ref={fileRef} type="file" accept="image/*" hidden
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) free.add(file); }}
        />
        <Button
          variant="outlined" size="small" startIcon={<ImagePlus size={16} />} sx={{ mt: 1.25 }} disabled={disabled || full}
          onClick={() => fileRef.current?.click()}
        >
          {FREE_DESIGN_TEXT.add}（{free.forms.length}/{PRESENT_FREE_DESIGN_LIMITS.photosMax}）
        </Button>
      </Box>
    </Stack>
  );
}
