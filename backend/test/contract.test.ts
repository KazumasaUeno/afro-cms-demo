import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_ORG_HEADER, ERROR_REASONS, ERROR_STATUS, FORBIDDEN_REASONS, IDEMPOTENT_REPLAYED_HEADER, JOB_ACCEPTED_STATUS, JOB_STATES, PAGE_DEFAULT_LIMIT, PAGE_MAX_LIMIT,
  REASON_CODES, RETRY_AFTER_HEADER, REQUEST_ID_HEADER, VERSION_RESPONSE_HEADER, ROUTES, ruleFor, ruleNeedsActiveOrg, UNKNOWN_ROUTE_LOG_EVENT,
} from '../contracts/index.ts';
import type { JobRef, JobStatus, MessageEnvelope } from '../contracts/index.ts';
import { ApiError, errorBody, forbidden, toHttpError } from '../src/platform/errors.ts';
import { judge, judgeRoute } from '../src/platform/authz.ts';
import type { Facts } from '../src/platform/authz.ts';
import { page, parsePageParams } from '../src/platform/pagination.ts';
import { replayHeaders } from '../src/platform/idempotency.ts';

test('#3 one reason union across codes: every reason is bound to at least one code; U12 moving, freeze read-only, AI quota vs throttle, feature-off exist', () => {
  for (const r of ERROR_REASONS) assert.ok(REASON_CODES[r].length > 0, r);
  assert.deepEqual(Object.keys(REASON_CODES).sort(), [...ERROR_REASONS].sort());
  assert.equal(ERROR_STATUS[REASON_CODES.MOVING[0]!], 409);
  assert.equal(ERROR_STATUS[REASON_CODES.MIGRATION_READONLY[0]!], 503);
  assert.equal(ERROR_STATUS[REASON_CODES.QUOTA_EXCEEDED[0]!], 429);
  assert.equal(ERROR_STATUS[REASON_CODES.THROTTLED[0]!], 429);
  assert.equal(ERROR_STATUS[REASON_CODES.FEATURE_OFF[0]!], 503);
  for (const r of FORBIDDEN_REASONS) assert.deepEqual(REASON_CODES[r], ['FORBIDDEN']);
  assert.ok(!(ERROR_REASONS as readonly string[]).includes('UNKNOWN_ROUTE'), 'UNKNOWN_ROUTE is log-only');
  assert.equal(UNKNOWN_ROUTE_LOG_EVENT, 'unknown_route');
});
test('#3 reasons ride on non-403 codes; a reason on the wrong code is a programming error', () => {
  assert.equal(errorBody(new ApiError('CONFLICT', { reason: 'MOVING' }), 'r1').error.reason, 'MOVING');
  assert.equal(errorBody(new ApiError('UNAVAILABLE', { reason: 'MIGRATION_READONLY' }), 'r1').error.reason, 'MIGRATION_READONLY');
  assert.throws(() => new ApiError('NOT_FOUND', { reason: 'MOVING' }));
  assert.throws(() => new ApiError('FORBIDDEN', { reason: 'QUOTA_EXCEEDED' }));
  assert.equal(forbidden('NOT_PERMITTED').reason, 'NOT_PERMITTED');
});
test('#13 429/503 always carry Retry-After; X-Request-Id always; others no Retry-After', () => {
  const a = toHttpError(new ApiError('RATE_LIMITED', { reason: 'QUOTA_EXCEEDED' }), 'rq1');
  assert.equal(a.statusCode, 429); assert.equal(a.headers[RETRY_AFTER_HEADER], '5'); assert.equal(a.headers[REQUEST_ID_HEADER], 'rq1');
  const b = toHttpError(new ApiError('UNAVAILABLE', { reason: 'MIGRATION_READONLY', retryAfter: 120 }), 'rq2');
  assert.equal(b.statusCode, 503); assert.equal(b.headers[RETRY_AFTER_HEADER], '120');
  assert.equal(toHttpError(new ApiError('UNAVAILABLE'), 'rq3').headers[RETRY_AFTER_HEADER], '30');
  assert.equal(toHttpError(new ApiError('NOT_FOUND'), 'rq4').headers[RETRY_AFTER_HEADER], undefined);
  assert.equal(toHttpError(new Error('boom'), 'rq5').headers[REQUEST_ID_HEADER], 'rq5');
});
test('#13 idempotent replay marker header', () => {
  assert.deepEqual(replayHeaders({ replayed: true }), { [IDEMPOTENT_REPLAYED_HEADER]: 'true' });
  assert.deepEqual(replayHeaders({ replayed: false }), {});
});
test('#5 pagination: bounded limit, opaque cursor, envelope', () => {
  assert.deepEqual(parsePageParams({}), { limit: PAGE_DEFAULT_LIMIT });
  assert.deepEqual(parsePageParams({ limit: '200', cursor: 'abc_-9' }), { limit: PAGE_MAX_LIMIT, cursor: 'abc_-9' });
  for (const bad of [{ limit: '0' }, { limit: '201' }, { limit: '-1' }, { limit: '1.5' }, { limit: 'x' }, { cursor: 'a b' }, { cursor: '' }, { cursor: 'x'.repeat(1025) }]) assert.throws(() => parsePageParams(bad), (e: unknown) => e instanceof ApiError && e.code === 'VALIDATION_FAILED', JSON.stringify(bad));
  assert.deepEqual(page([1, 2]), { items: [1, 2] });
  assert.deepEqual(page([1], 'c1'), { items: [1], nextCursor: 'c1' });
  assert.ok(ROUTES.filter((r) => r.method === 'GET' && r.id.endsWith('.list')).every((r) => r.paged));
  assert.ok(ROUTES.filter((r) => r.paged).length >= 20);
});
test('#2 job contract types (compile-time shape) and constants', () => {
  assert.equal(JOB_ACCEPTED_STATUS, 202);
  const ref: JobRef = { jobId: 'j1', kind: 'projects.design.submitStudio', statusUrl: '/projects/p1/jobs/j1' };
  const st: JobStatus = { jobId: 'j1', kind: ref.kind, state: 'failed', createdAt: 't', updatedAt: 't', error: { code: 'INTERNAL', message: 'x', requestId: 'r' } };
  assert.ok(JOB_STATES.includes(st.state));
  assert.deepEqual([...JOB_STATES], ['queued', 'running', 'succeeded', 'failed', 'canceled']);
});
test('#11 message envelope shape {v, requestId, orgId, actor, kind, payload}', () => {
  const m: MessageEnvelope<'diagnosis.site', { projectId: string }> = { v: 1, requestId: 'r1', orgId: 'org-a', actor: { sub: 'u1', role: 'developer' }, kind: 'diagnosis.site', payload: { projectId: 'p1' } };
  assert.deepEqual(Object.keys(m).sort(), ['actor', 'kind', 'orgId', 'payload', 'requestId', 'v']);
});
test('#7 version header constant is distinct from request headers', () => {
  assert.equal(VERSION_RESPONSE_HEADER, 'X-Version');
});

