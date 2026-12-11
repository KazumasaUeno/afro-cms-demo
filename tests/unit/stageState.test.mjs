// 制作の8段階の柱の状態（2026-12-11 ユーザー指示「改善はリリースが終われば開放」）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { STAGES } = await import('@/data/projects');
const { stageStateAt } = await import('@/features/projects/projectHelpers');

const states = (current) => Object.fromEntries(STAGES.map((s, i) => [s.id, stageStateAt(i, current)]));

test('リリース前（品質管理中）: 前は完了・いまは進行中・後ろ（運用・改善を含む）はこれから', () => {
  const s = states('quality');
  assert.equal(s.build, 'done');
  assert.equal(s.quality, 'active');
  assert.equal(s.release, 'future');
  assert.equal(s.operation, 'future');
  assert.equal(s.improvement, 'future');
});

test('リリース中: 改善はまだ開かない', () => {
  const s = states('release');
  assert.equal(s.release, 'active');
  assert.equal(s.improvement, 'future');
});

test('運用中（リリース後・診断前）: 運用は進行中、改善は開始できる（ready）', () => {
  const s = states('operation');
  assert.equal(s.release, 'done');
  assert.equal(s.operation, 'active');
  assert.equal(s.improvement, 'ready');
});

test('改善中（第1回の診断後）: 運用は完了にせず進行中のまま、改善も進行中', () => {
  const s = states('improvement');
  assert.equal(s.release, 'done');
  assert.equal(s.operation, 'active');
  assert.equal(s.improvement, 'active');
});
