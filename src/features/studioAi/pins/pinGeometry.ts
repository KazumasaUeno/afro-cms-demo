/**
 * ピンの画面部品の純粋ロジック（IMPL_PLAN_STUDIO_IMAGES_PINS U9。DATA §6.2・§6.6、REQ AC-P-02・04・10・14、THREAT SO2-SEC-20・21）。
 * React・Firebase を import しない（tests/unit/pinGeometry.test.mjs が直接 import する）。
 * 描画の考え方: 案の iframe は端末ごとの**固定の高さ H** で描き、外側の箱がスクロールする。透明な層がクリックを受け、
 * x＝箱の幅に対する比（0〜1）・y＝端末の幅で描いた文書の上端からの px（整数。0〜H−1）として保存する（縮尺 s に依らない）
 */
import {
  PIN_DEVICES, PIN_DEVICE_IDS, PIN_LIMITS, PIN_REQUEST_ID_RE, isPinTextSafe, pinPolicy, roundPinX,
  type PinCallInput, type PinDeviceId, type PinMode, type PinPolicyInput, type PinRole, type PinStatus, type PinSide, type PinVariant,
} from '@/shared/ai/designPins';

export type { PinDeviceId, PinRole, PinMode };

/** 画面に出すピン 1 件（サーバーの文書から画面用に写したもの。uid・authorKey は持たない） */
export interface PinView {
  id: string;
  pageKey: string;
  variant: PinVariant;
  device: PinDeviceId;
  ctx: string;
  htmlSha: string;
  x: number;
  y: number;
  text: string;
  status: PinStatus;
  authorSide: PinSide;
  /** 自分のピンか（authorKey の照合は呼び出し側） */
  mine: boolean;
  seq: number;
  createdAt: number;
}

export interface DeviceFrame { width: number; height: number; screenHeight: number; label: string }
export const deviceFrame = (d: PinDeviceId): DeviceFrame => PIN_DEVICES[d];

/** 欄の幅 → 縮尺 s（描画幅 W を欄に収める。拡大はしない）。幅が測れないときは 1 */
export function stageScale(containerWidth: number, device: PinDeviceId): number {
  const w = PIN_DEVICES[device].width;
  if (!(containerWidth > 0)) return 1;
  return Math.min(1, containerWidth / w);
}

/** 外側の箱（W×s・H×s）の大きさ。LiveFrame はこの箱の幅から同じ s を得て、iframe を W×H で描く（agentId は渡さない） */
export function stageBox(device: PinDeviceId, scale: number): { width: number; height: number } {
  const f = PIN_DEVICES[device];
  return { width: f.width * scale, height: f.height * scale };
}

/**
 * 層（箱の左上が原点）の上のクリック位置 → ピンの座標。px・py は箱の左上からの距離（clientX − rect.left。rect はスクロール後の位置なので
 * スクロール量は足さない）。x＝px/(W×s)（0〜1・小数 4 桁）、y＝floor(py/s)（整数）。箱の外・y ≥ H（下端より下）は null（置かせない）
 */
export function clickToPin(a: { px: number; py: number; scale: number; device: PinDeviceId }): { x: number; y: number } | null {
  const f = PIN_DEVICES[a.device];
  const s = a.scale > 0 ? a.scale : 1;
  if (![a.px, a.py].every(Number.isFinite)) return null;
  const boxW = f.width * s;
  if (a.px < 0 || a.px > boxW || a.py < 0) return null;
  const y = Math.floor(a.py / s);
  if (y < 0 || y >= f.height) return null;
  return { x: roundPinX(Math.min(1, Math.max(0, a.px / boxW))), y };
}

/** ピン → 箱の中の位置（px。層は箱と一緒にスクロールするのでスクロール量は引かない） */
export function pinToBox(p: { x: number; y: number }, scale: number, device: PinDeviceId): { left: number; top: number } {
  const f = PIN_DEVICES[device];
  return { left: p.x * f.width * scale, top: p.y * scale };
}

/** 座標入力（キーボード・AC-P-14）: x は 0〜100 の %、y は px。範囲外・非数・小数の y は null */
export function parseCoordInput(xPercent: unknown, y: unknown, device: PinDeviceId): { x: number; y: number } | null {
  const xn = typeof xPercent === 'string' ? Number(xPercent.trim() === '' ? NaN : xPercent) : xPercent;
  const yn = typeof y === 'string' ? Number(y.trim() === '' ? NaN : y) : y;
  if (typeof xn !== 'number' || typeof yn !== 'number' || !Number.isFinite(xn) || !Number.isFinite(yn)) return null;
  if (xn < 0 || xn > 100 || !Number.isInteger(yn) || yn < 0 || yn >= PIN_DEVICES[device].height) return null;
  return { x: roundPinX(xn / 100), y: yn };
}

/** 一覧の項目からそのピンの位置へ移る（キーボード）: 外側の箱の scrollTop（ピンが見える範囲の上から 1/4 の位置に来る） */
export function scrollTopForPin(p: { y: number }, scale: number, viewHeight: number): number {
  return Math.max(0, Math.round(p.y * scale - viewHeight / 4));
}

