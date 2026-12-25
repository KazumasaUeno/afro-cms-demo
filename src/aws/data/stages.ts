// AWS counterparts of the stage screens' data layer (schedule / sitemap / design / AI drafts / tasks / consult), same exported shapes as src/live/repositories.tsx.
//  * reads: one API read per document (useApiQuery); the existing pure mappers (scheduleDoc, sitemapInternalDoc, designVersionDoc ...) are reused through a Firestore-shaped adapter. `editSeq` = the document `ver` (If-Match-Version) on this backend.
//  * writes: Firebase callables / transactions -> REST routes (backend/contracts/routes.ts). Callable names are translated by awsCallable() so the existing savers (createSitemapSaver, createDesignAnswersSaver) stay unchanged.
//  * own writes put/emit at once (P0-2/P0-7); a 409 re-reads FIRST, then the caller sees the conflict error (P0-3).
import { useMemo } from 'react';
import type { Query } from '@/repositories/types';
import type { WbsId } from '@/types';
import { getApiClient } from '../auth/apiHolder';
import { AwsApiError } from '../api/errors';
import { dataBus, projectTag } from './bus';
import { toSnap, wrapDates } from './snap';
import { useApiQuery, useRealtimeProject } from './useApiQuery';
import type { ApiClient } from '../api/client';
import type { LiveSession } from '@/live/session';
import { projectDoc, taskDoc, messageDoc, type ProjectDoc, type TaskDoc, type MessageDoc } from '@/live/model';
import { scheduleApprovedCopyOf, scheduleDoc, scheduleInternalDoc, clientNeedsApprovedCopy, scheduleForSave, wbsForSave, SCHEDULE_CONFLICT_TEXT, type ScheduleApprovedCopy, type ScheduleCurrent, type ScheduleInternal } from '@/live/schedule';
import { sitemapAiDraftOf, sitemapInternalDoc, sitemapVersionDoc, clientVersionToRead, SITEMAP_CONFLICT_TEXT, type SitemapAiDraft, type SitemapInternal, type SitemapVersion, type SitemapEdits } from '@/live/sitemap';
import { designAiDraftOf, designInternalDoc, designMemoDoc, designRequirementsDoc, designVersionDoc, designVersionToRead, EMPTY_DESIGN_MEMO, type DesignAiDraft, type DesignInternal, type DesignMemoDoc, type DesignRequirements, type DesignVersion } from '@/live/design';
import { newestTasksInOrder } from '@/live/tasks';
import { TASK_LIMIT } from '@/live/tasks';
import type { AiDraftDoc } from '@/types/aiDraft';
import type { AiDraftPort, AiDraftRequestInput, AiDraftRequestOutput } from '@/features/requirements/aiDraft/aiDraftPort';
import type { AnyAiEditable } from '@/types/aiDraft';
import { pollJob, jobError } from '../api/jobs';

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const pp = (p: string): string => `/projects/${enc(p)}`;
const NO_TASKS: TaskDoc[] = [];
const NO_MESSAGES: MessageDoc[] = [];
const isAbort = (e: unknown): e is AwsApiError => e instanceof AwsApiError && e.code === 'aborted';
const isPre = (e: unknown, ...reasons: string[]): boolean => e instanceof AwsApiError && e.code === 'failed-precondition' && reasons.includes(e.message);

/* ---------- pure mapping (tests/unit/awsStages.test.mjs) ---------- */

/** A versioned document read: `{}` (+ version 1) = missing. Returns null when missing; else the body with `editSeq` = ver. */
export function docFrom(body: Raw | undefined, version: number | undefined): Raw | null {
  if (!body || Object.keys(body).length === 0) return null;
  const ver = version ?? (typeof body.ver === 'number' ? body.ver : 1);
  return { ...body, editSeq: ver };
}
const wrapped = (d: Raw): Raw => wrapDates(d) as Raw;

/* Sitemap wire encoding. Backend (feat/aws-integ-u3 content.ts:157-166 pagesOf, jobs/studio/targets.ts:20 afterNodesOf, api/project/designSubmit.ts afterGraphOf): `pages` = flat array of 1..60 objects, id ^[ab]-[a-z0-9-]{1,40}$ unique;
   `a-` entries are the after (approved) pages {id,label,path,kind[,reason]} that the studio / design submit read; edges are NOT stored by the server (it derives home -> others).
   So: after nodes -> `a-<slug>` flat entries (+ position, nid = the diagram node id), before nodes -> `b-<slug>`; edges / origin / devComment ride on the `b-edges` / `b-meta` carriers (never `a-`, so no consumer takes them for pages). */
