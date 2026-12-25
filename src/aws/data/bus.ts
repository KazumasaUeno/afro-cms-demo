// Re-read bus: realtime signals (and resyncs) become "tags"; every open query that lists the tag re-reads through the API (REQ-AWS-601: signals carry no content).
// Tags: `${projectId}:${kind}` for project feeds, `user:${kind}` for the per-user feed, '*' = everything (after a (re)subscribe).
export type Listener = (tag: string) => void | Promise<void>;

export function createBus() {
  const ls = new Set<Listener>();
  return {
    on(l: Listener): () => void { ls.add(l); return () => { ls.delete(l); }; },
    emit(tag: string): void { for (const l of [...ls]) { try { l(tag); } catch { /* one screen must not break the others */ } } },
    /** Like emit, but waits (bounded) until the listeners' re-reads finish: a toast that says "latest loaded" must come after the data (uiux 7). */
    async emitAndWait(tag: string, timeoutMs = 8000): Promise<void> {
      const jobs: Promise<unknown>[] = [];
      for (const l of [...ls]) { try { const r = l(tag); if (r && typeof (r as Promise<void>).then === 'function') jobs.push(Promise.resolve(r).catch(() => undefined)); } catch { /* ignore */ } }
      if (!jobs.length) return;
      await Promise.race([Promise.all(jobs), new Promise<void>((res) => { setTimeout(res, timeoutMs); })]);
    },
    size: () => ls.size,
  };
}
export const dataBus = createBus();

/** A 409 (code 'aborted'): re-read the given tags and WAIT for the data, then rethrow, so the toast that follows is true (uiux 7). */
export async function rereadOnConflict<T>(tags: readonly string[], run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    if ((e as { code?: unknown } | null)?.code === 'aborted') await Promise.all(tags.map((t) => dataBus.emitAndWait(t)));
    throw e;
  }
}

export const projectTag = (projectId: string, kind: string): string => `${projectId}:${kind}`;
export const userTag = (kind: string): string => `user:${kind}`;
/** Does a query that depends on `tags` need a re-read for `emitted`? */
export const matches = (tags: readonly string[], emitted: string): boolean => emitted === '*' || tags.includes(emitted);

/** The kinds that make a project META re-read (project, requirements and every stage summary live on the META). */
export const META_KINDS = ['project', 'requirements', 'schedule', 'sitemap', 'design', 'quality', 'build', 'messages'] as const;
