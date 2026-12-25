// AWS present (live proposal) port (backend jobs/present/routes.ts; routes under /present, owner = the calling admin, G-16 no project).
//  * writes: create 202 (poll /present/jobs/{id} <= 5 s; a 202 busy / same requestId = the same run), submitHearing / retryStage 200, delete 202 resumable (call again while result.done=false), avatar / photo PUT.
//  * reads: GET /present/runs/{id} polled every 5 s (state, variants with presigned URLs); no realtime. beforeUrl / screenshotUrl are fetched on demand.
// GAP (reported): month usage has no route (watchMonthUsage = null); the IntroVideoModal phase / readyCount come from run.state + variants[].status of the same read (<= 5 s).
import { getApiClient } from '../auth/apiHolder';
import { jobError, pollJob } from '../api/jobs';
import type { PresentLivePort, PresentRunView } from '@/features/present/live/presentPort';

type Raw = Record<string, unknown>;
const run = (id: string) => `/present/runs/${encodeURIComponent(id)}`;
const POLL_MS = 5_000;
const ms = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) || 0 : 0);

export function runViewFrom(b: Raw): PresentRunView {
  const id = String(b.runId ?? '');
  return { ...(b as unknown as PresentRunView), id, createdAt: ms(b.startedAt), expireAt: 0, leaseUntil: null, beforeImages: Array.isArray(b.beforeImages) ? (b.beforeImages as never) : [], kind: b.kind === 'new' ? 'new' : 'renewal', newSite: (b.newSite ?? null) as never };
}
export const variantsFrom = (b: Raw): { desktop: Raw[]; mobile: Raw[] } => {
  const vs = (Array.isArray(b.variants) ? b.variants : []) as Raw[];
  return { desktop: vs.filter((v) => v.mobile !== true), mobile: vs.filter((v) => v.mobile === true) };
};

function poll<T>(read: () => Promise<T>, next: (v: T) => void, fail: (e: unknown) => void): () => void {
  let alive = true; let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async (): Promise<void> => {
    try { const v = await read(); if (!alive) return; next(v); timer = setTimeout(() => { void tick(); }, POLL_MS); } catch (e) { if (alive) fail(e); }
  };
  void tick();
  return () => { alive = false; clearTimeout(timer); };
}
/** One create / delete call: 202 -> poll the job (<= 5 s) -> its result. Delete repeats while done=false. */
async function jobResult(send: () => ReturnType<ReturnType<typeof getApiClient>['send']>, repeat = false): Promise<Raw> {
  for (let i = 0; i < (repeat ? 40 : 1); i++) {
    const r = await send();
    if (!r.job) return r.body as Raw;
    const s = await pollJob(getApiClient(), r.job, { intervalMs: POLL_MS });
    if (s.state !== 'succeeded') throw jobError(s);
    if (!repeat || s.result?.done !== false) return (s.result ?? {}) as Raw;
  }
  return {};
}

export const awsPresentPort: Pick<PresentLivePort, 'start' | 'submitHearing' | 'retry' | 'remove' | 'setPresentAvatar' | 'setPhoto' | 'watchRun' | 'watchVariants' | 'watchMonthUsage' | 'listRecent'> = {
  start: async (input) => {
    const r = await jobResult(() => getApiClient().send('POST', '/present/runs', { key: input.requestId, body: { requestId: input.requestId, url: input.url, ...(input.newSite ? { newSite: input.newSite } : {}) } }));
    return { runId: String(r.runId), state: String(r.state ?? 'fetched') as never, created: r.created !== false } as never;
  },
  submitHearing: async ({ runId, ...body }) => (await getApiClient().send<Raw>('POST', `${run(runId)}:submitHearing`, { body })).body as never,
  retry: async ({ runId, target }) => (await getApiClient().send<Raw>('POST', `${run(runId)}:retryStage`, { body: { target } })).body as never,
  remove: async ({ runId }) => { await jobResult(() => getApiClient().send('DELETE', run(runId)), true); return { deleted: true } as never; },
  setPresentAvatar: async ({ runId, publicId }) => (await getApiClient().send<Raw>('PUT', `${run(runId)}/avatar`, { body: { publicId } })).body as never,
  setPhoto: async ({ runId, ...body }) => (await getApiClient().send<Raw>('PUT', `${run(runId)}/photo`, { body })).body as never,
  watchRun: (id, next, fail) => poll(async () => (await getApiClient().get<Raw>(run(id))).body, (b) => next(runViewFrom(b)), fail),
  watchVariants: (id, next, fail) => poll(async () => (await getApiClient().get<Raw>(run(id))).body, (b) => { const v = variantsFrom(b); next(v.desktop as never, v.mobile as never); }, fail),
  watchMonthUsage: (_m, next) => { next(null); return () => undefined; },
  listRecent: async (_uid, after) => {
    const items = await getApiClient().listAll<Raw>('/present/runs');
    return items.map((b) => runViewFrom(b)).filter((r) => typeof after !== 'number' || r.createdAt < after);
  },
};