const slugOf = (id: string, taken: Set<string>, prefix: 'a' | 'b'): string => {
  const base = (id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'n').slice(0, 36);
  let out = `${prefix}-${base}`; let i = 2;
  while (taken.has(out)) out = `${prefix}-${base.slice(0, 33)}-${i++}`;
  taken.add(out);
  return out;
};
type DNode = { id: string; position?: { x: number; y: number }; data?: Raw };
type Diagram = { nodes?: DNode[]; edges?: unknown[] };
const nodeOut = (n: DNode, id: string): Raw => ({ id, nid: n.id, position: n.position ?? { x: 0, y: 0 }, label: n.data?.label ?? '', path: n.data?.path ?? '', kind: n.data?.kind ?? 'page', ...(typeof n.data?.reason === 'string' && n.data.reason ? { reason: n.data.reason } : {}) });
export function encodePages(v: SitemapEdits, origin: 'ai' | 'manual', meta?: { byName?: string; at?: string; sourceReqRevision?: number }): Raw[] {
  const taken = new Set<string>();
  const bf = v.before as Diagram, af = v.after as Diagram;
  const after = (af.nodes ?? []).map((n) => nodeOut(n, slugOf(n.id, taken, 'a')));
  const before = (bf.nodes ?? []).map((n) => nodeOut(n, slugOf(n.id, taken, 'b')));
  const carriers: Raw[] = [
    { id: 'b-edges', after: af.edges ?? [], before: bf.edges ?? [] },
    { id: 'b-meta', origin, ...(v.devComment?.text ? { devComment: { text: v.devComment.text, at: meta?.at ?? new Date().toISOString(), byName: meta?.byName ?? '' } } : {}), ...(meta?.sourceReqRevision !== undefined ? { sourceReqRevision: meta.sourceReqRevision } : {}) },
  ];
  return [...after, ...before, ...carriers];
}
const nodeIn = (x: Raw, i: number): Raw => {
  const d = (x.data && typeof x.data === 'object' ? x.data : x) as Raw;
  const pos = x.position as { x?: unknown; y?: unknown } | undefined;
  return { id: typeof x.nid === 'string' ? x.nid : x.id, position: { x: typeof pos?.x === 'number' ? pos.x : 40 + (i % 4) * 220, y: typeof pos?.y === 'number' ? pos.y : 40 + Math.floor(i / 4) * 120 }, data: { label: d.label ?? '', path: d.path ?? '', kind: d.kind ?? 'page', ...(typeof d.reason === 'string' && d.reason ? { reason: d.reason } : {}) } };
};
export function decodePages(pages: unknown): { before: unknown; after: unknown; devComment?: unknown; origin: 'ai' | 'manual'; sourceReqRevision?: number } {
  const list = (Array.isArray(pages) ? (pages as Raw[]) : []).filter((x) => x && typeof x.id === 'string');
  const meta = list.find((x) => x.id === 'b-meta');
  const edges = list.find((x) => x.id === 'b-edges') as { after?: unknown[]; before?: unknown[] } | undefined;
  const nodes = (prefix: string) => list.filter((x) => (x.id as string).startsWith(prefix) && x.id !== 'b-meta' && x.id !== 'b-edges').map(nodeIn);
  return {
    before: { nodes: nodes('b-'), edges: edges?.before ?? [] }, after: { nodes: nodes('a-'), edges: edges?.after ?? [] },
    ...(meta?.devComment ? { devComment: meta.devComment } : {}), origin: meta?.origin === 'manual' ? 'manual' : 'ai',
    ...(typeof meta?.sourceReqRevision === 'number' ? { sourceReqRevision: meta.sourceReqRevision } : {}),
  };
}
export const sitemapInternalFrom = (d: Raw | null): SitemapInternal | null => (d ? sitemapInternalDoc(wrapped({ ...decodePages(d.pages), editSeq: d.editSeq, updatedAt: d.updatedAt, savedByName: d.savedByName ?? d.updatedByName ?? '' })) : null);
export const sitemapVersionFrom = (d: Raw | null): SitemapVersion | null => (d ? sitemapVersionDoc(wrapped({ ...decodePages(d.pages), revision: d.revision, contentHash: d.contentHash, submittedAt: d.submittedAt ?? d.createdAt })) : null);

/** ai-drafts list item -> the Firestore-shaped draft doc the screens read (the list hides `job`; `running` stands for a live lease). */
export function draftDocFrom(it: Raw | undefined, now: number = Date.now()): Raw | null {
  if (!it || it.state === 'none') return null;
  const running = it.running === true;
  return { ...it, job: { state: running ? 'running' : 'idle', ...(running ? { leaseUntil: new Date(now + 5 * 60_000).toISOString() } : {}) }, generated: it.generated ?? undefined };
}
export const aiDraftDocFrom = (it: Raw | undefined, now?: number): AiDraftDoc | null => {
  const d = draftDocFrom(it, now);
  return d ? ({ schemaVersion: 1, updatedAt: String(d.updatedAt ?? ''), updatedBy: String(d.updatedBy ?? ''), ...d } as unknown as AiDraftDoc) : null;
};

/* ---------- reads ---------- */

async function readDoc(a: ApiClient, path: string): Promise<Raw | null> {
  const r = await a.get<Raw>(path);
  return docFrom(r.body, r.version);
}
const stageTags = (pid: string, kind: string): string[] => [projectTag(pid, 'project'), projectTag(pid, kind)];
const mapProj = (b: Raw): ProjectDoc => projectDoc(toSnap(String(b.id ?? ''), b));