/**
 * 今の HTML のピンと前の HTML（旧版・作り直し前）のピンに分ける（AC-P-04・DATA §6.6）。
 * 位置に出すのは pageKey・variant・device が見ている場所と同じで、htmlSha が今表示している HTML の sha と一致するもの。
 * それ以外（別の場所のピンは除外。同じ場所で htmlSha が違うものは「前の版のピン」）。curSha が不明なら全部を前のピン側へ（位置に置かない）
 */
export function splitPins(
  pins: readonly PinView[],
  at: { pageKey: string; variant: PinVariant; device: PinDeviceId; curSha: string | null },
): { current: PinView[]; previous: PinView[] } {
  const current: PinView[] = [];
  const previous: PinView[] = [];
  for (const p of pins) {
    if (p.pageKey !== at.pageKey || p.variant !== at.variant || p.device !== at.device) continue;
    if (at.curSha && p.htmlSha === at.curSha) current.push(p); else previous.push(p);
  }
  const byTime = (a: PinView, b: PinView) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  return { current: current.sort(byTime), previous: previous.sort(byTime) };
}

/** ピン番号（一覧と印で同じ番号。作成順の 1 始まり） */
export const pinNumber = (list: readonly PinView[], id: string): number => list.findIndex((p) => p.id === id) + 1;

/** 未解決の件数 */
export const countOpen = (pins: readonly PinView[]): number => pins.filter((p) => p.status === 'open').length;

/** 端末切替の選択肢 */
export const DEVICE_CHOICES: readonly { id: PinDeviceId; label: string; width: number }[] = PIN_DEVICE_IDS.map((id) => ({ id, label: PIN_DEVICES[id].label, width: PIN_DEVICES[id].width }));

/**
 * ピンモードの srcdoc にだけ足す上書き CSS（R-2）。固定の高さ H で描くと `min-h-screen`・`h-screen`・`100vh` 系の区画が数千 px に伸びるため、
 * 名目の画面の高さへ上書きする。`<head>` の直後（無ければ先頭）へ入れる。CSP（style-src 'unsafe-inline'）で許可済み。inline style の 100vh は残る（R-2 の実測対象）
 */
export function pinViewportOverride(device: PinDeviceId): string {
  const h = PIN_DEVICES[device].screenHeight;
  return `<style data-pin-vh>.min-h-screen,.min-h-dvh,.min-h-svh,.min-h-lvh{min-height:${h}px!important}.h-screen,.h-dvh,.h-svh,.h-lvh{height:${h}px!important}.max-h-screen,.max-h-dvh{max-height:${h}px!important}</style>`;
}
export function withPinViewport(html: string, device: PinDeviceId): string {
  const style = pinViewportOverride(device);
  const m = /<head\b[^>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + style + html.slice(m.index + m[0].length);
  const d = /^\s*<!doctype[^>]*>/i.exec(html);
  return d ? d[0] + style + html.slice(d[0].length) : style + html;
}

/* ---------------- 本文・新規作成の検査（callable へ送る前の画面側の検査。正はサーバーの parsePinInput） ---------------- */

export interface PinTextCheck { ok: boolean; count: number; reason: 'empty' | 'too-long' | 'bad-char' | null }
/** 本文（trim 後 1〜500 字・制御文字／双方向制御なし）。数えるのはコードポイント */
export function checkPinText(raw: string): PinTextCheck {
  const t = typeof raw === 'string' ? raw.trim() : '';
  const count = [...t].length;
  if (count === 0) return { ok: false, count, reason: 'empty' };
  if (count > PIN_LIMITS.textChars) return { ok: false, count, reason: 'too-long' };
  if (!isPinTextSafe(t)) return { ok: false, count, reason: 'bad-char' };
  return { ok: true, count, reason: null };
}

/** 作成の requestId（冪等の鍵。16〜64 字の乱数。同じ下書きの再送は同じ値を使う）。rand は注入できる（テスト用） */
export function newPinRequestId(rand: (n: number) => Uint8Array = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))): string {
  const id = Array.from(rand(16), (b) => b.toString(16).padStart(2, '0')).join('');
  return PIN_REQUEST_ID_RE.test(id) ? id : '';
}

/* ---------------- 政策の表示（置ける / 読むだけ。サーバーの pinPolicy と同じ表を画面でも使う。権限の境界はサーバー） ---------------- */

export type PinReadOnlyReason = 'role' | 'mode' | 'archived' | 'not-open' | 'old-version' | null;
export interface PinAccess {
  canCreate: boolean;
  readOnlyReason: PinReadOnlyReason;
  /** 行ごとの操作（編集・解決・削除）の判定に使う入力（pinAccessOf が付ける。無ければ行の操作は出さない）。権限の境界はサーバー */
  policy?: Omit<PinPolicyInput, 'op' | 'pin'>;
}

