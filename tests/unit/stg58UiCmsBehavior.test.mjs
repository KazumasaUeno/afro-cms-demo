// W2-C / W2-I: 画面の純関数を実際に動かして入出力を確かめる（stg58UiCms.test.mjs はソースの配線だけを見る。review F6）。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/stg58UiCms*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serverSlug, viewSlug } from '../../src/live/pages/LiveCms/slug.ts';
import { assetIdOfSrc, placeholderSrc, registerAssetSrc, toCmsDoc, unregisterAssetSrc } from '../../src/live/pages/LiveCms/cmsDoc.ts';
import { basicScore, prio, toDemoReport } from '../../src/live/pages/LiveInsights/reportMap.ts';

test('slug: サーバー → 画面 → サーバーで元に戻る（ページ・お知らせ・トップ）', () => {
  assert.equal(viewSlug({ slug: 'about', type: 'page', isTop: false }), '/about');
  assert.equal(viewSlug({ slug: 'n1', type: 'news', isTop: false }), '/journal/n1');
  assert.equal(viewSlug({ slug: 'home', type: 'page', isTop: true }), '/');
  assert.equal(serverSlug('/about', 'page'), 'about');
  assert.equal(serverSlug(' /journal/n1 ', 'news'), 'n1');
  assert.equal(serverSlug('/n1', 'news'), 'n1', 'お知らせで /journal/ が無くても先頭の / だけ外す');
  for (const m of [{ slug: 'a-b', type: 'page', isTop: false }, { slug: 'x', type: 'news', isTop: false }]) {
    assert.equal(serverSlug(viewSlug(m), m.type), m.slug);
  }
});

test('assetIdOfSrc: 登録済みの data URL と placeholder の #id だけを画像 ID にする（外部 URL の #fragment は使わない。F11）', () => {
  assert.equal(assetIdOfSrc(placeholderSrc('a_1')), 'a_1');
  assert.equal(assetIdOfSrc('https://other.example/x.png#top'), null);
  assert.equal(assetIdOfSrc('data:image/webp;base64,AAAA#top'), null);
  assert.equal(assetIdOfSrc(''), null);
  assert.equal(assetIdOfSrc(null), null);
  const src = 'data:image/webp;base64,QUJD';
  registerAssetSrc(src, 'img9');
  assert.equal(assetIdOfSrc(src), 'img9');
  unregisterAssetSrc(src, 'other');
  assert.equal(assetIdOfSrc(src), 'img9', '別の ID では外さない');
  unregisterAssetSrc(src, 'img9');
  assert.equal(assetIdOfSrc(src), null, '外したら残らない（F3/F12）');
});

test('toCmsDoc: 許可リストに無いノード・マークを落とし、画像は assetId と alt だけにする', () => {
  const out = toCmsDoc({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 3, id: 'x' }, content: [{ type: 'text', text: 'H', marks: [{ type: 'bold' }, { type: 'strike' }] }] },
      { type: 'table', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'in table' }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'L', marks: [{ type: 'link', attrs: { href: 'https://e.example', target: '_blank' } }] }] },
      { type: 'image', attrs: { src: placeholderSrc('p1'), alt: 'a'.repeat(300), title: 't' } },
      { type: 'image', attrs: { src: 'https://other.example/x.png#top' } },
      { type: 'paragraph', content: [{ type: 'text', text: '' }] },
    ],
  });
  assert.deepEqual(out.content[0], { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'H', marks: [{ type: 'bold' }] }] });
  assert.deepEqual(out.content[1], { type: 'paragraph', content: [{ type: 'text', text: 'in table' }] }, '許可外の table は外し、中身は残す');
  assert.deepEqual(out.content[2].content[0].marks, [{ type: 'link', attrs: { href: 'https://e.example' } }]);
  assert.deepEqual(out.content[3], { type: 'image', attrs: { assetId: 'p1', alt: 'a'.repeat(200) } });
  assert.equal(out.content.filter((n) => n.type === 'image').length, 1, '外部 URL の画像は落とす');
  assert.deepEqual(out.content[4], { type: 'paragraph' }, '空の text は落とす');
  assert.deepEqual(toCmsDoc({ type: 'doc' }), { type: 'doc', content: [{ type: 'paragraph' }] }, '空の本文は空の段落 1 つ');
});

test('reportMap: AI のスコアがあればそれ、無ければ基本診断の合格率、どちらも無ければ 0', () => {
  assert.equal(basicScore({ id: 'r', basic: { total: 8, passed: 6 } }), 75);
  assert.equal(basicScore({ id: 'r', basic: { total: 0, passed: 0 } }), 0);
  assert.equal(basicScore({ id: 'r' }), 0);
  assert.equal(toDemoReport({ id: 'r', ai: { score: 81, categories: [], findings: [] }, basic: { total: 4, passed: 1 } }).score, 81);
  assert.equal(toDemoReport({ id: 'r', ai: null, basic: { total: 4, passed: 1 } }).score, 25);
  assert.equal(prio('medium'), 'medium');
  assert.equal(prio('urgent'), 'low');
});

test('reportMap: 実データは isDemo=false。数でない score・cycle は数として通さない（F8・F10）', () => {
  const r = toDemoReport({
    id: 'r1', at: '2026-12-01T00:00:00Z', sharedAt: '2026-12-02T00:00:00Z', cycle: '<img src=x onerror=alert(1)>', seq: 3,
    ai: {
      score: '<img src=x onerror=alert(1)>',
      categories: [{ name: 'seo', label: 'SEO', score: 70 }, { name: 'ux', score: null }, { name: 'bad', score: '<b>' }],
      findings: [{ title: 'T', detail: 'D', priority: 'high' }, { title: 'T2', detail: 'D2' }],
    },
    basic: { total: 10, passed: 9 },
  });
  assert.equal(r.isDemo, false);
  assert.equal(r.at, '2026-12-02T00:00:00Z');
  assert.equal(r.cycle, 3, '数でない cycle は seq へ');
  assert.equal(r.score, 90, '数でない AI の score は基本診断の合格率へ');
  assert.deepEqual(r.categories, [{ name: 'SEO', score: 70 }]);
  assert.deepEqual(r.findings, [{ title: 'T', detail: 'D', priority: 'high' }, { title: 'T2', detail: 'D2', priority: 'low' }]);
  assert.ok(typeof r.score === 'number' && typeof r.cycle === 'number');
});