export function useAwsProject(pid: string | null, staff: boolean): Query<ProjectDoc | null> {
  useRealtimeProject(pid, staff);
  const q = useApiQuery<ProjectDoc | null>(pid ? `sp:${pid}` : null, async (a) => mapProj((await a.get<Raw>(pp(pid!))).body), null, [projectTag(pid ?? '', 'project'), projectTag(pid ?? '', 'schedule'), projectTag(pid ?? '', 'sitemap'), projectTag(pid ?? '', 'design')]);
  return useMemo(() => ({ data: q.data, loading: q.loading, error: q.error }), [q.data, q.loading, q.error]);
}

export function useAwsSchedule(pid: string | null, client: boolean) {
  const p = useAwsProject(pid, !client);
  const summary = p.data?.schedule ?? null;
  const readCurrent = !!pid && !!summary && (!client || summary.revision >= 1);
  const tags = pid ? stageTags(pid, 'schedule') : [];
  const c = useApiQuery<ScheduleCurrent | null>(readCurrent ? `sc:${pid}` : null, async (a) => { const d = await readDoc(a, `${pp(pid!)}/schedule`); return d ? scheduleDoc(wrapped(d)) : null; }, null, tags);
  const i = useApiQuery<ScheduleInternal | null>(pid && summary && !client ? `si:${pid}` : null, async (a) => { const d = await readDoc(a, `${pp(pid!)}/schedule/internal`); return d ? scheduleInternalDoc(wrapped(d)) : null; }, null, tags);
  const copyRev = client && !c.loading ? clientNeedsApprovedCopy(summary, c.data) : null;
  const a2 = useApiQuery<ScheduleApprovedCopy | null>(pid && copyRev !== null ? `sa:${pid}:${copyRev}` : null, async (a) => {
    const items = await a.listAll<Raw>(`${pp(pid!)}/approvals`);
    const hit = items.find((x) => x.kind === 'schedule' && x.action === 'approve' && x.revision === copyRev);
    return hit ? scheduleApprovedCopyOf(wrapped(hit)) : null;
  }, null, [projectTag(pid ?? '', 'approvals'), ...tags]);
  return useMemo(() => ({
    summary, current: c.data, internal: i.data, approvedCopy: a2.data,
    loading: p.loading || c.loading || i.loading || a2.loading, error: p.error ?? c.error ?? i.error ?? a2.error,
  }), [summary, c.data, i.data, a2.data, p.loading, c.loading, i.loading, a2.loading, p.error, c.error, i.error, a2.error]);
}

export function useAwsSitemap(pid: string | null, client: boolean) {
  const p = useAwsProject(pid, !client);
  const summary = p.data?.sitemap ?? null;
  const rev = pid ? clientVersionToRead(summary) : null;
  const tags = pid ? stageTags(pid, 'sitemap') : [];
  const v = useApiQuery<SitemapVersion | null>(rev !== null ? `smv:${pid}:${rev}` : null, async (a) => { const r = await a.get<Raw>(`${pp(pid!)}/sitemap/versions/${rev}`); return sitemapVersionFrom(r.body); }, null, tags);
  const i = useApiQuery<SitemapInternal | null>(pid && summary && !client ? `smi:${pid}` : null, async (a) => sitemapInternalFrom(await readDoc(a, `${pp(pid!)}/sitemap`)), null, tags);
  const ai = useAwsAiDraft<SitemapAiDraft>(pid && !client ? pid : null, 'sitemap', sitemapAiDraftOf);
  const approvedVersion = v.data && summary?.approvedRevision === v.data.revision ? v.data : null;
  return useMemo(() => ({
    summary, internal: i.data, version: v.data, approvedVersion, aiDraft: ai.data,
    loading: p.loading || v.loading || i.loading || ai.loading, error: p.error ?? v.error ?? i.error ?? ai.error,
  }), [summary, i.data, v.data, approvedVersion, ai.data, p.loading, v.loading, i.loading, ai.loading, p.error, v.error, i.error, ai.error]);
}

