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

// ---- 最終修正 A: 公開の段階を飛ばす運用（品質完了は operation.acceptedAt だけを書く。siteLaunchedAt は無い）----
import { diagnosisCycleOf, nextDiagnosisDueYmd, toMillisLoose } from '../../src/shared/diagnosis/due.ts';
import { currentCycle, planDiagnosisRequest } from '../../functions/src/diagnosis/plan.ts';

const TS = (iso) => ({ toMillis: () => Date.parse(iso) }); // Firestore Timestamp 相当（実データの acceptedAt はこの型）

test('A: siteLaunchedAt が無く acceptedAt（Timestamp）だけの実データでも診断の起点になる（クライアント・サーバ同じ答え）', () => {
  const op = { acceptedAt: TS('2026-01-31T16:00:00.000Z'), reviewCount: 0, diagnosis: { count: 0 } };
  const now = new Date('2026-06-02T10:00:00+09:00');
  assert.equal(diagnosisCycleOf(op, now), 1);
  assert.equal(currentCycle(op, now), 1);
  const due = diagnosisDueOf([P('a', op)], now);
  assert.deepEqual([due[0].cycle, due[0].dueYmd], [1, '2026-06-01']);
  const r = planDiagnosisRequest({
    caller: { uid: 'adm', role: 'admin', active: true }, project: { id: 'a', siteUrl: 'https://example.invalid/', operation: op },
    mode: 'off', now, requestId: '3b241101-e2bb-4255-8caf-4136c566a962', quota: null, job: null, globalCount: 0,
  });
  assert.equal(r.ok, true);
});

test('A: siteLaunchedAt が壊れていれば acceptedAt へ戻る・どちらも無ければ null（not-operation）', () => {
  assert.equal(diagnosisCycleOf({ siteLaunchedAt: 'xx', acceptedAt: '2026-01-31T16:00:00.000Z' }, new Date('2026-06-02T10:00:00+09:00')), 1);
  assert.equal(diagnosisCycleOf({ reviewCount: 0 }, new Date()), null);
  assert.equal(toMillisLoose(undefined), null);
});

test('A: 次の期日 = 診断前は第 1 回・済みなら次の回・未診断の期日超過はその回', () => {
  const op = { acceptedAt: '2026-01-31T16:00:00.000Z', diagnosis: { count: 0 } };
  assert.equal(nextDiagnosisDueYmd(op, new Date('2026-03-01T00:00:00+09:00')), '2026-06-01');
  assert.equal(nextDiagnosisDueYmd(op, new Date('2026-06-02T00:00:00+09:00')), '2026-06-01');
  assert.equal(nextDiagnosisDueYmd({ ...op, diagnosis: { count: 1, lastCycle: 1 } }, new Date('2026-06-02T00:00:00+09:00')), '2026-10-01');
  assert.equal(nextDiagnosisDueYmd(null, new Date()), null);
});
