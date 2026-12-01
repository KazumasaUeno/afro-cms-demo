// ライブ提案の PDF の中身（PRESENT_LIVE_PLAN AC6・AC18・§7・§8 U7）。
// ページの順・画像は先頭バイト確認後だけ data URL・スクリーンショットが無ければ概要カード・文字の esc・失敗案の表示・ファイル名・入口が重い部品を静的に読まないこと。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPresentPdfPages, buildPresentPdfHtml, imageDataUrl, bytesToBase64, presentPdfFileName, PRESENT_PDF_CSS, PRESENT_PDF_ERROR_MESSAGE,
} from '../../src/features/present/live/pdf/presentPdfDoc.ts';
import { PRESENT_SIZE_LIMITS } from '../../src/shared/ai/presentContract.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const brief = {
  summary: '応募を増やす', goal: '応募', audience: '求職者', mustKeep: [], impressions: [], colorPolicy: 'keep', brandColor: null,
  imagery: 'photo', density: 'glance', device: 'both', sections: [], directions: ['信頼感', 'にぎやか', 'シンプル'],
};
const check = (reflects) => ({ reflects, concerns: ['見出しが長い'], unknownFacts: ['03-0000-0000'] });

function input(over = {}) {
  return {
    targetHost: 'example.com', createdAt: Date.UTC(2026, 11, 8, 3), insights: ['ボタンが小さい'],
    outline: { title: '採用情報', headings: ['募集要項', '<b>福利厚生</b>'], nav: ['ホーム', '採用'], body: '' },
    answers: { 'r1-action': { choices: ['apply'], text: '<img src=x onerror=alert(1)>' } },
    brief,
    variants: [
      { index: 0, ok: true, screenshot: PNG, checkStatus: 'ok', check: check('ok') },
      { index: 1, ok: true, screenshot: null, checkStatus: 'failed', check: null },
      { index: 2, ok: false, screenshot: null, checkStatus: 'pending', check: null },
    ],
    chosenIndex: 0, beforeImage: null,
    ...over,
  };
}

test('ページは AC6 の順で 9 枚（表紙・ヒアリング・気づき・案1〜3・Before/After・AIチェック・次の一歩）、通し番号つき', () => {
  const pages = buildPresentPdfPages(input());
  assert.equal(pages.length, 9);
  const want = ['Webサイト改善のご提案', 'ヒアリング要約', '今のページの気づき', '案1', '案2', '案3', 'BEFORE / AFTER', 'AIチェック', '次の一歩'];
  want.forEach((w, i) => assert.ok(pages[i].includes(w), `page ${i + 1} has ${w}`));
  pages.forEach((p, i) => assert.ok(p.includes(`${i + 1} / 9`)));
  assert.ok(pages[8].includes('4か月ごとに自動で改善提案'));
});