/** One AI draft (requirements | sitemap | designCopy) from the list route; re-read while a job runs (poll <= 4 s) and on the bus. */
export function useAwsAiDraft<T>(pid: string | null, kind: 'requirements' | 'sitemap' | 'designCopy', map: (d: Raw | null, now?: number) => T | null): Query<T | null> {
  const q = useApiQuery<{ it: Raw | undefined; running: boolean } | null>(pid ? `ai:${pid}:${kind}` : null, async (a) => {
    const items = await a.listAll<Raw>(`${pp(pid!)}/ai-drafts`);
    const it = items.find((x) => x.id === kind || x.kind === kind);
    return { it, running: it?.running === true };
  }, null, pid ? [projectTag(pid, 'aiDrafts'), projectTag(pid, 'project')] : []);
  const running = q.data?.running === true;
  useRunningPoll(running, q.reload);
  const data = useMemo(() => (q.data ? map(draftDocFrom(q.data.it), Date.now()) : null), [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => ({ data, loading: q.loading, error: q.error }), [data, q.loading, q.error]);
}
import { useEffect } from 'react';
function useRunningPoll(running: boolean, reload: () => Promise<void>): void {
  useEffect(() => {
    if (!running) return undefined;
    const t = window.setInterval(() => { void reload(); }, 4000);
    return () => window.clearInterval(t);
  }, [running, reload]);
}

export function useAwsDesign(pid: string | null, client: boolean) {
  const p = useAwsProject(pid, !client);
  const summary = p.data?.design ?? null;
  const sitemap = p.data?.sitemap ?? null;
  const rev = pid ? designVersionToRead(summary) : null;
  const afro = !!pid && !client;
  const tags = pid ? [...stageTags(pid, 'design'), projectTag(pid, 'sitemap')] : [];
  const v = useApiQuery<DesignVersion | null>(rev !== null ? `dsv:${pid}:${rev}` : null, async (a) => { const r = await a.get<Raw>(`${pp(pid!)}/design/versions/${rev}`); return designVersionDoc(wrapped(r.body)); }, null, tags);
  const r = useApiQuery<DesignRequirements | null>(afro ? `dsr:${pid}` : null, async (a) => designRequirementsDoc(wrapped(((await readDoc(a, `${pp(pid!)}/design/requirements`)) ?? {}) as Raw)), null, tags);
  const i = useApiQuery<DesignInternal | null>(afro ? `dsi:${pid}` : null, async (a) => { const d = await readDoc(a, `${pp(pid!)}/design/internal`); return d ? designInternalDoc(wrapped(d)) : null; }, null, tags);
  const ai = useAwsAiDraft<DesignAiDraft>(afro ? pid : null, 'designCopy', designAiDraftOf);
  const smRev = afro && sitemap?.status === 'approved' ? sitemap.approvedRevision ?? null : null;
  const sv = useApiQuery<SitemapVersion | null>(smRev !== null ? `dssv:${pid}:${smRev}` : null, async (a) => { const x = await a.get<Raw>(`${pp(pid!)}/sitemap/versions/${smRev}`); return sitemapVersionFrom(x.body); }, null, tags);
  const approvedVersion = v.data && summary?.approvedRevision === v.data.revision ? v.data : null;
  // U-R0: a customer version read that the server refuses (internal-only) is `versionDenied`, not an error (the server answers 404 fail-closed)
  const versionDenied = client && !!v.error && (v.error as AwsApiError).code === 'not-found' && (summary?.status === 'requested' || summary?.status === 'approved');
  return useMemo(() => ({
    summary, sitemap, requirements: r.data, internal: i.data, aiDraft: ai.data, version: v.data, approvedVersion, sitemapVersion: sv.data, versionDenied,
    loading: p.loading || v.loading || r.loading || i.loading || ai.loading || sv.loading,
    error: p.error ?? (versionDenied ? null : v.error) ?? r.error ?? i.error ?? ai.error ?? sv.error,
  }), [summary, sitemap, r.data, i.data, ai.data, v.data, approvedVersion, sv.data, p.loading, v.loading, r.loading, i.loading, ai.loading, sv.loading, p.error, v.error, r.error, i.error, ai.error, sv.error, versionDenied]);
}

export function useAwsDesignRequirements(pid: string | null, enabled: boolean, client: boolean): { data: DesignRequirements | null; loading: boolean } {
  const on = !!pid && enabled && !client;
  const r = useApiQuery<DesignRequirements | null>(on ? `dsr:${pid}` : null, async (a) => designRequirementsDoc(wrapped(((await readDoc(a, `${pp(pid!)}/design/requirements`)) ?? {}) as Raw)), null, pid ? stageTags(pid, 'design') : []);
  return { data: r.data, loading: r.loading };
}

export function useAwsDesignMemo(pid: string | null, key: string | null): { memo: DesignMemoDoc; loading: boolean; denied: boolean; error: Error | null } {
  const m = useApiQuery<DesignMemoDoc>(pid ? key : null, async (a) => designMemoDoc(wrapped(((await readDoc(a, `${pp(pid!)}/design/memo`)) ?? {}) as Raw)), EMPTY_DESIGN_MEMO, pid ? stageTags(pid, 'design') : []);
  const denied = m.error instanceof AwsApiError && m.error.code === 'permission-denied';
  return useMemo(() => ({ memo: m.data, loading: m.loading, denied, error: denied ? null : m.error }), [m.data, m.loading, m.error, denied]);
}

/** The server's version of the design answers / sitemap, read fresh (used by the savers to confirm a write whose answer was lost). */
export async function readServerSitemap(pid: string): Promise<{ editSeq: number; edits: SitemapEdits } | null> {
  const i = sitemapInternalFrom(await readDoc(getApiClient(), `${pp(pid)}/sitemap`));
  return i ? { editSeq: i.editSeq, edits: { before: i.before, after: i.after, ...(i.devComment ? { devComment: { text: i.devComment.text } } : {}) } } : null;
}
export async function readServerDesignAnswers(pid: string): Promise<{ editSeq: number; answers: Record<string, string> }> {
  const d = designRequirementsDoc(wrapped(((await readDoc(getApiClient(), `${pp(pid)}/design/requirements`)) ?? {}) as Raw));
  return { editSeq: d.editSeq, answers: d.answers as Record<string, string> };
}

/* ---------- callable name -> REST (the Firebase callables the stage savers use) ---------- */

const emit = (pid: string, ...kinds: string[]): void => { for (const k of kinds) dataBus.emit(projectTag(pid, k)); };
const stripEmpty = (a: Record<string, unknown>): Record<string, string> => Object.fromEntries(Object.entries(a).filter(([, v]) => typeof v === 'string' && v.trim() !== '')) as Record<string, string>;

export async function awsCallable<O>(name: string, input: Raw): Promise<O> {
  const api = getApiClient();
  const pid = String(input.projectId ?? '');
  const base = pp(pid);
  switch (name) {
    case 'saveSitemapEdits': {
      if (input.op === 'createManual') {
        const r = await api.send<Raw>('PUT', `${base}/sitemap`, { body: { pages: encodePages({ before: { nodes: [], edges: [] }, after: { nodes: [], edges: [] } }, 'manual') }, ifMatch: 1 });
        emit(pid, 'sitemap', 'project');
        return { editSeq: r.body.ver ?? r.version ?? 2 } as O;
      }
      const edits = input as unknown as SitemapEdits & { baseEditSeq: number };
      const r = await api.send<Raw>('PUT', `${base}/sitemap`, { body: { pages: encodePages(edits, 'manual') }, ifMatch: edits.baseEditSeq });
      emit(pid, 'sitemap');
      return { editSeq: typeof r.body.ver === 'number' ? r.body.ver : (r.version ?? edits.baseEditSeq + 1) } as O;
    }
    case 'submitSitemap': {
      const r = await api.send<Raw>('POST', `${base}/sitemap:submit`, { body: { revision: input.expectRevision } });
      emit(pid, 'project', 'sitemap', 'approvals');
      return r.body as O;
    }
    case 'saveDesignAnswers': {
      const r = await api.send<Raw>('PUT', `${base}/design/answers`, { body: { answers: stripEmpty((input.answers ?? {}) as Raw) }, ifMatch: input.baseEditSeq as number });
      emit(pid, 'design', 'project');
      return { editSeq: typeof r.body.ver === 'number' ? r.body.ver : (r.version ?? (input.baseEditSeq as number) + 1) } as O;
    }
    case 'transitionDesign': {
      const { projectId: _p, action, ...rest } = input; void _p;
      const r = await api.send<Raw>('POST', `${base}/design:${String(action)}`, { body: rest });
      emit(pid, 'project', 'design', 'approvals');
      return r.body as O;
    }
    case 'submitDesign': {
      // design.submit is being added by the backend (route id projects.design.submit); body = the screens' input as is (expectRevision, baseAnswersSeq, copy). (confirmed: backend designSubmit.ts strictBody expectRevision, baseAnswersSeq, copy 'ai'|'rule')
      const { projectId: _p, ...rest } = input; void _p;
      const r = await api.send<Raw>('POST', `${base}/design:submit`, { body: rest });
      emit(pid, 'project', 'design', 'approvals');
      return r.body as O;
    }
    case 'requestSitemapDraft':
    case 'requestDesignCopy': {
      const kind = name === 'requestSitemapDraft' ? 'sitemap' : 'designCopy';
      const body: Raw = { kind, ...(input.regenerate === true ? { regenerate: true } : {}), ...(input.discardEdits === true || input.replaceCopy === true ? { discardEdits: true } : {}), ...(input.confirmDiscard === true || input.confirmReplace === true ? { confirmDiscard: true } : {}) };
      const requestId = String(input.requestId ?? '');
      const r = await api.send<Raw>('POST', `${base}/ai-drafts:generate`, { body, ...(requestId ? { key: requestId } : {}) });
      emit(pid, 'aiDrafts');
      return { state: r.job ? 'running' : String(r.body.state ?? 'ready'), requestId } as O;
    }
    default: throw new Error(`awsCallable: ${name} is not mapped`);
  }
}

/* ---------- AI draft port (requirements) ---------- */

export const awsAiDraftPort: AiDraftPort = {
  subscribe(projectId, next, fail) {
    let alive = true;
    let timer: number | undefined;
    const read = async (): Promise<void> => {
      try {
        const items = await getApiClient().listAll<Raw>(`${pp(projectId)}/ai-drafts`);
        const it = items.find((x) => x.id === 'requirements' || x.kind === 'requirements');
        if (!alive) return;
        next(aiDraftDocFrom(it));
        timer = window.setTimeout(() => { void read(); }, it?.running === true ? 4000 : 30_000);
      } catch (e) { if (alive) fail(e instanceof Error ? e : new Error(String(e))); }
    };
    void read();
    const off = dataBus.on((tag) => { if (tag === '*' || tag === projectTag(projectId, 'aiDrafts')) { window.clearTimeout(timer); void read(); } });
    return () => { alive = false; window.clearTimeout(timer); off(); };
  },
  async request(input: AiDraftRequestInput): Promise<AiDraftRequestOutput> {
    // 202 + job: the draft is "running" at once (the screen's running state); the same requestId = the same Idempotency-Key (a double press / a retry is one run)
    const r = await getApiClient().send<Raw>('POST', `${pp(input.projectId)}/ai-drafts:generate`, {
      key: input.requestId, body: { kind: 'requirements', ...(input.regenerate ? { regenerate: true } : {}), ...(input.discardEdits ? { discardEdits: true } : {}), ...(input.confirmDiscard ? { confirmDiscard: true } : {}) },
    });
    emit(input.projectId, 'aiDrafts');
    if (r.job) return { state: 'running', requestId: input.requestId };
    if (r.body.reused === true) return { state: 'ready', reused: true };
    return { state: (r.body.state === 'failed' ? 'failed' : 'ready'), requestId: input.requestId };
  },
  async saveEdits(projectId: string, edited: AnyAiEditable): Promise<void> {
    await getApiClient().send('PUT', `${pp(projectId)}/ai-drafts/requirements`, { body: { edited } });
    emit(projectId, 'aiDrafts');
  },
};

/** Job -> done (a screen that waits for a 202 job: busy until it ends; a failed job throws the same error shape as a failed request). */
export async function waitJob(ref: Parameters<typeof pollJob>[1], o: Parameters<typeof pollJob>[2] = {}): Promise<void> {
  const s = await pollJob(getApiClient(), ref, o);
  if (s.state !== 'succeeded') throw jobError(s);
}

/* ---------- schedule actions ---------- */

export interface AwsScheduleDeps { session: LiveSession; projectId: string }
const readFresh = async (pid: string): Promise<ProjectDoc> => mapProj((await getApiClient().get<Raw>(pp(pid))).body);

/** Run a write; a version conflict / changed precondition re-reads FIRST, then the caller sees the conflict error (P0-3). */
async function conflictAware<T>(pid: string, kinds: string[], text: string, ConflictCtor: new (m: string) => Error, run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    if (isAbort(e) || isPre(e, 'changed', 'revision')) { await Promise.all(kinds.map((k) => dataBus.emitAndWait(projectTag(pid, k)))); throw new ConflictCtor(text); }
    throw e;
  }
}

