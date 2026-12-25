// AWS implementations of the screens' Repositories (repositories/types.ts) and the project list. Same TS interfaces as the Firebase ones (src/live/repositories.tsx), so no screen changes.
// Mapping of API JSON -> the screen types reuses src/live/model.ts through a snapshot-shaped adapter (snap.ts).
//  * reads: one API read per query (useApiQuery); a realtime signal / resync re-reads; own writes put the response into the screen at once (P0-2/P0-7).
//  * paging: every list goes through api.listAll (P0-8: the screens have no "load more").
//  * 409 (VERSION_CONFLICT): the data is re-read FIRST, then the caller sees the error (P0-3: the toast says "latest loaded", which must be true by then).
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Query, Repositories } from '@/repositories/types';
import type { AnswerValue, ApprovalLog, ClientAccount, DevUser } from '@/types';
import { devUserToPerson } from '@/data/people';
import { normalizeEmail } from '@/data/users';
import { projectFromDraft } from '@/features/projects/projectForm';
import { approvalLogsFrom, clientFromAccount, clientFromInvite, devFromAccount, devFromInvite, INVITE_PREFIX, MAX_MEMBERS, projectDoc, reqDoc, toProject, toSession, type ProjectDoc, type ReqDoc } from '@/live/model';
import { cleanProxyNote, proxyVersionOk, validateProxyNote } from '@/live/proxyApproval';
import type { LiveSession } from '@/live/session';
import type { PendingAnswers } from '@/live/pendingAnswers';
import type { ScheduledWrite } from '@/live/pendingWrites';
import { planAnswer } from '@/live/answerPlan';
import { getApiClient } from '../auth/apiHolder';
import { AwsApiError } from '../api/errors';
import { dataBus, projectTag, userTag } from './bus';
import { idOf, toSnap, wrapDates } from './snap';
import { useApiQuery, useRealtimeProject, useRealtimeUser } from './useApiQuery';
import type { ApiClient } from '../api/client';

type Raw = Record<string, unknown>;
const NO_PROJECTS: ProjectDoc[] = [];
const NO_LOGS: ApprovalLog[] = [];
const enc = encodeURIComponent;
const projectPath = (p: string): string => `/projects/${enc(p)}`;
const ANSWER_DEBOUNCE_MS = 1200;

/* ---------- pure mapping (unit tests: tests/unit/awsRepos.test.mjs) ---------- */

export const mapProject = (raw: Raw): ProjectDoc => projectDoc(toSnap(idOf(raw), raw));
export const mapApprovals = (projectId: string, items: Raw[]): ApprovalLog[] =>
  approvalLogsFrom(projectId, [...items].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? ''))).map((it) => ({ id: idOf(it), data: wrapDates(it) as never })));
export const mapReq = (raw: Raw): ReqDoc => reqDoc(toSnap('current', raw));
/** users.list item {sub,...} -> account; createdAt doubles as activatedAt (the list has no separate value). `locked` is passed through when the server tells it. */
export const mapUserAccount = (raw: Raw): { client: ClientAccount; dev: DevUser; role: string; locked: boolean } => {
  const s = toSnap(String(raw.sub ?? idOf(raw)), { ...raw, activatedAt: raw.activatedAt ?? raw.createdAt });
  return { client: clientFromAccount(s), dev: devFromAccount(s), role: String(raw.role ?? ''), locked: raw.locked === true || typeof raw.adminLockAt === 'number' };
};
/** invites.list item -> invited account. The screens' id is `invite:{email}`; the server id (hash) is kept aside for revoke / resend. */
export const mapInvite = (raw: Raw): { client: ClientAccount; dev: DevUser; role: string; status: string; hash: string } => {
  const email = String(raw.email ?? '');
  const s = toSnap(email, raw);
  return { client: clientFromInvite(s), dev: devFromInvite(s), role: String(raw.role ?? ''), status: String(raw.status ?? ''), hash: String(raw.id ?? '') };
};

/* ---------- project list ---------- */

