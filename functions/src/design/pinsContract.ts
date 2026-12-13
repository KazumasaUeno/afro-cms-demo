/**
 * ピン（designPin）の契約と純粋な判定（DATA_STUDIO_IMAGES_PINS §6・REQ §7.2・THREAT SO2-SEC-17〜22）。DB を読まない。
 * 注: IMPL_PLAN U1 は同じ内容を `src/shared/ai/designPins.ts`（共有）に置く計画。U8a は server 側だけで先に閉じるため、ここ（functions 内）に置く。
 * 共有側ができたら定数・pinPolicy をそちらへ寄せて、このファイルは re-export にする（値を二重に持たない）
 */
export const PIN_DEVICES = {
  pc1280: { width: 1280, height: 8000, viewport: 800 },
  tablet820: { width: 820, height: 10000, viewport: 1180 },
  phone390: { width: 390, height: 14000, viewport: 844 },
} as const;
export type PinDevice = keyof typeof PIN_DEVICES;
export const PIN_DEVICE_IDS = Object.keys(PIN_DEVICES) as PinDevice[];
export const PIN_VARIANTS = ['minimal', 'premium', 'creative'] as const;
export type PinVariant = (typeof PIN_VARIANTS)[number];
export const PIN_OPS = ['create', 'edit', 'resolve', 'reopen', 'delete'] as const;
export type PinOp = (typeof PIN_OPS)[number];

/** 上限（D-U9。LA 決定 12-13） */
export const PIN_LIMITS = {
  textMax: 500,
  revsMax: 50,
  projectTotalMax: 5000,
  projectDayCreatesMax: 600,
  perUserPerMinute: 30,
  perKeyMax: 200,
  rateWindowMs: 60_000,
} as const;

/** 案件直下のピン関係コレクション（purge の対象。deploy 関門 U0d が functions/lib のこの配列を期待値と照合する）。版のピンは designVersions/{vid}/designPins（別に消す） */
export const DESIGN_PIN_COLLECTIONS = ['designPins', 'designPinEvents', 'designPinStats', 'designPinMeta', 'designPinRate'] as const;

export const PIN_REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const PIN_ID_RE = /^[0-9a-f]{32}$/;
export const PIN_CTX_RE = /^(work|r[1-9][0-9]{0,3})$/;
export const HEX64_RE = /^[0-9a-f]{64}$/;

/** 本文の不正文字: 制御文字（\n \t 以外）・DEL・C1・双方向制御・ゼロ幅・行/段落区切り（memo.ts と同じ規則。DATA §6.2） */
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u2028\u2029\u061C\u180E]/;

/** 本文を検査する（NFC 正規化・trim。不正は null）。1〜500 コードポイント */
export function normalizePinText(raw: unknown): { ok: true; text: string } | { ok: false; code: 'shape' | 'invalid' | 'empty' | 'too-long' } {
  if (typeof raw !== 'string') return { ok: false, code: 'shape' };
  const text = raw.normalize('NFC').trim();
  if (BAD_CHARS.test(text)) return { ok: false, code: 'invalid' };
  const n = [...text].length;
  if (n === 0) return { ok: false, code: 'empty' };
  if (n > PIN_LIMITS.textMax) return { ok: false, code: 'too-long' };
  return { ok: true, text };
}

/** x は 0〜1 の有限数（小数 4 桁へ丸める）、y は 0〜H-1 の整数 */
export function normalizePinPoint(x: unknown, y: unknown, device: PinDevice): { x: number; y: number } | null {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 1) return null;
  if (typeof y !== 'number' || !Number.isInteger(y) || y < 0 || y >= PIN_DEVICES[device].height) return null;
  return { x: Math.round(x * 10_000) / 10_000, y };
}

export type PinRole = 'admin' | 'inhouse' | 'partner' | 'client';
export type PinMode = 'off' | 'internal' | 'on';
export interface PinVersionState {
  /** 版文書の customerVisible（on で作った版だけ true） */
  customerVisible: boolean;
  /** design.status（要約）。none＝要約なし */
  status: 'none' | 'draft' | 'requested' | 'approved' | 'invalid';
  /** rev == design.revision */
  current: boolean;
  /** rev == design.approvedRevision */
  approved: boolean;
}
export interface PinPolicyInput {
  op: PinOp;
  role: PinRole;
  /** サーバーの設定値（クライアントの申告ではない） */
  mode: PinMode;
  ctx: 'work' | 'version';
  ver?: PinVersionState;
  /** create 以外: 対象のピン */
  pin?: { status: 'open' | 'resolved'; isAuthor: boolean };
}
export type PinPolicyResult =
  | { ok: true }
  | { ok: false; code: 'permission-denied' }
  | { ok: false; code: 'failed-precondition'; reason: 'not-open' | 'approved' | 'old-version' };

const denied = { ok: false, code: 'permission-denied' } as const;
const fp = (reason: 'not-open' | 'approved' | 'old-version') => ({ ok: false, code: 'failed-precondition', reason }) as const;

/**
 * 役割 × mode × ctx × 版の状態 × ピンの状態 × 作成者の表（REQ §7.2・DATA §6.4 の判定の順）。archived・htmlSha・上限・rate・baseSeq は呼び出し側
 * - 協力会社: 全拒否（見るだけ。Rules で読める）
 * - mode off: 全員 not-open（機能が止まっている）
 * - お客様: ctx=work は常に permission-denied。mode が on でない・版が customerVisible でない・status≠requested・rev≠現行版 → not-open。編集・解決・未解決に戻す・削除は自分のピンだけ（削除は未解決のみ）
 * - admin・社内: 承認済みの版（rev == approvedRevision）は resolve / reopen だけ。旧版（rev ≠ 現行）は create / edit / delete 不可。編集は自分のピンだけ・削除は admin が全部・社内は自分のピンだけ
 */
export function pinPolicy(i: PinPolicyInput): PinPolicyResult {
  if (i.role === 'partner') return denied;
  if (i.op !== 'create' && !i.pin) return denied;
  if (i.mode === 'off') return fp('not-open');
  if (i.role === 'client') {
    if (i.ctx === 'work') return denied;
    const v = i.ver;
    if (i.mode !== 'on' || !v || !v.customerVisible || v.status !== 'requested' || !v.current || v.approved) return fp('not-open');
    if (i.op === 'create') return { ok: true };
    const p = i.pin as NonNullable<PinPolicyInput['pin']>;
    if (!p.isAuthor) return denied;
    if (i.op === 'delete' && p.status !== 'open') return denied;
    return { ok: true };
  }
  // admin・社内
  if (i.ctx === 'version') {
    const v = i.ver;
    if (!v) return denied;
    const toggle = i.op === 'resolve' || i.op === 'reopen';
    if (v.approved && !toggle) return fp('approved');
    if (!v.current && !toggle) return fp('old-version');
  }
  if (i.op === 'create' || i.op === 'resolve' || i.op === 'reopen') return { ok: true };
  const p = i.pin as NonNullable<PinPolicyInput['pin']>;
  if (i.op === 'edit') return p.isAuthor ? { ok: true } : denied;
  return i.role === 'admin' || p.isAuthor ? { ok: true } : denied; // delete
}

/** JST の日付（日次の作成上限の窓） */
export const jstDay = (ms: number): string => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
