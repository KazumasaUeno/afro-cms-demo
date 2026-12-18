// 0.71.0 ライブ提案 ④ のデザインプレゼン画面（PLAN_0.71.0_PRESENT_SHOWCASE.md）: ホットスポットの読み出し・シーン・スライダー・自動送り・PDF・画面の配線
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  hotspotsOf, hotspotStyle, injectHotspotStyle, showPointsOf, clampSplit, splitFromPointer, cutText,
} from '../../src/features/present/live/showcase/showcaseModel.ts';
import { presentPdfSources, presentPdfHotspotText } from '../../src/features/present/live/pdf/presentPdfDoc.ts';
import { importTsxSource } from './tsxBundle.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const doc = (body) => `<!DOCTYPE html><html><head><style>.x{}</style></head><body>${body}</body></html>`;

test('hotspotsOf: 正常（番号の昇順・見出し・理由）', () => {
  const html = doc('<section data-hs="2" data-hs-title="B" data-hs-reason="理由B"></section><div class="relative" data-hs="1" data-hs-title="A" data-hs-reason="理由A"></div>');
  assert.deepEqual(hotspotsOf(html), [{ n: 1, title: 'A', reason: '理由A' }, { n: 2, title: 'B', reason: '理由B' }]);
});

test('hotspotsOf: 数字以外・0・5 以上・2 桁・重複・見出し空は除く。理由が無いのは空文字', () => {
  const html = doc([
    '<p data-hs="0" data-hs-title="zero"></p>', '<p data-hs="5" data-hs-title="five"></p>', '<p data-hs="x" data-hs-title="x"></p>', '<p data-hs="12" data-hs-title="twelve"></p>',
    '<p data-hs="3" data-hs-title="  "></p>', '<p data-hs="1" data-hs-title="first"></p>', '<p data-hs="1" data-hs-title="dup"></p>', '<p data-hs="4" data-hs-title="four"></p>',
  ].join(''));
  assert.deepEqual(hotspotsOf(html), [{ n: 1, title: 'first', reason: '' }, { n: 4, title: 'four', reason: '' }]);
});

test('hotspotsOf: 長すぎる見出し(20)・理由(180。12-17 I2H-2.2.0)は切る。改行・タブは空白 1 つ。実体参照は戻す（表示は React のテキスト）', () => {
  const t = 'あ'.repeat(30);
  const r = 'い'.repeat(250);
  const [h] = hotspotsOf(doc(`<p data-hs="1" data-hs-title="${t}" data-hs-reason="${r}"></p>`));
  assert.equal(Array.from(h.title).length, 20);
  assert.equal(Array.from(h.reason).length, 180);
  const [e] = hotspotsOf(doc('<p data-hs="2" data-hs-title="a&amp;b &lt;i&gt;\n\tx" data-hs-reason="&#12354;&#x3044;"></p>'));
  assert.equal(e.title, 'a&b <i> x');
  assert.equal(e.reason, 'あい');
  assert.equal(cutText('😀'.repeat(25), 20), '😀'.repeat(20), 'サロゲートペアを割らない');
});

test('hotspotsOf: style・script・コメントの中の data-hs は読まない。無い・空・非文字は空配列。同じ入力は同じ配列（memo）', () => {
  const html = doc('<style>/* <p data-hs="1" data-hs-title="in style"> */</style><!-- <p data-hs="2" data-hs-title="c"> --><p data-hs="3" data-hs-title="ok"></p>');
  assert.deepEqual(hotspotsOf(html).map((x) => x.n), [3]);
  assert.deepEqual(hotspotsOf(''), []);
  assert.deepEqual(hotspotsOf(null), []);
  assert.deepEqual(hotspotsOf(undefined), []);
  assert.deepEqual(hotspotsOf(doc('<p>none</p>')), []);
  assert.equal(hotspotsOf(html), hotspotsOf(html), 'afterHtml ごとに memo');
});

