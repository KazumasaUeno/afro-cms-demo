// Route -> rule table (implementation-plan U2, authz-mapping.md section 1). ALL PATHS ARE PROVISIONAL (requirements P-05); ids follow the naming rule in rules.ts (RouteSpec.id).
// Contract: every deployed route MUST be here; a request whose (method, path) is not in this table is DENIED (ruleFor -> undefined => 404, no reason).
// Every function of functions/src/common/freezeTable.ts is mapped to a route/trigger/schedule/job in coverage.ts (tested).
// Source of each rule: authz-mapping.md section 1 "Lambda の判定" column (+ section 3 proposals) and the existing Firebase callable checks. Open decisions are tagged.
import type { Clause, CredentialStep, Flag, Rule, RouteSpec } from './rules.ts';

const ADM: Clause = { t: 'ADM' };
const DEV: Clause = { t: 'DEV' };
const DEVi: Clause = { t: 'DEVi' };
const OWNER: Clause = { t: 'OWNER' };
const SELF: Clause = { t: 'SELF' };
const S: Clause[] = [ADM, DEV]; // S(p)
const C = (flag: Flag): Clause => ({ t: 'C', flag });

const TENANT: CredentialStep[] = [{ use: 'tenant', does: 'items of the org derived from the project/path' }];
const GLOBAL: CredentialStep[] = [{ use: 'global', does: 'shared items (USER#/INVITE#/PROJ#/...)' }];
type Opts = Partial<Omit<Rule, 'any' | 'tenant' | 'write' | 'credentials'>> & { credentials?: CredentialStep[] };
// project-scoped (org derived from p)
const P = (any: Clause[], write: boolean, o: Opts = {}): Rule => ({ any, tenant: 'project', write, credentials: TENANT, ...o });
// org-scoped
const O = (any: Clause[], write: boolean, o: Opts = {}): Rule => ({ any, tenant: 'org', write, credentials: TENANT, ...o });
// global (no tenant; shared items USER#/INVITE#/...; global credential, only GLOBAL_ASSUMERS Lambdas)
const G = (any: Clause[], write: boolean, o: Opts = {}): Rule => ({ any, tenant: 'none', write, credentials: GLOBAL, ...o });

/** Per-route contract flags (defaults: writes need Idempotency-Key; reads do not; `list` routes are paged). */
interface X { ifMatch?: true; async?: true; idemExempt?: string; returnsVersion?: true; reserved?: RouteSpec['reserved'] }
const r = (id: string, method: RouteSpec['method'], path: string, rule: Rule, x: X = {}): RouteSpec => {
  const exempt = x.idemExempt !== undefined || method === 'GET';
  const spec: RouteSpec = {
    id, method, path, rule,
    idempotency: exempt ? 'none' : 'required',
    ifMatch: x.ifMatch ? 'required' : 'none',
    returnsVersion: x.ifMatch === true || x.returnsVersion === true,
    paged: method === 'GET' && id.endsWith('.list'),
    async: x.async === true,
  };
  if (x.idemExempt !== undefined) spec.idemExempt = x.idemExempt;
  if (x.reserved) spec.reserved = x.reserved;
  return spec;
};
const READ = [...S, C('can_view')];
const PP = '/projects/{p}';
const SIGNED = 'response carries a signed URL/token: never stored (idempotency.ts idemPutOp)';
const V = { ifMatch: true } as const;
const ASYNC = { async: true } as const;
/** `design/{sid}` must not swallow the sibling literals of the design subtree. */
const SID_RESERVED = { sid: ['answers', 'versions', 'refine'] } as const;

/** The two-credential project creation (review #6, LEAD DECISION). Used by orgs.projects.create (amend-4: diagnoses.createFollowUp no longer, Firebase parity). */
export const PROJECT_CREATE_STEPS: CredentialStep[] = [
  { use: 'global', does: 'step 1: ONE global Tx with two conditional Puts: (a) PROJ#{p} map {orgId, reqId, state:reserved} (attribute_not_exists); (b) SITEKEY#{siteHost(url)} {projectId:p, orgId, reqId} (attribute_not_exists; parity: Firebase siteKeys reserved in the same batch, firestore.rules:1288-1292). p = deriveProjectId(orgId, reqId) (deterministic: src/platform/projectId.ts). If the PROJ# map already exists with the SAME orgId+reqId => continue (the SITEKEY# of the same Tx exists; it must name the same p). A PROJ# map of any other request, or a SITEKEY# held by another project => 409 ALREADY_EXISTS (the URL is already used)', onFailure: 'nothing else written; safe to retry with the same Idempotency-Key' },
  { use: 'tenant', does: 'step 2: ONE Tx writes T#{org}#P#{p} (project META with requirements={draft,0}, project members). Conditional (attribute_not_exists META) so a re-run is a no-op', onFailure: 'map stays reserved; a retry derives the SAME p and re-runs (idempotent). Orphan reservations older than 1 h are removed by the scheduled job projectReservationSweep (coverage.ts), which releases BOTH the PROJ# map and the SITEKEY# that names that p' },
  { use: 'global', does: 'step 3: conditional update PROJ#{p} map state reserved -> active (orgId must match; already active = ok) AND the IDEM record (global-scope key, same Tx)', idemCommit: true, onFailure: 'project exists, map still reserved, no IDEM: a retry re-runs steps 1-3 (all idempotent); the sweep never deletes a map whose T# project META exists' },
];

