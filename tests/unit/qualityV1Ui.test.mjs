// 品質チェック v1（161 項目）の画面側（U-F）: アダプター・対象外の進捗・完了 hash（画面＝共有 checksDigest）・履歴と CSV・demo 不変。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/qualityV1Ui.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { qualityModelOf, V1_BULK_GROUPS } from '@/live/qualityV1';
import { CHECKLIST_V1_IDS, CHECKLIST_V1_HASH, checksHash, QUALITY_OPS_MAX } from '@/shared/quality/registry';
import { CHECK_OPS_MAX, checkQualityInputs, completeHashFor, qualityClientProgress, liveQualityProgress, setQualityNaInput } from '@/live/quality';
import { computeStats, isComplete } from '@/features/quality/qualityStats';
import { QUALITY_ITEMS, QUALITY_CATEGORIES } from '@/data/quality';
import { approvalLogFrom } from '@/live/model';
import { approvalCsvRows } from '@/features/projects/approvalCsv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const AT = '2026-12-10T01:02:03.000Z';

test('アダプター: 161 項目・23 章・件数の合計 161・区分 96/36/29・登録簿の並びと同じ', () => {
  const m = qualityModelOf(1);
  assert.equal(m.items.length, 161);
  assert.deepEqual(m.items.map((i) => i.id), [...CHECKLIST_V1_IDS]);
  assert.equal(m.categories.length, 23);
  assert.deepEqual(m.categories.map((c) => c.no), Array.from({ length: 23 }, (_, i) => i + 1));
  assert.equal(m.categories.reduce((n, c) => n + c.questionCount, 0), 161);
  for (const c of m.categories) assert.equal(c.questionCount, m.items.filter((i) => i.categoryId === c.id).length);
  const count = (k) => m.items.filter((i) => i.kind === k).length;
  assert.deepEqual([count('個別'), count('固定'), count('選択')], [96, 36, 29]);
  for (const g of V1_BULK_GROUPS) assert.equal(m.items.filter(g.match).length, count(g.key));
  const post = m.items.filter((i) => i.timing === '公開後');
  assert.deepEqual(post.map((i) => i.id), ['QA-18-X1']);
  for (const i of m.items) assert.ok(i.text && i.target && i.method && i.criterion, i.id);
  assert.equal(qualityModelOf(2), null);
});

test('demo の既定値: 収録 58 項目・12 カテゴリ・資料上 110 問のまま（対象外は 0）', () => {
  assert.equal(QUALITY_ITEMS.length, 58);
  assert.equal(QUALITY_CATEGORIES.length, 12);
  assert.equal(QUALITY_CATEGORIES.reduce((n, c) => n + c.questionCount, 0), 110);
  const s = computeStats(QUALITY_ITEMS, {});
  assert.deepEqual([s.total, s.complete, s.open, s.na], [58, 0, 58, 0]);
  // View の既定値は demo の表（props を渡さないとき）。items を渡す live だけが v1
  for (const f of ['QualityView', 'CategoryDetailView']) assert.match(read(`src/features/quality/${f}.tsx`), /items(Prop)?\s*\?\?\s*QUALITY_ITEMS|allItems \?\? QUALITY_ITEMS/, f);
  assert.match(read('src/features/portal/PortalQualityView.tsx'), /itemsProp \?\? QUALITY_ITEMS/);
});

test('対象外は両側とも済み扱い（isComplete・computeStats・お客様の進捗）', () => {
  const items = qualityModelOf(1).items.slice(0, 4);
  const checks = {
    [items[0].id]: { na: { reason: '公開後に実施', by: '管理者', at: AT } },
    [items[1].id]: { afroAt: AT, clientAt: AT },
    [items[2].id]: { afroAt: AT },
  };
  assert.equal(isComplete(checks[items[0].id]), true);
  assert.equal(isComplete(checks[items[2].id]), false);
  const s = computeStats(items, checks);
  assert.deepEqual([s.afro, s.client, s.complete, s.open, s.na], [3, 2, 2, 2, 1]);
  const ids = items.map((i) => i.id);
  assert.deepEqual(qualityClientProgress({ [ids[0]]: { na: { reason: 'x' } }, [ids[1]]: { client: { at: AT } }, [ids[2]]: { afro: {} } }, ids), { done: 2, total: 4 });
  assert.deepEqual(liveQualityProgress(null, 161, { A: { na: {} }, B: { client: { at: AT } } }), { done: 2, total: 161 });
});