test('hotspotStyle: 選択なしは空（常時の破線の枠を出さない・12-18 岸本さん）・選択は実線 4px＋番号の丸だけ・512B 以内・スクリプトなし', () => {
  const sel = hotspotStyle(3);
  assert.equal(hotspotStyle(null), '', '選択なしは枠も番号も出さない');
  assert.ok(sel.length <= 512, `${sel.length}`);
  assert.match(sel, /^<style>\[data-hs="3"\]\{outline:4px solid/);
  assert.doesNotMatch(sel, /dashed/, '破線の枠は出さない');
  assert.doesNotMatch(sel, /\[data-hs\]\{/, '選んでいない箱には何も付けない');
  assert.match(sel, /\[data-hs="3"\]\.relative::after\{content:attr\(data-hs\)/);
  assert.match(sel, /z-index:2147483647;pointer-events:none;/, '2026-12-17 ユーザー: 番号の丸が画像に隠れない（一番手前）');
  assert.match(sel, /@keyframes hs-in/, 'ふわっと出す');
  assert.doesNotMatch(sel, /<script|position:relative/);
  assert.equal(hotspotStyle(9), '', '範囲外の番号は選択にしない');
  assert.equal(hotspotStyle(NaN), '');
});

test('injectHotspotStyle: </body> の前に 1 つ・無ければ末尾・ホットスポットが無い／上限超なら元のまま', () => {
  const html = doc('<p data-hs="1" data-hs-title="a"></p>');
  const out = injectHotspotStyle(html, 1, true);
  assert.equal((out.match(/<style>\[data-hs="1"\]/g) ?? []).length, 1);
  assert.ok(out.indexOf('<style>[data-hs="1"]') < out.indexOf('</body>'));
  assert.ok(out.endsWith('</body></html>'));
  assert.equal(injectHotspotStyle('<p>x</p>', 1, true).endsWith('</style>'), true);
  assert.equal(injectHotspotStyle(html, null, true), html, '選択なしは何も足さない（12-18）');
  assert.equal(injectHotspotStyle(html, 1, false), html);
  assert.equal(injectHotspotStyle(html, 1, true, html.length + 10), html);
  // アバターの枠の固定版は選択で変わらない（R1）
  assert.equal(injectHotspotStyle(html, null, true), injectHotspotStyle(html, null, true));
  assert.notEqual(injectHotspotStyle(html, null, true), injectHotspotStyle(html, 1, true));
});

test('showPointsOf: data-hs があればそれ（marked）・無ければ improvementPoints を番号つきで（marked なし）', () => {
  const spots = [{ n: 2, title: 'T', reason: 'R' }];
  assert.deepEqual(showPointsOf(spots, [{ label: 'L', text: 'X' }]), [{ n: 2, title: 'T', reason: 'R', marked: true }]);
  assert.deepEqual(showPointsOf([], [{ label: '狙い', text: 'X' }, { label: '色', text: 'Y' }]), [
    { n: 1, title: '狙い', reason: 'X', marked: false }, { n: 2, title: '色', reason: 'Y', marked: false },
  ]);
  assert.deepEqual(showPointsOf([], []), []);
});

test('clampSplit / splitFromPointer: 0〜100 の整数（NaN は 50）', () => {
  assert.equal(clampSplit(-5), 0);
  assert.equal(clampSplit(101), 100);
  assert.equal(clampSplit(33.6), 34);
  assert.equal(clampSplit('70'), 70);
  assert.equal(clampSplit(''), 50);
  assert.equal(clampSplit(NaN), 50);
  assert.equal(clampSplit(undefined), 50);
  assert.equal(clampSplit(Infinity), 50);
  assert.equal(splitFromPointer(150, 100, 200), 25);
  assert.equal(splitFromPointer(0, 100, 200), 0);
  assert.equal(splitFromPointer(999, 100, 200), 100);
  assert.equal(splitFromPointer(150, 100, 0), 50);
});

test('PDF: 各案の説明の下に改善ポイント（番号・見出し・理由）を文字で足す。無い案は説明のまま・HTML には入れない', () => {
  const html = doc('<p data-hs="1" data-hs-title="見出し&lt;b&gt;" data-hs-reason="理由"></p><img data-pimg="0" src="data:,">');
  assert.equal(presentPdfHotspotText(html), '改善ポイント\n1. 見出し<b>：理由');
  assert.equal(presentPdfHotspotText('<p>x</p>'), '');
  assert.equal(presentPdfHotspotText(null), '');
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const input = {
    targetHost: 'ex.example', createdAt: 1, device: 'desktop', beforeHtml: null, beforeImages: null,
    variants: [
      { index: 0, ok: true, afterHtml: html, screenshot: png, description: '説明' },
      { index: 1, ok: true, afterHtml: doc('<p>none</p>'), screenshot: png, description: '説明2' },
    ],
  };
  const out = presentPdfSources(input);
  const d0 = out.find((s) => s.index === 0);
  assert.ok(d0);
  assert.equal(d0.description, '説明\n改善ポイント\n1. 見出し<b>：理由');
  assert.equal(out.find((s) => s.index === 1)?.description, '説明2');
  if (d0.kind === 'html') assert.doesNotMatch(d0.srcdoc, /改善ポイント/, '説明は canvas の文字。HTML へは入れない');
});

test('画面: 比較ツールバー・カード・コメント常時・改善ポイントが描画される（SSR）', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep } = await importTsxSource('export { BeforeAfterStep } from "@/features/present/live/LiveSteps";');
  const base = { by: 'u', expireAt: 9, attempt: 0, errorCode: null, execToken: null, leaseUntil: null, html: null, screenshot: null, checkStatus: 'ok', check: { reflects: 'ok', concerns: [], unknownFacts: [] } };
  const V = (index, o = {}) => ({ ...base, index, status: 'ready', ...o });
  const run = { targetHost: 'ex.example', outline: { title: 'T', headings: [], nav: [], body: '' }, brief: { directions: ['a', 'b', 'c'], rationales: ['理由A', '理由B', '理由C'] } };
  const html = renderToStaticMarkup(createElement(BeforeAfterStep, { run, beforeHtml: null, shots: { 0: 'blob:x' }, onChoose: () => undefined, onSlides: () => undefined, variants: [V(0), V(1), V(2)], chosen: 0, ready: [0, 1, 2] }));
  assert.match(html, /data-testid="ba-toolbar"/);
  assert.match(html, />左右比較</);
  assert.match(html, />スライダー</);
  assert.match(html, />新デザイン</);
  assert.match(html, /PLAN 01/);
  assert.match(html, /MINIMAL — 視認性・導線重視/, '2026-12-17 モックの文字だけのプラン選択（サムネイルなし）');
  assert.match(html, /data-testid="ba-why"/, 'コメントは常時');
  assert.match(html, /理由A/);
  assert.doesNotMatch(html, /ba-left-tabs/);
  assert.match(html, /data-testid="ba-points"/);
  assert.match(html, /<ol/, '番号つきの一覧');
  assert.match(html, /disabled=""[^>]*value="slider"|value="slider"[^>]*disabled=""/, 'Before の HTML が無いのでスライダーは押せない');
});

test('配線（ソース）: スライダーは showcase/ にあり（プレゼンモードは 12-17 廃止）、AfterDesign は LiveSteps の 3 か所のまま・sandbox は変えない', () => {
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.equal((steps.match(/<AfterDesign\b/g) ?? []).length, 3);
  assert.doesNotMatch(steps, /PresentTheater|プレゼンモードで見る/, '12-17 ユーザー判断でプレゼンモードは出さない');
  assert.match(steps, /<CompareSlider/);
  assert.match(steps, /const canSlider = !isNew && !isMobile && !!beforeHtml && !!view;/, 'R7');
  for (const f of ['CompareSlider.tsx', 'showcaseModel.ts']) assert.doesNotMatch(read(`src/features/present/live/showcase/${f}`), /dangerouslySetInnerHTML|\.innerHTML|allow-scripts/);
  assert.match(read('src/features/present/live/showcase/CompareSlider.tsx'), /clipPath: `inset\(0 \$\{100 - split\}% 0 0\)`/);
});

test('2026-12-17 ユーザー: 吹き出しの女性は提供画像（背景透過 webp・小さい）を飾りとして出す', async () => {
  const { readFileSync, statSync } = await import('node:fs');
  const src = readFileSync(new URL('../../src/features/present/live/showcase/DesignerSpeaker.tsx', import.meta.url), 'utf8');
  assert.match(src, /DESIGNER_PRESENTER_FILE = 'media\/designer-presenter\.webp'/);
  assert.match(src, /component="img"[^>]*alt=""[^>]*aria-hidden/);
  const size = statSync(new URL('../../public/media/designer-presenter.webp', import.meta.url)).size;
  assert.ok(size > 1000 && size < 100 * 1024, String(size));
});

test('2026-12-17 ユーザー: 番号を押すと案の画面もその箇所へ（CSS の scroll-snap を 1 秒だけ。選択なしは何も足さない）', async () => {
  const m = await import('../../src/features/present/live/showcase/showcaseModel.ts');
  assert.equal(m.hotspotScrollStyle(null), '');
  assert.equal(m.hotspotScrollStyle(9), '');
  const s = m.hotspotScrollStyle(2);
  assert.match(s, /scroll-snap-type:y mandatory;animation:hs-go 1s forwards/);
  assert.match(s, /@keyframes hs-go\{to\{scroll-snap-type:none\}\}/);
  assert.match(s, /\[data-hs="2"\]\{scroll-snap-align:start/);
  assert.doesNotMatch(s, /<script/);
  const html = '<html><body><div data-hs="2" class="relative">x</div></body></html>';
  assert.ok(m.injectHotspotStyle(html, 2, true).includes(s));
  assert.ok(!m.injectHotspotStyle(html, null, true).includes('scroll-snap'));
});