export function makeAwsScheduleActions(d: AwsScheduleDeps, deps: { ScheduleConflictError: new (m: string) => Error; cleanProxyNote: (s: string) => string; validateProxyNote: (s: string) => string | null; validateScheduleInput: Parameters<typeof scheduleForSave>[0] extends infer D ? (x: D) => Record<string, string | undefined> : never; reason: (raw: string) => string; validateWbsInput: (items: readonly import('@/types').WbsItem[]) => Record<string, Record<string, string>> }) {
  const { session, projectId: pid } = d;
  const role = session.account.role;
  const api = () => getApiClient();
  const afro = () => { if (role !== 'admin' && role !== 'developer') throw new Error('スケジュールを変更できるのは、担当の開発者と管理者だけです'); };
  const C = deps.ScheduleConflictError;
  const run = <T,>(fn: () => Promise<T>) => conflictAware(pid, ['schedule', 'project'], SCHEDULE_CONFLICT_TEXT.save, C, fn);
  const inflight = new Set<Promise<unknown>>();
  const track = <T,>(p: Promise<T>): Promise<T> => { inflight.add(p); const done = () => { inflight.delete(p); }; p.then(done, done); return p; };
  const checkDraft = (draft: Parameters<typeof scheduleForSave>[0]) => { const first = Object.values(deps.validateScheduleInput(draft as never))[0]; if (first) throw new Error(first); return scheduleForSave(draft); };
  const internalNow = async (): Promise<{ doc: Raw | null }> => ({ doc: await readDoc(api(), `${pp(pid)}/schedule/internal`) });
  const putInternal = async (draft: unknown, note: string | undefined, opened: number | null, assignees?: Record<string, string>) => {
    const r = await api().send<Raw>('PUT', `${pp(pid)}/schedule/internal`, { body: { draft, ...(note ? { note } : {}), ...(assignees && Object.keys(assignees).length ? { assignees } : {}) }, ifMatch: opened ?? 1 });
    emit(pid, 'schedule', 'project');
    return r;
  };
  return {
    save: async (input: Parameters<typeof scheduleForSave>[0], opened: number | null) => {
      afro();
      const { draft, note } = checkDraft(input);
      await track(run(async () => {
        const cur = (await internalNow()).doc;
        await putInternal(draft, note, opened, (cur?.assignees ?? undefined) as Record<string, string> | undefined);
      }));
    },
    saveWbs: async (items: readonly import('@/types').WbsItem[], done: Partial<Record<WbsId, boolean>>, opened: { current: number; internal: number }) => {
      afro();
      const row = Object.values(deps.validateWbsInput(items))[0];
      const first = row && Object.values(row)[0];
      if (first) throw new Error(first);
      await track(run(async () => {
        const w = wbsForSave(items, undefined, done, null, session.uid);
        const wbs: Record<string, { start: string; end: string; done?: boolean }> = {};
        for (const id of Object.keys(w.wbs)) wbs[id] = { start: (w.wbs as Raw as Record<string, { start: string; end: string }>)[id].start, end: (w.wbs as Raw as Record<string, { start: string; end: string }>)[id].end, ...(id !== 'build' && done[id as WbsId] !== undefined ? { done: done[id as WbsId] } : {}) };
        await api().send('PUT', `${pp(pid)}/schedule`, { body: { wbs }, ifMatch: opened.current });
        const int = (await internalNow()).doc;
        const sameAsg = JSON.stringify(Object.entries(w.assignees).sort()) === JSON.stringify(Object.entries((int?.assignees ?? {}) as Record<string, string>).sort());
        if (int && !sameAsg) await putInternal(int.draft, typeof int.note === 'string' ? int.note : undefined, opened.internal, w.assignees as Record<string, string>);
        emit(pid, 'schedule', 'project');
      }));
    },
    submit: async () => {
      afro();
      const pending = await Promise.allSettled([...inflight]);
      if (pending.some((x) => x.status === 'rejected')) throw new Error('直前の保存ができませんでした。内容を確かめて保存してから依頼してください');
      const p = await readFresh(pid);
      if (!p.schedule) throw new Error('先に予定日を保存してください');
      if (p.schedule.status !== 'draft') throw new Error(p.schedule.status === 'requested' ? 'すでに承認を依頼しています' : '承認済みです。予定日を変えるときは再計画してください');
      await run(async () => { await api().send('POST', `${pp(pid)}/schedule:submit`, { body: { revision: p.schedule!.revision } }); emit(pid, 'schedule', 'project', 'approvals'); });
    },
    withdraw: async (raw: string) => {
      afro();
      const note = deps.reason(raw);
      const p = await readFresh(pid);
      if (p.schedule?.status !== 'requested') throw new Error('取り下げられるのは、お客様の承認待ちの間だけです');
      await run(async () => { await api().send('POST', `${pp(pid)}/schedule:withdraw`, { body: { revision: p.schedule!.revision, note } }); emit(pid, 'schedule', 'project', 'approvals'); });
    },
    reopenAndSave: async (input: Parameters<typeof scheduleForSave>[0], rawNote: string, opened: number) => {
      afro();
      const { draft, note: memo } = checkDraft(input);
      const note = deps.reason(rawNote);
      const p = await readFresh(pid);
      if (p.schedule?.status !== 'approved') throw new Error('再計画できるのは、お客様の承認の後だけです');
      await track(run(async () => {
        await api().send('POST', `${pp(pid)}/schedule:reopen`, { body: { revision: p.schedule!.revision, note, edit: { ver: opened, draft, ...(memo ? { note: memo } : {}) } } });
        emit(pid, 'schedule', 'project', 'approvals');
      }));
    },
    approve: async (shown: { revision: number; editSeq: number }) => {
      if (role !== 'client') throw new Error('スケジュールの承認はお客様ご本人だけが行えます');
      await conflictAware(pid, ['schedule', 'project'], SCHEDULE_CONFLICT_TEXT.approve, C, async () => {
        await api().send('POST', `${pp(pid)}/schedule:approve`, { body: { revision: shown.revision, ver: shown.editSeq } });
        emit(pid, 'schedule', 'project', 'approvals');
      });
    },
    proxyApprove: async (shown: { revision: number; editSeq: number; requestedAt: string | undefined }, raw: string) => {
      if (role !== 'admin') throw new Error('代理で承認できるのは管理者だけです');
      const note = deps.cleanProxyNote(raw);
      const err = deps.validateProxyNote(note);
      if (err) throw new Error(err);
      await conflictAware(pid, ['schedule', 'project'], SCHEDULE_CONFLICT_TEXT.approve, C, async () => {
        await api().send('POST', `${pp(pid)}/schedule:proxyApprove`, { body: { revision: shown.revision, ver: shown.editSeq, note } });
        emit(pid, 'schedule', 'project', 'approvals');
      });
    },
  };
}