test('画像は PNG / JPEG / WebP の先頭バイトのときだけ data URL（SVG・空・上限超・非 Uint8Array は null）', () => {
  assert.equal(imageDataUrl(PNG), `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
  assert.ok(imageDataUrl(JPEG).startsWith('data:image/jpeg;base64,'));
  assert.equal(imageDataUrl(SVG), null);
  assert.equal(imageDataUrl(new Uint8Array()), null);
  assert.equal(imageDataUrl(null), null);
  assert.equal(imageDataUrl('iVBORw0KGgo='), null);
  const big = new Uint8Array(PRESENT_SIZE_LIMITS.imageBytes + 1); big.set(PNG);
  assert.equal(imageDataUrl(big), null);
});

test('bytesToBase64 は塊の境目をまたいでも Buffer と同じ', () => {
  const b = new Uint8Array(0x8000 * 2 + 7).map((_, i) => (i * 31) & 0xff);
  assert.equal(bytesToBase64(b), Buffer.from(b).toString('base64'));
});

test('スクリーンショットが無い案・SVG を渡された案は img を出さず概要カード。作成できなかった案はその旨', () => {
  const pages = buildPresentPdfPages(input({ variants: [{ index: 0, ok: true, screenshot: SVG, checkStatus: 'ok', check: check('partial') }] }));
  assert.ok(!pages[3].includes('<img'), 'SVG not embedded');
  assert.ok(pages[3].includes('要件の反映 △'));
  assert.ok(pages[4].includes('作成できませんでした'));
  const p2 = buildPresentPdfPages(input());
  assert.ok(p2[3].includes('<img src="data:image/png;base64,'));
  assert.ok(!p2[4].includes('<img') && p2[4].includes('にぎやか') && p2[4].includes('AIチェックできませんでした'));
  assert.ok(p2[5].includes('この案は作成できませんでした'));
});

test('Before はアップロード画像があれば画像、無ければ outline の概要カード、URL なしなら案内文', () => {
  const withImg = buildPresentPdfPages(input({ beforeImage: JPEG }))[6];
  assert.ok(withImg.includes('data:image/jpeg;base64,'));
  const card = buildPresentPdfPages(input())[6];
  assert.ok(card.includes('採用情報') && card.includes('募集要項'));
  assert.ok(card.includes('After（案1）') && card.includes('data:image/png'));
  const none = buildPresentPdfPages(input({ outline: null, targetHost: null }))[6];
  assert.ok(none.includes('URLなしで進めた'));
});

test('選んだ案が無い・作成できていないときは作成できた最初の案。1 案も無ければ「作成できた案がありません」', () => {
  const v = input().variants;
  assert.ok(buildPresentPdfPages(input({ chosenIndex: null, variants: [v[2], v[1]] }))[6].includes('After（案2）'));
  assert.ok(buildPresentPdfPages(input({ chosenIndex: 2 }))[6].includes('After（案1）'));
  assert.ok(buildPresentPdfPages(input({ variants: [v[2]] }))[6].includes('作成できた案がありません'));
});

test('AIチェックのページは 3 案それぞれの判定・気になる点・入力に無い数字', () => {
  const p = buildPresentPdfPages(input())[7];
  assert.ok(p.includes('要件の反映 ○') && p.includes('見出しが長い') && p.includes('03-0000-0000'));
  assert.ok(p.includes('AIチェックできませんでした') && p.includes('作成できませんでした'));
});

test('文字はすべて esc（回答・見出し・ホスト名に HTML を入れても要素にならない）', () => {
  const html = buildPresentPdfHtml(input({ targetHost: '<script>x</script>', insights: ['"><svg onload=1>'] }));
  assert.ok(!/<script/i.test(html.replace(/<style>[\s\S]*?<\/style>/, '')));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<b>福利厚生'));
  assert.ok(!html.includes('<svg'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  // 画像の src は data: だけ（外部 URL を読まない）
  for (const m of html.matchAll(/src="([^"]*)"/g)) assert.match(m[1], /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/);
});

test('ヒアリングは 10 問すべてを要件・デザインに分けて出し、未回答はその旨', () => {
  const p = buildPresentPdfPages(input())[1];
  assert.ok(p.includes('応募'));
  assert.equal((p.match(/未回答/g) ?? []).length, 9);
  assert.ok(p.includes('AIによる要件整理'));
  assert.ok(!buildPresentPdfPages(input({ brief: null }))[1].includes('AIによる要件整理'));
});

test('CSS は .ppdf-root の中だけに効く（アプリの他の画面へ漏らさない）', () => {
  for (const rule of PRESENT_PDF_CSS.split('\n').filter((l) => l.includes('{'))) assert.ok(rule.startsWith('.ppdf-root'), rule);
  assert.ok(PRESENT_PDF_CSS.includes('Noto Sans JP'));
  assert.ok(!/var\(--/.test(PRESENT_PDF_CSS), 'raw token values (PDF does not use CSS variables)');
});

test('ファイル名は OS で使えない文字を _ に、URL なしは「URLなし」', () => {
  assert.equal(presentPdfFileName({ targetHost: 'a:b/c', createdAt: Date.UTC(2026, 11, 8, 3) }), 'ライブ提案_a_b_c_2026-12-08.pdf');
  assert.ok(presentPdfFileName({ targetHost: null, createdAt: 0 }).startsWith('ライブ提案_URLなし_'));
  assert.ok(PRESENT_PDF_ERROR_MESSAGE.includes('もう一度'));
});

test('入口 index.ts は jspdf / html2canvas-pro を静的に読まず、連打は同じ処理を待つ', () => {
  const idx = fs.readFileSync(path.join(root, 'src/features/present/live/pdf/index.ts'), 'utf8');
  assert.ok(!/from ['"](jspdf|html2canvas-pro)['"]/.test(idx));
  assert.ok(idx.includes("import('./presentPdfRender')"));
  assert.ok(/if \(inFlight\) return inFlight/.test(idx));
  const render = fs.readFileSync(path.join(root, 'src/features/present/live/pdf/presentPdfRender.ts'), 'utf8');
  assert.ok(/finally\s*\{\s*root\.remove\(\)/.test(render), 'offscreen root removed on failure');
});