/** The caller's projects (staff: assigned / all for admin; client: the active company's, narrowed by can_view - decided by the server). */
export function useAwsProjectDocs(session: LiveSession): Query<ProjectDoc[]> {
  const { role, projectId } = session.account;
  useRealtimeUser(session.uid);
  useRealtimeUser(role === 'admin' ? 'admins' : null);
  const q = useApiQuery<ProjectDoc[]>(`projects:${role}:${session.uid}:${projectId ?? ''}`,
    async (api) => (await api.listAll<Raw>('/projects')).map(mapProject), NO_PROJECTS, [userTag('projects'), userTag('account')]);
  return useMemo(() => ({ data: q.data, loading: q.loading, error: q.error }), [q.data, q.loading, q.error]);
}

/* ---------- repositories ---------- */

export interface AwsRepoDeps {
  session: LiveSession;
  select: (id: string) => void;
  pending: PendingAnswers;
  writes: { timers: Map<string, ScheduledWrite>; inflight: Set<Promise<void>> };
  /** Active company id (a project is created in a company). */
  projectOrgId?: string;
}

/** Latest answers per project, as the server holds them (merged with the pending input on save). */
const serverAnswers = new Map<string, Record<string, AnswerValue>>();

async function readRequirements(api: ApiClient, projectId: string): Promise<ReqDoc> {
  const r = await api.get<Raw>(`${projectPath(projectId)}/requirements`);
  const doc = mapReq(r.body ?? {});
  serverAnswers.set(projectId, doc.answers);
  return doc;
}

/** PUT the merged answers. A VERSION_CONFLICT re-reads and merges again ONCE (the pending input is the user's newest intent); a second conflict is shown. */
export async function putAnswers(api: ApiClient, projectId: string, apply: (cur: Record<string, AnswerValue>) => Record<string, AnswerValue>): Promise<void> {
  const path = `${projectPath(projectId)}/requirements`;
  for (let attempt = 0; ; attempt += 1) {
    const cur = attempt === 0 && serverAnswers.has(projectId) && api.versionOf(path) !== undefined ? serverAnswers.get(projectId)! : (await readRequirements(api, projectId)).answers;
    const next = apply(cur);
    try {
      await api.send('PUT', path, { body: { answers: next }, ifMatch: 'auto' });
      serverAnswers.set(projectId, next);
      dataBus.emit(projectTag(projectId, 'requirements'));
      return;
    } catch (e) {
      if (attempt === 0 && e instanceof AwsApiError && e.code === 'aborted') { serverAnswers.delete(projectId); api.forgetVersion(path); continue; }
      throw e;
    }
  }
}

