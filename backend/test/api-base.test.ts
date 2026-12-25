// API_BASE (/v1): API Gateway は /v1/... を Lambda へそのまま渡す。pipeline が 1 つだけ外してから contracts を引く。接頭辞なしは 404。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_BASE, ROUTES, stripApiBase } from '../contracts/index.ts';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';

const logs: string[] = [];
const deps = { now: () => 0, log: () => ({ warn: (m: string) => { logs.push(m); }, error: () => {}, info: () => {} }), handlers: {} } as unknown as AppDeps;
const ev = (method: string, rawPath: string): HttpEvent => ({ requestContext: { http: { method, sourceIp: '1.2.3.4' } }, rawPath, headers: {} });

test('stripApiBase: /v1 を 1 つだけ外す・配下でなければ undefined', () => {
  assert.equal(stripApiBase('/v1/me'), '/me');
  assert.equal(stripApiBase('/v1/v1/me'), '/v1/me');
  for (const p of ['/me', '/v1', '/v10/me', '/', '/xv1/me']) assert.equal(stripApiBase(p), undefined, p);
  assert.equal(API_BASE, '/v1');
});

test('pipeline: /v1/me と /v1/public/auth/password-reset:start は経路が当たる（unknown_route にならない）', async () => {
  for (const [m, p] of [['GET', '/v1/me'], ['POST', '/v1/public/auth/password-reset:start']] as const) {
    logs.length = 0;
    await handleHttp(deps, ev(m, p));
    assert.ok(!logs.includes('unknown_route'), `${p} must match a route`);
  }
});

test('pipeline: 接頭辞なし /me ・ /v2/me は 404 unknown_route', async () => {
  for (const p of ['/me', '/v2/me', '/public/auth/password-reset:start']) {
    logs.length = 0;
    const r = await handleHttp(deps, ev(p === '/me' || p === '/v2/me' ? 'GET' : 'POST', p));
    assert.equal(r.statusCode, 404, p);
    assert.ok(logs.includes('unknown_route'), p);
  }
});

test('contracts の経路はすべて / で始まり /v1 を含まない（接頭辞は API_BASE だけ）', () => {
  for (const r of ROUTES) assert.ok(r.path.startsWith('/') && !r.path.startsWith(`${API_BASE}/`), r.path);
});
