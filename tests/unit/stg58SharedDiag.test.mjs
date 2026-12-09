// U-0S: 診断の期限（AC-I03）。起点 = siteLaunchedAt ?? acceptedAt の JST 暦日。第 n 回 = 起点+4n か月（月末へ丸め）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonthsClamp, diagnosisDueOf } from '../../src/shared/diagnosis/due.ts';

test('addMonthsClamp: 存在しない日は月末・閏年', () => {
  assert.equal(addMonthsClamp('2025-10-31', 4), '2026-02-28');
  assert.equal(addMonthsClamp('2023-10-31', 4), '2024-02-29');
  assert.equal(addMonthsClamp('2026-01-15', 8), '2026-09-15');
  assert.equal(addMonthsClamp('2026-09-30', 4), '2027-01-30');
});

const P = (id, op) => ({ id, operation: op });

test('AC-I03: 期日（JST）に達した案件だけ出る・今の回は max{n | 期日(n) <= 今日}', () => {
  // acceptedAt 2026-01-31T16:00Z = JST 2026-02-01 → 第 1 回 2026-06-01
  const op = { acceptedAt: '2026-01-31T16:00:00.000Z', diagnosis: { count: 0, lastCycle: 0 } };
  assert.deepEqual(diagnosisDueOf([P('a', op)], new Date('2026-05-31T14:59:59Z')), []);
  const r = diagnosisDueOf([P('a', op)], new Date('2026-06-01T00:00:00+09:00'));
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].id, r[0].cycle, r[0].dueYmd, r[0].overdueDays], ['a', 1, '2026-06-01', 0]);
  const later = diagnosisDueOf([P('a', op)], new Date('2026-10-05T12:00:00+09:00'));
  assert.deepEqual([later[0].cycle, later[0].dueYmd, later[0].overdueDays], [2, '2026-10-01', 4]);
});

test('siteLaunchedAt があれば起点はそちら。その回の診断済み（lastCycle >= due）は出ない', () => {
  const op = { acceptedAt: '2026-01-01T00:00:00Z', siteLaunchedAt: '2026-03-01T00:00:00+09:00', diagnosis: { count: 1, lastCycle: 1 } };
  assert.deepEqual(diagnosisDueOf([P('a', op)], new Date('2026-07-02T00:00:00+09:00')), []);
  assert.equal(diagnosisDueOf([P('a', op)], new Date('2026-11-01T00:00:00+09:00'))[0].cycle, 2);
});

test('運用・改善の案件だけが対象（operation が無い案件は対象外）', () => {
  assert.deepEqual(diagnosisDueOf([P('x', undefined)], new Date('2030-01-01T00:00:00Z')), []);
});
