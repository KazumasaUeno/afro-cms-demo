// Re-read bus: realtime signals (and resyncs) become "tags"; every open query that lists the tag re-reads through the API (REQ-AWS-601: signals carry no content).
// Tags: `${projectId}:${kind}` for project feeds, `user:${kind}` for the per-user feed, '*' = everything (after a (re)subscribe).
export type Listener = (tag: string) => void;

export function createBus() {
  const ls = new Set<Listener>();
  return {
    on(l: Listener): () => void { ls.add(l); return () => { ls.delete(l); }; },
    emit(tag: string): void { for (const l of [...ls]) { try { l(tag); } catch { /* one screen must not break the others */ } } },
    size: () => ls.size,
  };
}
export const dataBus = createBus();

export const projectTag = (projectId: string, kind: string): string => `${projectId}:${kind}`;
export const userTag = (kind: string): string => `user:${kind}`;
/** Does a query that depends on `tags` need a re-read for `emitted`? */
export const matches = (tags: readonly string[], emitted: string): boolean => emitted === '*' || tags.includes(emitted);

/** The kinds that make a project META re-read (project, requirements and every stage summary live on the META). */
export const META_KINDS = ['project', 'requirements', 'schedule', 'sitemap', 'design', 'quality', 'build', 'messages'] as const;