/* ---------- sitemap transitions (withdraw / reopen / approve) ---------- */

export function makeAwsSitemapTransitions(pid: string, role: string, deps: { SitemapConflictError: new (m: string) => Error; cleanProxyNote: (s: string) => string; validateProxyNote: (s: string) => string | null; reason: (raw: string) => string }) {
  const api = () => getApiClient();
  const C = deps.SitemapConflictError;
  const conflict = <T,>(text: string, fn: () => Promise<T>) => conflictAware(pid, ['sitemap', 'project'], text, C, fn);
  const post = async (action: string, body: Raw) => { await api().send('POST', `${pp(pid)}/sitemap:${action}`, { body }); emit(pid, 'sitemap', 'project', 'approvals'); };
  return {
    back: async (action: 'withdraw' | 'reopen', raw: string) => {
      const note = deps.reason(raw);
      const p = await readFresh(pid);
      if (action === 'withdraw' && p.sitemap?.status !== 'requested') throw new Error('取り下げられるのは、お客様の承認待ちの間だけです');
      if (action === 'reopen' && p.sitemap?.status !== 'approved') throw new Error('下書きに戻せるのは、お客様の承認の後だけです');
      await conflict(SITEMAP_CONFLICT_TEXT.approve, () => post(action, { revision: p.sitemap!.revision, note }));
    },
    approve: async (shown: { revision: number; contentHash: string }) => {
      if (role !== 'client') throw new Error('サイトマップの承認はお客様ご本人だけが行えます');
      await conflict(SITEMAP_CONFLICT_TEXT.approve, () => post('approve', { revision: shown.revision, contentHash: shown.contentHash }));
    },
    proxyApprove: async (shown: { revision: number; contentHash: string }, raw: string) => {
      if (role !== 'admin') throw new Error('代理で承認できるのは管理者だけです');
      const note = deps.cleanProxyNote(raw);
      const err = deps.validateProxyNote(note);
      if (err) throw new Error(err);
      await conflict(SITEMAP_CONFLICT_TEXT.approve, () => post('proxyApprove', { revision: shown.revision, contentHash: shown.contentHash, note }));
    },
  };
}