export function useAwsRepositories(d: AwsRepoDeps): Repositories {
  const { session, select, pending, writes } = d;
  const uid = session.uid;
  const staff = session.account.role !== 'client';
  const projects = useAwsProjectsContext();
  const projectsRef = useRef(projects.data);
  projectsRef.current = projects.data;
  const timers = writes.timers;

  return useMemo<Repositories>(() => {
    const api = () => getApiClient();

    const write = async (pid: string): Promise<void> => {
      const entries = Object.entries(pending.of(pid));
      const written: Record<string, AnswerValue> = {};
      const plans: { qid: string; kind: 'delete' | 'write'; value?: AnswerValue }[] = [];
      for (const [qid, value] of entries) {
        const plan = planAnswer(qid, value);
        if (plan.kind === 'hold') continue;
        written[qid] = value;
        plans.push({ qid, kind: plan.kind, value: plan.kind === 'write' ? plan.value : undefined });
      }
      if (!plans.length) return;
      try {
        await putAnswers(api(), pid, (cur) => {
          const next = { ...cur };
          for (const p of plans) { if (p.kind === 'delete') delete next[p.qid]; else next[p.qid] = p.value as AnswerValue; }
          return next;
        });
      } finally { pending.settle(pid, written); }
    };
    const flush = (pid: string): Promise<void> => {
      const run = write(pid);
      writes.inflight.add(run);
      const done = () => { writes.inflight.delete(run); };
      run.then(done, done);
      return run;
    };
    const schedule = (pid: string): Promise<void> => {
      const prev = timers.get(pid);
      if (prev) { window.clearTimeout(prev.timer); prev.resolve(); }
      return new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => { timers.delete(pid); flush(pid).then(resolve, reject); }, ANSWER_DEBOUNCE_MS);
        timers.set(pid, { timer, resolve, reject });
      });
    };
    const flushNow = async (pid: string): Promise<void> => {
      const t = timers.get(pid);
      if (t) {
        window.clearTimeout(t.timer); timers.delete(pid);
        try { await flush(pid); t.resolve(); } catch (e) { t.reject(e); throw e; }
        return;
      }
      await flush(pid);
    };
    /** Fresh read of the project (revision / analyzedAt for a state change): never trust a signal-fed copy for a write. */
    const freshProject = async (pid: string): Promise<ProjectDoc> => mapProject((await api().get<Raw>(projectPath(pid))).body);

    return {
      projects: {
        useList: () => {
          const list = useMemo(() => projects.data.map(toProject), [projects.data]);
          return { data: list, loading: projects.loading, error: projects.error };
        },
        useCurrentId: () => useAwsCurrentId(),
        select,
        create: async (draft) => {
          const role = session.account.role;
          if (role !== 'developer' && role !== 'admin') throw new Error('プロジェクトは開発者が作成します');
          const memberUids = [...new Set(draft.devIds ?? [])].filter((m) => m && m !== uid && !m.startsWith(INVITE_PREFIX));
          if (role === 'admin' && memberUids.length > MAX_MEMBERS) throw new Error(`担当の開発者は${MAX_MEMBERS}人までです`);
          const org = d.projectOrgId;
          if (!org) throw new Error('作成先の会社が決まっていません。管理者にお問い合わせください');
          const p = projectFromDraft(draft);
          const r = await api().send<{ id: string }>('POST', `/orgs/${enc(org)}/projects`, {
            body: { clientName: p.clientName, siteName: p.siteName, siteUrl: p.siteUrl, industry: p.industry, accent: p.accent, ...(p.launchDate ? { launchDate: p.launchDate } : {}), ...(role === 'admin' ? { devIds: memberUids } : {}) },
          });
          dataBus.emit(userTag('projects'));
          select(r.body.id);
        },
      },

      requirements: {
        useCurrent: (projectId) => {
          useRealtimeProject(projectId || null, staff);
          const p = useApiQuery<ProjectDoc | null>(projectId ? `p:${projectId}` : null, async (a) => mapProject((await a.get<Raw>(projectPath(projectId))).body), null, [projectTag(projectId, 'project'), projectTag(projectId, 'requirements')]);
          const r = useApiQuery<ReqDoc | null>(projectId ? `r:${projectId}` : null, (a) => readRequirements(a, projectId), null, [projectTag(projectId, 'requirements')]);
          const version = useSyncPending(pending);
          // eslint-disable-next-line react-hooks/exhaustive-deps
          const overlay = useMemo(() => pending.of(projectId), [projectId, version]);
          const session2 = useMemo(() => toSession(projectId, p.data, r.data, overlay), [projectId, p.data, r.data, overlay]);
          return { data: session2, loading: p.loading || r.loading, error: p.error ?? r.error };
        },
        setAnswer: (projectId, questionId, value) => { pending.set(projectId, questionId, value); return schedule(projectId); },
        setAnswers: async (projectId, entries) => {
          await flushNow(projectId);
          if (!entries.length) return;
          const plans = entries.map((e) => {
            const plan = planAnswer(e.questionId, e.value);
            if (plan.kind === 'hold') throw new Error(`保存できない回答があります（${e.questionId}）`);
            return { qid: e.questionId, plan };
          });
          await putAnswers(api(), projectId, (cur) => {
            const next = { ...cur };
            for (const { qid, plan } of plans) { if (plan.kind === 'delete') delete next[qid]; else if (plan.kind === 'write') next[qid] = plan.value; }
            return next;
          });
        },
        confirmAnswer: () => Promise.resolve(),
        completeAnalysis: async (projectId) => {
          await flushNow(projectId);
          const p = await freshProject(projectId);
          if (p.requirements.status !== 'draft') throw new Error('すでに確認を依頼しています');
          await api().send('POST', `${projectPath(projectId)}/requirements:submit`, { body: { revision: p.requirements.revision } });
          dataBus.emit(projectTag(projectId, 'project'));
        },
        reset: async (projectId) => {
          const p = await freshProject(projectId);
          if (p.requirements.status !== 'analyzed') throw new Error('差し戻せるのは、お客様の承認待ちの間だけです');
          await api().send('POST', `${projectPath(projectId)}/requirements:withdraw`, { body: { revision: p.requirements.revision } });
          dataBus.emit(projectTag(projectId, 'project'));
        },
        saveNow: async () => {
          const pids = [...timers.keys()];
          const sending = [...writes.inflight];
          try { await Promise.all([...pids.map(flushNow), ...sending]); return true; } catch (e) { console.warn('save failed', e); return false; }
        },
      },

      approvals: {
        useHistory: (projectId) => {
          useRealtimeProject(projectId || null, staff);
          const q = useApiQuery<ApprovalLog[]>(projectId ? `a:${projectId}` : null, async (a) => mapApprovals(projectId, await a.listAll<Raw>(`${projectPath(projectId)}/approvals`)), NO_LOGS, [projectTag(projectId, 'approvals')]);
          return { data: q.data, loading: q.loading, error: q.error };
        },
        approveRequirements: async (projectId, by) => {
          const role = session.account.role;
          const proxy = typeof by === 'object' && by !== null;
          if (proxy ? role !== 'admin' : by !== 'client' || role !== 'client') throw new Error(proxy ? '代理で承認できるのは管理者だけです' : '要件定義書の承認はお客様ご本人だけが行えます');
          const note = proxy ? cleanProxyNote(by.proxyNote) : '';
          if (proxy) { const err = validateProxyNote(note); if (err) throw new Error(err); }
          const p = await freshProject(projectId);
          if (p.requirements.status !== 'analyzed') throw new Error('いまは承認できる状態ではありません');
          if (proxy && !proxyVersionOk(by.expectedAnalyzedAt, p.requirements.analyzedAt)) throw new Error('要件定義書が更新されました。内容を確認し直してから代理で承認してください');
          // double press: the same approval replays with the SAME Idempotency-Key (a fresh key per intent; the busy button blocks a second intent)
          await api().send('POST', `${projectPath(projectId)}/requirements:${proxy ? 'proxyApprove' : 'approve'}`, { body: proxy ? { revision: p.requirements.revision, note } : { revision: p.requirements.revision } });
          dataBus.emit(projectTag(projectId, 'project'));
          dataBus.emit(projectTag(projectId, 'approvals'));
        },
      },

      accounts: buildAccounts(session, projectsRef),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, select, session, uid, writes, timers, d.projectOrgId, staff]);
}

