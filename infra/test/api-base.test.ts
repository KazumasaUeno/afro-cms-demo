// infra の HTTP API 経路 = API_BASE + backend contracts の path（/v1 の外し忘れで全経路 404 になった事故の再発防止）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_BASE, ROUTES } from '../../backend/contracts/index.ts';
import { CMS_ROUTES, PUBLIC_ROUTES, ADMIN_ROUTE_PREFIX, API_BASE as INFRA_API_BASE, USERS_ACTION_ROUTE } from '../lib/names.ts';

const norm = (p: string): string => p.replace(/\{[a-zA-Z]+\+?\}/g, '{}');
const contract = new Set(ROUTES.map((r) => norm(r.path)));

test('infra の具体経路は API_BASE + contracts の path と 1 対 1 で一致する', () => {
  const explicit = [...CMS_ROUTES, ...PUBLIC_ROUTES].filter((p) => !p.endsWith('{proxy+}'));
  assert.ok(explicit.length > 0);
  for (const p of explicit) {
    assert.ok(p.startsWith(`${API_BASE}/`), `${p} must start with ${API_BASE}`);
    assert.ok(contract.has(norm(p.slice(API_BASE.length))), `${p} has no contract route`);
  }
});

test('infra の {proxy+} 経路は API_BASE 配下で、配下に contracts の path が 1 件以上ある', () => {
  const proxies = [...CMS_ROUTES].filter((p) => p.endsWith('{proxy+}'));
  assert.ok(proxies.length > 0);
  for (const p of proxies) {
    assert.ok(p.startsWith(`${API_BASE}/`), p);
    const pre = norm(p.slice(API_BASE.length, -'{proxy+}'.length));
    assert.ok([...contract].some((c) => c.startsWith(pre)), `${p}: no contract path under ${pre}`);
  }
  assert.ok(ADMIN_ROUTE_PREFIX.startsWith(`${API_BASE}/`));
});

test('infra の API_BASE は backend contracts の API_BASE と同じ・users の 1 経路は API_BASE から組み立てる', () => {
  assert.equal(INFRA_API_BASE, API_BASE);
  assert.equal(USERS_ACTION_ROUTE, `${API_BASE}/users/{seg}`);
});