/* ---------- tasks / consult (P0-7: an own message is appended from the response) ---------- */

export const mapTask = (raw: Raw): TaskDoc => taskDoc(toSnap(String(raw.id ?? ''), raw));
export const mapMessage = (raw: Raw): MessageDoc => messageDoc(toSnap(String(raw.id ?? raw.seq ?? ''), raw));

export function useAwsTasks(pid: string | null, role: string): Query<TaskDoc[]> {
  const q = useApiQuery<TaskDoc[]>(pid && role !== 'client' ? `t:${pid}` : null, async (a) => newestTasksInOrder((await a.listAll<Raw>(`${pp(pid!)}/tasks`)).slice(-TASK_LIMIT * 2).map(mapTask)), NO_TASKS, pid ? [projectTag(pid, 'tasks')] : []);
  return useMemo(() => ({ data: q.data, loading: q.loading, error: q.error }), [q.data, q.loading, q.error]);
}
export const awsTaskActions = (role: string) => ({
  create: async (projectId: string, input: { title: string; page: string; assigneeUids: string[] }): Promise<void> => {
    if (role !== 'developer' && role !== 'admin') throw new Error('構築タスクを変更できるのは、担当の開発者と管理者だけです');
    await getApiClient().send('POST', `${pp(projectId)}/tasks`, { body: { title: input.title, page: input.page, assigneeUids: input.assigneeUids } });
    emit(projectId, 'tasks');
  },
  setStatus: async (projectId: string, taskId: string, status: string): Promise<void> => {
    if (role !== 'developer' && role !== 'admin') throw new Error('構築タスクを変更できるのは、担当の開発者と管理者だけです');
    await getApiClient().send('PATCH', `${pp(projectId)}/tasks/${enc(taskId)}`, { body: { status } });
    emit(projectId, 'tasks');
  },
});

