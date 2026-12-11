import { useCallback, useMemo, useRef } from 'react';
import { useDemo } from '@/store/DemoStore';
import { applyDemoPin, type DemoPinAction } from '@/store/designPins';
import { nowIso } from '@/services/time';
import { DEMO_PIN_REVISION, type DesignPinSide } from '@/shared/ai/designPins';
import type { DesignContext } from './designContext';
import { screenLabelOf } from './DesignControls';
import { pinTimeMs } from './pins/pinModel';
import type { DesignPin, DesignPinBinding, DesignPinDraft } from './pins/types';

/**
 * demo のピンの binding（PLAN §4.5）。DemoStore（design.pins）を DesignPinBinding にして画面へ props で渡す入れ物側の部品
 * （pins/ には置かない。pins/ は store を import しない）。版は常に 1・前の版は空・status は依頼中と同じ扱い。
 * 結果（上限・検査）は reducer と同じ純粋関数 applyDemoPin で先に決め、成功したときだけ dispatch する
 */

const SEEN_PREFIX = 'design-pins-seen:';
/** お客様ポータルの caption 用: この端末でこの一覧を最後に開いた時刻より後の、相手側（アフロ）の新しいピンの数 */
export function demoFreshCount(pins: readonly DesignPin[], side: DesignPinSide, seenKey: string): number {
  let seen = 0;
  try { seen = Number(window.localStorage.getItem(SEEN_PREFIX + seenKey)) || 0; } catch { /* 読めなければ全部新着 */ }
  return pins.filter((p) => p.textSide !== side && (pinTimeMs(p.textAt) ?? 0) > seen).length;
}

const uuidV4 = (): string => {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const h = '0123456789abcdef';
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => { const r = Math.floor(Math.random() * 16); return h[ch === 'x' ? r : (r & 3) | 8]!; });
};

/** 案件のデモのピン一覧（id つき）。ポータルの件数にも使う */
export function useDemoPinList(): DesignPin[] {
  const { state } = useDemo();
  const pins = state.design.pins;
  return useMemo(() => Object.entries(pins ?? {}).map(([id, d]) => ({ ...d, id })), [pins]);
}

export function useDemoPins(a: { side: DesignPinSide; ctx: DesignContext }): { binding: DesignPinBinding; seenKey: string } {
  const { state, dispatch } = useDemo();
  const { side, ctx } = a;
  const list = useDemoPinList();
  const designRef = useRef(state.design);
  designRef.current = state.design;
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  // 同じ draft オブジェクトの再送は同じ requestId（冪等）。draft が変われば新しい requestId
  const ids = useRef(new WeakMap<DesignPinDraft, string>());
  const rev = state.design.pinRevs?.[`r${DEMO_PIN_REVISION}`];
  const projectId = state.requirements.projectId;

  const run = useCallback((action: DemoPinAction) => {
    const done = applyDemoPin(designRef.current, action);
    if (done.result.ok) { designRef.current = done.design; dispatch(action); }
    return Promise.resolve(done.result);
  }, [dispatch]);

  const binding = useMemo<DesignPinBinding>(() => ({
    pins: list,
    previous: [],
    revStats: rev ? { deletedCount: rev.deletedCount, deletedBy: rev.deletedBy } : null,
    revision: DEMO_PIN_REVISION,
    status: 'requested',
    canWrite: true,
    side,
    loading: false,
    error: null,
    onCreate: (d) => {
      let requestId = ids.current.get(d);
      if (!requestId) { requestId = uuidV4(); ids.current.set(d, requestId); }
      const c = ctxRef.current;
      const screen = d.pageKey === 'top' ? 0 : c.pages.findIndex((p) => p.key === d.pageKey) + 1;
      if (d.pageKey !== 'top' && screen === 0) return Promise.resolve({ ok: false as const, reason: 'not-found' });
      return run({ type: 'pinCreate', requestId, side, variant: d.variant, pageKey: d.pageKey, screen, pageLabel: screenLabelOf(c, screen), device: d.device, x: d.x, y: d.y, text: d.text, at: nowIso() });
    },
    onEdit: (pinId, baseEditSeq, text) => run({ type: 'pinEdit', pinId, baseEditSeq, text, side, at: nowIso() }),
    onResolve: (pinId, resolved) => run({ type: 'pinResolve', pinId, resolved, side, at: nowIso() }),
    onDelete: (pinId) => run({ type: 'pinDelete', pinId, side }),
    onLoadPrevious: () => {},
  }), [list, rev, side, run]);

  return { binding, seenKey: `demo:${projectId}:${side}` };
}
