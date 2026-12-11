/**
 * デザイン ピンメモ（第 2 段階）の契約（docs/design/PLAN_DESIGN_PINS.md §4。U1）。定数・入出力の型・本文の検査・型ガード。
 * クライアントとサーバーで共有。正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（手で直さない）。
 * 外部の import を持たない（純粋。Firestore の Timestamp は unknown で受ける）。
 */

/** 端末（UD-4。幅は previews/shared.tsx の DEVICE_WIDTH と一致させる＝designPinsContract テスト） */
export const DESIGN_PIN_DEVICES = ['pc', 'tablet', 'phone'] as const;
export type DesignPinDevice = (typeof DESIGN_PIN_DEVICES)[number];
export const DESIGN_PIN_VARIANTS = ['minimal', 'creative', 'premium'] as const;
export type DesignPinVariant = (typeof DESIGN_PIN_VARIANTS)[number];
export const DESIGN_PIN_SIDES = ['afro', 'client'] as const;
export type DesignPinSide = (typeof DESIGN_PIN_SIDES)[number];

/** 論理 px（画面の倍率に依らない）。x は 0 ≦ x < 幅、y は 0 ≦ y ≦ PIN_MAX_Y */
export const DESIGN_PIN_WIDTH: Record<DesignPinDevice, number> = { pc: 1280, tablet: 820, phone: 390 };
export const DESIGN_PIN_MAX_Y = 20000;
/** 本文: 1〜500 コードポイント・20 行以内 */
export const DESIGN_PIN_TEXT_MAX = 500;
export const DESIGN_PIN_TEXT_LINES = 20;
/** 上限（SA-3。[TARGET]）: 版あたり 200 件・(案×端末×画面) あたり 50 件・版あたりの累計作成 1,000 件 */
export const DESIGN_PIN_LIMIT_PER_REV = 200;
export const DESIGN_PIN_LIMIT_PER_KEY = 50;
export const DESIGN_PIN_CREATED_TOTAL_MAX = 1000;
/** 回数（MUST-R1。F-08: 1 人 31 回目/分・案件 601 回目/日 で拒否） */
export const DESIGN_PIN_RATE_PER_USER_MIN = 30;
export const DESIGN_PIN_RATE_PER_PROJECT_DAY = 600;
/** demo（§4.5）: 版は無いので常に 1。件数は案件あたり 50 */
export const DEMO_PIN_REVISION = 1;
export const DEMO_PIN_LIMIT = 50;

/** 画面の番号: 0＝トップ、1..n＝版の pages の添字＋1（C-3。ページは案あたり最大 2） */
export const DESIGN_PIN_MAX_SCREEN = 2;

/** pageKey: `top` か、サイトマップのノード ID の形（C-7）。callable 側で版の pages[].key への実在も必ず照合する */
export const DESIGN_PIN_PAGE_KEY_RE = /^(top|[a-z0-9][a-z0-9-]{0,63})$/;
/** pinId（Firestore の自動 ID） */
export const DESIGN_PIN_ID_RE = /^[A-Za-z0-9]{20}$/;
/** requestId（UUID v4 の形。冪等キー） */
export const DESIGN_PIN_REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * 本文に入れてはいけない文字（C-8。メモ saveDesignMemo の BAD_CHARS と同じ値＝1 文字も変えない）:
 * U+0000-0008, 000B-001F, 007F-009F, 200B-200F, 202A-202E, 2060-2069, FEFF, 2028, 2029, 061C, 180E（改行 LF とタブは許す）
 */
// eslint-disable-next-line no-control-regex
export const DESIGN_TEXT_BAD_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u2028\u2029\u061C\u180E]/;

export type PinTextCheck = { ok: true; text: string } | { ok: false; code: 'empty' | 'too-long' | 'too-many-lines' | 'bad-chars' | 'type' };

/** 本文の検査（CRLF→LF・前後の空白を除いたうえで）。DB を読まない。返す text が保存する形 */
export function checkPinText(raw: unknown): PinTextCheck {
  if (typeof raw !== 'string') return { ok: false, code: 'type' };
  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (text.length === 0) return { ok: false, code: 'empty' };
  if (DESIGN_TEXT_BAD_CHARS.test(text)) return { ok: false, code: 'bad-chars' };
  if (Array.from(text).length > DESIGN_PIN_TEXT_MAX) return { ok: false, code: 'too-long' };
  if (text.split('\n').length > DESIGN_PIN_TEXT_LINES) return { ok: false, code: 'too-many-lines' };
  return { ok: true, text };
}

/** designPinRevs.byKey のキー `{variant}|{device}|{screen}`（C-3。列挙値と数字だけ）。不正なら null */
export function pinKeyOf(variant: unknown, device: unknown, screen: unknown): string | null {
  if (!(DESIGN_PIN_VARIANTS as readonly unknown[]).includes(variant)) return null;
  if (!(DESIGN_PIN_DEVICES as readonly unknown[]).includes(device)) return null;
  if (typeof screen !== 'number' || !Number.isInteger(screen) || screen < 0 || screen > DESIGN_PIN_MAX_SCREEN) return null;
  return `${variant as string}|${device as string}|${screen}`;
}

/** 位置の範囲検査（整数・x は端末の幅の内側・y は 0..PIN_MAX_Y） */
export function pinPositionOk(device: DesignPinDevice, x: unknown, y: unknown): boolean {
  return typeof x === 'number' && typeof y === 'number' && Number.isInteger(x) && Number.isInteger(y)
    && x >= 0 && x < DESIGN_PIN_WIDTH[device] && y >= 0 && y <= DESIGN_PIN_MAX_Y;
}

