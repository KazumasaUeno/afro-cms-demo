/**
 * デザインのピン（F2）の共有契約（IMPL_PLAN_STUDIO_IMAGES_PINS U1。DATA_STUDIO_IMAGES_PINS §6、REQ §7、THREAT SO2-SEC-17〜24）。
 * 純粋な定数・型・関数だけ（React・Firebase を import しない）。callable の入力検査（DB を読まない）と、役割×状態の判定表 pinPolicy を持つ。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す
 */

export const PIN_SCHEMA_VERSION = 1;
export const PIN_VARIANTS = ['minimal', 'premium', 'creative'] as const;
export type PinVariant = (typeof PIN_VARIANTS)[number];
export const PIN_DEVICE_IDS = ['pc1280', 'tablet820', 'phone390'] as const;
export type PinDeviceId = (typeof PIN_DEVICE_IDS)[number];

/** 端末ごとの描画の幅・固定の高さ H・名目の画面の高さ（R-2: 100vh 系の区画を伸ばさないための上書き）。ピンの y は 0〜H−1（D-U5） */
export const PIN_DEVICES: Readonly<Record<PinDeviceId, { label: string; width: number; height: number; screenHeight: number }>> = {
  pc1280: { label: 'パソコン', width: 1280, height: 8000, screenHeight: 800 },
  tablet820: { label: 'タブレット', width: 820, height: 10000, screenHeight: 1180 },
  phone390: { label: 'スマホ', width: 390, height: 14000, screenHeight: 844 },
};
export const PIN_FRAME_HEIGHT: Readonly<Record<PinDeviceId, number>> = { pc1280: 8000, tablet820: 10000, phone390: 14000 };

/** 上限（DATA D-U9） */
export const PIN_LIMITS = {
  textChars: 500,
  revsPerPin: 50,
  perProject: 5000,
  perProjectPerDay: 600,
  perUserPerMinute: 30,
  /** 鍵（文脈 × ページ × 案 × 端末）ごと */
  perKey: 200,
  /** Q1 / Q2 の読み取り上限 */
  readWork: 500,
  readVersion: 200,
  /** 「前の版のピン」を読む旧版の数 */
  previousVersions: 10,
} as const;

/** 案件の削除（purgeStudioAiProject）が消す projects/{pid} 直下のピン関連のコレクション。デプロイの関門が lib の値と照合する（新しいコレクションを足して削除漏れにしない） */
export const DESIGN_PIN_COLLECTIONS = ['designPins', 'designPinEvents', 'designPinStats', 'designPinMeta', 'designPinRate'] as const;

export const PIN_OPS = ['create', 'edit', 'resolve', 'reopen', 'delete'] as const;
export type PinOp = (typeof PIN_OPS)[number];
export type PinStatus = 'open' | 'resolved';
export type PinSide = 'afro' | 'client';

export const PIN_REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const PIN_ID_RE = /^[0-9a-f]{32}$/;
export const PIN_CTX_RE = /^(?:work|r[1-9][0-9]{0,5})$/;
export const PIN_PAGE_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const PIN_ERROR_REASONS = ['archived', 'not-open', 'old-version', 'html-changed', 'limit', 'rate', 'conflict', 'memo-readonly'] as const;

export interface PinCallInput {
  projectId: string; op: PinOp; ctx: string;
  pageKey?: string; variant?: PinVariant; device?: PinDeviceId; x?: number; y?: number; text?: string; requestId?: string;
  pinId?: string; baseSeq?: number; expectHtmlSha?: string;
}

export type PinParse = { ok: true; value: PinCallInput } | { ok: false; field: string; code: 'shape' | 'invalid' | 'too-long' | 'extra-key' | 'range' };

const KEYS: Record<PinOp, { required: readonly string[]; optional: readonly string[] }> = {
  create: { required: ['projectId', 'op', 'ctx', 'pageKey', 'variant', 'device', 'x', 'y', 'text', 'requestId'], optional: ['expectHtmlSha'] },
  edit: { required: ['projectId', 'op', 'ctx', 'pinId', 'baseSeq', 'text'], optional: [] },
  resolve: { required: ['projectId', 'op', 'ctx', 'pinId', 'baseSeq'], optional: [] },
  reopen: { required: ['projectId', 'op', 'ctx', 'pinId', 'baseSeq'], optional: [] },
  delete: { required: ['projectId', 'op', 'ctx', 'pinId', 'baseSeq'], optional: [] },
};

// 制御文字（\n \t 以外）・DEL・C1・双方向制御（U+202A-202E, U+2066-2069）・ゼロ幅/方向マーク（U+200B-200F）。design/memo.ts と同じ規則
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u2028\u2029\u061C\u180E]/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX64 = /^[0-9a-f]{64}$/;

