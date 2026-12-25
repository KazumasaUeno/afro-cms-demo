// Realtime hub: turns AppSync Events signals into bus tags (queries re-read through the API). Ref-counted per project so several screens share one subscription.
//  * onSignal -> bus tag `${projectId}:${kind}` / `user:${kind}`;  onResync (after EVERY (re)subscribe) -> '*' (coalesced);  onState -> the status band (P0-5).
import type { Audience, ProjectSubscription, Unsubscribe, UserSubscription } from '../realtime/client';
import { noticeForRealtime, type BackendNotice } from '../notice';
import { projectTag, userTag, type createBus } from './bus';

export interface RealtimeClientLike { subscribeProject(sp: ProjectSubscription): Unsubscribe; subscribeUser(us: UserSubscription): Unsubscribe }
export interface HubDeps {
  rt: RealtimeClientLike;
  getGeneration(projectId: string): Promise<number>;
  bus: Pick<ReturnType<typeof createBus>, 'emit'>;
  notice(n: BackendNotice | null): void;
  /** Coalesce a burst of resyncs (several channels subscribe at once). */
  schedule?(fn: () => void): void;
}

export function createHub(d: HubDeps) {
  const schedule = d.schedule ?? ((fn) => { setTimeout(fn, 50); });
  const projects = new Map<string, { n: number; staff: boolean; off: Unsubscribe }>();
  const users = new Map<string, { n: number; off: Unsubscribe }>();
  let resyncPending = false;
  const resync = (): void => {
    if (resyncPending) return;
    resyncPending = true;
    schedule(() => { resyncPending = false; d.bus.emit('*'); });
  };
  const state = (s: 'connecting' | 'live' | 'closed' | 'denied'): void => { d.notice(noticeForRealtime(s)); };

  return {
    /** staff = AFRO side (internal + customer feeds); client = customer feed only. */
    acquireProject(projectId: string, staff: boolean): () => void {
      let e = projects.get(projectId);
      if (!e) {
        const audiences: readonly Audience[] = staff ? ['internal', 'customer'] : ['customer'];
        const sp: ProjectSubscription = {
          projectId, audiences,
          getGeneration: d.getGeneration,
          onSignal: (s) => d.bus.emit(projectTag(projectId, s.kind)),
          onResync: resync, onState: state,
        };
        e = { n: 0, staff, off: d.rt.subscribeProject(sp) };
        projects.set(projectId, e);
      }
      e.n += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const cur = projects.get(projectId);
        if (!cur) return;
        cur.n -= 1;
        if (cur.n <= 0) { cur.off(); projects.delete(projectId); }
      };
    },
    /** The caller's own feed (userId = own sub) or the admin-wide feed (userId = 'admins'). */
    acquireUser(userId: string): () => void {
      let e = users.get(userId);
      if (!e) {
        const us: UserSubscription = { userId, onSignal: (s) => d.bus.emit(userTag(s.kind)), onResync: resync, onState: state };
        e = { n: 0, off: d.rt.subscribeUser(us) };
        users.set(userId, e);
      }
      e.n += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const cur = users.get(userId);
        if (!cur) return;
        cur.n -= 1;
        if (cur.n <= 0) { cur.off(); users.delete(userId); }
      };
    },
  };
}
export type Hub = ReturnType<typeof createHub>;
