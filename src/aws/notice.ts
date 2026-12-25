// Backend status for the existing offline band (LiveShell OfflineNotice). Text only; the band part is the demo's.
// null = nothing to show. Each notice has its OWN source (api = 503 reasons from the API client, realtime = the hub's connection state);
// a source clears only its own notice (a good API read must not hide "signal lost", and a resync must not hide "read-only").
import { useSyncExternalStore } from 'react';

export type BackendNotice = 'signal-lost' | 'denied' | 'readonly' | 'maintenance';
export type NoticeSource = 'api' | 'realtime';

export const NOTICE_TEXT: Record<BackendNotice, string> = {
  'signal-lost': '最新の状態を受け取れていません。つながり直しています…（保存はできます）',
  denied: 'この案件の最新の状態を受け取れなくなりました（権限が変わった可能性があります）。画面を読み込み直してください。',
  readonly: 'データの移行作業中のため、見ることだけできます。保存・確認依頼・承認は、作業が終わるまでお待ちください。',
  maintenance: 'メンテナンス中のため、一時的に保存できません。しばらくしてからもう一度お試しください。',
};

/** Notices after which writes are refused (screens may disable their save / approve / request buttons). */
export const WRITE_BLOCKING: ReadonlySet<BackendNotice> = new Set<BackendNotice>(['readonly', 'maintenance']);

const bySource: Record<NoticeSource, { n: BackendNotice | null; at: number }> = { api: { n: null, at: 0 }, realtime: { n: null, at: 0 } };
let current: BackendNotice | null = null;
const subs = new Set<() => void>();
const pick = (): BackendNotice | null => bySource.api.n ?? bySource.realtime.n;
function publish(): void {
  const next = pick();
  if (next === current) return;
  current = next;
  subs.forEach((f) => f());
}
export function setBackendNotice(n: BackendNotice | null, source: NoticeSource = 'api', now: number = Date.now()): void {
  bySource[source] = { n, at: n ? now : 0 };
  publish();
}
/** An API read that succeeded does not prove writes work again: it clears an api notice only after this long. */
export const API_NOTICE_READ_CLEAR_MS = 60_000;
/** A good API response. A write clears the api notice; a read clears it only when it has been showing for a while. */
export function apiSucceeded(method: string, now: number = Date.now()): void {
  const cur = bySource.api;
  if (!cur.n) return;
  if (method !== 'GET' || now - cur.at >= API_NOTICE_READ_CLEAR_MS) setBackendNotice(null, 'api', now);
}
export function getBackendNotice(): BackendNotice | null { return current; }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useBackendNotice(): BackendNotice | null {
  return useSyncExternalStore(subscribe, getBackendNotice, () => null);
}
/** True while the backend refuses writes (screens disable save / approve / request). Always false on the Firebase build. */
export function useWritesBlocked(): boolean {
  const n = useBackendNotice();
  return n !== null && WRITE_BLOCKING.has(n);
}

/** Map the realtime onState value to a notice: closed = reconnecting; denied = gave up (no access any more: own text). */
export function noticeForRealtime(state: 'connecting' | 'live' | 'closed' | 'denied'): BackendNotice | null {
  return state === 'closed' ? 'signal-lost' : state === 'denied' ? 'denied' : null;
}