/* ---------- context bridge (the provider owns the list; the Firebase one does the same) ---------- */

const ProjectsCtx = /*#__PURE__*/ createContext<{ query: Query<ProjectDoc[]>; currentId: string } | null>(null);
export const AwsProjectsProvider = ProjectsCtx.Provider;
function useAwsProjectsContext(): Query<ProjectDoc[]> {
  const v = useContext(ProjectsCtx);
  if (!v) throw new Error('AwsProjectsProvider の内側で使う');
  return v.query;
}
function useAwsCurrentId(): string { return useContext(ProjectsCtx)?.currentId ?? ''; }
const useSyncPending = (pending: PendingAnswers): number => useSyncExternalStore(pending.subscribe, pending.getVersion);

/* ---------- admin: accounts / invites (a hook factory so the Repositories value keeps the same shape) ---------- */

const inviteHashes = new Map<string, string>();
/** Result of the mail the server sent with the last invite (false = the mail failed: the invite is kept, resend by hand). */
let lastMailSent: boolean | undefined;
export const takeInviteMailSent = (): boolean | undefined => { const v = lastMailSent; lastMailSent = undefined; return v; };
/** Resend the invite mail (the list's id is `invite:{email}`; the server id is the hash seen in the last list read). */
export async function resendInvite(email: string): Promise<boolean | undefined> {
  const hash = inviteHashes.get(INVITE_PREFIX + normalizeEmail(email));
  if (!hash) throw new Error('招待が見つかりません。画面を読み込み直してください');
  const r = await getApiClient().send<{ mailSent?: boolean }>('POST', `/invites/${enc(hash)}:resend`);
  dataBus.emit(userTag('invites'));
  return r.body?.mailSent;
}
const cache = { users: [] as Raw[] };

