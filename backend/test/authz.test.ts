import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, judgeRoute, effectiveFlags, p0, isAdminLockRequired, ipAllowed } from '../src/platform/authz.ts';
import type { Facts } from '../src/platform/authz.ts';
import { ROUTES, ruleFor } from '../contracts/index.ts';
import type { Rule } from '../contracts/index.ts';

const NOW = Date.UTC(2026, 11, 22, 3, 0, 0);
const rule = (id: string): Rule => ROUTES.find((r) => r.id === id)!.rule;
const facts = (o: Partial<Facts> & { role?: 'admin' | 'developer' | 'client'; affiliation?: 'internal' | 'partner' | null } = {}): Facts => {
  const role = o.role ?? 'client';
  const base: Facts = {
    claims: { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: true },
    user: { sub: 'u1', email: 'u1@x.com', role, status: 'active', affiliation: o.affiliation ?? null },
    project: { id: 'p1', orgId: 'org-a', archived: false },
    activeOrg: 'org-a',
    orgMember: role === 'client' ? { orgId: 'org-a', status: 'active', orgRole: 'member' } : null,
    projectMember: role === 'client' ? { memberRole: 'client', flags: { can_view: true } } : { memberRole: 'developer', flags: {} },
    orgSettings: null,
    request: { sourceIp: '203.0.113.5', now: NOW },
  };
  const { role: _r, affiliation: _a, ...rest } = o;
  return { ...base, ...rest };
};
const allowed = (d: ReturnType<typeof judge>) => d.allow;
const reason = (d: ReturnType<typeof judge>) => (d.allow ? null : `${d.error.code}/${d.error.reason ?? ''}`);

