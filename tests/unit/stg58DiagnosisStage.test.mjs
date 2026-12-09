import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnosisStageOk } from '../../functions/src/diagnosis/request.ts';

const base = { requirements: { status: 'approved' }, design: { status: 'approved' } };
test('diagnosisStageOk: 運用・改善だけ true', () => {
  assert.equal(diagnosisStageOk({ ...base, quality: { status: 'completed' }, operation: { diagnosis: { count: 0 } } }), true);
  assert.equal(diagnosisStageOk({ ...base, quality: { status: 'completed' }, operation: { diagnosis: { count: 2 } } }), true);
});
test('diagnosisStageOk: 制作中・品質中・要約なし・未承認・archived は false', () => {
  assert.equal(diagnosisStageOk({ ...base, build: { status: 'declared' } }), false);
  assert.equal(diagnosisStageOk({ ...base, build: { status: 'approved' }, quality: { status: 'requested', done: 0, total: 3 } }), false);
  assert.equal(diagnosisStageOk({ operation: { acceptedAt: '2026-01-01T00:00:00Z' } }), false);
  assert.equal(diagnosisStageOk({ requirements: { status: 'approved' }, quality: { status: 'completed' } }), false);
  assert.equal(diagnosisStageOk({ ...base, quality: { status: 'completed' }, archived: true }), false);
});
