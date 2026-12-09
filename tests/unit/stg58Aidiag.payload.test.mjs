// U-AI: 送信内容（I05）・取得失敗は AI を呼ばない（I06）・除去の順序（§2.3）・既知名が取れなければ呼ばない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../../functions/src/ai/diagnosisPayload.ts';
import { banNetwork } from './stg58Aidiag/stg58AidiagCommon.mjs';

test.before(() => banNetwork());

const page = (o) => ({ path: '/', title: 't', description: 'd', headings: ['見出し'], nav: ['ホーム'], text: '本文', ...o });
const NAMES = { names: ['山田 太郎'], keep: [], unreadable: 0 };
const build = (pages, names = NAMES, rules = []) => P.buildDiagnosisPayload({ pages, ruleResults: rules, names });

test('PL-1 (I05): 送るのは pages(pageKey p0..p4)・ruleResults だけ。ホスト名・画像 URL・回答・案件名の欄を持たない', () => {
  const r = build([page({ path: '/' }), page({ path: '/about' })], NAMES, [{ id: 'R-S2', ok: false, display: '無し' }]);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.payload).sort(), ['pages', 'ruleResults']);
  assert.deepEqual(r.payload.pages.map((p) => p.pageKey), ['p0', 'p1']);
  assert.deepEqual(Object.keys(r.payload.pages[0]).sort(), ['description', 'headings', 'nav', 'pageKey', 'path', 'text', 'title']);
  assert.deepEqual(r.payload.ruleResults, [{ id: 'R-S2', ok: false, display: '無し' }]);
});

test('PL-2 (I05): 連絡先 → 裸のドメイン → 既知名 の順で全テキストが置き換わる', () => {
  const t = '担当 山田 太郎 まで。 info@example.co.jp / 03-1234-5678 / www.example.co.jp 参照';
  const r = build([page({ title: t, description: t, headings: [t], nav: [t], text: t })]);
  const json = JSON.stringify(r.payload);
  for (const leak of ['山田', '太郎', 'info@', '03-1234', 'example.co.jp']) assert.ok(!json.includes(leak), `${leak} が残っている`);
  assert.ok(json.includes('[氏名]'));
});

test('PL-3 (I05): パスのドメイン・連絡先も置き換える', () => {
  const r = build([page({ path: '/contact/info@example.co.jp' })]);
  assert.ok(!JSON.stringify(r.payload).includes('example.co.jp'));
});

test('PL-4: 文字数の上限（トップ 6,000・下層 3,000・合計 15,000）', () => {
  const big = 'あ'.repeat(20000);
  const r = build([page({ text: big }), page({ path: '/a', text: big }), page({ path: '/b', text: big }), page({ path: '/c', text: big }), page({ path: '/d', text: big })]);
  const lens = r.payload.pages.map((p) => [...p.text].length);
  assert.ok(lens[0] <= 6000);
  for (const n of lens.slice(1)) assert.ok(n <= 3000);
  assert.ok(lens.reduce((a, b) => a + b, 0) <= 15000);
});

test('PL-5: 6 ページ目以降は送らない（トップ + 最大 4）', () => {
  const r = build(Array.from({ length: 7 }, (_, i) => page({ path: `/x${i}` })));
  assert.equal(r.payload.pages.length, 5);
});

test('PL-6: 既知名の一覧が取れない（unreadable>0）→ AI を呼ばない code ai-names-unavailable', () => {
  const r = build([page({})], { names: [], keep: [], unreadable: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'ai-names-unavailable');
  assert.equal(r.payload, undefined);
});

test('PL-7: 既知名の入力が無い（undefined）も AI を呼ばない（fail-closed）', () => {
  const r = P.buildDiagnosisPayload({ pages: [page({})], ruleResults: [], names: undefined });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'ai-names-unavailable');
});

test('PL-8: inputHash は同じ入力で同じ・入力が変われば変わる', async () => {
  const a = await P.diagnosisInputHash(build([page({})]).payload);
  const b = await P.diagnosisInputHash(build([page({})]).payload);
  const c = await P.diagnosisInputHash(build([page({ text: '別の本文' })]).payload);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('FL-1 (I06): トップが取れない・robots 禁止・本文 < 200 字 は AI を呼ばない。上限は戻す', () => {
  const ok = { top: { fetched: true, text: 'あ'.repeat(250) }, robotsDisallowed: false };
  assert.deepEqual(P.precheckDiagnosisInput(ok), { ok: true });
  const noTop = P.precheckDiagnosisInput({ top: { fetched: false, errorCode: 'timeout', text: '' }, robotsDisallowed: false });
  assert.equal(noTop.ok, false); assert.equal(noTop.callAi, false); assert.equal(noTop.refundQuota, true);
  const robots = P.precheckDiagnosisInput({ top: { fetched: true, text: 'あ'.repeat(500) }, robotsDisallowed: true });
  assert.equal(robots.ok, false); assert.equal(robots.callAi, false); assert.equal(robots.refundQuota, true);
  const little = P.precheckDiagnosisInput({ top: { fetched: true, text: 'あ'.repeat(199) }, robotsDisallowed: false });
  assert.equal(little.ok, false); assert.equal(little.code, 'site-too-little-text'); assert.equal(little.callAi, false); assert.equal(little.refundQuota, true);
});

test('FL-2 (I06): 失敗の記録は種別の code だけ（URL・本文を入れない）', () => {
  const r = P.precheckDiagnosisInput({ top: { fetched: false, errorCode: 'timeout', text: '', url: 'https://example.co.jp/secret' }, robotsDisallowed: false });
  assert.ok(!JSON.stringify(r).includes('example.co.jp'));
});
