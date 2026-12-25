/**
 * ライブ提案の通信口の本番実装（callable + Firestore の購読）。U5（functions/src/present/）と配線を合わせるのはこのファイルだけ。
 * - callable の名前: startPresentRun / submitPresentHearing / retryPresentStage / deletePresentRun（PRESENT_LIVE_PLAN §8 U5）・setPresentPhoto（0.66.0）
 * - 読み取り（Rules: owner の管理者だけ。§7）: presentRuns/{id}・presentVariants・presentParts（Before の塊）・presentBlobs（画像の塊）・presentUsage/{yyyymm}
 * - 「最近のライブ提案」: by==uid orderBy createdAt desc limit 5（複合 index は U5 の firestore.indexes.json）
 * 塊の中身のフィールド名（U5 と突き合わせ済み: functions/src/present/request.ts の parts への tx.set { html }・task.ts の presentBlobPath への tx.set { data }）: presentParts/{before|before-n}.html（文字列）、presentBlobs/{i}-{n}.data（Bytes）
 * 接続先は aiDraftPort.ts と同じ（エミュレータは 127.0.0.1:5001）。src/live/firebase を読むので live のビルド（遅延読み込みのルート）からだけ使う
 */
import { collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, startAfter, where } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, db, EMULATOR } from '@/live/firebase';
import { FUNCTIONS_REGION } from '@/live/functionsRegion';
import {
  PRESENT_BEFORE_PART_ID,
  PRESENT_COLLECTIONS,
  PRESENT_RECENT_PAGE,
  isPresentPhotoMetas,
  presentBlobPath,
  presentMobileBlobPath,
  presentPhotoPartId,
  presentRunKind,
  presentRunPath,
  presentUsagePath,
  sniffImageMime,
  type PresentMobileDoc,
  type PresentUsageDoc,
  type PresentVariantDoc,
} from '@/shared/ai/presentContract';
import { afterHtmlOf, beforeImagesOf } from './afterImages';
import { newSiteOf, splitVariantDocs } from './presentLiveModel';
import type { PresentLivePort, PresentRunView } from './presentPort';
import { BACKEND_AWS } from '@/aws/config';
import { awsPresentPort } from '@/aws/data/present';

const PART_FIELD = 'html';
const BLOB_FIELD = 'data';
/** callable の待ち時間（startPresentRun の関数は 60 秒。サイト取得 15 秒 + 書き込み） */
const CALL_TIMEOUT_MS = 70_000;

let functions: Functions | null = null;
function fns(): Functions {
  if (!functions) {
    functions = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  }
  return functions;
}

async function call<I, O>(name: string, input: I): Promise<O> {
  const { data } = await httpsCallable<I, O>(fns(), name, { timeout: CALL_TIMEOUT_MS })(input);
  return data;
}

/** Timestamp・number を epoch ミリ秒へ（契約は number） */
function ms(v: unknown): number {
  if (typeof v === 'number') return v;
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis: () => number }).toMillis();
  return 0;
}
const msOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : ms(v));

function toRun(id: string, d: Record<string, unknown>): PresentRunView {
  return {
    ...(d as unknown as PresentRunView), id, createdAt: ms(d.createdAt), expireAt: ms(d.expireAt), leaseUntil: msOrNull(d.leaseUntil),
    ...(d.analyzeLeaseUntil !== undefined ? { analyzeLeaseUntil: msOrNull(d.analyzeLeaseUntil) } : {}),
    beforeImages: beforeImagesOf(d.beforeImages),
    // 0.63.0: kind（無い・知らない値は renewal）と新設の入力（形を確かめる。違えば null）
    kind: presentRunKind(d), newSite: newSiteOf(d.newSite),
    // 0.66.0: 写真の目録（形が違えば無いことにする）
    photos: isPresentPhotoMetas(d.photos) ? d.photos : undefined,
  };
}

function toVariant(d: Record<string, unknown>): PresentVariantDoc {
  return { ...(d as unknown as PresentVariantDoc), expireAt: ms(d.expireAt), leaseUntil: msOrNull(d.leaseUntil), afterHtml: afterHtmlOf(d.afterHtml) };
}

/** 0.66.0: スマホ案（PC 案と同じ時刻の変換。afterHtml も同じ検査） */
function toMobile(d: Record<string, unknown>): PresentMobileDoc {
  return { ...(d as unknown as PresentMobileDoc), expireAt: ms(d.expireAt), leaseUntil: msOrNull(d.leaseUntil), afterHtml: afterHtmlOf(d.afterHtml) ?? null };
}

/** 'before' → 0、'before-2' → 2（塊の順） */
const partOrder = (id: string): number => (id === PRESENT_BEFORE_PART_ID ? 0 : Number(id.slice(PRESENT_BEFORE_PART_ID.length + 1)) || 0);

