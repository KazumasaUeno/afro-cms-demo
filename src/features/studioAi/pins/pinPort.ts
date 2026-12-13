/**
 * ピンの画面部品が使う読み書きの口（IMPL_PLAN_STUDIO_IMAGES_PINS U9。実体は U10 が designPin callable と Firestore の Q1〜Q4 で配線する）。
 * 画面部品は Firebase を import しない（このインターフェースだけに依存する）。権限・上限・順序の判定はサーバー（designPin）が持つ
 */
import type { PinCallInput, PinDeviceId, PinVariant } from '@/shared/ai/designPins';
import type { PinView } from './pinGeometry';

export interface PinLocationQuery { ctx: string; pageKey: string; variant: PinVariant; device: PinDeviceId }

export interface DesignPinsPort {
  /** Q1 / Q2: その場所（ctx・ページ・案・端末）のピン（作成順）。失敗は reject（画面は error 状態） */
  list(q: PinLocationQuery): Promise<PinView[]>;
  /** Q3: 前の版のピン（社内・必要なときだけ。新しい 10 版まで）。無い・使えないときは空 */
  listPrevious(q: Omit<PinLocationQuery, 'ctx'>): Promise<PinView[]>;
  /** designPin callable。失敗は Error（reason を持てば画面が文言に変える） */
  call(input: PinCallInput): Promise<void>;
}

/** 失敗から reason を取り出す（HttpsError の details.reason または reason） */
export function pinFailureReason(e: unknown): string | null {
  const o = e as { reason?: unknown; details?: { reason?: unknown } } | null;
  const r = o?.details?.reason ?? o?.reason;
  return typeof r === 'string' ? r : null;
}