// ---- #4 / #8 judge behaviour --------------------------------------------------
const NOW = Date.UTC(2026, 11, 22);
const base = (over: Partial<Facts> = {}): Facts => ({
  claims: { sub: 'u1', email: 'u1@x.com', emailVerified: true, mfaEnrolled: true },
  user: { sub: 'u1', email: 'u1@x.com', role: 'client', status: 'active' },
  request: { sourceIp: '1.2.3.4', now: NOW, lastActivityAt: NOW },
  ...over,
});
test('#4 client without X-Active-Org on an org-needing route => 400 VALIDATION_FAILED naming the header; staff and self routes are unaffected', () => {
  const projectsList = ROUTES.find((r) => r.id === 'projects.list')!.rule;
  const d = judge(projectsList, base({ orgSettings: null }));
  assert.ok(!d.allow && d.error.code === 'VALIDATION_FAILED' && d.error.details?.header === ACTIVE_ORG_HEADER);
  const me = judge(ROUTES.find((r) => r.id === 'me.get')!.rule, base());
  assert.ok(me.allow);
  const staff = judge(projectsList, base({ user: { sub: 'u1', email: 'u1@x.com', role: 'admin', status: 'active' }, orgSettings: null }));
  assert.ok(staff.allow);
  assert.equal(ruleNeedsActiveOrg(ruleFor('GET', '/healthz')!), false);
  assert.equal(ruleNeedsActiveOrg(ruleFor('POST', '/invites')!), true); // OWNER clause
  assert.equal(ruleNeedsActiveOrg(ruleFor('GET', '/admin/usage')!), false);
});
test('#8 unknown route => 404 NOT_FOUND with no reason (never 403 UNKNOWN_ROUTE)', () => {
  const d = judgeRoute(undefined, base());
  assert.ok(!d.allow && d.error.code === 'NOT_FOUND' && d.error.reason === undefined);
  assert.equal(toHttpError((d as { error: ApiError }).error, 'r').statusCode, 404);
});
