// 品質チェック v1（161 項目）の登録簿・checksDigest・生成器の検査（QUALITY_CHECKLIST_V1 §1・§2.4・§4.2。C3・C4・C9）。npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CHECKLISTS, CHECKLIST_V1_HASH, CHECKLIST_V1_IDS, checklistHashOf, checksDigest, checksHash, sha256Hex } from '../../src/shared/quality/registry.ts';
import { CHECKLIST_V1, checklistItemsOf } from '../../src/shared/quality/checklistV1.ts';
import { checkChecklist, itemsFromRows, validateItems } from '../../scripts/gen-quality-checklist.mjs';

test('v1: 161 件・ID の一意性と形式・23 章・区分と時期の値', () => {
  assert.equal(CHECKLIST_V1.length, 161);
  const ids = CHECKLIST_V1.map((i) => i.id);
  assert.equal(new Set(ids).size, 161);
  for (const i of CHECKLIST_V1) assert.match(i.id, /^QA-\d{2}-(\d{2}|X\d)$/);
  assert.equal(new Set(CHECKLIST_V1.map((i) => i.chapterNo)).size, 23);
  assert.deepEqual([...new Set(CHECKLIST_V1.map((i) => i.chapterNo))].sort((a, b) => a - b), Array.from({ length: 23 }, (_, n) => n + 1));
  const count = (f) => CHECKLIST_V1.filter(f).length;
  assert.equal(count((i) => i.kind === '個別'), 96);
  assert.equal(count((i) => i.kind === '固定'), 36);
  assert.equal(count((i) => i.kind === '選択'), 29);
  assert.equal(count((i) => i.timing === '公開前'), 160);
  assert.deepEqual(CHECKLIST_V1.filter((i) => i.timing === '公開後').map((i) => i.id), ['QA-18-X1']);
  assert.equal(count((i) => i.extra), 9);
  assert.equal(CHECKLIST_V1.find((i) => i.id === 'QA-23-X1').chapterTitle, '追加品質確認');
  assert.ok(CHECKLIST_V1.every((i) => i.title && i.target && i.method && i.criterion && i.chapterTitle));
});

test('C3: registry の itemIds は文言の並びと同じ。版 1 の hash は定数で、文言から再計算した値と一致', () => {
  assert.deepEqual([...CHECKLIST_V1_IDS], CHECKLIST_V1.map((i) => i.id));
  assert.equal(CHECKLISTS[1].hash, CHECKLIST_V1_HASH);
  assert.equal(checklistHashOf(1, CHECKLIST_V1), CHECKLIST_V1_HASH);
  assert.equal(checklistItemsOf(1), CHECKLIST_V1);
  assert.equal(checklistItemsOf(2), undefined);
});

test('C3: registry.ts は文言（checklistV1）を import しない', () => {
  const src = readFileSync(new URL('../../src/shared/quality/registry.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src.split('\n').filter((l) => /^\s*import\b|from\s+'/.test(l)).join('\n'), /checklistV1/);
});

test('hash: 文言を 1 字・並びを変えると別の版になる', () => {
  const h0 = checklistHashOf(1, CHECKLIST_V1);
  assert.notEqual(checklistHashOf(2, CHECKLIST_V1), h0);
  assert.notEqual(checklistHashOf(1, [{ ...CHECKLIST_V1[0], criterion: CHECKLIST_V1[0].criterion + '。' }, ...CHECKLIST_V1.slice(1)]), h0);
  assert.notEqual(checklistHashOf(1, [CHECKLIST_V1[1], CHECKLIST_V1[0], ...CHECKLIST_V1.slice(2)]), h0);
});

test('純 JS の sha256 は node:crypto と一致（日本語・空・境界長）', () => {
  for (const t of ['', 'abc', '品質チェック', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), JSON.stringify(CHECKLIST_V1)]) {
    assert.equal(sha256Hex(t), createHash('sha256').update(t).digest('hex'), t.slice(0, 10));
  }
});

const at = '2026-12-10T00:00:00.000Z';
const mk = (u) => ({ afro: { uid: `a${u}`, at, name: 'a' }, client: { uid: `c${u}`, at, name: 'c' } });
const ids3 = ['QA-01-01', 'QA-01-02', 'QA-01-03'];
const na = (reason, uid = 'adm') => ({ na: { uid, at, name: 'n', reason } });

