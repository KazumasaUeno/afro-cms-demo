import { checkPinText, pinDocOf, pinRevDocOf, type DesignPinInput } from '@/shared/ai/designPins';
import type { DesignPin, DesignPinReadOnlyReason, DesignPinRevStats } from '@/features/design/pins/types';
import { PIN_TEXT } from '@/features/design/pins/pinText';
import { designCallableError } from './design';

/**
 * live のピンメモ（PLAN_DESIGN_PINS §5 U5）の純関数。React・Firebase の実体を import しない（tests/unit/liveDesignPins.test.mjs が直接読む）。
 * 読む文書は型ガード（pinDocOf・pinRevDocOf。MUST-X2）を通したものだけ。書き込みはすべて callable designPin（クライアントは Rules で全拒否）。権限の実体は Rules と callable
 */

type PinRole = 'admin' | 'developer' | 'client';
type PinStatus = 'draft' | 'requested' | 'approved';

/** 購読の張り直しのキー（status だけ変わっても張り直す。impact h・お客様の Rules は status を見る） */
export const pinSubscriptionKey = (a: { projectId: string; status: string; revision: number }): string => `${a.projectId}:${a.status}:${a.revision}`;

/**
 * 読む対象。read=false は購読しない（binding は出す＝書きかけを失わない・「下書きにはピンを置けません」を出す）。
 * お客様は依頼中・承認済みの間だけ読める（Rules）。下書きは、担当・管理者だけが「いま表示している版」のピンを読むだけ。revision が決まらなければ null（ピンの画面を出さない）
 */
export function pinTarget(a: {
  role: PinRole; summary: { status: PinStatus; revision: number } | null; shownRevision: number | null;
}): { status: PinStatus; revision: number; read: boolean } | null {
  const s = a.summary;
  if (!s) return null;
  if (s.status === 'requested' || s.status === 'approved') return s.revision >= 1 ? { status: s.status, revision: s.revision, read: true } : null;
  const revision = a.shownRevision ?? s.revision;
  if (!Number.isInteger(revision) || revision < 1) return null;
  return { status: 'draft', revision, read: a.role !== 'client' && a.shownRevision !== null };
}

/**
 * 置けるか（サーバーと同じ条件。UD-9）: 管理者・担当の開発者（所属を問わない）・依頼中／承認済みのお客様。アーカイブ中は誰も置けない。
 * 担当かどうかの実体は Rules（担当でなければピンは読めず、この関数に届かない）。表示の出し分けだけ
 */
export function pinAccess(a: { role: PinRole; archived: boolean; status: PinStatus }): { canWrite: boolean; readOnlyReason?: DesignPinReadOnlyReason } {
  if (a.archived) return { canWrite: false, readOnlyReason: 'archived' };
  if (a.status === 'draft') return { canWrite: false, readOnlyReason: a.role === 'client' ? 'adjusting' : 'draft' };
  return { canWrite: true };
}

/** 読んだ文書 → 画面のピン（型ガードを通らなければ null＝描かない） */
export function pinFromDoc(id: string, data: unknown): DesignPin | null {
  const d = pinDocOf(data);
  return d ? { ...d, id } : null;
}

/** 文書の一覧 → pinNo 昇順（並びはクライアント。複合 Index を作らない） */
export function pinsFromDocs(docs: readonly { id: string; data: unknown }[]): DesignPin[] {
  const out: DesignPin[] = [];
  for (const d of docs) {
    const p = pinFromDoc(d.id, d.data);
    if (p) out.push(p);
  }
  return out.sort((a, b) => a.pinNo - b.pinNo);
}

/** designPinRevs/r{N} → 画面の集計（無い・壊れていれば null） */
export function revStatsFromDoc(data: unknown): DesignPinRevStats | null {
  const d = pinRevDocOf(data);
  return d ? { deletedCount: d.deletedCount, deletedBy: d.deletedBy } : null;
}

/* ---------- 失敗の文言 ---------- */

const codeOf = (e: unknown) => String((e as { code?: string })?.code ?? '').replace(/^functions\//, '');
const reasonOf = (e: unknown): string => {
  const d = (e as { details?: unknown })?.details;
  const r = d && typeof d === 'object' ? (d as { reason?: unknown }).reason : undefined;
  return typeof r === 'string' ? r : '';
};

/**
 * callable designPin の失敗 → 利用者向けの文言。resource-exhausted はピンの文言（AI の文言にしない。designCallableError の resource-exhausted は AI のまま）、
 * not-found・version-changed もピンの文言。それ以外は designCallableError に渡す（コードをそのまま出さない）
 */
export function pinCallableError(e: unknown): Error {
  const code = codeOf(e);
  const reason = reasonOf(e);
  if (code === 'resource-exhausted') {
    return new Error(reason === 'pin-limit' ? PIN_TEXT.failPinLimit : reason === 'pin-limit-key' ? PIN_TEXT.failPinLimitKey : PIN_TEXT.failRate);
  }
  if (code === 'not-found') return new Error(PIN_TEXT.failNotFound);
  if (code === 'failed-precondition' && reason === 'version-changed') return new Error(PIN_TEXT.failVersionChanged);
  return designCallableError(e);
}

/** binding の結果の reason（pinText.ts の画面文言のキー。キーに無い失敗は利用者向けの文をそのまま返す） */
export function pinFailReason(e: unknown): string {
  const code = codeOf(e);
  const reason = reasonOf(e);
  if (code === 'aborted') return 'conflict';
  if (code === 'not-found') return 'not-found';
  if (code === 'failed-precondition' && (reason === 'version-changed' || reason === 'archived' || reason === 'state')) return reason;
  if (code === 'resource-exhausted') return reason === 'pin-limit' || reason === 'pin-limit-key' ? reason : 'rate';
  return pinCallableError(e).message;
}

/** 本文の検査の失敗 → 画面の文 */
const TEXT_FAIL: Record<string, string> = {
  empty: PIN_TEXT.empty, 'too-long': PIN_TEXT.tooLong, 'too-many-lines': PIN_TEXT.tooManyLines, 'bad-chars': PIN_TEXT.invalid, type: PIN_TEXT.empty,
};
/** 送る前の先回り（正はサーバー）。ok なら保存する形の本文 */
export function pinTextToSend(raw: string): { ok: true; text: string } | { ok: false; reason: string } {
  const c = checkPinText(raw);
  return c.ok ? c : { ok: false, reason: TEXT_FAIL[c.code] ?? PIN_TEXT.failOther };
}

/* ---------- 作成の冪等キー ---------- */

const requestIds = new WeakMap<object, string>();
/** 下書きの object ごとに 1 つの requestId（同じ下書きの再送＝同じ ID。サーバーが重複を無視する。別の下書きは別 ID） */
export function pinRequestId(draft: object, gen: () => string): string {
  let id = requestIds.get(draft);
  if (!id) {
    id = gen();
    requestIds.set(draft, id);
  }
  return id;
}

/** callable の入力（キーはこの 4 種類だけ。DESIGN_PIN_INPUT_KEYS） */
export type PinCallInput = DesignPinInput;
