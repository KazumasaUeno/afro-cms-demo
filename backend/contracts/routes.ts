// Route -> rule table (implementation-plan U2, authz-mapping.md section 1). ALL PATHS ARE PROVISIONAL (requirements P-05).
// Contract: every deployed route MUST be here; a request whose (method, path) is not in this table is DENIED (ruleFor -> undefined).
// Source of each rule: authz-mapping.md section 1 "Lambda の判定" column (+ section 3 proposals). Open decisions are tagged.
import type { Clause, Flag, Rule, RouteSpec } from './rules.ts';

const ADM: Clause = { t: 'ADM' };
const DEV: Clause = { t: 'DEV' };
const DEVi: Clause = { t: 'DEVi' };
const OWNER: Clause = { t: 'OWNER' };
const SELF: Clause = { t: 'SELF' };
const S: Clause[] = [ADM, DEV]; // S(p)
const C = (flag: Flag): Clause => ({ t: 'C', flag });

type Opts = Partial<Omit<Rule, 'any' | 'tenant' | 'write'>>;
// project-scoped (org derived from p)
const P = (any: Clause[], write: boolean, o: Opts = {}): Rule => ({ any, tenant: 'project', write, credential: 'tenant', ...o });
// org-scoped
const O = (any: Clause[], write: boolean, o: Opts = {}): Rule => ({ any, tenant: 'org', write, credential: 'tenant', ...o });
// global (no tenant; shared items USER#/INVITE#/...; global credential, only GLOBAL_ASSUMERS Lambdas)
const G = (any: Clause[], write: boolean, o: Opts = {}): Rule => ({ any, tenant: 'none', write, credential: 'global', ...o });

const r = (id: string, method: RouteSpec['method'], path: string, rule: Rule): RouteSpec => ({ id, method, path, rule });
const READ = [...S, C('can_view')];
const PP = '/projects/{p}';