test('P0: email_verified, status, email match, MFA for staff', () => {
  const r = rule('projects.get');
  assert.equal(reason(judge(r, facts({ claims: { sub: 'u1', email: 'u1@x.com', emailVerified: false, mfaEnrolled: true } }))), 'FORBIDDEN/EMAIL_NOT_VERIFIED');
  assert.equal(reason(judge(r, facts({ user: { sub: 'u1', email: 'u1@x.com', role: 'client', status: 'disabled' } }))), 'FORBIDDEN/USER_NOT_ACTIVE');
  assert.equal(reason(judge(r, facts({ user: null }))), 'FORBIDDEN/USER_NOT_ACTIVE');
  assert.equal(reason(judge(r, facts({ user: { sub: 'u1', email: 'other@x.com', role: 'client', status: 'active' } }))), 'FORBIDDEN/EMAIL_MISMATCH');
  assert.equal(reason(judge(r, facts({ role: 'admin', claims: { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: false } }))), 'FORBIDDEN/MFA_REQUIRED');
  assert.equal(reason(judge(r, facts({ role: 'developer', claims: { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: false } }))), 'FORBIDDEN/MFA_REQUIRED');
  // MFA enrollment endpoint is reachable while not enrolled
  assert.ok(allowed(judge(rule('mfa.status'), facts({ role: 'admin', claims: { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: false } }))));
});
test('P0: 3rd lock within 24h => ACCOUNT_LOCKED_ADMIN until admin unlock', () => {
  const h = 3600_000;
  assert.equal(isAdminLockRequired({ lockedAt: [NOW - 2 * h, NOW - h] }, NOW), false);
  assert.equal(isAdminLockRequired({ lockedAt: [NOW - 23 * h, NOW - 2 * h, NOW - h] }, NOW), true);
  assert.equal(isAdminLockRequired({ lockedAt: [NOW - 25 * h, NOW - 2 * h, NOW - h] }, NOW), false); // oldest is outside the window
  assert.equal(isAdminLockRequired({ lockedAt: [NOW - 3 * h, NOW - 2 * h, NOW - h], adminUnlockedAt: NOW - 30 * 60_000 }, NOW), false);
  const f = facts({ role: 'admin', lock: { lockedAt: [NOW - 3 * h, NOW - 2 * h, NOW - h] } });
  assert.equal(reason(judge(rule('projects.get'), f)), 'FORBIDDEN/ACCOUNT_LOCKED_ADMIN');
  assert.equal(p0({ public: true }, f), null);
});
test('unknown route is denied', () => {
  assert.equal(reason(judgeRoute(ruleFor('GET', '/unknown'), facts({ role: 'admin' }))), 'FORBIDDEN/UNKNOWN_ROUTE');
});
test('ADM / DEV / DEVi', () => {
  assert.ok(allowed(judge(rule('refine.export'), facts({ role: 'admin', projectMember: null }))));
  assert.ok(allowed(judge(rule('refine.export'), facts({ role: 'developer', affiliation: 'internal' }))));
  assert.equal(reason(judge(rule('refine.export'), facts({ role: 'developer', affiliation: 'partner' }))), 'FORBIDDEN/NOT_PERMITTED');
  assert.equal(reason(judge(rule('refine.export'), facts({ role: 'developer', affiliation: null }))), 'FORBIDDEN/NOT_PERMITTED');
  assert.ok(allowed(judge(rule('tasks.list'), facts({ role: 'developer' }))));
  assert.equal(reason(judge(rule('tasks.list'), facts({ role: 'developer', projectMember: null }))), 'FORBIDDEN/NOT_PERMITTED'); // not assigned to p
  assert.equal(reason(judge(rule('tasks.list'), facts())), 'FORBIDDEN/NOT_PERMITTED'); // clients never see internal
  assert.equal(reason(judge(rule('req.proxyApprove'), facts({ role: 'developer' }))), 'FORBIDDEN/NOT_PERMITTED');
});
test('C(p, flag): each flag individually; can_view=false disables the other 4', () => {
  const withFlags = (flags: Record<string, boolean>) => facts({ projectMember: { memberRole: 'client', flags } });
  assert.ok(allowed(judge(rule('projects.get'), withFlags({ can_view: true }))));
  assert.equal(reason(judge(rule('req.approve'), withFlags({ can_view: true }))), 'FORBIDDEN/NOT_PERMITTED');
  assert.ok(allowed(judge(rule('req.approve'), withFlags({ can_view: true, can_approve: true }))));
  assert.ok(allowed(judge(rule('messages.post'), withFlags({ can_view: true, can_chat: true }))));
  assert.ok(allowed(judge(rule('cms.pages.save'), withFlags({ can_view: true, can_edit_cms: true }))));
  assert.ok(allowed(judge(rule('forms.submissions.list'), withFlags({ can_view: true, can_view_forms: true }))));
  // can_view false => all four others disabled even if true
  const off = withFlags({ can_view: false, can_approve: true, can_chat: true, can_edit_cms: true, can_view_forms: true });
  for (const id of ['projects.get', 'req.approve', 'messages.post', 'cms.pages.save', 'forms.submissions.list']) assert.equal(reason(judge(rule(id), off)), 'FORBIDDEN/NOT_PERMITTED', id);
  assert.deepEqual(Object.values(effectiveFlags({ memberRole: 'client', flags: { can_approve: true } }, 'member')), [false, false, false, false, false]);
  // all false => project not visible (no flags)
  assert.equal(reason(judge(rule('projects.get'), withFlags({}))), 'FORBIDDEN/NOT_PERMITTED');
});
test('owner = all 5 flags on own-org projects without a project_members row', () => {
  const f = facts({ projectMember: null, orgMember: { orgId: 'org-a', status: 'active', orgRole: 'owner' } });
  for (const id of ['projects.get', 'req.approve', 'messages.post', 'cms.pages.save', 'forms.submissions.list']) assert.ok(allowed(judge(rule(id), f)), id);
  assert.ok(allowed(judge(rule('org.members.disable'), f)));
  assert.equal(reason(judge(rule('req.proxyApprove'), f)), 'FORBIDDEN/NOT_PERMITTED');
});
test('T: cross-tenant project => 404 (not 403); activeOrg not a membership => 403', () => {
  const foreign = facts({ project: { id: 'p9', orgId: 'org-b', archived: false } });
  assert.equal(reason(judge(rule('projects.get'), foreign)), 'NOT_FOUND/');
  const owner = facts({ project: { id: 'p9', orgId: 'org-b', archived: false }, orgMember: { orgId: 'org-a', status: 'active', orgRole: 'owner' } });
  assert.equal(reason(judge(rule('projects.get'), owner)), 'NOT_FOUND/'); // owner of A cannot read B
  assert.equal(reason(judge(rule('projects.get'), facts({ project: null }))), 'NOT_FOUND/');
  // names org-b but is only a member of org-a
  const spoof = facts({ activeOrg: 'org-b', project: { id: 'p9', orgId: 'org-b', archived: false } });
  assert.equal(reason(judge(rule('projects.get'), spoof)), 'FORBIDDEN/NOT_PERMITTED');
  // org member disabled
  assert.equal(reason(judge(rule('projects.get'), facts({ orgMember: { orgId: 'org-a', status: 'disabled', orgRole: 'member' } }))), 'FORBIDDEN/NOT_PERMITTED');
});
test('judge returns the server-derived org (never the request value) for credential selection', () => {
  const d = judge(rule('projects.get'), facts({ role: 'admin' }));
  assert.ok(d.allow && d.orgId === 'org-a');
});
test('OPT: MFA / IP / idle apply to clients only', () => {
  const settings = { mfaRequired: true, ipAllowlist: ['198.51.100.0/24'], idleMinutes: 30 };
  const base = { orgSettings: settings };
  assert.equal(reason(judge(rule('projects.get'), facts({ ...base, claims: { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: false } }))), 'FORBIDDEN/MFA_REQUIRED');
  assert.equal(reason(judge(rule('projects.get'), facts({ ...base }))), 'FORBIDDEN/IP_NOT_ALLOWED');
  const ipOk = { sourceIp: '198.51.100.7', now: NOW };
  assert.ok(allowed(judge(rule('projects.get'), facts({ ...base, request: ipOk }))));
  assert.equal(reason(judge(rule('projects.get'), facts({ ...base, request: { ...ipOk, lastActivityAt: NOW - 31 * 60_000 } }))), 'FORBIDDEN/IDLE_TIMEOUT');
  assert.ok(allowed(judge(rule('projects.get'), facts({ ...base, request: { ...ipOk, lastActivityAt: NOW - 29 * 60_000 } }))));
  // staff are not subject to org OPT (authz G-14 default)
  assert.ok(allowed(judge(rule('projects.get'), facts({ ...base, role: 'admin' }))));
  assert.equal(ipAllowed('10.0.0.1', ['10.0.0.1']), true);
  assert.equal(ipAllowed('10.0.1.1', ['10.0.0.0/24']), false);
});
test('archived: writes denied, reads and archive route allowed', () => {
  const arch = { project: { id: 'p1', orgId: 'org-a', archived: true } };
  assert.equal(reason(judge(rule('tasks.create'), facts({ role: 'admin', ...arch }))), 'FORBIDDEN/ARCHIVED');
  assert.ok(allowed(judge(rule('tasks.list'), facts({ role: 'admin', ...arch }))));
  assert.ok(allowed(judge(rule('projects.archive'), facts({ role: 'admin', ...arch }))));
});
test('SELF clause', () => {
  assert.ok(allowed(judge(rule('me.get'), facts())));
});
test('public route skips auth', () => {
  assert.ok(allowed(judge(rule('healthz'), { ...facts(), user: null, claims: { sub: '', email: '', emailVerified: false, mfaEnrolled: false } })));
});