/* ---------- callable designPin（PLAN §4.2。これ以外のキーは invalid-argument） ---------- */

export type DesignPinOp = 'create' | 'edit' | 'resolve' | 'delete';
export interface DesignPinCreateInput { op: 'create'; projectId: string; requestId: string; revision: number; variant: DesignPinVariant; pageKey: string; device: DesignPinDevice; x: number; y: number; text: string }
export interface DesignPinEditInput { op: 'edit'; projectId: string; pinId: string; baseEditSeq: number; text: string }
export interface DesignPinResolveInput { op: 'resolve'; projectId: string; pinId: string; resolved: boolean }
export interface DesignPinDeleteInput { op: 'delete'; projectId: string; pinId: string }
export type DesignPinInput = DesignPinCreateInput | DesignPinEditInput | DesignPinResolveInput | DesignPinDeleteInput;
export interface DesignPinCreateOutput { pinId: string; pinNo: number; replayed: boolean }
export interface DesignPinEditOutput { editSeq: number }
export interface DesignPinResolveOutput { resolved: boolean; changed: boolean }
export interface DesignPinDeleteOutput { deleted: true }
export type DesignPinOutput = DesignPinCreateOutput | DesignPinEditOutput | DesignPinResolveOutput | DesignPinDeleteOutput;
/** callable ごとの入力キー（これ以外は invalid-argument） */
export const DESIGN_PIN_INPUT_KEYS = {
  create: ['op', 'projectId', 'requestId', 'revision', 'variant', 'pageKey', 'device', 'x', 'y', 'text'],
  edit: ['op', 'projectId', 'pinId', 'baseEditSeq', 'text'],
  resolve: ['op', 'projectId', 'pinId', 'resolved'],
  delete: ['op', 'projectId', 'pinId'],
} as const;

/* ---------- 文書（PLAN §4.1。uid・名前・メールを入れない） ---------- */

/** projects/{pid}/designPins/{pinId}。createdAt などの時刻は Firestore の Timestamp（ここでは unknown。読む側で変換） */
export interface DesignPinDoc {
  schemaVersion: 1;
  revision: number;
  variant: DesignPinVariant;
  pageKey: string;
  screen: number;
  pageLabel: string;
  device: DesignPinDevice;
  x: number;
  y: number;
  pinNo: number;
  text: string;
  resolved: boolean;
  side: DesignPinSide;
  createdAt: unknown;
  updatedAt: unknown;
  editSeq: number;
  textSide: DesignPinSide;
  textAt: unknown;
  resolvedSide?: DesignPinSide;
  resolvedAt?: unknown;
}

/** projects/{pid}/designPinRevs/r{N} */
export interface DesignPinRevDoc {
  schemaVersion: 1;
  revision: number;
  nextPinNo: number;
  activeCount: number;
  byKey: Record<string, number>;
  deletedCount: number;
  deletedBy: { afro: number; client: number };
  createdTotal: number;
  updatedAt: unknown;
}

const isInt = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 型ガード（MUST-X2）。型の合わない文書は null（画面は描かない）。文書の本文は React のテキストとしてだけ描く。
 * Rules は書き込みを全拒否なので、ここは「サーバーが書いた文書が将来の版で形を変えた／壊れた」ときの防御。
 */
export function pinDocOf(raw: unknown): DesignPinDoc | null {
  if (!isRec(raw)) return null;
  const r = raw;
  if (r.schemaVersion !== 1) return null;
  if (!isInt(r.revision, 1) || !isInt(r.pinNo, 1) || !isInt(r.editSeq, 1) || !isInt(r.screen, 0, DESIGN_PIN_MAX_SCREEN)) return null;
  if (!(DESIGN_PIN_VARIANTS as readonly unknown[]).includes(r.variant)) return null;
  if (!(DESIGN_PIN_DEVICES as readonly unknown[]).includes(r.device)) return null;
  if (!(DESIGN_PIN_SIDES as readonly unknown[]).includes(r.side) || !(DESIGN_PIN_SIDES as readonly unknown[]).includes(r.textSide)) return null;
  if (typeof r.pageKey !== 'string' || !DESIGN_PIN_PAGE_KEY_RE.test(r.pageKey)) return null;
  if (typeof r.pageLabel !== 'string' || r.pageLabel.length > 60) return null;
  if (typeof r.text !== 'string' || r.text.length === 0 || r.text.length > DESIGN_PIN_TEXT_MAX * 2) return null;
  if (typeof r.resolved !== 'boolean') return null;
  if (r.resolvedSide !== undefined && !(DESIGN_PIN_SIDES as readonly unknown[]).includes(r.resolvedSide)) return null;
  if (!pinPositionOk(r.device as DesignPinDevice, r.x, r.y)) return null;
  return r as unknown as DesignPinDoc;
}

/** 版ごとの集計文書の型ガード（不正なら null） */
export function pinRevDocOf(raw: unknown): DesignPinRevDoc | null {
  if (!isRec(raw) || raw.schemaVersion !== 1) return null;
  if (!isInt(raw.revision, 1) || !isInt(raw.nextPinNo, 1) || !isInt(raw.activeCount, 0) || !isInt(raw.deletedCount, 0) || !isInt(raw.createdTotal, 0)) return null;
  if (!isRec(raw.byKey) || !Object.values(raw.byKey).every((n) => isInt(n, 0))) return null;
  const d = raw.deletedBy;
  if (!isRec(d) || !isInt(d.afro, 0) || !isInt(d.client, 0)) return null;
  return raw as unknown as DesignPinRevDoc;
}