export const ROUTES: readonly RouteSpec[] = [
  // ---- platform
  r('healthz', 'GET', '/healthz', { any: [], tenant: 'none', write: false, credential: 'none', public: true }),
  r('me.get', 'GET', '/me', G([SELF], false, { mfaEnrollExempt: true })),
  r('mfa.status', 'GET', '/me/mfa', G([SELF], false, { mfaEnrollExempt: true })),
  // ---- 1.1 users / invites
  r('users.get', 'GET', '/users/{uid}', G([ADM, DEVi, DEV, OWNER], false, { handlerChecks: 'DEVi: any staff; DEV: internal staff + clients of own projects; OWNER: own org members only (never reveal other-org membership)' })),
  r('users.list', 'GET', '/users', G([ADM], false)),
  r('users.update', 'PATCH', '/users/{uid}', G([ADM], true, { handlerChecks: 'not self, not another admin (M-5); devRole only for developer' })),
  r('org.members.list', 'GET', '/orgs/{o}/members', O([ADM, OWNER], false)),
  r('org.members.disable', 'POST', '/orgs/{o}/members/{uid}:disable', O([ADM, OWNER], true, { handlerChecks: 'OWNER: not self, not another owner (B-10); only org_members.status' })),
  r('invites.create', 'POST', '/invites', G([ADM, OWNER], true, { handlerChecks: 'ADM: client|developer. OWNER: org_id==own, role client, org_role member, own projects, flags within 5. admin/developer never via API' })),
  r('invites.revoke', 'POST', '/invites/{id}:revoke', G([ADM, OWNER], true, { handlerChecks: 'OWNER: invite belongs to own org' })),
  // ---- 1.2 projects / requirements / approvals
  r('projects.list', 'GET', '/projects', { any: [ADM, DEV, { t: 'ORGMEMBER' }], tenant: 'org', write: false, credential: 'global', handlerChecks: 'ADM: GSI2 all orgs; DEV: USER#/MEMBER#P#; client: activeOrg + can_view only (credential switches to tenant for client)' }),
  r('projects.create', 'POST', '/orgs/{o}/projects', O([ADM, DEV], true, { credential: 'global', openDecision: 'G-12 (can DEV choose org?)', handlerChecks: 'writes SITEKEY#/PROJ# (global) in same Tx; server sets initial requirements={draft,0}' })),
  r('projects.get', 'GET', PP, P(READ, false)),
  r('projects.update', 'PATCH', PP, P(S, true, { handlerChecks: 'allow-list of fields; siteUrl/siteUrlKey immutable (G-6)' })),
  r('projects.archive', 'POST', `${PP}:archive`, P(S, true, { allowArchived: true })),
  r('projects.members.put', 'PUT', `${PP}/members`, P([ADM, OWNER], true, { handlerChecks: 'OWNER: own-org project, own org_members, client flags only; ADM: AFRO-side assignees (max 20)' })),
  r('projects.members.list', 'GET', `${PP}/members`, P([ADM, DEV, OWNER], false)),
  r('req.get', 'GET', `${PP}/requirements`, P(READ, false)),
  r('req.put', 'PUT', `${PP}/requirements`, P(S, true, { handlerChecks: 'only while status=draft; input validated from shared constants (G-5)' })),
  r('req.submit', 'POST', `${PP}/requirements:submit`, P(S, true)),
  r('req.withdraw', 'POST', `${PP}/requirements:withdraw`, P(S, true)),
  r('req.approve', 'POST', `${PP}/requirements:approve`, P([C('can_approve')], true, { handlerChecks: 'state+version match; approval record in same Tx' })),
  r('req.proxyApprove', 'POST', `${PP}/requirements:proxyApprove`, P([ADM], true, { handlerChecks: 'note 1-200 chars, no control chars; fails if customer already approved same rev' })),
  r('approvals.list', 'GET', `${PP}/approvals`, P(READ, false)),
  r('approvals.admin', 'GET', '/admin/approvals', G([ADM], false)),
  r('aidrafts.list', 'GET', `${PP}/ai-drafts`, P(S, false)),
  r('aidrafts.generate', 'POST', `${PP}/ai-drafts:generate`, P(S, true, { rollout: 'cutover', handlerChecks: 'assertCanGenerate/Edit parity (functions/src/ai/authz.ts:46-58); AI caps same values (REQ-AWS-609)' })),
  // ---- 1.3 schedule / sitemap / design / tasks / messages
  r('tasks.list', 'GET', `${PP}/tasks`, P(S, false)),
  r('tasks.create', 'POST', `${PP}/tasks`, P(S, true)),
  r('tasks.update', 'PATCH', `${PP}/tasks/{t}`, P(S, true, { handlerChecks: 'status only; assignee in AFRO-side members' })),
  r('messages.list', 'GET', `${PP}/messages`, P(READ, false)),
  r('messages.post', 'POST', `${PP}/messages`, P([...S, C('can_chat')], true, { handlerChecks: 'seq via conditional add, 2s interval, 5000 cap, side server-derived' })),
  r('schedule.get', 'GET', `${PP}/schedule`, P(READ, false, { handlerChecks: 'client: revision >= 1 only' })),
  r('schedule.put', 'PUT', `${PP}/schedule`, P(S, true, { handlerChecks: 'requirements approved; schedule.status match (G-7)' })),
  r('schedule.internal.get', 'GET', `${PP}/schedule/internal`, P(S, false)),
  r('schedule.internal.put', 'PUT', `${PP}/schedule/internal`, P(S, true)),
  r('schedule.submit', 'POST', `${PP}/schedule:submit`, P(S, true)),
  r('schedule.withdraw', 'POST', `${PP}/schedule:withdraw`, P(S, true)),
  r('schedule.approve', 'POST', `${PP}/schedule:approve`, P([C('can_approve')], true)),
  r('schedule.proxyApprove', 'POST', `${PP}/schedule:proxyApprove`, P([ADM], true)),
  r('sitemap.get', 'GET', `${PP}/sitemap`, P(S, false)),
  r('sitemap.version.get', 'GET', `${PP}/sitemap/versions/{v}`, P(READ, false, { handlerChecks: 'list is S only; versions immutable' })),
  r('sitemap.submit', 'POST', `${PP}/sitemap:submit`, P(S, true)),
  r('sitemap.withdraw', 'POST', `${PP}/sitemap:withdraw`, P(S, true)),
  r('sitemap.approve', 'POST', `${PP}/sitemap:approve`, P([C('can_approve')], true)),
  r('sitemap.proxyApprove', 'POST', `${PP}/sitemap:proxyApprove`, P([ADM], true)),
  r('design.get', 'GET', `${PP}/design/{sid}`, P(READ, false, { handlerChecks: 'client: memo only while design.status in requested|approved' })),
  r('design.memo.put', 'PUT', `${PP}/design/{sid}/memo`, P([...S, C('can_view')], true, { handlerChecks: 'client: design.status requested|approved only' })),
  r('design.version.get', 'GET', `${PP}/design/versions/{v}`, P(READ, false, { handlerChecks: 'client: dsgnVerVisible/customerVisible/hash-list parity, fail-closed. HTML/images via short-lived signed URL' })),
  r('design.revs.get', 'GET', `${PP}/design/versions/{v}/revs`, P([ADM, DEVi], false)),
  r('design.approve', 'POST', `${PP}/design:approve`, P([C('can_approve')], true)),
  r('design.proxyApprove', 'POST', `${PP}/design:proxyApprove`, P([ADM], true)),
  r('pins.list', 'GET', `${PP}/pins`, P(S, false, { handlerChecks: 'revs only ADM|DEVi' })),
  r('pins.post', 'POST', `${PP}/pins`, P([...S, C('can_chat')], true, { openDecision: 'B-7 (client pin flag: can_chat proposed)' })),
  r('refine.get', 'GET', `${PP}/design/refine`, P(S, false)),
  r('refine.export', 'POST', `${PP}/design/refine:export`, P([ADM, DEVi], true, { handlerChecks: 'internal only (D-39)' })),
  r('refine.import', 'POST', `${PP}/design/refine:import`, P([ADM, DEVi], true)),
  r('refine.approve', 'POST', `${PP}/design/refine:approve`, P([C('can_approve')], true)),
  r('refine.proxyApprove', 'POST', `${PP}/design/refine:proxyApprove`, P([ADM], true)),
  r('refine.audit.get', 'GET', `${PP}/design/refine/audit`, P([ADM, DEVi], false)),
  r('refine.result.get', 'GET', `${PP}/design/refine/result`, P(READ, false, { handlerChecks: 'imported result visible to customer (D-39); HTML export itself is not' })),
  r('studioai.get', 'GET', `${PP}/studio-ai`, P(S, false)),
  r('studioai.parts', 'GET', `${PP}/studio-ai/parts`, P([ADM], false)),
  // ---- 1.4 quality / cms / publish / diagnosis
  r('quality.get', 'GET', `${PP}/quality`, P(READ, false, { handlerChecks: 'client: only while quality.status in requested|completed' })),
  r('quality.check', 'POST', `${PP}/quality/checks`, P([...S, C('can_approve')], true, { openDecision: 'B-9 (client check mark: can_approve proposed)' })),
  r('cms.pages.list', 'GET', `${PP}/cms/pages`, P(READ, false)),
  r('cms.pages.get', 'GET', `${PP}/cms/pages/{id}`, P(READ, false)),
  r('cms.pages.save', 'PUT', `${PP}/cms/pages/{id}`, P([...S, C('can_edit_cms')], true, { openDecision: 'B-6 (can_edit_cms as 5th flag: proposed + in task)', handlerChecks: 'versioned save (ver), 50 versions' })),
  r('cms.pages.transition', 'POST', `${PP}/cms/pages/{id}:transition`, P([...S, C('can_edit_cms')], true, { openDecision: 'B-6' })),
  r('cms.events.list', 'GET', `${PP}/cms/events`, P(READ, false)),
  r('cms.uploads.sign', 'POST', `${PP}/uploads`, P([...S, C('can_edit_cms')], true, { openDecision: 'B-8', handlerChecks: 'size/type/key decided by server; content-type re-verified on completion' })),
  r('cms.assets.get', 'GET', `${PP}/cms/assets/{id}`, P(READ, false, { handlerChecks: 'short-lived signed URL' })),
  r('cms.dryrun.get', 'GET', `${PP}/cms/dryrun/{id}`, P(S, false)),
  r('publish.jobs.list', 'GET', `${PP}/publish-jobs`, P(S, false)),
  r('publish.jobs.retry', 'POST', `${PP}/publish-jobs/{id}:retry`, P(S, true)),
  r('publish.target.get', 'GET', `${PP}/publish-target`, P(S, false)),
  r('publish.target.list', 'GET', '/admin/publish-targets', G([ADM], false)),
  r('diagnoses.list', 'GET', `${PP}/diagnoses`, P(S, false)),
  // ---- 1.5 AFRO internal
  r('admin.usage', 'GET', '/admin/usage', G([ADM], false)),
  r('present.runs.list', 'GET', '/present/runs', G([ADM], false, { handlerChecks: 'by == caller uid; stored outside any customer org (G-16)' })),
  r('present.runs.get', 'GET', '/present/runs/{id}', G([ADM], false, { handlerChecks: 'by == caller uid' })),
  // ---- jobs (long processing: 30s+ => job id)
  r('jobs.get', 'GET', `${PP}/jobs/{id}`, P(S, false, { handlerChecks: 'job belongs to p; status only' })),
  // ---- post-cutover (U3f; published after switchover)
  r('documents.list', 'GET', `${PP}/documents`, P(READ, false, { rollout: 'post-cutover' })),
  r('forms.list', 'GET', `${PP}/forms`, P([...S, C('can_view_forms')], false, { rollout: 'post-cutover', credential: 'tenant' })),
  r('forms.submissions.list', 'GET', `${PP}/forms/{f}/submissions`, P([C('can_view_forms')], false, { rollout: 'post-cutover', handlerChecks: 'form access record written (cms-form-access); org setting 4 may forbid export' })),
  r('forms.submissions.export', 'POST', `${PP}/forms/{f}/submissions:export`, P([OWNER], true, { rollout: 'post-cutover', openDecision: 'B-12 (owner only: provisional)' })),
  r('forms.intake', 'POST', '/public/forms/{token}/submissions', { any: [], tenant: 'none', write: true, credential: 'none', public: true, rollout: 'post-cutover', handlerChecks: 'no auth; WAF rate limit; token->org server lookup; writes only that org form table' }),
  r('domains.list', 'GET', `${PP}/domains`, P(S, false, { rollout: 'post-cutover', handlerChecks: 'GSI1 key tenant-shaped, server-derived (REQ-AWS-305-b)' })),
  r('domains.create', 'POST', `${PP}/domains`, P([ADM], true, { rollout: 'post-cutover', credential: 'global' })),
  r('org.settings.get', 'GET', '/orgs/{o}/settings', O([ADM, OWNER], false, { rollout: 'post-cutover' })),
  r('org.settings.put', 'PUT', '/orgs/{o}/settings', O([ADM, OWNER], true, { rollout: 'post-cutover', handlerChecks: 'option set per spec; OWNER cannot lower AFRO-mandated minimums' })),
];

