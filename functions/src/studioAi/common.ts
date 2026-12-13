/**
 * スタジオ AI の handlers（callable）と worker で共有する小さな部品（重複を 1 か所に。IMPL_PLAN §2）。
 * - 読み取りのヘルパー・ドキュメントの参照・run の失敗終了（TX の中／外）・lock の延長
 */
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { STUDIO_AI_COLLECTIONS as C, STUDIO_CAPS } from '../ai/shared/studioAiContract';
import { chargeOpenInTx } from '../present/cost';
import { studioBook, studioRunPath } from './ledger';

export type Doc = Record<string, unknown>;
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
export const obj = (v: unknown): Doc => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Doc) : {});
export const pageRef = (db: Firestore, pid: string, k: string) => db.doc(`projects/${pid}/${C.pages}/${k}`);
export const metaRef = (db: Firestore, pid: string, id: 'targets' | 'style' | 'lock') => db.doc(`projects/${pid}/${C.meta}/${id}`);
/** 走っている run の状態（lock を持つ） */
export const LIVE = ['queued', 'brief', 'variants'] as const;
export const isLive = (s: unknown): boolean => (LIVE as readonly string[]).includes(String(s));

/** callable の timeout（秒）。lock の長さはここから導く（lock が関数より先に切れて新しい run が始まるのを防ぐ。MEDIUM-2） */
export const PURGE_TIMEOUT_SECONDS = 300;
export const DELETE_PAGE_TIMEOUT_SECONDS = 120;
const LOCK_MARGIN_MS = 60_000;
export const PURGE_LOCK_MS = PURGE_TIMEOUT_SECONDS * 1000 + LOCK_MARGIN_MS;
export const DELETE_PAGE_LOCK_MS = DELETE_PAGE_TIMEOUT_SECONDS * 1000 + LOCK_MARGIN_MS;
/** lock.activeRunId に入れる予約語（run の id は 22 文字の base64url なので衝突しない）。purging は lockUntil に関わらず start を拒否する */
export const PURGE_LOCK_ID = 'purging';
export const DELETE_PAGE_LOCK_ID = 'deleting-page';

export interface ClosedRun {
  /** run が走っていて閉じた（false = 既に終わっている・無い・states が合わない） */
  closed: boolean;
  /** 閉じた run のページと、戻したページの status（lastRunId が別の run なら戻さない＝null） */
  pageKey: string | null;
  restoredStatus: string | null;
}

/**
 * run の失敗終了を TX の中で行う: open の予約を最悪値で計上・run を failed・lock が自分なら解放・ページが自分の run なら前の状態へ戻す。
 * 読みは全部ここで先に済ませる（呼ぶ側は、これより前に書かないこと）。states を渡すと、run がその状態のときだけ閉じる（合わなければ何も書かない・計上もしない）
 */
export async function closeRunInTx(tx: Transaction, db: Firestore, pid: string, runId: string, errorCode: string, opts: { states?: readonly string[] } = {}): Promise<ClosedRun> {
  const rRef = db.doc(studioRunPath(pid, runId));
  const [rSnap, lSnap] = await Promise.all([tx.get(rRef), tx.get(metaRef(db, pid, 'lock'))]);
  const run = rSnap.data();
  const pRef = run ? pageRef(db, pid, String(run.pageKey)) : null;
  const pSnap = pRef ? await tx.get(pRef) : null;
  const none: ClosedRun = { closed: false, pageKey: null, restoredStatus: null };
  if (run && opts.states && !opts.states.includes(String(run.state))) return none;
  await chargeOpenInTx(tx, db, runId, {}, studioBook(pid));
  if (!run || !isLive(run.state)) return none;
  tx.update(rRef, { state: 'failed', errorCode, execToken: null, leaseUntil: null });
  if (lSnap.data()?.activeRunId === runId) tx.set(metaRef(db, pid, 'lock'), { activeRunId: null, activePageKey: null, lockUntil: null });
  let restoredStatus: string | null = null;
  if (pRef && pSnap?.exists && pSnap.data()?.lastRunId === runId) {
    restoredStatus = typeof run.prevPageStatus === 'string' ? run.prevPageStatus : 'failed';
    tx.update(pRef, { status: restoredStatus });
  }
  return { closed: true, pageKey: String(run.pageKey), restoredStatus };
}

/** closeRunInTx を 1 つの TX で（投入の失敗・worker の失敗）。run が既に終わっていれば何も書かない（open の予約の計上は行う） */
export async function closeRun(db: Firestore, pid: string, runId: string, errorCode: string, opts: { states?: readonly string[] } = {}): Promise<void> {
  await db.runTransaction(async (tx) => { await closeRunInTx(tx, db, pid, runId, errorCode, opts); });
}

/** 段の実行権を取る・次の段へ進むとき、lock が自分の run なら lockMs だけ先へ延ばす（run 全体が lockMs を超えても lock が先に切れない）。TX の中・読みの後 */
export function extendLockInTx(tx: Transaction, db: Firestore, pid: string, runId: string, pageKey: string, lock: Doc | undefined, now: number): void {
  if (lock?.activeRunId === runId) tx.set(metaRef(db, pid, 'lock'), { activeRunId: runId, activePageKey: pageKey, lockUntil: now + STUDIO_CAPS.lockMs });
}
