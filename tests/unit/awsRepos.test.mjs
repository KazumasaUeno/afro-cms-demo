// AWS repository の写し（API JSON -> 画面の型）・合図の配線・保存の競合（再読み込みしてから 1 回だけ再送）。fake の API クライアントを使い、通信しない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapProject, mapApprovals, mapReq, mapUserAccount, mapInvite, putAnswers } from '../../src/aws/data/repos.ts';
import { wrapDates, toSnap } from '../../src/aws/data/snap.ts';
import { createBus, matches, projectTag, userTag } from '../../src/aws/data/bus.ts';
import { createHub } from '../../src/aws/data/hub.ts';
import { AwsApiError } from '../../src/aws/api/errors.ts';

test('mapProject: API の案件 -> ProjectDoc（日時・要件の状態・launchDate）', () => {
  const p = mapProject({ id: 'p1', clientName: 'A', siteName: 'S', siteUrl: 'https://a.example', industry: 'x', accent: '#fff', launchDate: '2026-12-31',
    requirements: { status: 'analyzed', revision: 2, analyzedAt: '2026-12-01T00:00:00.000Z' }, updatedAt: '2026-12-02T00:00:00.000Z', archived: false });
  assert.equal(p.id, 'p1');
  assert.equal(p.requirements.status, 'analyzed');
  assert.equal(p.requirements.revision, 2);
  assert.equal(p.requirements.analyzedAt, '2026-12-01T00:00:00.000Z');
  assert.equal(p.updatedAt, '2026-12-02T00:00:00.000Z');
  assert.ok(p.launchDate?.startsWith('2026-12-3')); // 端末の暦日（UTC ずれは localDate と同じ扱い）
  assert.deepEqual(p.memberUids, []);
});

test('mapProject: 要約の無い・壊れた案件も落ちない', () => {
  const p = mapProject({ projectId: 'p2' });
  assert.equal(p.id, 'p2');
  assert.equal(p.requirements.status, 'draft');
});

test('mapReq / wrapDates', () => {
  const r = mapReq({ answers: { 'q-a': 'x' }, ver: 3 });
  assert.equal(r.answers['q-a'], 'x');
  assert.equal(wrapDates('2026-12-01T00:00:00Z').toDate().toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(wrapDates('hello'), 'hello');
  assert.equal(toSnap('i', { a: 1 }).id, 'i');
});

test('mapApprovals: 新しい順・kind の無い記録は要件定義書', () => {
  const logs = mapApprovals('p1', [
    { id: 'requirements-r1-submit', action: 'submit', revision: 1, side: 'afro', at: '2026-12-01T00:00:00Z' },
    { id: 'requirements-r1-approve', action: 'approve', revision: 1, side: 'client', at: '2026-12-02T00:00:00Z' },
  ]);
  assert.equal(logs.length, 2);
  assert.equal(logs[0].id, 'requirements-r1-approve');
});

test('mapUserAccount / mapInvite', () => {
  const u = mapUserAccount({ sub: 'u1', email: 'a@x.jp', name: 'N', role: 'developer', status: 'disabled', affiliation: 'partner', partnerCompany: 'P', devRole: 'FE', createdAt: '2026-12-01T00:00:00Z', adminLockAt: 1 });
  assert.equal(u.dev.id, 'u1');
  assert.equal(u.dev.status, 'disabled');
  assert.equal(u.dev.partnerCompany, 'P');
  assert.equal(u.locked, true);
  const i = mapInvite({ id: 'abc', email: 'b@x.jp', name: 'B', role: 'client', status: 'invited', createdAt: '2026-12-01T00:00:00Z' });
  assert.equal(i.client.id, 'invite:b@x.jp');
  assert.equal(i.hash, 'abc');
  assert.equal(i.client.status, 'invited');
});

test('bus: タグの一致と * ', () => {
  const bus = createBus();
  const got = [];
  bus.on((t) => got.push(t));
  bus.emit(projectTag('p', 'tasks'));
  assert.deepEqual(got, ['p:tasks']);
  assert.ok(matches(['p:tasks'], '*'));
  assert.ok(matches(['p:tasks'], 'p:tasks'));
  assert.ok(!matches(['p:tasks'], 'p:messages'));
  assert.equal(userTag('projects'), 'user:projects');
});

test('hub: 合図 -> タグ、再購読 -> * を 1 回にまとめる、状態 -> 帯、参照が 0 になったら解除', () => {
  const emitted = []; const notices = []; const offs = []; let sub;
  const hub = createHub({
    rt: { subscribeProject: (sp) => { sub = sp; return () => offs.push('off'); }, subscribeUser: () => () => undefined },
    getGeneration: async () => 1, bus: { emit: (t) => emitted.push(t) }, notice: (n) => notices.push(n), schedule: (fn) => fn(),
  });
  const r1 = hub.acquireProject('p1', true); const r2 = hub.acquireProject('p1', true);
  assert.deepEqual(sub.audiences, ['internal', 'customer']);
  sub.onSignal({ kind: 'tasks', projectId: 'p1' }); sub.onResync(); sub.onState('closed'); sub.onState('live');
  assert.deepEqual(emitted, ['p1:tasks', '*']);
  assert.deepEqual(notices, ['signal-lost', null]);
  r1(); assert.equal(offs.length, 0); r2(); assert.equal(offs.length, 1);
  hub.acquireProject('p2', false); assert.deepEqual(sub.audiences, ['customer']);
});

function fakeApi({ conflictFirst }) {
  const calls = []; let ver = 1; let server = { a: '1' }; let conflicted = !conflictFirst;
  return {
    calls,
    versionOf: () => ver, forgetVersion: () => { ver = undefined; },
    get: async () => { calls.push('GET'); ver = 5; return { body: { answers: { ...server }, ver: 5 } }; },
    send: async (m, path, o) => {
      calls.push(m);
      if (!conflicted) { conflicted = true; server = { a: '1', other: 'z' }; throw new AwsApiError('aborted', 'version-conflict', 409, 'VERSION_CONFLICT'); }
      server = o.body.answers; return { body: {} };
    },
    get server() { return server; },
  };
}
test('putAnswers: 409 は読み直して統合し直し、1 回だけ再送（相手の変更を失わない）', async () => {
  const api = fakeApi({ conflictFirst: true });
  await putAnswers(api, 'pc', (cur) => ({ ...cur, b: '2' }));
  assert.deepEqual(api.server, { a: '1', other: 'z', b: '2' });
  assert.deepEqual(api.calls, ['GET', 'PUT', 'GET', 'PUT']);
});
test('putAnswers: 2 回目の 409 は画面へ出す', async () => {
  const api = { versionOf: () => 1, forgetVersion() {}, get: async () => ({ body: { answers: {} } }), send: async () => { throw new AwsApiError('aborted', 'version-conflict', 409, 'VERSION_CONFLICT'); } };
  await assert.rejects(() => putAnswers(api, 'pd', (c) => c), (e) => e.code === 'aborted');
});