test('上限は登録簿と同じ 200・161 件は 1 回で送れる・対象外の入力は理由の有無で形が決まる', () => {
  assert.equal(CHECK_OPS_MAX, QUALITY_OPS_MAX);
  assert.equal(CHECK_OPS_MAX, 200);
  assert.equal(checkQualityInputs('p', 1, CHECKLIST_V1_IDS.map((itemId) => ({ itemId, checked: true }))).length, 1);
  assert.deepEqual(setQualityNaInput('p', 1, ['a', 'a', 'b'], '公開後に実施'), { projectId: 'p', checklistVersion: 1, itemIds: ['a', 'b'], na: true, note: '公開後に実施' });
  const off = setQualityNaInput('p', 1, ['a'], null);
  assert.deepEqual(off, { projectId: 'p', checklistVersion: 1, itemIds: ['a'], na: false });
  assert.ok(!('note' in off));
});

function fullItems(naIds = []) {
  const items = {};
  for (const id of CHECKLIST_V1_IDS) {
    items[id] = naIds.includes(id)
      ? { na: { reason: `理由 ${id}`, uid: 'dev1', at: AT, name: '開発者' }, afro: { uid: 'dev1', at: AT } }
      : { afro: { uid: 'dev1', at: AT, name: '開発者' }, client: { uid: 'cli1', at: AT, name: 'お客様' } };
  }
  return items;
}
// §2.4 の式を手で書いたもの（サーバーの transition.ts と同じ入力）。画面の completeHashFor がこれと一致する＝共有 checksDigest を使っている
const expectedHash = (items, revision = 2) => {
  const digest = {};
  for (const id of CHECKLIST_V1_IDS) {
    const m = items[id];
    digest[id] = m.na ? { na: { uid: m.na.uid, at: m.na.at, reason: m.na.reason } } : { afro: { uid: m.afro.uid, at: m.afro.at }, client: { uid: m.client.uid, at: m.client.at } };
  }
  return checksHash({ projectId: 'p1', revision, checklistVersion: 1, checklistHash: CHECKLIST_V1_HASH, items: digest });
};

test('完了 hash: 画面（completeHashFor）＝ §2.4 の式。対象外 0 件・N 件のどちらでも一致し、理由・対象外・ID で変わる', () => {
  const none = fullItems();
  assert.equal(completeHashFor('p1', 2, { checklistVersion: 1, items: none }), expectedHash(none));
  const na = fullItems(['QA-04-X1', 'QA-18-X1']);
  const h = completeHashFor('p1', 2, { checklistVersion: 1, items: na });
  assert.equal(h, expectedHash(na));
  assert.notEqual(h, completeHashFor('p1', 2, { checklistVersion: 1, items: none }));
  // 理由を 1 字変える
  const r = fullItems(['QA-04-X1', 'QA-18-X1']); r['QA-04-X1'].na.reason += '!';
  assert.notEqual(completeHashFor('p1', 2, { checklistVersion: 1, items: r }), h);
  // 対象外を 1 件外す／入れ替える
  assert.notEqual(completeHashFor('p1', 2, { checklistVersion: 1, items: fullItems(['QA-04-X1']) }), h);
  assert.notEqual(completeHashFor('p1', 2, { checklistVersion: 1, items: fullItems(['QA-04-X1', 'QA-05-X1']) }), h);
});

test('完了 hash: 対象外でも両側済みでもない項目があれば null・版が無ければ null・読めない時刻は null', () => {
  const miss = fullItems(); delete miss['QA-01-01'].client;
  assert.equal(completeHashFor('p1', 2, { checklistVersion: 1, items: miss }), null);
  const onlyAfro = fullItems(); onlyAfro['QA-01-01'] = { afro: { uid: 'a', at: AT } };
  assert.equal(completeHashFor('p1', 2, { checklistVersion: 1, items: onlyAfro }), null);
  assert.equal(completeHashFor('p1', 2, { checklistVersion: 2, items: fullItems() }), null);
  assert.equal(completeHashFor('p1', 2, null), null);
  const bad = fullItems(); bad['QA-01-01'].client.at = 'yesterday';
  assert.equal(completeHashFor('p1', 2, { checklistVersion: 1, items: bad }), null);
  // 対象外にすれば、片側だけの項目も通る（対象外の印は完了の判定に使わない）
  const naOk = fullItems(['QA-01-01']); naOk['QA-01-01'].afro = undefined;
  assert.equal(typeof completeHashFor('p1', 2, { checklistVersion: 1, items: naOk }), 'string');
});

