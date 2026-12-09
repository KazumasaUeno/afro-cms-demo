// 案件の段階をサーバーで導く（QA BLOCKER 2026-12-09）: 実データの案件文書に stage / currentStage は無い。要約から stageOf で導き、stageOk へ渡す。
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectStageOf, stageOk } from '../../functions/src/cms/common.ts';
import { stageOf } from '../../functions/src/shared/stage58/stage.ts';

const A = { status: 'approved' };
const base = { requirements: A, design: A };

test('projectStageOf: stage フィールドが無くても要約から operation / improvement を導く', () => {
  assert.equal(projectStageOf({ ...base, build: A, quality: { status: 'completed', done: 3, total: 3 }, operation: { reviewCount: 0 } }), 'operation');
  assert.equal(projectStageOf({ ...base, build: A, quality: { status: 'completed', done: 3, total: 3 }, operation: { reviewCount: 0, diagnosis: { count: 1 } } }), 'improvement');
});
test('projectStageOf: 制作・品質の途中・承認前は運用ではない（クライアントの model.ts と同じ導出）', () => {
  assert.equal(projectStageOf({ ...base, build: { status: 'requested' } }), 'build');
  assert.equal(projectStageOf({ ...base, build: A, quality: { status: 'requested', done: 1, total: 3 } }), 'quality');
  assert.equal(projectStageOf({ requirements: A, design: { status: 'draft' }, build: A, quality: { status: 'completed' } }), '');
  assert.equal(projectStageOf({ requirements: { status: 'analyzed' }, design: A, operation: {} }), '');
  assert.equal(projectStageOf({}), '');
});
test('projectStageOf は共有の stageOf と同じ結果（二重定義しない）', () => {
  const p = { ...base, build: A, quality: { status: 'completed' }, operation: { diagnosis: { count: 2 } } };
  assert.equal(projectStageOf(p), stageOf({ design: p.design, build: p.build, quality: p.quality, operation: p.operation }).stage);
});
test('stored の stage / currentStage は信用しない（実データに無く、あっても導出が正）', () => {
  assert.equal(projectStageOf({ stage: 'operation', currentStage: 'operation' }), '');
  assert.equal(stageOk({ stage: projectStageOf({ stage: 'operation' }), archived: false }), false);
  assert.equal(stageOk({ stage: projectStageOf({ ...base, build: A, quality: { status: 'completed' } }), archived: false }), true);
  assert.equal(stageOk({ stage: 'operation', archived: true }), false);
});