test('checksDigest: 対象外 0 件は旧式（afro/client の uid,at）と同じ値・同じ hash', () => {
  const items = Object.fromEntries(ids3.map((k, n) => [k, mk(n)]));
  const old = {};
  for (const k of ids3) old[k] = { afro: { uid: items[k].afro.uid, at: items[k].afro.at }, client: { uid: items[k].client.uid, at: items[k].client.at } };
  assert.deepEqual(checksDigest(items, ids3), old);
  const inp = (d) => ({ projectId: 'p', revision: 1, checklistVersion: 1, checklistHash: 'h', items: d });
  assert.equal(checksHash(inp(checksDigest(items, ids3))), checksHash(inp(old)));
});

test('checksDigest: 対象外は {na:{uid,at,reason}} だけ（印は hash に使わない）。理由・対象外・ID のどれを変えても hash が変わる', () => {
  const base = { 'QA-01-01': mk(1), 'QA-01-02': mk(2), 'QA-01-03': { ...mk(3), ...na('理由A') } };
  const d = checksDigest(base, ids3);
  assert.deepEqual(d['QA-01-03'], { na: { uid: 'adm', at, reason: '理由A' } });
  const h = (items, ids = ids3) => checksHash({ projectId: 'p', revision: 1, checklistVersion: 1, checklistHash: 'h', items: checksDigest(items, ids) });
  const h0 = h(base);
  assert.notEqual(h({ ...base, 'QA-01-03': { ...mk(3), ...na('理由B') } }), h0, '理由');
  assert.notEqual(h({ ...base, 'QA-01-03': mk(3) }), h0, '対象外を外す');
  assert.notEqual(h({ ...base, 'QA-01-02': { ...mk(2), ...na('理由A') } }), h0, '対象外の項目を替える');
  assert.notEqual(h({ ...base, 'QA-01-03': { ...mk(3), ...na('理由A', 'adm2') } }), h0, '付けた人');
  // 対象外の項目の印は hash に影響しない
  assert.equal(h({ ...base, 'QA-01-03': { ...na('理由A') } }), h0);
});

test('checksDigest: itemIds の重複は除く', () => {
  const items = Object.fromEntries(ids3.map((k, n) => [k, mk(n)]));
  assert.deepEqual(checksDigest(items, [...ids3, 'QA-01-01']), checksDigest(items, ids3));
});

test('C2: na.at が ISO でないと digest の hash は作れない（Timestamp は拒否）', () => {
  const items = { 'QA-01-01': { na: { uid: 'u', at: { seconds: 1 }, reason: 'r' } } };
  assert.throws(() => checksHash({ projectId: 'p', revision: 1, checklistVersion: 1, checklistHash: 'h', items: checksDigest(items, ['QA-01-01']) }), /ISO/);
});

// ---- 生成器（C9）----
test('C9: 生成器 --check 相当: checklistV1.ts から再計算した hash が registry.ts の定数と一致', async () => {
  const r = await checkChecklist();
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
  assert.equal(r.hash, CHECKLIST_V1_HASH);
});

const row = (id, o = {}) => ({ A: id, B: '01  プロジェクト概要・体制', C: 't', D: '個別', E: 'e', F: 'f', G: 'g', H: '公開前', ...o });
test('生成器: 不変条件（件数・重複・形式・区分・時期・制御文字）を満たさなければ失敗', () => {
  assert.throws(() => itemsFromRows([row('QA-01-01')]), /161/);
  assert.throws(() => validateItems([...CHECKLIST_V1, CHECKLIST_V1[0]]), /161|重複/);
  assert.throws(() => itemsFromRows([row('QA-1-1')]), /形式/);
  assert.throws(() => itemsFromRows([row('QA-01-01', { D: '必須' })]), /区分/);
  assert.throws(() => itemsFromRows([row('QA-01-01', { H: '随時' })]), /時期/);
  assert.throws(() => itemsFromRows([row('QA-01-01', { C: 'a\u0007b' })]), /制御文字/);
  assert.throws(() => validateItems(CHECKLIST_V1.map((i, n) => (n === 0 ? { ...i, id: 'bad' } : i))), /形式/);
  assert.throws(() => validateItems(CHECKLIST_V1.map((i, n) => (n === 0 ? { ...i, chapterNo: 24 } : i))), /章/);
});