test('LiveQualityData: 完了 hash の二重実装を持たない（共有の checksDigest 経由）・文言から「110問」を外した', () => {
  const src = read('src/live/pages/LiveQualityData.tsx');
  assert.match(src, /completeHashFor/);
  assert.doesNotMatch(src, /digest\[id\]\s*=/);
  assert.doesNotMatch(src, /110問/);
  assert.match(read('src/live/quality.ts'), /checksDigest\(digestIn/);
});

test('C3: 項目の文言（checklistV1）を import するのは src/live/qualityV1.ts だけ（src の他の画面コードは import しない）', () => {
  const hits = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
    const rel = `${d}/${e.name}`;
    if (e.isDirectory()) walk(rel); else if (/\.(ts|tsx)$/.test(e.name) && /checklistV1/.test(read(rel).replace(/^\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''))) hits.push(rel);
  } };
  walk('src');
  assert.deepEqual(hits, ['src/live/qualityV1.ts']);
});

test('履歴と CSV: approve の対象外（件数・ID）と代理が出る。理由の本文は記録に無い', () => {
  const base = { action: 'approve', kind: 'quality', revision: 1, side: 'client', actorName: '山田', at: AT };
  const l = approvalLogFrom('p1', 'q1', { ...base, naCount: 2, naIds: ['QA-04-X1', 'QA-18-X1'] });
  assert.match(l.action, /（対象外 2 件）$/);
  assert.deepEqual(l.naIds, ['QA-04-X1', 'QA-18-X1']);
  assert.equal(l.naCount, 2);
  const proxy = approvalLogFrom('p1', 'q2', { ...base, side: 'afro', proxy: true, note: 'お客様不在のため', naCount: 1, naIds: ['QA-04-X1'] });
  assert.match(proxy.action, /代理で承認.*（対象外 1 件）$/);
  assert.equal(proxy.proxy.note, 'お客様不在のため');
  const csv = approvalCsvRows([l, proxy]);
  assert.match(csv[1][3], /（対象外の項目：QA-04-X1、QA-18-X1）$/);
  assert.match(csv[2][3], /代理の理由：お客様不在のため.*（対象外の項目：QA-04-X1）$/);
  // 対象外 0 件・他の種類は従来どおり
  const none = approvalLogFrom('p1', 'q3', { ...base, naCount: 0, naIds: [] });
  assert.doesNotMatch(none.action, /対象外/);
  assert.equal(approvalCsvRows([none])[1][3], none.action);
  const sub = approvalLogFrom('p1', 'q4', { ...base, action: 'submit', side: 'afro', naCount: 3 });
  assert.match(sub.action, /（対象外 3 件）$/);
  assert.deepEqual(sub.naIds, undefined);
  assert.equal(approvalCsvRows([sub])[1][3], sub.action);
  const wd = approvalLogFrom('p1', 'q5', { ...base, action: 'withdraw', side: 'afro', naCount: 1 });
  assert.match(wd.action, /（対象外 1 件）$/);
  assert.doesNotMatch(approvalLogFrom('p1', 'q6', { ...base, action: 'submit', naCount: 0 }).action, /対象外/);
  assert.equal(sub.naCount, 3);
});

test('変更できない理由の文言: 理由ごとに分ける（制作の承認前に「お客様が完了済み」と出さない。2026-12-10 本番の誤表示）', async () => {
  const { qualityLockText } = await import('@/live/quality');
  const t = (completed, archived, buildApproved) => qualityLockText({ completed, archived, buildApproved });
  assert.equal(t(false, false, true), null);
  assert.match(t(false, false, false), /制作の完了をお客様が承認した後/);
  assert.doesNotMatch(t(false, false, false), /完了済み/);
  assert.match(t(false, true, true), /アーカイブ済み/);
  assert.match(t(false, true, false), /アーカイブ済み/);
  assert.match(t(true, false, true), /お客様が品質チェックを完了済み/);
  assert.match(t(true, true, false), /お客様が品質チェックを完了済み/);
  const page = read('src/live/pages/LiveQualityPage.tsx');
  assert.match(page, /lockedText=\{lockText \?\? undefined\}/);
  assert.match(page, /const locked = lockText !== null;/);
  const view = read('src/features/quality/CategoryDetailView.tsx');
  assert.match(view, /\{lockedText \?\? 'お客様が品質チェックを完了済みのため、変更できません'\}/);
});