export const ROUTES: readonly RouteSpec[] = [
  // ---- platform
  r('healthz.get', 'GET', '/healthz', { any: [], tenant: 'none', write: false, credentials: [{ use: 'none', does: 'nothing' }], public: true }),
  r('me.get', 'GET', '/me', G([SELF], false, { mfaEnrollExempt: true })),
  r('me.mfa.get', 'GET', '/me/mfa', G([SELF], false, { mfaEnrollExempt: true })),
  r('me.orgs.list', 'GET', '/me/orgs', G([SELF], false, { handlerChecks: 'company switcher list: DISPLAY ONLY (reverse-lookup feed USER#/ORG#, status=active). The header X-Active-Org is verified against T#{org}#MEMBERS, never against this list (security N2)' })),
  // ---- 1.1 users / invites / orgs
  r('users.get', 'GET', '/users/{uid}', G([ADM, DEVi, DEV, OWNER], false, { handlerChecks: 'DEVi: any staff; DEV: internal staff + clients of own projects; OWNER: own org members only (never reveal other-org membership)' })),
  r('users.list', 'GET', '/users', G([ADM], false)),
  r('users.update', 'PATCH', '/users/{uid}', G([ADM], true, {
    credentials: [
      { use: 'global', does: 'step 1: USER# update (status/role-allowed fields), conditional on the expected ver; re-run with the same target values is a no-op', onFailure: 'nothing else written; safe to retry' },
      { use: 'tenant', does: 'step 2: per affected org, bump the permission generation (permgen.ts) when a developer is stopped/reassigned', perOrg: true, idemCommit: true, onFailure: 'user already updated; a retry re-runs step 1 (no-op) and the permgen steps; the IDEM record is written in the LAST permgen Tx so a replay only happens after every org was bumped' },
    ],
    handlerChecks: 'not self, not another admin (M-5); devRole only for developer',
  }), V),
  r('users.unlock', 'POST', '/users/{uid}:unlock', G([ADM], true, { handlerChecks: 'D-36: the ONLY way to clear adminLockAt (adminUnlock in authz.ts); target must be locked; writes an audit record; not self (a locked admin cannot call anyway)' })),
  r('orgs.list', 'GET', '/orgs', G([ADM], false, { handlerChecks: 'section 9 "company and membership management"; all orgs (ORG# items)' })),
  r('orgs.create', 'POST', '/orgs', G([ADM], true, { handlerChecks: 'section 9; org id is SERVER-generated (org-...); creates ORG# item + empty T#{org} settings' })),
  r('orgs.members.list', 'GET', '/orgs/{o}/members', O([ADM, OWNER], false)),
  r('orgs.members.disable', 'POST', '/orgs/{o}/members/{uid}:disable', O([ADM, OWNER], true, { handlerChecks: 'OWNER: not self, not another owner (B-10); only org_members.status' })),
  r('orgs.members.enable', 'POST', '/orgs/{o}/members/{uid}:enable', O([ADM, OWNER], true, { handlerChecks: 'mirror of disable (same B-10 limits); only org_members.status; the user must be active; re-enabling bumps the permission generation of that org' })),
  r('invites.list', 'GET', '/invites', G([ADM], false, { handlerChecks: 'parity: firestore.rules:192 invites list = isAdmin only; pending (status invited) first; shows sentCount (Q-012: manual resend, no expiry). Owner does not list invites' })),
  r('invites.create', 'POST', '/invites', G([ADM, OWNER], true, { handlerChecks: 'ADM: client|developer. OWNER: org_id==own, role client, org_role member, own projects, flags within 5. admin/developer never via API' })),
  r('invites.resend', 'POST', '/invites/{id}:resend', G([ADM, OWNER], true, { handlerChecks: 'Q-012 [SAFE ASSUMPTION]: manual resend only, no expiry; invite must be status invited; OWNER: own org only; increments sentCount; stg mail goes only to SES-verified addresses (Q-028)' })),
  r('invites.revoke', 'POST', '/invites/{id}:revoke', G([ADM, OWNER], true, { handlerChecks: 'OWNER: invite belongs to own org' })),
  // ---- 1.2 projects / requirements / approvals
  r('projects.list', 'GET', '/projects', {
    any: [ADM, DEV, { t: 'ORGMEMBER' }], tenant: 'org', write: false,
    credentials: [
      { use: 'global', does: 'staff: ADM reads GSI2 PROJECTS feed (all orgs); DEV reads USER#/MEMBER#P# memberships', forRole: 'staff' },
      { use: 'tenant', does: 'client: T#{activeOrg}# project list (GSI1, tenant-shaped) filtered by can_view', forRole: 'client' },
    ],
    handlerChecks: 'client: X-Active-Org required; can_view narrowing per project',
  }),
  r('orgs.projects.create', 'POST', '/orgs/{o}/projects', O([ADM, DEV], true, { credentials: PROJECT_CREATE_STEPS, openDecision: 'G-12 (can DEV choose org?)', handlerChecks: 'server sets initial requirements={draft,0}; p generated by the server (never from the request)' })),
  r('projects.get', 'GET', PP, P(READ, false)),
  // amend-3 (U4): current permission generation of the caller's project channel; the browser needs it to build /{audience}/{p}/{gen}. Body {gen}; nothing else.
  r('projects.realtime.get', 'GET', `${PP}/realtime`, P(READ, false, { handlerChecks: 'returns {gen} only (strong read of PERMGEN); same READ rule as projects.get' })),
  r('projects.update', 'PATCH', PP, P(S, true, { handlerChecks: 'allow-list of fields; siteUrl/siteUrlKey immutable (G-6)' }), V),
  r('projects.archive', 'POST', `${PP}:archive`, P(S, true, { allowArchived: true })),
  r('projects.members.put', 'PUT', `${PP}/members`, P([ADM, OWNER], true, {
    credentials: [
      { use: 'tenant', does: 'step 1 (AUTHORITATIVE): ONE Tx: MEMBERS version item (If-Match-Version), project member items (Put / Delete) and the permission-generation bump. Org = the project\'s org (PROJ# map)', onFailure: 'nothing else written; safe to retry' },
      { use: 'global', does: 'step 2: USER#{uid}/MEMBER#P#{p} DISPLAY copies (put / delete) per security N2 (never used for authorization; the tenant item is) + the IDEM record in the same Tx', idemCommit: true, onFailure: 'tenant membership already changed; a retry with the same Idempotency-Key + body finds the version advanced by its own change and only repairs the copies' },
    ],
    handlerChecks: 'OWNER: own-org project, own org_members, client flags only; ADM: AFRO-side assignees (max 20)' }), V),
  r('projects.members.list', 'GET', `${PP}/members`, P([ADM, DEV, OWNER], false)),
  r('projects.requirements.get', 'GET', `${PP}/requirements`, P(READ, false)),
  r('projects.requirements.put', 'PUT', `${PP}/requirements`, P(S, true, { handlerChecks: 'only while status=draft; input validated from shared constants (G-5); status never accepted (C2)' }), V),
  r('projects.requirements.submit', 'POST', `${PP}/requirements:submit`, P(S, true)),
  r('projects.requirements.withdraw', 'POST', `${PP}/requirements:withdraw`, P(S, true)),
  r('projects.requirements.approve', 'POST', `${PP}/requirements:approve`, P([C('can_approve')], true, { handlerChecks: 'state+version match; approval record in same Tx' })),
  r('projects.requirements.proxyApprove', 'POST', `${PP}/requirements:proxyApprove`, P([ADM], true, { handlerChecks: 'note 1-200 chars, no control chars; fails if customer already approved same rev' })),
  r('projects.approvals.list', 'GET', `${PP}/approvals`, P(READ, false)),
  r('admin.approvals.list', 'GET', '/admin/approvals', G([ADM], false)),
  r('projects.aiDrafts.list', 'GET', `${PP}/ai-drafts`, P(S, false)),
  r('projects.aiDrafts.generate', 'POST', `${PP}/ai-drafts:generate`, P(S, true, { rollout: 'cutover', handlerChecks: 'body.kind in requirements|sitemap|designCopy (= requestRequirementsDraft/requestSitemapDraft/requestDesignCopy); assertCanGenerate/Edit parity (functions/src/ai/authz.ts:46-58); AI caps same values (REQ-AWS-609: 429 QUOTA_EXCEEDED); answers 202 JobRef, worker = SQS job' }), ASYNC),
  r('projects.aiDrafts.put', 'PUT', `${PP}/ai-drafts/{id}`, P(S, true, { handlerChecks: 'saveAiDraftEdits: edits only the editable fields of a finished draft; assertCanEdit parity' })),
  // ---- 1.3 schedule / sitemap / design / tasks / messages
  r('projects.tasks.list', 'GET', `${PP}/tasks`, P(S, false)),
  r('projects.tasks.create', 'POST', `${PP}/tasks`, P(S, true)),
  r('projects.tasks.update', 'PATCH', `${PP}/tasks/{t}`, P(S, true, { handlerChecks: 'status only; assignee in AFRO-side members' })),
  r('projects.messages.list', 'GET', `${PP}/messages`, P(READ, false)),
  r('projects.messages.create', 'POST', `${PP}/messages`, P([...S, C('can_chat')], true, { handlerChecks: 'seq via conditional add, 2s interval, 5000 cap, side server-derived' })),
  r('projects.schedule.get', 'GET', `${PP}/schedule`, P(READ, false, { handlerChecks: 'client: revision >= 1 only' })),
  r('projects.schedule.put', 'PUT', `${PP}/schedule`, P(S, true, { handlerChecks: 'requirements approved; schedule.status match (G-7)' }), V),
  r('projects.schedule.internal.get', 'GET', `${PP}/schedule/internal`, P(S, false)),
  r('projects.schedule.internal.put', 'PUT', `${PP}/schedule/internal`, P(S, true), V),
  r('projects.schedule.submit', 'POST', `${PP}/schedule:submit`, P(S, true)),
  r('projects.schedule.reopen', 'POST', `${PP}/schedule:reopen`, P(S, true, { handlerChecks: 'reopenAndSave (repositories.tsx:524-541): only while schedule.status=approved; body {note, edit}; approval record action=reopen; status -> draft in the same Tx (pickAllowed + conditional transition, security C2)' })),
  r('projects.schedule.withdraw', 'POST', `${PP}/schedule:withdraw`, P(S, true)),
  r('projects.schedule.approve', 'POST', `${PP}/schedule:approve`, P([C('can_approve')], true)),
  r('projects.schedule.proxyApprove', 'POST', `${PP}/schedule:proxyApprove`, P([ADM], true)),
  r('projects.sitemap.get', 'GET', `${PP}/sitemap`, P(S, false)),
  r('projects.sitemap.put', 'PUT', `${PP}/sitemap`, P(S, true, { handlerChecks: 'saveSitemapEdits: only while sitemap is editable (not requested/approved); status never accepted (C2)' }), V),
  r('projects.sitemap.versions.get', 'GET', `${PP}/sitemap/versions/{v}`, P(READ, false, { handlerChecks: 'list is S only; versions immutable' })),
  r('projects.sitemap.submit', 'POST', `${PP}/sitemap:submit`, P(S, true)),
  r('projects.sitemap.reopen', 'POST', `${PP}/sitemap:reopen`, P(S, true, { handlerChecks: 'repositories.tsx:774-780,:852: only while sitemap.status=approved; body {note}; approval record action=reopen; status -> draft (conditional transition, security C2)' })),
  r('projects.sitemap.withdraw', 'POST', `${PP}/sitemap:withdraw`, P(S, true)),
  r('projects.sitemap.approve', 'POST', `${PP}/sitemap:approve`, P([C('can_approve')], true)),
  r('projects.sitemap.proxyApprove', 'POST', `${PP}/sitemap:proxyApprove`, P([ADM], true)),
  r('projects.design.get', 'GET', `${PP}/design/{sid}`, P(READ, false, { handlerChecks: 'client: memo only while design.status in requested|approved' }), { reserved: SID_RESERVED }),
  r('projects.design.memo.put', 'PUT', `${PP}/design/{sid}/memo`, P([ADM, DEVi, C('can_view')], true, { handlerChecks: 'FEATURE_OFF (503) until the memo feature is enabled (Firebase saveDesignMemo rejects all input today: memo-readonly); client: design.status requested|approved only; partner DEV denied' }), { ...V, reserved: SID_RESERVED }),
  r('projects.design.answers.put', 'PUT', `${PP}/design/answers`, P(S, true, { handlerChecks: 'saveDesignAnswers: hearing answers (answerMeta server-derived); only while design is editable' }), V),
  r('projects.design.versions.get', 'GET', `${PP}/design/versions/{v}`, P(READ, false, { handlerChecks: 'client: dsgnVerVisible/customerVisible/hash-list parity, fail-closed. HTML/images via short-lived signed URL' })),
  r('projects.design.versions.revs.list', 'GET', `${PP}/design/versions/{v}/revs`, P([ADM, DEVi], false)),
  r('projects.design.submit', 'POST', `${PP}/design:submit`, P([ADM, DEVi], true, { handlerChecks: 'submitDesign: assertInHouseDesignEditor (admin + assigned INTERNAL developer; partner DEV denied); request customer review of the current version' })),
  r('projects.design.submitStudio', 'POST', `${PP}/design:submitStudio`, P([ADM, DEVi], true, { handlerChecks: 'submitStudioDesign: assertInHouseDesignEditor (partner DEV denied); studio AI design -> review request; 300 s today => 202 JobRef' }), ASYNC),
  r('projects.design.withdraw', 'POST', `${PP}/design:withdraw`, P([ADM, DEVi], true, { handlerChecks: 'assertInHouseDesignEditor: admin + assigned INTERNAL developer (partner developers excluded)' })),
  r('projects.design.reopen', 'POST', `${PP}/design:reopen`, P([ADM, DEVi], true, { handlerChecks: 'assertInHouseDesignEditor (same as withdraw)' })),
  r('projects.design.approve', 'POST', `${PP}/design:approve`, P([C('can_approve')], true, { handlerChecks: 'SO-INT: an internal-only (customerVisible!=true) version is never approvable by the customer' })),
  r('projects.design.proxyApprove', 'POST', `${PP}/design:proxyApprove`, P([ADM], true, { handlerChecks: 'assertProxyAdmin: admin, assignment not required (D-11)' })),
  r('projects.pins.list', 'GET', `${PP}/pins`, P(READ, false, { handlerChecks: 'amend-6 (firestore.rules:637-644): client reads only pins of the customer-visible version it may see (never ctx work); revs only ADM|DEVi; a customer learns authorUid only of own pins' })),
  r('projects.pins.create', 'POST', `${PP}/pins`, P([...S, C('can_chat')], true, { openDecision: 'B-7 (client pin flag: can_chat proposed)' })),
  // amend-6 (U5 gaps, lead DECISION 12-25). Pins edit/resolve/reopen/delete: Firebase designPin ops (functions/src/design/pins.ts runPin; pinPolicy ai/shared/designPins.ts:196-232). Rule = create's (S + can_chat); the handler applies pinPolicy (partner DEV denied, client own pin on the customer-visible requested version only). edit: If-Match-Version = pin seq (baseSeq); others: body/query baseSeq.
  r('projects.pins.update', 'PATCH', `${PP}/pins/{pin}`, P([...S, C('can_chat')], true, { handlerChecks: 'pinPolicy edit: own pin only; text 1-500; revCount < 50; old text kept in revs (internal only)' }), V),
  r('projects.pins.resolve', 'POST', `${PP}/pins/{pin}:resolve`, P([...S, C('can_chat')], true, { handlerChecks: 'body {baseSeq}; pinPolicy resolve (staff may resolve on approved / old versions)' })),
  r('projects.pins.reopen', 'POST', `${PP}/pins/{pin}:reopen`, P([...S, C('can_chat')], true, { handlerChecks: 'body {baseSeq}; pinPolicy reopen' })),
  r('projects.pins.delete', 'DELETE', `${PP}/pins/{pin}`, P([...S, C('can_chat')], true, { handlerChecks: 'query baseSeq; pinPolicy delete: admin any, internal DEV own, client own open pin; text removed with the item' })),
  r('projects.studioAi.pages.variants.get', 'GET', `${PP}/studio-ai/pages/{pageKey}/variants/{variant}`, P(S, false, { handlerChecks: 'amend-6: presigned GET (120 s, tenant key) of the current variant HTML; Firebase studioAiVariants get = admin or assigned DEV (firestore.rules:519)' })),
  r('projects.studioAi.pages.images.get', 'GET', `${PP}/studio-ai/pages/{pageKey}/images/{sha}`, P(S, false, { handlerChecks: 'amend-6: presigned GET of a work image listed in the page catalogue (firestore.rules:529)' })),
  r('present.usage.get', 'GET', '/present/usage', G([ADM], false, { handlerChecks: 'amend-6: month usage {month, runs, byDay}; Firebase presentUsage = any admin (firestore.rules:1267); query ?month=YYYYMM (default: this JST month)' })),
  r('present.runs.photos.get', 'GET', '/present/runs/{id}/photos/{slot}', G([ADM], false, { handlerChecks: 'amend-6: by == caller uid; presigned GET (120 s) of a stored photo' })),
  r('projects.design.refine.get', 'GET', `${PP}/design/refine`, P(S, false)),
  r('projects.design.refine.export', 'POST', `${PP}/design/refine:export`, P([ADM, DEVi], true, { handlerChecks: 'internal only (D-39)' }), { idemExempt: SIGNED }),
  r('projects.design.refine.import', 'POST', `${PP}/design/refine:import`, P([ADM, DEVi], true)),
  r('projects.design.refine.submit', 'POST', `${PP}/design/refine:submit`, P([ADM, DEVi], true, { handlerChecks: 'submitDesignRefine (300 s today) => 202 JobRef; D-39 internal only' }), ASYNC),
  r('projects.design.refine.withdraw', 'POST', `${PP}/design/refine:withdraw`, P([ADM, DEVi], true, { handlerChecks: 'transitionDesignRefine withdraw: assertInHouseDesignEditor' })),
  r('projects.design.refine.approve', 'POST', `${PP}/design/refine:approve`, P([C('can_approve')], true)),
  r('projects.design.refine.proxyApprove', 'POST', `${PP}/design/refine:proxyApprove`, P([ADM], true)),
  r('projects.design.refine.audit.get', 'GET', `${PP}/design/refine/audit`, P([ADM, DEVi], false)),
  r('projects.design.refine.result.get', 'GET', `${PP}/design/refine/result`, P(READ, false, { handlerChecks: 'imported result visible to customer (D-39); HTML export itself is not' })),
  // amend-7 (U5 gaps, lead DECISION 12-25). Firebase designRefine ops status / revert (functions/src/design/refine.ts runStatus / prepareRevert, 8e94c35) + the client Firestore reads of the series (firestore.rules:650-665: admin or assigned incl. contractors) as routes.
  r('projects.design.refine.status.get', 'GET', `${PP}/design/refine/status`, P(S, false, { handlerChecks: 'designRefine op status: admin or assigned dev (contractor = view only: usable=false reason=permission-denied); => {mode, usable, reason, customerVisible, revisionsLeft, rootRevision, approvedRevision, pages[{pageKey,cur,curSha,rootSha,prevSha,changed}]}' })),
  r('projects.design.refine.revert', 'POST', `${PP}/design/refine:revert`, P([ADM, DEVi], true, { handlerChecks: 'designRefine op revert: body {pageKey, toRev 0..49, expectCurSha, requestId}; same write path as import (rate, fp, history-full, expectCurSha)' })),
  r('projects.design.refine.pages.revs.list', 'GET', `${PP}/design/refine/pages/{pageKey}/revs`, P(S, false, { handlerChecks: 'designRefine/r{N}/pages/{pageKey}/revs read (ascending k): {k, htmlSha, bytes, imgRefs, origin, revertTo?, prevSha, byUid, at}; never the HTML' })),
  r('projects.design.refine.html.get', 'GET', `${PP}/design/refine/html/{sha}`, P(S, false, { handlerChecks: 'designRefine/r{N}/html/{sha} read: presigned GET 120 s (series copy first, else the root version html); tenant-scoped key; staff only (D-39)' })),
  r('projects.studioAi.get', 'GET', `${PP}/studio-ai`, P(S, false)),
  r('projects.studioAi.parts.list', 'GET', `${PP}/studio-ai/parts`, P([ADM], false)),
  r('projects.studioAi.targets.put', 'PUT', `${PP}/studio-ai/targets`, P([ADM, DEVi], true, { handlerChecks: 'saveStudioAiTargets: admin + INTERNAL developer (studioAi/handlers.ts:125-130; partner DEV denied); assertFlag (feature switch, fail-closed => 503 FEATURE_OFF) after the permission check' }), V),
  r('projects.studioAi.runs.create', 'POST', `${PP}/studio-ai/runs`, P([ADM], true, { handlerChecks: 'startStudioAiRun: admin only; assertDesignUnlocked; one active run (lease); AI quota 429 QUOTA_EXCEEDED' }), ASYNC),
  r('projects.studioAi.pages.delete', 'DELETE', `${PP}/studio-ai/pages/{id}`, P([ADM], true, { handlerChecks: 'deleteStudioAiPage (120 s today): admin only; assertDesignUnlocked' }), ASYNC),
  r('projects.studioAi.style.reset', 'POST', `${PP}/studio-ai/style:reset`, P([ADM], true, { handlerChecks: 'resetStudioAiStyle: admin only; assertDesignUnlocked' })),
  r('projects.studioAi.purge', 'POST', `${PP}/studio-ai:purge`, P([ADM], true, { handlerChecks: 'purgeStudioAiProject (300 s today): admin only' }), ASYNC),
  // ---- 1.4 build / quality / cms / publish / diagnosis
  r('projects.build.declare', 'POST', `${PP}/build:declare`, P(S, true, { handlerChecks: 'transitionBuild: body {stagingUrl}; input keys per action (server decides side/actor)' })),
  r('projects.build.updateUrl', 'POST', `${PP}/build:updateUrl`, P(S, true, { handlerChecks: 'body {stagingUrl}; max STAGE_MAX_URL_CHANGES' })),
  r('projects.build.submit', 'POST', `${PP}/build:submit`, P(S, true)),
  r('projects.build.withdraw', 'POST', `${PP}/build:withdraw`, P(S, true, { handlerChecks: 'body {note}' })),
  r('projects.build.reopen', 'POST', `${PP}/build:reopen`, P(S, true, { handlerChecks: 'body {note}' })),
  r('projects.build.approve', 'POST', `${PP}/build:approve`, P([C('can_approve')], true, { handlerChecks: 'body {revision}; approval record append-only in the same Tx' })),
  r('projects.build.proxyApprove', 'POST', `${PP}/build:proxyApprove`, P([ADM], true, { handlerChecks: 'body {revision, note}' })),
  r('projects.quality.get', 'GET', `${PP}/quality`, P(READ, false, { handlerChecks: 'client: only while quality.status in requested|completed' })),
  r('projects.quality.checks.create', 'POST', `${PP}/quality/checks`, P([...S, C('can_approve')], true, { openDecision: 'B-9 (client check mark: can_approve proposed)', handlerChecks: 'checkQuality: saves one inspection result' })),
  r('projects.quality.na.put', 'PUT', `${PP}/quality/na`, P(S, true, { handlerChecks: 'setQualityNa: mark an item not-applicable (only while quality is draft)' })),
  r('projects.quality.submit', 'POST', `${PP}/quality:submit`, P(S, true, { handlerChecks: 'transitionQuality; build must be approved' })),
  r('projects.quality.withdraw', 'POST', `${PP}/quality:withdraw`, P(S, true, { handlerChecks: 'body {note}' })),
  r('projects.quality.complete', 'POST', `${PP}/quality:complete`, P([C('can_approve')], true)),
  r('projects.quality.proxyComplete', 'POST', `${PP}/quality:proxyComplete`, P([ADM], true, { handlerChecks: 'body {note}' })),
  r('projects.cms.pages.list', 'GET', `${PP}/cms/pages`, P(READ, false)),
  r('projects.cms.pages.get', 'GET', `${PP}/cms/pages/{id}`, P(READ, false)),
  r('projects.cms.pages.put', 'PUT', `${PP}/cms/pages/{id}`, P([...S, C('can_edit_cms')], true, { openDecision: 'B-6 (can_edit_cms as 5th flag: proposed + in task)', handlerChecks: 'versioned save (ver), 50 versions' }), V),
  r('projects.cms.pages.transition', 'POST', `${PP}/cms/pages/{id}:transition`, P([...S, C('can_edit_cms')], true, { openDecision: 'B-6' })),
  r('projects.cms.events.list', 'GET', `${PP}/cms/events`, P(READ, false)),
  r('projects.uploads.create', 'POST', `${PP}/uploads`, P([...S, C('can_edit_cms')], true, { openDecision: 'B-8', handlerChecks: 'size/type/key decided by server; content-type re-verified on completion' }), { idemExempt: SIGNED }),
  r('projects.cms.assets.get', 'GET', `${PP}/cms/assets/{id}`, P(READ, false, { handlerChecks: 'short-lived signed URL' })),
  r('projects.cms.assets.finalize', 'POST', `${PP}/cms/assets/{id}:finalize`, P([...S, C('can_edit_cms')], true, { handlerChecks: 'finalizeCmsAsset (120 s today): re-verifies content-type/size of the uploaded object' }), ASYNC),
  r('projects.cms.assets.delete', 'DELETE', `${PP}/cms/assets/{id}`, P(S, true, { handlerChecks: 'deleteCmsAsset: only in the operation stage; refuses while a page uses the asset (409 CONFLICT)' })),
  r('projects.cms.dryrun.get', 'GET', `${PP}/cms/dryrun/{id}`, P(S, false)),
  r('projects.publishJobs.list', 'GET', `${PP}/publish-jobs`, P(S, false)),
  r('projects.publishJobs.retry', 'POST', `${PP}/publish-jobs/{id}:retry`, P(S, true)),
  r('projects.publishTarget.get', 'GET', `${PP}/publish-target`, P(S, false)),
  r('projects.publishTarget.put', 'PUT', `${PP}/publish-target`, P([ADM], true, { handlerChecks: 'setPublishTarget: admin only (UK-5/ST-12); operation stage + not archived; body.audience rejected; baseUrl https only; mode dryrun|aws' })),
  r('admin.publishTargets.list', 'GET', '/admin/publish-targets', G([ADM], false)),
  r('admin.cms.tick.run', 'POST', '/admin/cms/tick:run', G([ADM], true, { handlerChecks: 'runCmsTickNow (540 s today): admin only; optional body {projectId, redeliverAll}; rate-limited by system/cmsTick state' }), ASYNC),
  r('projects.diagnoses.list', 'GET', `${PP}/diagnoses`, P(S, false)),
  r('projects.diagnoses.create', 'POST', `${PP}/diagnoses`, P(S, true, { handlerChecks: 'requestDiagnosis: admin + assigned developer; body.requestId dedupe parity; worker = SQS job (diagnoseSiteTask)' }), ASYNC),
  r('projects.reports.list', 'GET', `${PP}/reports`, P(READ, false, { handlerChecks: 'customer READ of shared diagnosis reports (src/live/diagnosis.ts:83, firestore.rules:767-768 canRead(pid)); only reports created by projects.diagnoses.share; newest first' })),
  r('projects.diagnoses.share', 'POST', `${PP}/diagnoses/{id}:share`, P(S, true, { handlerChecks: 'canShareDiagnosis: admin + assigned developer' })),
  // amend-4 (lead DECISION 12-24): Firebase parity (functions/src/diagnosis/share.ts:61-82, UK-1): NO new project, no SITEKEY#; tenant credential only. body {diagnosisId?, findingIds[1..20]} (diagnosisId, if sent, must equal {id}); one Tx writes FOLLOWUP#{diagnosisId}-{sha256(sorted findingIds)[0:12]} (notExists -> created, else reused); response {followUpId, state}
  r('projects.diagnoses.createFollowUp', 'POST', `${PP}/diagnoses/{id}:createFollowUp`, P(S, true, { handlerChecks: 'createFollowUpProject (amend-4): internal follow-up DRAFT under the SAME project; archived => 409; findings must exist in the diagnosis' })),
  // ---- amend-5 (U5, lead DECISION 12-25): password reset (Firebase parity: sendPasswordResetEmail, src/live/auth.tsx resetPassword). Public (no JWT): the caller has no session.
  r('public.auth.passwordReset.start', 'POST', '/public/auth/password-reset:start', { any: [], tenant: 'none', write: true, credentials: [{ use: 'none', does: 'no caller credential; counter table (PWR#/PWRIP# keys only), Cognito AdminGetUser, SES, global read of the EMAIL# index' }], public: true, rollout: 'post-cutover', handlerChecks: 'body {email}; ALWAYS 200 {accepted:true} for a well-formed e-mail (no enumeration); 6-digit code mailed via SES only for an active, unlocked, confirmed account; code stored as sha256 (PWR#<namehash>), 15 min, 3 sends / 15 min / e-mail, 30 ops / h / IP; 800 ms floor' }, { idemExempt: 'anonymous public route: rate-limited per e-mail hash and per IP in the counter table' }),
  r('public.auth.passwordReset.confirm', 'POST', '/public/auth/password-reset:confirm', { any: [], tenant: 'none', write: true, credentials: [{ use: 'none', does: 'no caller credential; counter table (PWR#/PWRIP# keys only), Cognito AdminSetUserPassword + AdminUserGlobalSignOut' }], public: true, rollout: 'post-cutover', handlerChecks: 'body {email, code, newPassword}; one 400 VALIDATION_FAILED details.field=code for every failure (unknown user / locked / expired / wrong / used / 5 tries); weak password => 400 details.field=newPassword (only after a valid code; the code stays usable); code single-use; success signs out all devices; a lock is NOT cleared; 800 ms floor' }, { idemExempt: 'anonymous public route: the code is single-use; rate-limited per IP' }),
  // ---- 1.5 AFRO internal
  r('admin.usage.get', 'GET', '/admin/usage', G([ADM], false)),
  r('present.runs.list', 'GET', '/present/runs', G([ADM], false, { handlerChecks: 'by == caller uid; stored outside any customer org (G-16)' })),
  r('present.runs.get', 'GET', '/present/runs/{id}', G([ADM], false, { handlerChecks: 'by == caller uid' })),
  r('present.runs.create', 'POST', '/present/runs', G([ADM], true, { handlerChecks: 'startPresentRun: admin; mode/feature gate (503 FEATURE_OFF); worker 1740 s => 202 JobRef' }), ASYNC),
  r('present.runs.submitHearing', 'POST', '/present/runs/{id}:submitHearing', G([ADM], true, { handlerChecks: 'by == caller uid' })),
  r('present.runs.retryStage', 'POST', '/present/runs/{id}:retryStage', G([ADM], true, { handlerChecks: 'by == caller uid; body {stage}' })),
  r('present.runs.delete', 'DELETE', '/present/runs/{id}', G([ADM], true, { handlerChecks: 'by == caller uid; deletes stored files too (can exceed 30 s => 202 JobRef)' }), ASYNC),
  r('present.runs.avatar.put', 'PUT', '/present/runs/{id}/avatar', G([ADM], true, { handlerChecks: 'by == caller uid' })),
  r('present.runs.photo.put', 'PUT', '/present/runs/{id}/photo', G([ADM], true, { handlerChecks: 'by == caller uid' })),
  r('present.jobs.get', 'GET', '/present/jobs/{id}', G([ADM], false, { handlerChecks: 'present jobs belong to no project (G-16): job.by == caller uid, else 404' })),
  // ---- jobs (long processing: 30s+ => 202 + JobRef; poll here)
  r('projects.jobs.get', 'GET', `${PP}/jobs/{id}`, P(S, false, { handlerChecks: 'job belongs to p; status only; returns JobStatus (protocol.ts)' })),
  // ---- post-cutover (U3f; published after switchover)
  r('projects.documents.list', 'GET', `${PP}/documents`, P(READ, false, { rollout: 'post-cutover' })),
  r('projects.forms.list', 'GET', `${PP}/forms`, P([...S, C('can_view_forms')], false, { rollout: 'post-cutover' })),
  r('projects.forms.submissions.list', 'GET', `${PP}/forms/{f}/submissions`, P([C('can_view_forms')], false, { rollout: 'post-cutover', handlerChecks: 'form access record written (cms-form-access); org setting 4 may forbid export' })),
  r('projects.forms.submissions.export', 'POST', `${PP}/forms/{f}/submissions:export`, P([OWNER], true, { rollout: 'post-cutover', openDecision: 'B-12 (owner only: provisional)' }), { idemExempt: SIGNED }),
  r('public.forms.submissions.create', 'POST', '/public/forms/{token}/submissions', { any: [], tenant: 'none', write: true, credentials: [{ use: 'none', does: 'no caller credential; the intake Lambda uses its own role (only that org form table)' }], public: true, rollout: 'post-cutover', handlerChecks: 'no auth; WAF rate limit; token->org server lookup; writes only that org form table' }, { idemExempt: 'anonymous public intake: no Idempotency-Key from anonymous callers; abuse is bounded by WAF rate limit' }),
  r('projects.domains.list', 'GET', `${PP}/domains`, P(S, false, { rollout: 'post-cutover', handlerChecks: 'GSI1 key tenant-shaped, server-derived (REQ-AWS-305-b)' })),
  r('projects.domains.create', 'POST', `${PP}/domains`, P([ADM], true, { rollout: 'post-cutover', credentials: [{ use: 'global', does: 'DOMAIN# item (+ tenant-shaped GSI1 derived from the PROJ# map org)' }] })),
  r('orgs.settings.get', 'GET', '/orgs/{o}/settings', O([ADM, OWNER], false, { rollout: 'post-cutover' })),
  r('orgs.settings.put', 'PUT', '/orgs/{o}/settings', O([ADM, OWNER], true, { rollout: 'post-cutover', handlerChecks: 'option set per spec; OWNER cannot lower AFRO-mandated minimums' }), V),
];