/** バイト → base64（大きい配列で String.fromCharCode の引数が溢れないよう 32KB ずつ） */
function base64Of(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const firebasePresentPort: PresentLivePort = {
  start: (input) => call('startPresentRun', input),
  submitHearing: (input) => call('submitPresentHearing', input),
  retry: (input) => call('retryPresentStage', input),
  remove: (input) => call('deletePresentRun', input),
  setPresentAvatar: (input) => call('setPresentAvatar', input),
  setPhoto: (input) => call('setPresentPhoto', input),

  watchRun(runId, next, fail) {
    return onSnapshot(doc(db, presentRunPath(runId)), (s) => next(s.exists() ? toRun(s.id, s.data()) : null), fail);
  },
  watchVariants(runId, next, fail) {
    return onSnapshot(
      collection(db, presentRunPath(runId), PRESENT_COLLECTIONS.variants),
      // 0.66.0: m{i}（スマホ案）を PC 案に混ぜない。ID で分ける（presentVariantDocKind）
      (s) => {
        const { desktop, mobile } = splitVariantDocs(s.docs);
        next(desktop.map((d) => toVariant(d.data())), mobile.map((d) => toMobile(d.data())));
      },
      fail,
    );
  },
  watchMonthUsage(monthKey, next, fail) {
    return onSnapshot(doc(db, presentUsagePath(monthKey)), (s) => next(s.exists() ? (s.data() as PresentUsageDoc) : null), fail);
  },
  async loadBefore(runId) {
    const s = await getDocs(collection(db, presentRunPath(runId), PRESENT_COLLECTIONS.parts));
    const parts = s.docs
      .filter((d) => d.id === PRESENT_BEFORE_PART_ID || d.id.startsWith(`${PRESENT_BEFORE_PART_ID}-`))
      .sort((a, b) => partOrder(a.id) - partOrder(b.id))
      .map((d) => d.get(PART_FIELD));
    if (parts.length === 0 || parts.some((p) => typeof p !== 'string')) return null;
    return parts.join('');
  },
  async loadPhotos(runId, photos) {
    // presentParts/photo-{slot}（owner だけ get。Rules は parts と同じ）。{ mime, data: Bytes }。mime は信用せず先頭のバイトで決める
    // 1 枚の読み込みの失敗（無い・拒否・通信）で他の写真まで落とさない（allSettled。読めなかった slot は Map に入らない＝写真なしの枠になる。SEC LOW-1）
    const out = new Map<number, string>();
    await Promise.allSettled(photos.map(async (p) => {
      const d = await getDoc(doc(db, presentRunPath(runId), PRESENT_COLLECTIONS.parts, presentPhotoPartId(p.slot)));
      const b = d.exists() ? d.get(BLOB_FIELD) : null;
      if (!b || typeof b.toUint8Array !== 'function') return;
      const bytes: Uint8Array = b.toUint8Array();
      const mime = sniffImageMime(bytes);
      if (mime) out.set(p.slot, `data:${mime};base64,${base64Of(bytes)}`);
    }));
    return out;
  },
  async loadScreenshot(runId, index, chunks, device = 'desktop') {
    if (!Number.isInteger(chunks) || chunks < 1 || chunks > 8) return null;
    const path = device === 'mobile' ? presentMobileBlobPath : presentBlobPath;
    const docs = await Promise.all(Array.from({ length: chunks }, (_, n) => getDoc(doc(db, path(runId, index, n)))));
    const parts: Uint8Array[] = [];
    for (const d of docs) {
      const b = d.exists() ? d.get(BLOB_FIELD) : null;
      if (!b || typeof b.toUint8Array !== 'function') return null;
      parts.push(b.toUint8Array());
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  },
  async listRecent(uid, after) {
    // 1 ページ PRESENT_RECENT_PAGE 件（全件取得しない）。続きは createdAt の cursor（同じ index: by + createdAt desc）
    const base = [collection(db, PRESENT_COLLECTIONS.runs), where('by', '==', uid), orderBy('createdAt', 'desc')] as const;
    const s = await getDocs(typeof after === 'number' ? query(...base, startAfter(after), limit(PRESENT_RECENT_PAGE)) : query(...base, limit(PRESENT_RECENT_PAGE)));
    return s.docs.map((d) => toRun(d.id, d.data()));
  },
};

/** AWS build: the REST subset replaces the Firebase calls / snapshots; loadBefore / loadScreenshot / loadPhotos stay on the Firebase shape until the backend serves them by URL (reported gap). */
export const livePresentPort: PresentLivePort = BACKEND_AWS ? { ...firebasePresentPort, ...awsPresentPort, loadBefore: async () => null, loadScreenshot: async () => null, loadPhotos: async () => new Map() } : firebasePresentPort;
