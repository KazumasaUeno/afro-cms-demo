// The AWS counterpart of useSnapshot: one API read -> Query<T> (repositories/types.ts rules: loading + empty value, error). A bus tag re-reads it silently (no loading flicker).
// A write the screen made itself calls reload()/dataBus.emit(tag) with the answer it already has (P0-2/P0-7: own writes never wait for a signal).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Query } from '@/repositories/types';
import { getApiClient } from '../auth/apiHolder';
import type { ApiClient } from '../api/client';
import { dataBus, matches } from './bus';
import { getHub } from './hubHolder';

export interface ApiQuery<T> extends Query<T> {
  reload(): Promise<void>;
  /** Put a value we already hold (a write's response) into the screen at once; the next read replaces it. */
  setData(next: T | ((cur: T) => T)): void;
}

export function useApiQuery<T>(key: string | null, load: (api: ApiClient) => Promise<T>, empty: T, tags: readonly string[] = []): ApiQuery<T> {
  const [state, setState] = useState<{ key: string | null; data: T; error: Error | null } | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const seq = useRef(0);
  const tagKey = tags.join('|');

  const run = useCallback(async (k: string): Promise<void> => {
    const my = ++seq.current;
    try {
      const data = await loadRef.current(getApiClient());
      if (my === seq.current) setState({ key: k, data, error: null });
    } catch (e) {
      console.warn('api read failed', k, e);
      if (my === seq.current) setState((cur) => ({ key: k, data: cur?.key === k ? cur.data : empty, error: e instanceof Error ? e : new Error(String(e)) }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (key === null) return undefined;
    void run(key);
    const t = tagKey ? tagKey.split('|') : [];
    const off = dataBus.on((tag) => (matches(t, tag) ? run(key) : undefined));
    return () => { off(); seq.current += 1; };
  }, [key, tagKey, run]);

  const reload = useCallback(async () => { if (key !== null) await run(key); }, [key, run]);
  const setData = useCallback((next: T | ((cur: T) => T)) => {
    setState((cur) => {
      const base = cur?.key === key ? cur.data : empty;
      return { key, data: typeof next === 'function' ? (next as (c: T) => T)(base) : next, error: null };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const view: Query<T> = key === null ? { data: empty, loading: false, error: null }
    : state?.key === key ? { data: state.data, loading: false, error: state.error }
      : { data: empty, loading: true, error: null };
  return useMemo(() => ({ ...view, reload, setData }), [view.data, view.loading, view.error, reload, setData]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Acquire a realtime feed for as long as the component is mounted. */
export function useRealtimeProject(projectId: string | null, staff: boolean): void {
  useEffect(() => (projectId ? getHub().acquireProject(projectId, staff) : undefined), [projectId, staff]);
}
export function useRealtimeUser(userId: string | null): void {
  useEffect(() => (userId ? getHub().acquireUser(userId) : undefined), [userId]);
}