/** 画面の表示用: このときピンを置けるか。読むだけなら理由。pinPolicy の create を呼ぶ（協力会社・担当外は role） */
export function pinAccess(i: Omit<PinPolicyInput, 'op' | 'pin'>): PinAccess {
  if (i.role === 'partner' || i.role === 'none') return { canCreate: false, readOnlyReason: 'role' };
  const r = pinPolicy({ ...i, op: 'create' });
  if (r.ok) return { canCreate: true, readOnlyReason: null };
  if (r.code === 'permission-denied') return { canCreate: false, readOnlyReason: 'role' };
  if (i.role === 'client' && i.mode !== 'on') return { canCreate: false, readOnlyReason: 'mode' };
  return { canCreate: false, readOnlyReason: r.reason ?? 'not-open' };
}

/** pinAccess に、行ごとの判定用の入力（policy）を付ける（画面の入り口はこちらを使う） */
export const pinAccessOf = (i: Omit<PinPolicyInput, 'op' | 'pin'>): PinAccess => ({ ...pinAccess(i), policy: i });

export interface PinRowOps { toggle: boolean; edit: boolean; delete: boolean }
const NO_OPS: PinRowOps = { toggle: false, edit: false, delete: false };
/**
 * ピン 1 件に対して今の画面から出す操作（pinPolicy の判定表。サーバーが最終判定）。
 * 別の版（pin.ctx が今の ctx と違う＝前の版のピン）と、作り直された案の前のピン（work で htmlSha ≠ curSha）は解決・未解決に戻すだけ（Q-1: 版は status=other・current=false として判定）
 */
export function pinRowOps(access: PinAccess, pin: PinView, ctx: string, curSha?: string | null): PinRowOps {
  const base = access.policy;
  if (!base) return NO_OPS;
  const other = pin.ctx !== ctx;
  const input = other ? { ...base, ctx: pin.ctx, version: { customerVisible: false, status: 'other' as const, current: false } } : base;
  // 作業中の案で htmlSha が今の案と違う（作り直し後の「前の版のピン」）は解決・未解決に戻すだけ。curSha=null（今の sha が不明）も同じ。curSha を渡さない呼び出しは判定しない
  const stale = !other && ctx === 'work' && curSha !== undefined && pin.htmlSha !== curSha;
  const ok = (op: PinCallInput['op']) => pinPolicy({ ...input, op, pin: { status: pin.status, mine: pin.mine, stale } }).ok;
  return { toggle: ok(pin.status === 'resolved' ? 'reopen' : 'resolve'), edit: ok('edit'), delete: ok('delete') };
}

/** edit / resolve / reopen / delete の callable 入力（ctx は**そのピンの置き場**・baseSeq はそのピンの seq。余分なキーを足さない） */
export function buildPinOpInput(op: 'edit' | 'resolve' | 'reopen' | 'delete', a: { projectId: string; pin: Pick<PinView, 'id' | 'ctx' | 'seq'>; text?: string }): PinCallInput {
  const base: PinCallInput = { projectId: a.projectId, op, ctx: a.pin.ctx, pinId: a.pin.id, baseSeq: a.pin.seq };
  return op === 'edit' ? { ...base, text: (a.text ?? '').trim() } : base;
}

/** 作業中の案の「今の HTML の sha」: ページ文書の curSha（hex64）。無い古いページは保存された案の文書の htmlSha256 から補う。どちらも無ければ null（ピンを置けない） */
export function effectiveWorkSha(curSha: unknown, slotSha: unknown): string | null {
  const hex = /^[0-9a-f]{64}$/;
  if (typeof curSha === 'string' && hex.test(curSha)) return curSha;
  return typeof slotSha === 'string' && hex.test(slotSha) ? slotSha : null;
}

export const PIN_READONLY_TEXT: Record<Exclude<PinReadOnlyReason, null>, string> = {
  role: 'この画面では、ピンを見ることだけできます',
  mode: 'ピンはまだ受け付けていません',
  archived: 'この案件は保管中のため、ピンは見るだけです',
  'not-open': 'この版ではピンを置けません（見るだけです）',
  'old-version': '前の版のため、ピンは見るだけです（解決の切り替えだけできます）',
};

/** サーバーの失敗理由（failed-precondition などの reason）→ 画面の文言（本文・座標は出さない） */
export const PIN_ERROR_TEXT: Record<string, string> = {
  archived: 'この案件は保管中のため、変更できません',
  'not-open': 'この版は今、ピンを受け付けていません',
  'old-version': '前の版のため、変更できません',
  'html-changed': '案が作り直されました。読み込み直してから、もう一度置いてください',
  limit: 'ピンの数の上限に達しました',
  rate: '短い時間に操作しすぎました。少し待ってからお試しください',
  conflict: '他の人が先に変更しました。読み込み直してください',
  state: '状態がすでに変わっています。読み込み直してください',
  'memo-readonly': 'メモは読むだけになりました。ピンをお使いください',
};
export const PIN_NO_SHA_TEXT = 'この案は作り直すとピンを置けます';
export const pinErrorText = (reason: unknown): string => (typeof reason === 'string' && PIN_ERROR_TEXT[reason]) || 'ピンを保存できませんでした。時間をおいてもう一度お試しください';
