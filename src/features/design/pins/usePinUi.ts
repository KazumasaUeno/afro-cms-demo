import { useCallback, useEffect, useMemo, useState } from 'react';
import { pinDocOf, type DesignPinDevice, type DesignPinVariant } from '@/shared/ai/designPins';
import { sortPins, type PinLocation } from './pinModel';
import type { DesignPin, DesignPinBinding } from './types';

// ピンの画面の共有状態（モード・開いているピン・絞り込み・新着の基準時刻）。帯のボタン・箱の中の層・一覧が同じ値を見る。
// 入力中の文字・吹き出しの開閉は PinLayer の state（ここへは毎打鍵で上げない。PLAN §4.4）。store・useDemo は読まない

/** 型ガード（pinDocOf）を通ったピンだけ・pinNo 昇順（MUST-X2。U-02: 形の合わない文書は描かない） */
export function validPins(pins: readonly DesignPin[] | null | undefined): DesignPin[] {
  if (!pins) return [];
  return sortPins(pins.filter((p) => typeof p?.id === 'string' && p.id !== '' && pinDocOf(p) !== null));
}

const SEEN_PREFIX = 'design-pins-seen:';
function readSeen(key: string | undefined): number {
  if (!key) return 0;
  try { return Number(window.localStorage.getItem(SEEN_PREFIX + key)) || 0; } catch { return 0; }
}
function writeSeen(key: string | undefined, ms: number): void {
  if (!key) return;
  try { window.localStorage.setItem(SEEN_PREFIX + key, String(ms)); } catch { /* 保存できなくても新着の札が出続けるだけ */ }
}

export interface PinUi {
  /** 型ガードを通った今の版のピン（pinNo 昇順） */
  pins: DesignPin[];
  loc: PinLocation;
  mode: boolean;
  setMode: (on: boolean) => void;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  /** 一覧から飛んだ直後（スクロール＋脈打ち＋吹き出し）。seq は同じピンへ続けて飛んでも変わる */
  jump: { id: string; seq: number } | null;
  jumpTo: (id: string) => void;
  onlyUnresolved: boolean;
  setOnlyUnresolved: (on: boolean) => void;
  /** このブラウザでこの一覧を最後に開いた時刻（ms）。画面を開いている間は変えない（新着の札を消さない。UX §6.3） */
  lastOpenedAt: number;
}

export function usePinUi(a: { binding: DesignPinBinding | undefined; variant: DesignPinVariant; device: DesignPinDevice; pageKey: string; seenKey?: string }): PinUi {
  const { binding, variant, device, pageKey, seenKey } = a;
  const pins = useMemo(() => validPins(binding?.pins), [binding?.pins]);
  const loc = useMemo<PinLocation>(() => ({ variant, device, pageKey }), [variant, device, pageKey]);
  const [mode, setModeState] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [jump, setJump] = useState<{ id: string; seq: number } | null>(null);
  const [onlyUnresolved, setOnlyUnresolved] = useState(false);
  const [lastOpenedAt] = useState(() => readSeen(seenKey));
  // 場所（案・端末・ページ）を切り替えたらモードと開いている吹き出しを戻す（UX §3.1）
  useEffect(() => { setModeState(false); setOpenId(null); setJump(null); }, [variant, device, pageKey]);
  // 一覧が出た時点で「最後に開いた時刻」を更新する（次に開いたときに新着の札が消える）
  useEffect(() => { if (binding) writeSeen(seenKey, Date.now()); }, [!!binding, seenKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const setMode = useCallback((on: boolean) => { setModeState(on); if (on) setOpenId(null); }, []);
  const jumpTo = useCallback((id: string) => { setOpenId(id); setJump((j) => ({ id, seq: (j?.seq ?? 0) + 1 })); }, []);
  return { pins, loc, mode, setMode, openId, setOpenId, jump, jumpTo, onlyUnresolved, setOnlyUnresolved, lastOpenedAt };
}
