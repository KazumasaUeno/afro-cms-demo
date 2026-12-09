// U-0S: 段階の導出（AC-Q03・Q10・Q17・I02）・承認 ID・kind（AC-X01）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageOf, buildApprovalId, qualityApprovalId, operationInitOf } from '../../src/shared/stage58/stage.ts';
import { toProject, approvalKindOf, countsAsLastCheck, approvalLogFrom } from '../../src/live/model.ts';

const base = { design: { status: 'approved' } };

test('AC-Q03: 制作の完了が承認されると quality・64・品質チェックを依頼する', () => {
  const s = stageOf({ ...base, build: { status: 'approved' } });
  assert.deepEqual([s.stage, s.progress, s.next, s.pending], ['quality', 64, '品質チェックを依頼する', 0]);
});

test('制作の完了の宣言・依頼は build 60（依頼中は pending 1）', () => {
  const d = stageOf({ ...base, build: { status: 'declared' } });
  const r = stageOf({ ...base, build: { status: 'requested' } });
  assert.deepEqual([d.stage, d.progress, d.pending], ['build', 60, 0]);
  assert.deepEqual([r.stage, r.progress, r.pending], ['build', 60, 1]);
});

test('品質チェック依頼中: 64+round(30*done/total)。全項目済みは 94・pending 1', () => {
  const half = stageOf({ ...base, build: { status: 'approved' }, quality: { status: 'requested', done: 55, total: 110 } });
  assert.equal(half.stage, 'quality');
  assert.equal(half.progress, 79);
  const all = stageOf({ ...base, build: { status: 'approved' }, quality: { status: 'requested', done: 110, total: 110 } });
  assert.deepEqual([all.progress, all.pending], [94, 1]);
});

test('AC-Q10: 品質チェック完了 → operation・88（release を経由しない）', () => {
  const s = stageOf({ ...base, build: { status: 'approved' }, quality: { status: 'completed', done: 110, total: 110 }, operation: { reviewCount: 2, diagnosis: { count: 0 } } });
  assert.deepEqual([s.stage, s.progress, s.next, s.pending], ['operation', 88, 'ページ・お知らせを更新する', 2]);
});

test('AC-I02: 診断が 1 件以上（基本診断だけでも）で improvement・100', () => {
  for (const count of [1, 3]) {
    const s = stageOf({ ...base, build: { status: 'approved' }, quality: { status: 'completed', done: 1, total: 1 }, operation: { reviewCount: 0, diagnosis: { count } } });
    assert.deepEqual([s.stage, s.progress, s.next], ['improvement', 100, '改善の提案を確認する']);
  }
});

test('どの入力でも段階 release は出ない（6 は省略）', () => {
  for (const build of [undefined, { status: 'declared' }, { status: 'requested' }, { status: 'approved' }])
    for (const quality of [undefined, { status: 'draft', done: 0, total: 110 }, { status: 'requested', done: 3, total: 110 }, { status: 'completed', done: 110, total: 110 }])
      assert.notEqual(stageOf({ ...base, build, quality }).stage, 'release');
});

test('完了と同じ TX で書く operation の初期値', () => {
  assert.deepEqual(operationInitOf('2026-12-09T00:00:00.000Z'), { acceptedAt: '2026-12-09T00:00:00.000Z', reviewCount: 0, diagnosis: { count: 0 } });
});

test('承認 ID: build-r{N}-{action}・quality-r{N}-{action}', () => {
  assert.equal(buildApprovalId(2, 'approve'), 'build-r2-approve');
  assert.equal(qualityApprovalId(1, 'submit'), 'quality-r1-submit');
  assert.throws(() => buildApprovalId(0, 'approve'));
  assert.throws(() => qualityApprovalId(1, 'bogus'));
});

const pdoc = (extra = {}) => ({
  id: 'p1', clientName: 'c', siteName: 's', siteUrl: '', industry: '', accent: '', ownerUid: 'u', memberUids: [], archived: false, updatedAt: '2026-12-01T00:00:00.000Z', consult: null,
  requirements: { status: 'approved', revision: 1 }, ...extra,
});

test('toProject: 制作の完了の承認済みは quality・64（案件詳細・一覧と同じ導出）', () => {
  const p = toProject(pdoc({ sitemap: { status: 'approved' }, design: { status: 'approved' }, build: { status: 'approved' } }));
  assert.deepEqual([p.stage, p.progress, p.nextAction], ['quality', 64, '品質チェックを依頼する']);
});

test('AC-Q17: build・quality・operation を持たない既存の案件は今と同じ', () => {
  const draft = toProject(pdoc({ requirements: { status: 'draft', revision: 0 } }));
  assert.equal(draft.stage, 'hearing');
  const sched = toProject(pdoc());
  assert.equal(sched.stage, 'schedule');
  assert.ok(!('build' in sched));
});

test('AC-X01: kind build・quality は不明な記録にならず、最後の確認に数えない', () => {
  assert.equal(approvalKindOf({ kind: 'build' }), 'build');
  assert.equal(approvalKindOf({ kind: 'quality' }), 'quality');
  assert.equal(countsAsLastCheck({ side: 'client', kind: 'build' }), false);
  assert.equal(countsAsLastCheck({ side: 'client', kind: 'quality' }), false);
  const l = approvalLogFrom('p1', 'quality-r1-approve', { kind: 'quality', action: 'approve', revision: 1, side: 'client', actorName: 'x' });
  assert.match(l.target, /品質チェック（納品検収）（第1版）/);
  assert.notEqual(l.action, '不明な記録');
  const b = approvalLogFrom('p1', 'build-r1-withdraw', { kind: 'build', action: 'withdraw', revision: 1, side: 'afro', actorName: 'x', note: '理由' });
  assert.match(b.target, /制作の完了/);
  assert.equal(b.note, '理由');
});
