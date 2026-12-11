// ピンの座標・重なり・新着・件数の純関数（docs/design/DESIGN_PINS_UX.md §3〜§9・PLAN §4.4）。
// 画面⇄論理座標は「論理 px（端末の幅 1280/820/390 で描いた中身の座標）」を正にする（拡大率 s に依らない）。
// 型の import だけ（実体の依存なし。store 等の demo 側を import しない）。
import {
  DESIGN_PIN_MAX_Y, DESIGN_PIN_WIDTH, type DesignPinDevice, type DesignPinSide, type DesignPinVariant,
} from '@/shared/ai/designPins';
import type { DesignPin } from './types';

/** 印の本体の大きさ（画面上の px。拡大率に依らず一定） */
export const PIN_MARKER_SIZE = 28;
/** モード中のクリックをタップとみなす最大の動き（画面上の px。これを超えたらスクロール） */
export const PIN_TAP_SLOP = 8;
/** 矢印キー 1 回の動き（画面上の px）。Shift で大きく */
export const PIN_KEY_STEP = 4;
export const PIN_KEY_STEP_BIG = 20;
/** この近さ（画面上の px）にある印は右上へずらす */
export const PIN_OVERLAP_RADIUS = 12;
export const PIN_OVERLAP_SHIFT = 8;

/** 見ている場所（案・端末・ページ） */
export interface PinLocation { variant: DesignPinVariant; device: DesignPinDevice; pageKey: string }

export const sameLocation = (p: { variant: string; device: string; pageKey: string }, l: PinLocation) =>
  p.variant === l.variant && p.device === l.device && p.pageKey === l.pageKey;

/** 論理座標を範囲の中へ（整数） */
export function clampPosition(device: DesignPinDevice, x: number, y: number): { x: number; y: number } {
  const maxX = DESIGN_PIN_WIDTH[device] - 1;
  return {
    x: Math.min(maxX, Math.max(0, Math.round(Number.isFinite(x) ? x : 0))),
    y: Math.min(DESIGN_PIN_MAX_Y, Math.max(0, Math.round(Number.isFinite(y) ? y : 0))),
  };
}

/**
 * 縮小する箱の左上からの距離（px・py。スクロール量を足した中身の上の距離）→ 論理座標（REQ-PIN-ANC-2）。整数・端末の幅と y の上限に収める。
 * 呼ぶ側は px = clientX - rect.left + scrollLeft * s、py = clientY - rect.top + scrollTop * s を渡す（rect は箱の getBoundingClientRect）
 */
export function toLogical(a: { px: number; py: number; scale: number; device: DesignPinDevice }): { x: number; y: number } {
  const s = a.scale > 0 ? a.scale : 1;
  return clampPosition(a.device, a.px / s, a.py / s);
}

/** 論理座標 → 箱の中の位置（印は scale(1/s) で描くので位置だけ。スクロールは引かない） */
export function toScreen(a: { x: number; y: number; scale: number }): { left: number; top: number } {
  return { left: a.x * a.scale, top: a.y * a.scale };
}

/** キーボードで置く位置（UX §3.3-3）: 見えている範囲の中央（x = 論理幅 / 2、y = scrollTop + 見えている論理高さ / 2） */
export function visibleCenter(device: DesignPinDevice, scrollTop: number, viewHeight: number): { x: number; y: number } {
  return clampPosition(device, DESIGN_PIN_WIDTH[device] / 2, scrollTop + viewHeight / 2);
}

/** 矢印キー 1 回の動き（画面上 4px・Shift で 20px を論理 px に直して丸める。最小 1） */
export function moveByKey(
  pos: { x: number; y: number }, dir: { dx: -1 | 0 | 1; dy: -1 | 0 | 1 }, big: boolean, scale: number, device: DesignPinDevice,
): { x: number; y: number } {
  const step = Math.max(1, Math.round((big ? PIN_KEY_STEP_BIG : PIN_KEY_STEP) / (scale > 0 ? scale : 1)));
  return clampPosition(device, pos.x + dir.dx * step, pos.y + dir.dy * step);
}

/** ピンが見える範囲の上 1/3 に来る scrollTop（一覧から飛ぶとき。負にならない） */
export function scrollTopForPin(y: number, viewHeight: number): number {
  return Math.max(0, Math.round(y - viewHeight / 3));
}