/** x を小数 4 桁へ丸める（保存値） */
export const roundPinX = (x: number): number => Math.round(x * 10_000) / 10_000;

/**
 * callable の入力検査（DB を読まない）。余分なキー（htmlSha・uid・authorSide 等）・x∉[0,1]・NaN・Infinity・y∉[0,H)・整数でない y・device が 3 種以外・
 * 本文の制御文字・500 字超・空は拒否。text は trim して返す。x は 4 桁へ丸める
 */
export function parsePinInput(data: unknown): PinParse {
  if (!isObj(data)) return { ok: false, field: 'data', code: 'shape' };
  const op = data.op;
  if (typeof op !== 'string' || !(PIN_OPS as readonly string[]).includes(op)) return { ok: false, field: 'op', code: 'invalid' };
  const spec = KEYS[op as PinOp];
  for (const k of Object.keys(data)) if (!spec.required.includes(k) && !spec.optional.includes(k)) return { ok: false, field: k, code: 'extra-key' };
  for (const k of spec.required) if (!Object.prototype.hasOwnProperty.call(data, k) || data[k] === undefined) return { ok: false, field: k, code: 'shape' };
  const out: PinCallInput = { projectId: '', op: op as PinOp, ctx: '' };
  if (typeof data.projectId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.projectId)) return { ok: false, field: 'projectId', code: 'invalid' };
  out.projectId = data.projectId;
  if (typeof data.ctx !== 'string' || !PIN_CTX_RE.test(data.ctx)) return { ok: false, field: 'ctx', code: 'invalid' };
  out.ctx = data.ctx;
  if (data.expectHtmlSha !== undefined) {
    if (typeof data.expectHtmlSha !== 'string' || !HEX64.test(data.expectHtmlSha)) return { ok: false, field: 'expectHtmlSha', code: 'invalid' };
    out.expectHtmlSha = data.expectHtmlSha;
  }
  if (op === 'create') {
    if (typeof data.pageKey !== 'string' || !PIN_PAGE_KEY_RE.test(data.pageKey)) return { ok: false, field: 'pageKey', code: 'invalid' };
    if (typeof data.variant !== 'string' || !(PIN_VARIANTS as readonly string[]).includes(data.variant)) return { ok: false, field: 'variant', code: 'invalid' };
    if (typeof data.device !== 'string' || !(PIN_DEVICE_IDS as readonly string[]).includes(data.device)) return { ok: false, field: 'device', code: 'invalid' };
    const device = data.device as PinDeviceId;
    if (typeof data.x !== 'number' || !Number.isFinite(data.x)) return { ok: false, field: 'x', code: 'invalid' };
    if (data.x < 0 || data.x > 1) return { ok: false, field: 'x', code: 'range' };
    if (typeof data.y !== 'number' || !Number.isInteger(data.y)) return { ok: false, field: 'y', code: 'invalid' };
    if (data.y < 0 || data.y >= PIN_FRAME_HEIGHT[device]) return { ok: false, field: 'y', code: 'range' };
    if (typeof data.requestId !== 'string' || !PIN_REQUEST_ID_RE.test(data.requestId)) return { ok: false, field: 'requestId', code: 'invalid' };
    out.pageKey = data.pageKey; out.variant = data.variant as PinVariant; out.device = device; out.x = roundPinX(data.x); out.y = data.y; out.requestId = data.requestId;
  } else {
    if (typeof data.pinId !== 'string' || !PIN_ID_RE.test(data.pinId)) return { ok: false, field: 'pinId', code: 'invalid' };
    if (typeof data.baseSeq !== 'number' || !Number.isInteger(data.baseSeq) || data.baseSeq < 0 || data.baseSeq > 1_000_000) return { ok: false, field: 'baseSeq', code: 'invalid' };
    out.pinId = data.pinId; out.baseSeq = data.baseSeq;
  }
  if (op === 'create' || op === 'edit') {
    if (typeof data.text !== 'string') return { ok: false, field: 'text', code: 'shape' };
    const text = data.text.trim();
    if (text.length === 0 || BAD_CHARS.test(text)) return { ok: false, field: 'text', code: 'invalid' };
    if ([...text].length > PIN_LIMITS.textChars) return { ok: false, field: 'text', code: 'too-long' };
    out.text = text;
  }
  return { ok: true, value: out };
}

/** 表示用: 本文を文字としてだけ扱う（HTML にしない）ための確認。制御・双方向制御を含まない */
export const isPinTextSafe = (t: unknown): t is string => typeof t === 'string' && t.length > 0 && !BAD_CHARS.test(t) && [...t].length <= PIN_LIMITS.textChars;