// ---- lookup ---------------------------------------------------------------

function toRegex(path: string): RegExp {
  const src = path
    .split(/(\{[a-zA-Z]+\})/)
    .map((seg) => (/^\{[a-zA-Z]+\}$/.test(seg) ? '([^/:]+)' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${src}$`);
}
// Most specific first (fewest {params}), so literal segments win over params: GET /projects/{p}/design/refine is projects.design.refine.get, not design.get(sid=refine).
// Params named in RouteSpec.reserved additionally REJECT those literals (a sibling literal route of another method must not be swallowed: PUT design/refine/memo).
const paramCount = (p: string): number => (p.match(/\{[a-zA-Z]+\}/g) ?? []).length;
const COMPILED = ROUTES.map((spec) => ({ spec, re: toRegex(spec.path) })).sort((a, b) => paramCount(a.spec.path) - paramCount(b.spec.path));

/** HTTP API の基底パス。API Gateway は /v1/... のまま Lambda へ渡す（rawPath）。ROUTES の path はこの下の相対パス。infra の経路 = API_BASE + ROUTES の path（infra テストで照合）。 */
export const API_BASE = '/v1';

/** rawPath から API_BASE を 1 つだけ外す。API_BASE 配下でなければ undefined（=404）。 */
export function stripApiBase(rawPath: string): string | undefined {
  return rawPath.startsWith(`${API_BASE}/`) ? rawPath.slice(API_BASE.length) : undefined;
}

export interface RouteMatch {
  spec: RouteSpec;
  params: Record<string, string>;
}

/** Look up the rule for a concrete request. Returns undefined for any route not in the table => caller MUST answer 404 NOT_FOUND (no reason) and log UNKNOWN_ROUTE_LOG_EVENT. */
export function matchRoute(method: string, path: string): RouteMatch | undefined {
  const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  for (const { spec, re } of COMPILED) {
    if (spec.method !== method.toUpperCase()) continue;
    const m = re.exec(clean);
    if (!m) continue;
    const names = [...spec.path.matchAll(/\{([a-zA-Z]+)\}/g)].map((x) => x[1] as string);
    const params: Record<string, string> = {};
    let rejected = false;
    for (let i = 0; i < names.length; i++) {
      let v: string;
      try { v = decodeURIComponent(m[i + 1] as string); } catch { return undefined; } // malformed %: no route (404), never a 500
      if (v === '.' || v === '..' || v.includes('/') || v.includes('\\')) return undefined;
      if (spec.reserved?.[names[i] as string]?.includes(v)) rejected = true;
      params[names[i] as string] = v;
    }
    if (rejected) continue;
    return { spec, params };
  }
  return undefined;
}

export function ruleFor(method: string, path: string): Rule | undefined {
  return matchRoute(method, path)?.spec.rule;
}