/** ピンが見える範囲の中か（スクロールの要否） */
export function isInView(y: number, scrollTop: number, viewHeight: number): boolean {
  return y >= scrollTop && y <= scrollTop + viewHeight;
}

/** ANC-4: 中身が短くなって y が下端の外へ出たときは下端へ寄せ、ずれの可能性を返す */
export function anchorY(y: number, contentHeight: number): { y: number; drifted: boolean } {
  if (!(contentHeight > 0) || y <= contentHeight) return { y, drifted: false };
  return { y: Math.max(0, Math.round(contentHeight)), drifted: true };
}

export const byPinNo = <T extends { pinNo: number }>(a: T, b: T) => a.pinNo - b.pinNo;
/** クライアントの並び（pinNo 昇順。REQ-PIN-04。入力は変えない） */
export const sortPins = <T extends { pinNo: number }>(pins: readonly T[]): T[] => [...pins].sort(byPinNo);

/**
 * 今の場所のピン（pinNo 昇順）。onlyUnresolved のときも keepId（開いている物）は残す（操作中の物が消えない。UX §5.3）
 */
export function pinsAt(pins: readonly DesignPin[], loc: PinLocation, onlyUnresolved: boolean, keepId?: string | null): DesignPin[] {
  return sortPins(pins.filter((p) => sameLocation(p, loc) && (!onlyUnresolved || !p.resolved || p.id === keepId)));
}

/**
 * 重なり（E-6）: 画面上 12px 以内に番号の小さい印があれば、番号の小さい順に右上へ 8px ずつずらす。
 * 返すのは画面上の px のずれ（本体だけ。先端の位置は動かさない）。ずれの無い印は含めない
 */
export function overlapShifts(pins: readonly { id: string; pinNo: number; x: number; y: number }[], scale: number): Record<string, { dx: number; dy: number }> {
  const s = scale > 0 ? scale : 1;
  const sorted = [...pins].sort(byPinNo);
  const out: Record<string, { dx: number; dy: number }> = {};
  const placed: { id: string; x: number; y: number; k: number }[] = [];
  for (const p of sorted) {
    const near = placed.filter((q) => Math.hypot((q.x - p.x) * s, (q.y - p.y) * s) <= PIN_OVERLAP_RADIUS);
    if (near.length === 0) { placed.push({ id: p.id, x: p.x, y: p.y, k: 0 }); continue; }
    const k = Math.max(...near.map((q) => q.k)) + 1;
    placed.push({ id: p.id, x: p.x, y: p.y, k });
    out[p.id] = { dx: PIN_OVERLAP_SHIFT * k, dy: -PIN_OVERLAP_SHIFT * k };
  }
  return out;
}

/** Firestore の Timestamp・Date・ISO 文字列・{seconds}・数値(ms) → ミリ秒（読めなければ null） */
export function pinTimeMs(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? null : t; }
  if (typeof v === 'object') {
    const o = v as { toMillis?: unknown; seconds?: unknown; _seconds?: unknown };
    if (typeof o.toMillis === 'function') { const n = (o.toMillis as () => unknown).call(v); return typeof n === 'number' && Number.isFinite(n) ? n : null; }
    const sec = typeof o.seconds === 'number' ? o.seconds : typeof o._seconds === 'number' ? o._seconds : null;
    if (sec !== null) return sec * 1000;
  }
  return null;
}
/** formatDateTime に渡す ISO（読めなければ undefined） */
export function pinTimeIso(v: unknown): string | undefined {
  const ms = pinTimeMs(v);
  return ms === null ? undefined : new Date(ms).toISOString();
}

/** 新着（SA-5）: 相手側が最後に本文を書いた（作成・編集）ピンで、最後にこの一覧を開いた時刻より後のもの */
export function isFresh(pin: DesignPin, mySide: DesignPinSide, lastSeenMs: number): boolean {
  if (pin.textSide === mySide) return false;
  const at = pinTimeMs(pin.textAt);
  return at !== null && at > lastSeenMs;
}
/** 新着のピンの id（相手側が最後に本文を書いたもので、lastOpenedAt（ms）より後） */
export function newPinIds(a: { pins: readonly DesignPin[]; side: DesignPinSide; lastOpenedAt: number }): string[] {
  return a.pins.filter((p) => isFresh(p, a.side, a.lastOpenedAt)).map((p) => p.id);
}
export const freshCount = (pins: readonly DesignPin[], mySide: DesignPinSide, lastSeenMs: number): number =>
  pins.filter((p) => !p.resolved && isFresh(p, mySide, lastSeenMs)).length;

