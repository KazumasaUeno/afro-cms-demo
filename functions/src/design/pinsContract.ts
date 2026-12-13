/**
 * ピン（designPin）の server 側の補助（DATA_STUDIO_IMAGES_PINS §6）。契約（定数・端末・pinPolicy・コレクション）の正は共有 `src/shared/ai/designPins.ts`
 * （scripts/gen-ai-shared.mjs が functions/src/ai/shared/ へ写す）。ここは再公開と、本文・座標の正規化（server だけが使う）だけを持つ（値を二重に持たない）
 */
import { PIN_LIMITS as SHARED_LIMITS, type PinDeviceId } from '../ai/shared/designPins';

export {
  DESIGN_PIN_COLLECTIONS, PIN_CTX_RE, PIN_DEVICES, PIN_DEVICE_IDS, PIN_ID_RE, PIN_OPS, PIN_REQUEST_ID_RE, PIN_VARIANTS, pinPolicy,
  type PinMode, type PinOp, type PinRole, type PinVariant,
} from '../ai/shared/designPins';
export type PinDevice = PinDeviceId;
export const HEX64_RE = /^[0-9a-f]{64}$/;
export const PIN_LIMITS = {
  textMax: SHARED_LIMITS.textChars,
  revsMax: SHARED_LIMITS.revsPerPin,
  projectTotalMax: SHARED_LIMITS.perProject,
  projectDayCreatesMax: SHARED_LIMITS.perProjectPerDay,
  perUserPerMinute: SHARED_LIMITS.perUserPerMinute,
  perKeyMax: SHARED_LIMITS.perKey,
  rateWindowMs: 60_000,
} as const;

import { PIN_DEVICES } from '../ai/shared/designPins';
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


/** JST の日付（日次の作成上限の窓） */
export const jstDay = (ms: number): string => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
