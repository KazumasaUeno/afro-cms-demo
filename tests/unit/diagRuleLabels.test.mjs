// 基本診断の項目名（src/shared/diagnosis/ruleLabels.ts）。2026-12-21 ユーザー「診断の結果がよくわからない」
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../functions/src/ai/diagnosisCatalog.ts';
import { DIAG_RULE_LABELS, diagRuleLabelOf } from '../../src/shared/diagnosis/ruleLabels.ts';

test('LBL-1: 項目表のルール 21 項目すべてに名前と説明があり、余分な名前が無い', () => {
  const ruleIds = C.DIAG_ITEMS.filter((i) => i.kind === 'rule').map((i) => i.id).sort();
  assert.equal(ruleIds.length, 21);
  assert.deepEqual(Object.keys(DIAG_RULE_LABELS).sort(), ruleIds);
  for (const id of ruleIds) {
    const l = diagRuleLabelOf(id);
    assert.ok(l && l.label.length > 0 && l.hint.length > 0, id);
  }
});

test('LBL-2: 項目表のルール項目の label は共有の名前と同じ（二重に持たない）', () => {
  for (const i of C.DIAG_ITEMS.filter((x) => x.kind === 'rule')) assert.equal(i.label, DIAG_RULE_LABELS[i.id].label, i.id);
});

test('LBL-3: 知らない id・prototype の名前は null', () => {
  assert.equal(diagRuleLabelOf('R-X9'), null);
  assert.equal(diagRuleLabelOf('toString'), null);
  assert.equal(diagRuleLabelOf('__proto__'), null);
});
