import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, judgeRoute, effectiveFlags, p0, isAdminLockRequired, ipAllowed, recordLock, adminUnlock, validateIpAllowlist, sourceIpOf, STAFF_EXEMPT_FROM_ORG_OPT } from '../src/platform/authz.ts';
import type { Facts, LockState } from '../src/platform/authz.ts';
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
  assert.ok(allowed(judge(rule('me.mfa.get'), facts({ role: 'admin', claims: { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: false } }))));
});
test('P0: 3rd lock in 24h sets adminLockAt; it does NOT expire; only admin unlock clears it (D-36)', () => {
  const h = 3600_000;
  let l: LockState = { failCount: 0, lockEvents: [], ver: 0 };
  l = recordLock(l, NOW - 23 * h); assert.equal(l.adminLockAt, undefined);
  l = recordLock(l, NOW - 2 * h); assert.equal(l.adminLockAt, undefined);
  l = recordLock(l, NOW - h); assert.equal(l.adminLockAt, NOW - h); assert.equal(l.lockEvents.length, 3);
  const f = (now: number) => ({ ...facts({ role: 'admin', lock: l }), request: { sourceIp: '203.0.113.5', now } });
  assert.equal(reason(judge(rule('projects.get'), f(NOW))), 'FORBIDDEN/ACCOUNT_LOCKED_ADMIN');
  assert.equal(reason(judge(rule('projects.get'), f(NOW + 25 * h))), 'FORBIDDEN/ACCOUNT_LOCKED_ADMIN'); // 25h later: still locked
  assert.equal(reason(judge(rule('projects.get'), f(NOW + 30 * 24 * h))), 'FORBIDDEN/ACCOUNT_LOCKED_ADMIN');
  assert.equal(p0({ public: true }, f(NOW)), null);
  const cleared = adminUnlock(l);
  assert.equal(cleared.adminLockAt, undefined); assert.equal(isAdminLockRequired(cleared), false); assert.ok(cleared.ver > l.ver);
  // only 2 locks in 24h (third is old) => no admin lock
  let m: LockState = { failCount: 0, lockEvents: [], ver: 0 };
  m = recordLock(recordLock(recordLock(m, NOW - 40 * h), NOW - 2 * h), NOW - h);
  assert.equal(m.adminLockAt, undefined);
});
test('P0: MFA is mandatory for AFRO staff (admin and developer), clients are governed by org OPT', () => {
  const noMfa = { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: false };
  for (const role of ['admin', 'developer'] as const) assert.equal(reason(judge(rule('projects.tasks.list'), facts({ role, claims: noMfa, orgSettings: null }))), 'FORBIDDEN/MFA_REQUIRED');
  assert.ok(allowed(judge(rule('projects.get'), facts({ claims: noMfa, orgSettings: null }))));
  assert.equal(STAFF_EXEMPT_FROM_ORG_OPT, true);
});
test('unknown route => 404 without a reason, logged as unknown_route', () => {
  const logs: string[] = [];
  const d = judgeRoute(ruleFor('GET', '/unknown'), facts({ role: 'admin' }), { warn: (m) => logs.push(m) });
  assert.equal(reason(d), 'NOT_FOUND/');
  assert.deepEqual(logs, ['unknown_route']);
});
test('#1 path org: other org {o} + own activeOrg => 404; staff use the path org; decision.orgId is the only org to use', () => {
  const owner = { orgMember: { orgId: 'org-a', status: 'active' as const, orgRole: 'owner' as const }, project: null };
  assert.equal(reason(judge(rule('orgs.members.disable'), facts({ ...owner, pathOrg: 'org-b' }))), 'NOT_FOUND/');
  const ok = judge(rule('orgs.members.disable'), facts({ ...owner, pathOrg: 'org-a' }));
  assert.ok(ok.allow && ok.orgId === 'org-a');
  const adm = judge(rule('orgs.members.disable'), facts({ role: 'admin', pathOrg: 'org-b', project: null, activeOrg: 'org-a' }));
  assert.ok(adm.allow && adm.orgId === 'org-b');
  assert.equal(reason(judge(rule('projects.get'), facts({ role: 'admin', pathOrg: 'org-b' }))), 'NOT_FOUND/');
});
test('#7 owner on global routes acts in the verified activeOrg and OPT applies', () => {
  const owner = { orgMember: { orgId: 'org-a', status: 'active' as const, orgRole: 'owner' as const }, project: null, orgSettings: { mfaRequired: false, ipAllowlist: ['198.51.100.0/24'], idleMinutes: null } };
  assert.equal(reason(judge(rule('invites.create'), facts(owner))), 'FORBIDDEN/IP_NOT_ALLOWED');
  const d = judge(rule('invites.create'), { ...facts(owner), request: { sourceIp: '198.51.100.9', now: NOW } });
  assert.ok(d.allow && d.orgId === 'org-a');
  assert.equal(reason(judge(rule('invites.create'), facts({ project: null }))), 'FORBIDDEN/NOT_PERMITTED'); // plain member
});
test('#8 projects.list: any active org member passes (no per-project flag), disabled member does not', () => {
  assert.ok(allowed(judge(rule('projects.list'), facts({ project: null }))));
  assert.equal(reason(judge(rule('projects.list'), facts({ project: null, orgMember: { orgId: 'org-a', status: 'disabled', orgRole: 'member' } }))), 'FORBIDDEN/NOT_PERMITTED');
});
test('#6 OPT fails closed: settings not loaded => INTERNAL; idle rule without server activity time => INTERNAL', () => {
  assert.equal(reason(judge(rule('projects.get'), facts({ orgSettings: undefined }))), 'INTERNAL/');
  const s = { mfaRequired: false, ipAllowlist: [], idleMinutes: 30 };
  assert.equal(reason(judge(rule('projects.get'), facts({ orgSettings: s }))), 'INTERNAL/');
});
test('#13 unassigned developer => 404 (not 403); archived check comes after permission', () => {
  assert.equal(reason(judge(rule('projects.tasks.list'), facts({ role: 'developer', projectMember: null }))), 'NOT_FOUND/');
  assert.equal(reason(judge(rule('projects.design.refine.export'), facts({ role: 'developer', affiliation: 'partner', projectMember: null }))), 'NOT_FOUND/');
  assert.equal(reason(judge(rule('projects.tasks.create'), { ...facts(), project: { id: 'p1', orgId: 'org-a', archived: true } })), 'FORBIDDEN/NOT_PERMITTED'); // client cannot learn "archived"
});
test('IPv6/CIDR: fail closed; validator rejects IPv6 CIDR and non-canonical forms; sourceIp only from requestContext.http', () => {
  assert.equal(ipAllowed('2001:db8::1', ['2001:db8::/32']), false);
  assert.equal(ipAllowed('2001:db8::1', ['2001:db8::1']), true);
  assert.deepEqual(validateIpAllowlist(['10.0.0.1', '10.0.0.0/8', '2001:db8::1']), []);
  assert.deepEqual(validateIpAllowlist(['2001:db8::/32', '2001:DB8::1', '010.0.0.1', '10.0.0.0/33', '1.2.3']).length, 5);
  assert.equal(ipAllowed('10.0.0.1', ['010.0.0.1']), false);
  assert.equal(sourceIpOf({ requestContext: { http: { sourceIp: '1.2.3.4' } } }), '1.2.3.4');
  assert.equal(sourceIpOf({}), '');
});
test('ADM / DEV / DEVi', () => {
  assert.ok(allowed(judge(rule('projects.design.refine.export'), facts({ role: 'admin', projectMember: null }))));
  assert.ok(allowed(judge(rule('projects.design.refine.export'), facts({ role: 'developer', affiliation: 'internal' }))));
  assert.equal(reason(judge(rule('projects.design.refine.export'), facts({ role: 'developer', affiliation: 'partner' }))), 'FORBIDDEN/NOT_PERMITTED'); // assigned partner dev: 403
  assert.equal(reason(judge(rule('projects.design.refine.export'), facts({ role: 'developer', affiliation: null }))), 'FORBIDDEN/NOT_PERMITTED');
  assert.ok(allowed(judge(rule('projects.tasks.list'), facts({ role: 'developer' }))));
  assert.equal(reason(judge(rule('projects.tasks.list'), facts({ role: 'developer', projectMember: null }))), 'NOT_FOUND/'); // not assigned to p
  assert.equal(reason(judge(rule('projects.tasks.list'), facts())), 'FORBIDDEN/NOT_PERMITTED'); // clients never see internal
  assert.equal(reason(judge(rule('projects.requirements.proxyApprove'), facts({ role: 'developer' }))), 'FORBIDDEN/NOT_PERMITTED');
});
test('C(p, flag): each flag individually; can_view=false disables the other 4', () => {
  const withFlags = (flags: Record<string, boolean>) => facts({ projectMember: { memberRole: 'client', flags } });
  assert.ok(allowed(judge(rule('projects.get'), withFlags({ can_view: true }))));
  assert.equal(reason(judge(rule('projects.requirements.approve'), withFlags({ can_view: true }))), 'FORBIDDEN/NOT_PERMITTED');
  assert.ok(allowed(judge(rule('projects.requirements.approve'), withFlags({ can_view: true, can_approve: true }))));
  assert.ok(allowed(judge(rule('projects.messages.create'), withFlags({ can_view: true, can_chat: true }))));
  assert.ok(allowed(judge(rule('projects.cms.pages.put'), withFlags({ can_view: true, can_edit_cms: true }))));
  assert.ok(allowed(judge(rule('projects.forms.submissions.list'), withFlags({ can_view: true, can_view_forms: true }))));
  // can_view false => all four others disabled even if true
  const off = withFlags({ can_view: false, can_approve: true, can_chat: true, can_edit_cms: true, can_view_forms: true });
  for (const id of ['projects.get', 'projects.requirements.approve', 'projects.messages.create', 'projects.cms.pages.put', 'projects.forms.submissions.list']) assert.equal(reason(judge(rule(id), off)), 'FORBIDDEN/NOT_PERMITTED', id);
  assert.deepEqual(Object.values(effectiveFlags({ memberRole: 'client', flags: { can_approve: true } }, 'member')), [false, false, false, false, false]);
  // all false => project not visible (no flags)
  assert.equal(reason(judge(rule('projects.get'), withFlags({}))), 'FORBIDDEN/NOT_PERMITTED');
});
test('owner = all 5 flags on own-org projects without a project_members row', () => {
  const f = facts({ projectMember: null, orgMember: { orgId: 'org-a', status: 'active', orgRole: 'owner' } });
  for (const id of ['projects.get', 'projects.requirements.approve', 'projects.messages.create', 'projects.cms.pages.put', 'projects.forms.submissions.list']) assert.ok(allowed(judge(rule(id), f)), id);
  assert.ok(allowed(judge(rule('orgs.members.disable'), f)));
  assert.equal(reason(judge(rule('projects.requirements.proxyApprove'), f)), 'FORBIDDEN/NOT_PERMITTED');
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
  assert.equal(reason(judge(rule('projects.get'), facts({ ...base, request: { sourceIp: '203.0.113.5', now: NOW, lastActivityAt: NOW } }))), 'FORBIDDEN/IP_NOT_ALLOWED');
  const ipOk = { sourceIp: '198.51.100.7', now: NOW, lastActivityAt: NOW - 60_000 };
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
  assert.equal(reason(judge(rule('projects.tasks.create'), facts({ role: 'admin', ...arch }))), 'FORBIDDEN/ARCHIVED');
  assert.ok(allowed(judge(rule('projects.tasks.list'), facts({ role: 'admin', ...arch }))));
  assert.ok(allowed(judge(rule('projects.archive'), facts({ role: 'admin', ...arch }))));
});
test('SELF clause', () => {
  assert.ok(allowed(judge(rule('me.get'), facts())));
});
test('public route skips auth', () => {
  assert.ok(allowed(judge(rule('healthz.get'), { ...facts(), user: null, claims: { sub: '', email: '', emailVerified: false, mfaEnrolled: false } })));
});
