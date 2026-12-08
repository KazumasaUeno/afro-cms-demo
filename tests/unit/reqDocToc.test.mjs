// 要件定義書の目次・全体像（2026-12-08 会議）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

const T = await import('@/features/requirements/reqDocToc');
const C = await import('@/shared/ai/reqDocCatalog');

test('ひな型が無い提案（旧版）は 全体像・ヒアリング項目 だけ', () => {
  assert.equal(T.buildTocSource('nope'), null);
  const e = T.buildTocEntries(null);
  assert.deepEqual(e.map((x) => x.label), ['全体像', 'ヒアリング項目']);
  assert.equal(e[1].tab, 'answers');
});

test('v3 は 全体像 / ヒアリング項目 / 表紙・本書の目的 / 01〜22 / 23 の順で、アンカーが重ならない', () => {
  const e = T.buildTocEntries(T.buildTocSource('0.1'));
  const chapters = C.REQ_DOC_CATALOG['0.1'].chapters;
  assert.equal(e.length, 3 + chapters.length + 1);
  assert.deepEqual(e.slice(0, 3).map((x) => x.label), ['全体像', 'ヒアリング項目', '表紙・本書の目的']);
  assert.match(e[3].label, /^01 /);
  assert.match(e[e.length - 1].label, /^23 /);
  assert.equal(new Set(e.map((x) => x.anchor)).size, e.length);
  assert.equal(e.filter((x) => x.tab === 'answers').length, 1);
});

test('全体像は 01・02 章の既存項目から作る（未記入・対象外・確認中を区別）', () => {
  const doc = { items: {
    't01-01': { status: 'proposed', text: ' 月乃コーヒー ', evidence: [], by: 'server' },
    't02-03': { status: 'na', text: '', evidence: [], by: 'human' },
    't01-05': { status: 'std_pending', text: '', evidence: [], by: 'server' },
  }, notes: {}, added: [] };
  const o = T.buildOverview(doc, '0.1');
  assert.equal(o.scope.length, 8);
  assert.equal(o.team.length, 3);
  assert.deepEqual(o.scope[0], { label: '案件名', value: '月乃コーヒー' });
  assert.equal(o.scope.find((l) => l.label === '対象外').value, '対象外');
  assert.equal(o.team[0].value, '確認中');
  assert.equal(o.team[1].value, '未記入');
  assert.equal(T.buildOverview(doc, 'nope'), null);
  assert.equal(T.buildOverview(undefined, '0.1').scope[0].value, '未記入');
});

test('全体像: open の項目は文があっても「未確定」（章の表示と同じ区分）', () => {
  const doc = { items: { 't01-01': { status: 'open', text: '仮の案件名', evidence: [], by: 'server' } }, notes: {}, added: [] };
  assert.equal(T.buildOverview(doc, '0.1').scope[0].value, '未確定');
});
