// U-B テスト先行: cmsTick / runCmsTickNow の計画（functions/src/cms/tick.ts。DATA §5.3・§6.1・§6.3）
// 契約: planTick({now, pages:[{pid,...page}], jobs:[{pid,id,...job}], projects:{pid:project}}) -> {arrivals, deliveries, recovered, overdueScheduled30m}
//       planRunNow({caller, now, system:{lastRedeliverAllAt?}, redeliverAll, projectId?}) -> {ok, redeliverAll, system:{lastRedeliverAllAt}} / 例外 {code}
//       retryDelayMin(attempts) / MAX_ATTEMPTS / nextAfterFailure(job, now)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caller, project, NOW, codeOf } from './stg58Cms/_f.mjs';
const T = await import('../../functions/src/cms/tick.ts');
const min = (m) => new Date(NOW.getTime() + m * 60_000).toISOString();

test('① 予約: scheduledAt <= now の scheduled だけが対象。100 件/回で打ち切り（残りは次回）', () => {
  const pages = [
    { pid: 'p1', pageId: 'due', status: 'scheduled', scheduledAt: min(-1) },
    { pid: 'p1', pageId: 'later', status: 'scheduled', scheduledAt: min(10) },
    { pid: 'p1', pageId: 'draft', status: 'draft', scheduledAt: min(-1) },
  ];
  const r = T.planTick({ now: NOW, pages, jobs: [], projects: { p1: project() } });
  assert.deepEqual(r.arrivals.map((a) => a.pageId), ['due']);
  const many = Array.from({ length: 150 }, (_, i) => ({ pid: 'p1', pageId: `d${i}`, status: 'scheduled', scheduledAt: min(-1 - i) }));
  assert.equal(T.planTick({ now: NOW, pages: many, jobs: [], projects: { p1: project() } }).arrivals.length, 100);
});

test('② 配信: queued かつ nextAttemptAt <= now を 50 件まで。future は拾わない', () => {
  const jobs = [{ pid: 'p1', id: 'a', state: 'queued', nextAttemptAt: min(-1) }, { pid: 'p1', id: 'b', state: 'queued', nextAttemptAt: min(5) }, { pid: 'p1', id: 'c', state: 'delivered', nextAttemptAt: min(-9) }];
  assert.deepEqual(T.planTick({ now: NOW, pages: [], jobs, projects: {} }).deliveries.map((j) => j.id), ['a']);
  const many = Array.from({ length: 80 }, (_, i) => ({ pid: 'p1', id: `j${i}`, state: 'queued', nextAttemptAt: min(-1) }));
  assert.equal(T.planTick({ now: NOW, pages: [], jobs: many, projects: {} }).deliveries.length, 50);
});

test('③ lease 回復: running かつ leaseUntil < now は queued へ戻す（attempts は戻さない）', () => {
  const jobs = [{ pid: 'p1', id: 'x', state: 'running', leaseUntil: min(-1), attempts: 2 }, { pid: 'p1', id: 'y', state: 'running', leaseUntil: min(3), attempts: 2 }];
  const r = T.planTick({ now: NOW, pages: [], jobs, projects: {} });
  assert.deepEqual(r.recovered.map((j) => j.id), ['x']); assert.equal(r.recovered[0].attempts, 2);
});

test('再試行は最大 8 回: バックオフ 1・2・4・8・15・15・15・15 分。8 回目の失敗で failed（無限再試行しない）', () => {
  assert.equal(T.MAX_ATTEMPTS, 8);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(T.retryDelayMin), [1, 2, 4, 8, 15, 15, 15, 15]);
  const mid = T.nextAfterFailure({ attempts: 3, state: 'running' }, NOW, { code: 'timeout' });
  assert.equal(mid.state, 'queued'); assert.equal(mid.attempts, 4); assert.equal(mid.nextAttemptAt, min(8)); assert.equal(mid.lastError.code, 'timeout');
  const last = T.nextAfterFailure({ attempts: 7, state: 'running' }, NOW, { code: 'timeout' });
  assert.equal(last.state, 'failed'); assert.equal(last.attempts, 8);
});

test('観測: 30 分以上遅れた予約の件数 overdueScheduled30m を出す（> 0 で WARN の材料）', () => {
  const pages = [{ pid: 'p1', pageId: 'a', status: 'scheduled', scheduledAt: min(-31) }, { pid: 'p1', pageId: 'b', status: 'scheduled', scheduledAt: min(-5) }];
  assert.equal(T.planTick({ now: NOW, pages, jobs: [], projects: { p1: project() } }).overdueScheduled30m, 1);
});

test('ST-18: runCmsTickNow は admin だけ。開発者・お客様は permission-denied', () => {
  for (const r of ['developer', 'client']) assert.equal(codeOf(() => T.planRunNow({ caller: caller(r), now: NOW, system: {}, redeliverAll: false })), 'permission-denied', r);
  assert.equal(T.planRunNow({ caller: caller('admin'), now: NOW, system: {}, redeliverAll: false }).ok, true);
});

test('ST-18: 全件再配信は 1 時間に 1 回まで（59 分後は resource-exhausted、60 分後は通る）', () => {
  const a = caller('admin');
  const first = T.planRunNow({ caller: a, now: NOW, system: {}, redeliverAll: true });
  assert.equal(first.system.lastRedeliverAllAt, NOW.toISOString());
  assert.equal(codeOf(() => T.planRunNow({ caller: a, now: new Date(NOW.getTime() + 59 * 60_000), system: first.system, redeliverAll: true })), 'resource-exhausted');
  assert.equal(T.planRunNow({ caller: a, now: new Date(NOW.getTime() + 60 * 60_000), system: first.system, redeliverAll: true }).ok, true);
  // redeliverAll でない通常実行は制限しない
  assert.equal(T.planRunNow({ caller: a, now: NOW, system: first.system, redeliverAll: false }).ok, true);
});
