// Backend status for the existing offline band (LiveShell OfflineNotice). Text only; the band part is the demo's.
// null = nothing to show. Set by the API client (503 reasons) and the realtime onState callback; cleared on the next good response / resync.
import { useSyncExternalStore } from 'react';

export type BackendNotice = 'signal-lost' | 'readonly' | 'maintenance';

export const NOTICE_TEXT: Record<BackendNotice, string> = {
  'signal-lost': '最新の状態を受け取れていません。つながり直しています…（保存はできます）',
  readonly: 'データの移行作業中のため、見ることだけできます。保存・確認依頼・承認は、作業が終わるまでお待ちください。',
  maintenance: 'メンテナンス中のため、一時的に保存できません。しばらくしてからもう一度お試しください。',
};

let current: BackendNotice | null = null;
const subs = new Set<() => void>();
export function setBackendNotice(n: BackendNotice | null): void {
  if (current === n) return;
  current = n;
  subs.forEach((f) => f());
}
export function getBackendNotice(): BackendNotice | null { return current; }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useBackendNotice(): BackendNotice | null {
  return useSyncExternalStore(subscribe, getBackendNotice, () => null);
}

/** Map the realtime onState value to a notice: closed = reconnecting; denied = gave up (no access any more: same band). */
export function noticeForRealtime(state: 'connecting' | 'live' | 'closed' | 'denied'): BackendNotice | null {
  return state === 'closed' || state === 'denied' ? 'signal-lost' : null;
}