/** The conversation: newest `max` by seq, oldest first. The own send puts its response into the screen at once (setData) — never waits for the signal. */
const sentCache = new Map<string, MessageDoc[]>();
export function useAwsMessages(pid: string | null, max: number): Query<MessageDoc[]> {
  useRealtimeProject(pid, true);
  const q = useApiQuery<MessageDoc[]>(pid ? `m:${pid}` : null, async (a) => {
    const items = (await a.listAll<Raw>(`${pp(pid!)}/messages`)).map(mapMessage).sort((x, y) => x.seq - y.seq);
    const have = new Set(items.map((m) => m.seq));
    const extra = (sentCache.get(pid!) ?? []).filter((m) => !have.has(m.seq)); // sent a moment ago and not yet listed
    return [...items, ...extra].sort((x, y) => x.seq - y.seq);
  }, NO_MESSAGES, pid ? [projectTag(pid, 'messages')] : []);
  const data = useMemo(() => q.data.slice(-max), [q.data, max]);
  return useMemo(() => ({ data, loading: q.loading, error: q.error }), [data, q.loading, q.error]);
}
export async function awsSendMessage(projectId: string, text: string, who: { uid: string; name: string; side: 'client' | 'afro' }, key?: string): Promise<void> {
  try {
    const r = await getApiClient().send<Raw>('POST', `${pp(projectId)}/messages`, { body: { text }, ...(key ? { key } : {}) });
    if (typeof r.body?.seq === 'number') {
      const m: MessageDoc = { id: String(r.body.seq), seq: r.body.seq, text, side: who.side, authorUid: who.uid, authorName: who.name, at: new Date().toISOString() };
      sentCache.set(projectId, [...(sentCache.get(projectId) ?? []).slice(-20), m]); // P0-7: the sent text shows at once, from the response
    }
  } finally { emit(projectId, 'messages', 'project'); }
}
