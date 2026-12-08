// 段階ごとの作業（2026-12-08 会議）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { STAGES } = await import('@/data/projects');

test('8 段階すべてに 3〜6 件の作業があり、重複・空文字が無い', () => {
  assert.equal(STAGES.length, 8);
  for (const s of STAGES) {
    assert.ok(s.tasks.length >= 3 && s.tasks.length <= 6, `${s.id}: ${s.tasks.length}`);
    assert.equal(new Set(s.tasks).size, s.tasks.length, `${s.id} duplicate`);
    for (const t of s.tasks) assert.ok(t.trim().length > 0, `${s.id} empty`);
  }
});

test('品質管理・納品検収に検品のメニュー、リリース・運用・改善に作業がある', () => {
  const q = STAGES.find((s) => s.id === 'quality');
  assert.ok(q.tasks.some((t) => t.includes('品質チェック')));
  assert.ok(q.tasks.some((t) => t.includes('納品検収')));
  for (const id of ['release', 'operation', 'improvement']) assert.ok(STAGES.find((s) => s.id === id).tasks.length >= 3, id);
});