// ---- lookup ---------------------------------------------------------------

function toRegex(path: string): RegExp {
  const src = path
    .split(/(\{[a-zA-Z]+\})/)
    .map((seg) => (/^\{[a-zA-Z]+\}$/.test(seg) ? '([^/:]+)' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${src}$`);
}
// Most specific first (fewest {params}), so literal segments win over params: GET /projects/{p}/design/refine is refine.get, not design.get(sid=refine).
const paramCount = (p: string): number => (p.match(/\{[a-zA-Z]+\}/g) ?? []).length;
const COMPILED = ROUTES.map((spec) => ({ spec, re: toRegex(spec.path) })).sort((a, b) => paramCount(a.spec.path) - paramCount(b.spec.path));

export interface RouteMatch {
  spec: RouteSpec;
  params: Record<string, string>;
}

/** Look up the rule for a concrete request. Returns undefined for any route not in the table => caller MUST deny. */
export function matchRoute(method: string, path: string): RouteMatch | undefined {
  const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  for (const { spec, re } of COMPILED) {
    if (spec.method !== method.toUpperCase()) continue;
    const m = re.exec(clean);
    if (!m) continue;
    const names = [...spec.path.matchAll(/\{([a-zA-Z]+)\}/g)].map((x) => x[1] as string);
    const params: Record<string, string> = {};
    for (let i = 0; i < names.length; i++) {
      let v: string;
      try { v = decodeURIComponent(m[i + 1] as string); } catch { return undefined; } // malformed %: no route (404), never a 500
      if (v === '.' || v === '..' || v.includes('/') || v.includes('\\')) return undefined;
      params[names[i] as string] = v;
    }
    return { spec, params };
  }
  return undefined;
}

export function ruleFor(method: string, path: string): Rule | undefined {
  return matchRoute(method, path)?.spec.rule;
}