/** 「編集済み」を出すか（作成後に本文が編集された） */
export const isEdited = (pin: DesignPin): boolean => pin.editSeq > 1;

export interface PinCounts {
  /** その（案・端末・画面）の未解決 */
  here: number;
  /** この版の全体の未解決 */
  total: number;
}
export function pinCounts(a: { pins: readonly DesignPin[]; variant: string; device: string; screen: number }): PinCounts {
  const open = a.pins.filter((p) => !p.resolved);
  return { here: open.filter((p) => p.variant === a.variant && p.device === a.device && p.screen === a.screen).length, total: open.length };
}
/** 案ごとの未解決（スタジオの案カードの札） */
export const unresolvedOfVariant = (pins: readonly DesignPin[], variant: string): number => pins.filter((p) => !p.resolved && p.variant === variant).length;

export interface OtherPlace extends PinLocation { count: number; pageLabel: string }
/** 「ほかの場所の未解決」: 今の場所以外で未解決のある (案・端末・ページ)。件数の多い順→案・端末・ページの順 */
export function otherPlaces(pins: readonly DesignPin[], loc: PinLocation): OtherPlace[] {
  const m = new Map<string, OtherPlace>();
  for (const p of pins) {
    if (p.resolved || sameLocation(p, loc)) continue;
    const k = `${p.variant}|${p.device}|${p.pageKey}`;
    const cur = m.get(k);
    if (cur) cur.count += 1;
    else m.set(k, { variant: p.variant, device: p.device, pageKey: p.pageKey, pageLabel: p.pageLabel, count: 1 });
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.variant.localeCompare(b.variant) || a.device.localeCompare(b.device) || a.pageKey.localeCompare(b.pageKey));
}

export interface PreviousGroup { revision: number; count: number; places: { variant: string; device: string; pageKey: string; pageLabel: string; pins: DesignPin[] }[] }
/** 前の版のピン: 版ごと（新しい順）→ (案・端末・ページ) ごと（pinNo 昇順） */
export function groupPrevious(previous: readonly DesignPin[]): PreviousGroup[] {
  const revs = new Map<number, DesignPin[]>();
  for (const p of previous) revs.set(p.revision, [...(revs.get(p.revision) ?? []), p]);
  return [...revs.entries()].sort((a, b) => b[0] - a[0]).map(([revision, list]) => {
    const places = new Map<string, PreviousGroup['places'][number]>();
    for (const p of sortPins(list)) {
      const k = `${p.variant}|${p.device}|${p.pageKey}`;
      const cur = places.get(k);
      if (cur) cur.pins.push(p);
      else places.set(k, { variant: p.variant, device: p.device, pageKey: p.pageKey, pageLabel: p.pageLabel, pins: [p] });
    }
    return { revision, count: list.length, places: [...places.values()] };
  });
}

/** 本文の長さ（コードポイント） */
export const pinCharLength = (s: string): number => Array.from(s).length;

export const PIN_POPOVER_WIDTH = 320;

/**
 * 吹き出しの置き場所（UX §5。印の右下が既定。右端・下端で枠の内側へ折り返す＝ANC-5）。
 * 画面上の px で判定する（印・吹き出しは拡大率に依らない大きさ）。viewWidth / viewHeight は箱の見える範囲（論理 px）
 */
export function popoverPlacement(a: {
  x: number; y: number; scale: number; scrollTop: number; viewWidth: number; viewHeight: number; popHeight: number; popWidth?: number;
}): { flipX: boolean; flipY: boolean } {
  const popW = a.popWidth ?? PIN_POPOVER_WIDTH;
  const sx = a.x * a.scale;
  const sy = (a.y - a.scrollTop) * a.scale;
  const vw = a.viewWidth * a.scale;
  const vh = a.viewHeight * a.scale;
  const flipX = sx + 8 + popW > vw && sx > vw - sx;
  // 下に収まらず、上（印の本体の上）に収まるなら上へ
  const flipY = sy + 8 + a.popHeight > vh && sy - PIN_MARKER_SIZE - 8 - a.popHeight >= 0;
  return { flipX, flipY };
}