/** ピン文書の authorKey: sha256("{pid}:{uid}") の入力文字列（hash は呼び出し側。サーバー・テストで同じ式を使う） */
export const pinAuthorKeyInput = (pid: string, uid: string): string => `${pid}:${uid}`;
/** pinId の元: sha256("{pid}:{uid}:{requestId}") の先頭 32 桁（冪等。M-2） */
export const pinIdInput = (pid: string, uid: string, requestId: string): string => `${pid}:${uid}:${requestId}`;

/* ---------------- 役割 × 状態の判定表（REQ §7.2・DATA §6.4。直呼びでも検査する純粋関数） ---------------- */

/** admin ／ internal＝社内の担当開発者 ／ partner＝協力会社の担当開発者 ／ client＝当該案件のお客様 ／ none＝担当外・未ログイン相当 */
export type PinRole = 'admin' | 'internal' | 'partner' | 'client' | 'none';
export type PinMode = 'off' | 'internal' | 'on';

export interface PinPolicyInput {
  op: PinOp;
  role: PinRole;
  /** サーバーの STUDIO_AI_MODE（クライアントの値ではない） */
  mode: PinMode;
  ctx: string;
  archived: boolean;
  /** ctx が版のとき。customerVisible・status（requested / approved / その他）・current（rev === design.revision）。work では省略 */
  version?: { customerVisible: boolean; status: 'requested' | 'approved' | 'other'; current: boolean };
  /** edit / resolve / reopen / delete のとき。status・自分のピンか（authorKey の照合はサーバー） */
  pin?: { status: PinStatus; mine: boolean; /** work のピンで htmlSha が今の案の sha と違う（作り直し後の「前の版のピン」）。解決・未解決に戻すだけ */ stale?: boolean };
}
export type PinPolicyResult =
  | { ok: true; side: PinSide }
  | { ok: false; code: 'permission-denied' | 'failed-precondition'; reason?: 'archived' | 'not-open' | 'old-version' };

const deny = (): PinPolicyResult => ({ ok: false, code: 'permission-denied' });
const pre = (reason: 'archived' | 'not-open' | 'old-version'): PinPolicyResult => ({ ok: false, code: 'failed-precondition', reason });

export function pinPolicy(i: PinPolicyInput): PinPolicyResult {
  if (!(PIN_OPS as readonly string[]).includes(i.op) || !PIN_CTX_RE.test(i.ctx)) return deny();
  const isWork = i.ctx === 'work';
  const needsPin = i.op !== 'create';
  if (needsPin && !i.pin) return deny();
  if (i.role === 'none' || i.role === 'partner') return deny();
  if (!isWork && !i.version) return deny();
  const internal = i.role === 'admin' || i.role === 'internal';
  if (i.role === 'client') {
    if (isWork) return deny(); // お客様のピンは作業中の案に無い（SO2-SEC-17）
    if (i.mode !== 'on') return pre('not-open');
    if (i.archived) return pre('archived');
    const v = i.version!;
    if (!v.customerVisible || v.status !== 'requested' || !v.current) return pre('not-open');
    if (i.op === 'create') return { ok: true, side: 'client' };
    const p = i.pin!;
    if (!p.mine) return deny();
    // 削除は未解決だけ。編集・解決・未解決に戻すは自分のピン（requested の間）
    if (i.op === 'delete' && p.status !== 'open') return pre('not-open');
    return { ok: true, side: 'client' };
  }
  if (!internal) return deny();
  if (i.archived) return pre('archived');
  if (!isWork) {
    const v = i.version!;
    const readOnlyOps = i.op === 'resolve' || i.op === 'reopen';
    if (v.status === 'approved') { if (!readOnlyOps) return pre('not-open'); } // 承認済み: 社内は解決・未解決に戻すだけ
    else if (!v.current || v.status !== 'requested') { if (!readOnlyOps) return pre('old-version'); }
  } else if (i.pin?.stale && i.op !== 'resolve' && i.op !== 'reopen') {
    return pre('old-version'); // 作り直された案の前のピン（work）: 版の古いピンと同じ＝解決・未解決に戻すだけ
  }
  if (needsPin) {
    const p = i.pin!;
    if (i.op === 'edit' && !p.mine) return deny(); // 自分のピンの本文だけ
    if (i.op === 'delete' && i.role === 'internal' && !p.mine) return deny(); // 社内の担当は自分のピンだけ（admin は全部）
  }
  return { ok: true, side: 'afro' };
}
