/**
 * ピンの Firestore 文書 → 画面の型への写し（IMPL_PLAN_STUDIO_IMAGES_PINS U10。DATA §6.2・§6.5・§8 I-4・I-5）。React・Firebase を import しない
 * （src/live/designPinsApi.ts が使う。tests/unit/designPinsApi.test.mjs が直接 import する）。文書は信用しない: 形・範囲・置き場の一致を満たさないものは出さない
 */
import {
  PIN_DEVICES, PIN_DEVICE_IDS, PIN_LIMITS, PIN_VARIANTS, isPinTextSafe, pinAuthorKeyInput,
  type PinDeviceId, type PinMode, type PinRole, type PinVariant,
} from '@/shared/ai/designPins';
import { sha256Hex } from '@/features/studioAi/studioImages';
import type { PinView } from './pinGeometry';

const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const msOf = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const f = isObj(v) ? (v as { toMillis?: unknown }).toMillis : undefined;
  if (typeof f === 'function') { try { const n = (f as () => unknown).call(v); return typeof n === 'number' && Number.isFinite(n) ? n : null; } catch { return null; } }
  return null;
};

/** authorKey（サーバーと同じ式 sha256("{pid}:{uid}")）。「自分のピン」の判定にだけ使う（uid は文書に無い） */
export async function pinAuthorKeyOf(projectId: string, uid: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(pinAuthorKeyInput(projectId, uid)));
}

/**
 * ピン文書 1 件 → 画面のピン。置き場と ctx の不一致（I-4）・device / variant が 3 種以外・x∉[0,1]・y∉[0,H)・本文が安全でない（制御・双方向制御・500 字超）・
 * htmlSha が hex64 でない・status / authorSide が知らない値、のどれかなら null（出さない。呼び出し側が件数だけ数える）。本文は文字としてだけ使う
 */
export function pinViewFromDoc(id: string, data: unknown, expectCtx: string, myAuthorKey: string | null): PinView | null {
  if (!isObj(data) || !/^[0-9a-f]{32}$/.test(id)) return null;
  const d = data;
  if (d.ctx !== expectCtx) return null;
  if (typeof d.pageKey !== 'string' || !d.pageKey) return null;
  if (!(PIN_VARIANTS as readonly unknown[]).includes(d.variant)) return null;
  if (!(PIN_DEVICE_IDS as readonly unknown[]).includes(d.device)) return null;
  const device = d.device as PinDeviceId;
  if (typeof d.x !== 'number' || !Number.isFinite(d.x) || d.x < 0 || d.x > 1) return null;
  if (typeof d.y !== 'number' || !Number.isInteger(d.y) || d.y < 0 || d.y >= PIN_DEVICES[device].height) return null;
  if (!isPinTextSafe(d.text)) return null;
  if (typeof d.htmlSha !== 'string' || !HEX64.test(d.htmlSha)) return null;
  if (d.status !== 'open' && d.status !== 'resolved') return null;
  if (d.authorSide !== 'afro' && d.authorSide !== 'client') return null;
  if (typeof d.seq !== 'number' || !Number.isInteger(d.seq) || d.seq < 1) return null;
  return {
    id, pageKey: d.pageKey, variant: d.variant as PinVariant, device, ctx: expectCtx, htmlSha: d.htmlSha, x: d.x, y: d.y, text: d.text,
    status: d.status, authorSide: d.authorSide, mine: !!myAuthorKey && typeof d.authorKey === 'string' && d.authorKey === myAuthorKey, seq: d.seq, createdAt: msOf(d.createdAt) ?? 0,
  };
}

/** 一覧の文書群 → ピン（作成順・同時刻は id 順）。出せなかった件数（skipped）を返す＝呼び出し側がログに件数だけ出す */
export function pinViewsFromDocs(docs: readonly { id: string; data: unknown }[], expectCtx: string, myAuthorKey: string | null): { pins: PinView[]; skipped: number } {
  const pins: PinView[] = [];
  let skipped = 0;
  for (const d of docs) {
    const p = pinViewFromDoc(d.id, d.data, expectCtx, myAuthorKey);
    if (p) pins.push(p); else skipped++;
  }
  pins.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { pins, skipped };
}

/** 版の画面で「前の版のピン」を読む最新の番号＝表示中の版の 1 つ前（今の版のピンを前の版に混ぜない）。作業中は今の版（summary.revision）をそのまま渡す */
export const previousUpToForVersion = (rev: number | null): number | null => (rev === null ? null : rev - 1);

/** ctx（`work` | `r{N}`）→ 版の番号（work・不正は null） */
export const pinCtxRevision = (ctx: string): number | null => {
  const m = /^r([1-9][0-9]{0,5})$/.exec(ctx);
  return m ? Number(m[1]) : null;
};

/** Q1〜Q3 の読み取り上限（作業中 500・版 200。DATA §6.5） */
export const pinReadLimit = (ctx: string): number => (ctx === 'work' ? PIN_LIMITS.readWork : PIN_LIMITS.readVersion);

/** 「前の版のピン」を読む旧版の番号（新しい順・最大 10。upTo＝その番号まで含める。work は今の版（要約の revision）から、版は表示中の版の 1 つ前から） */
export function previousRevisions(upTo: number | null): number[] {
  if (upTo === null || !Number.isInteger(upTo) || upTo < 1) return [];
  const out: number[] = [];
  for (let r = upTo; r >= 1 && out.length < PIN_LIMITS.previousVersions; r--) out.push(r);
  return out;
}

export interface PinStats { open: number; openClient: number }
/** designPinStats の全文書（≤60）→ ページごとと合計の未解決の件数。負数・数でない値は 0（無音で丸めるのではなく呼び出し側が invalid を数えられるよう bad を返す。I-5） */
export function pinStatsFromDocs(docs: readonly { id: string; data: unknown }[]): { total: PinStats; byPage: Record<string, PinStats>; bad: number } {
  const total: PinStats = { open: 0, openClient: 0 };
  const byPage: Record<string, PinStats> = {};
  let bad = 0;
  const n = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
  for (const d of docs) {
    const o = isObj(d.data) ? d.data : {};
    const open = n(o.open), oc = n(o.openClient);
    if (open === null || oc === null) { bad++; continue; }
    byPage[d.id] = { open, openClient: oc };
    total.open += open; total.openClient += oc;
  }
  return { total, byPage, bad };
}

/** 画面の役割 → ピンの役割（表示の出し分け用。権限の実体はサーバーの designPin と Rules）。社内の開発者（affiliation=internal）だけ internal。所属が無い・協力会社は partner（見るだけ。サーバーの roleInProject と同じ） */
export function pinRoleOf(account: { role: string; affiliation?: string } | null | undefined): PinRole {
  if (!account) return 'none';
  if (account.role === 'admin') return 'admin';
  if (account.role === 'client') return 'client';
  if (account.role === 'developer') return account.affiliation === 'internal' ? 'internal' : 'partner';
  return 'none';
}

/**
 * 画面の mode（表示の信号にすぎない。ピンを置く・読む・消すの可否の門番はサーバーの designPin と Rules。
 * customerVisible は「依頼の時点で STUDIO_AI_MODE=on だった版」の印で、お客様の画面ではこれが on のときだけピンの入り口を出す）
 * 画面の mode: 社内は判定に使われない（サーバーが止める）。お客様は版が customerVisible（依頼の時点で STUDIO_AI_MODE=on だった版だけ true。SO-INT）のときだけ on と見なす */
export const pinModeFor = (role: PinRole, customerVisible: boolean): PinMode => (role === 'client' ? (customerVisible ? 'on' : 'off') : 'on');