function buildAccounts(session: LiveSession, projectsRef: { current: ProjectDoc[] }): Repositories['accounts'] {
  const admin = session.account.role === 'admin';
  const useRole = <T,>(role: 'client' | 'developer', pick: (u: ReturnType<typeof mapUserAccount>) => T, pickInvite: (i: ReturnType<typeof mapInvite>) => T): Query<(T & { email: string })[]> => {
    useRealtimeUser(admin ? 'admins' : null);
    const q = useApiQuery<(T & { email: string })[]>(admin ? `acc:${role}` : null, async (api) => {
      const [users, invites] = await Promise.all([api.listAll<Raw>('/users'), api.listAll<Raw>('/invites')]);
      cache.users = users;
      const accounts = users.map(mapUserAccount).filter((u) => u.role === role).map((u) => ({ ...pick(u), locked: u.locked }) as unknown as T & { email: string });
      const emails = new Set(accounts.map((a) => a.email));
      const pending = invites.map(mapInvite).filter((i) => i.role === role && i.status === 'invited');
      for (const i of pending) inviteHashes.set(INVITE_PREFIX + i.client.email, i.hash);
      return [...accounts, ...pending.map((i) => pickInvite(i) as T & { email: string }).filter((i) => !emails.has(i.email))];
    }, [], [userTag('accounts'), userTag('invites')]);
    return { data: q.data, loading: q.loading, error: q.error };
  };
  const useClients = () => useRole<ClientAccount>('client', (u) => u.client, (i) => i.client);
  const useDevs = () => useRole<DevUser>('developer', (u) => u.dev, (i) => i.dev);
  const patchUser = async (id: string, body: Raw): Promise<void> => {
    const api = getApiClient();
    await api.get(`/users/${enc(id)}`); // records the version (If-Match-Version)
    await api.send('PATCH', `/users/${enc(id)}`, { body, ifMatch: 'auto', versionKey: `/users/${enc(id)}` });
    dataBus.emit(userTag('accounts'));
  };
  const setStatus = async (id: string, enabled: boolean): Promise<void> => {
    if (id.startsWith(INVITE_PREFIX)) {
      if (enabled) return;
      const hash = inviteHashes.get(id);
      if (!hash) throw new Error('招待が見つかりません。画面を読み込み直してください');
      await getApiClient().send('POST', `/invites/${enc(hash)}:revoke`);
      dataBus.emit(userTag('invites'));
      return;
    }
    await patchUser(id, { status: enabled ? 'active' : 'disabled' });
  };
  const invite = async (body: Raw): Promise<void> => {
    try { const r = await getApiClient().send<{ mailSent?: boolean }>('POST', '/invites', { body }); lastMailSent = r.body?.mailSent; } catch (e) {
      if (e instanceof AwsApiError && e.code === 'already-exists') throw new Error('このメールアドレスは招待済みか、招待できない内容です');
      throw e;
    }
    dataBus.emit(userTag('invites'));
  };
  return {
    useClientAccounts: useClients,
    useDevUsers: useDevs,
    useDevPeople: () => { const q = useDevs(); return { ...q, data: useMemo(() => q.data.map(devUserToPerson), [q.data]) }; },
    useDevAccess: () => { const q = useDevs(); return { ...q, data: useMemo(() => Object.fromEntries(q.data.map((u) => [u.id, u.status === 'active' && !u.id.startsWith(INVITE_PREFIX)])), [q.data]) }; },
    useDevProjects: () => {
      const projects = useAwsProjectsContext();
      const ids = projects.data.map((p) => p.id).join(',');
      const [state, setState] = useState<{ ids: string; map: Record<string, string[]> } | null>(null);
      useEffect(() => {
        if (!admin) return undefined;
        let alive = true;
        void (async () => {
          const map: Record<string, string[]> = {};
          const api = getApiClient();
          await Promise.all(projects.data.map(async (p) => {
            const r = await api.get<{ items?: { uid: string; memberRole: string }[] }>(`${projectPath(p.id)}/members`);
            for (const m of r.body.items ?? []) if (m.memberRole === 'developer') (map[m.uid] ??= []).push(p.id);
          }));
          if (alive) setState({ ids, map });
        })().catch((e) => console.warn('members read failed', e));
        return () => { alive = false; };
      // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [ids]);
      return { data: state?.ids === ids ? state.map : {}, loading: admin && projects.loading ? true : state?.ids !== ids && admin, error: projects.error };
    },
    saveClientAccount: async (draft) => {
      if (draft.id) { if (draft.id.startsWith(INVITE_PREFIX)) throw new Error('招待中の内容は変更できません。取り消してから招待し直してください'); return patchUser(draft.id, { name: draft.name.trim() }); }
      const proj = (await getApiClient().get<Raw>(projectPath(draft.projectId))).body;
      const orgId = typeof proj.orgId === 'string' ? proj.orgId : '';
      if (!orgId) throw new Error('この案件の会社を確認できませんでした');
      await invite({ email: normalizeEmail(draft.email), name: draft.name.trim(), role: 'client', targetOrgId: orgId, orgRole: 'member', projectIds: [draft.projectId], flags: { can_view: true, can_chat: true, can_approve: true } });
    },
    setClientAccountStatus: (id, enabled) => setStatus(id, enabled),
    setDevAccess: (memberId, enabled) => setStatus(memberId, enabled),
    saveDevUser: async (draft) => {
      if (draft.id) { if (draft.id.startsWith(INVITE_PREFIX)) throw new Error('招待中の内容は変更できません。取り消してから招待し直してください'); return patchUser(draft.id, { name: draft.name.trim(), ...(draft.role.trim() ? { devRole: draft.role.trim() } : {}) }); }
      const partner = draft.affiliation === 'partner';
      await invite({ email: normalizeEmail(draft.email), name: draft.name.trim(), role: 'developer', affiliation: draft.affiliation, ...(partner ? { partnerCompany: draft.partnerCompany.trim() } : {}), ...(draft.role.trim() ? { devRole: draft.role.trim() } : {}) });
    },
    setDevUserStatus: (id, enabled) => setStatus(id, enabled),
    unlockAccount: async (id) => { await getApiClient().send('POST', `/users/${enc(id)}:unlock`); dataBus.emit(userTag('accounts')); },
    setDevProjects: async (memberId, projectIds) => {
      if (memberId.startsWith(INVITE_PREFIX)) throw new Error('招待を受け取った後に担当を割り当てられます');
      const api = getApiClient();
      for (const p of projectsRef.current) {
        const path = `${projectPath(p.id)}/members`;
        const cur = (await api.get<{ items?: { uid: string; memberRole: string }[] }>(path)).body.items ?? [];
        const devs = cur.filter((m) => m.memberRole === 'developer').map((m) => m.uid);
        const want = projectIds.includes(p.id), has = devs.includes(memberId);
        if (want === has) continue;
        const next = want ? [...devs, memberId] : devs.filter((u) => u !== memberId);
        await api.send('PUT', path, { body: { members: next.map((u) => ({ uid: u })) }, ifMatch: 'auto' });
      }
      dataBus.emit(userTag('projects'));
    },
  };
}
