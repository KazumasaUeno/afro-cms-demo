// 0.58.0 U2: After に今のサイトの画像を入れる（src/features/present/live/afterImages.ts と画面の配線）。
// docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md §5-9・§5-10・§11（AC1・AC3・AC4・AC5・AC8）・§16（L5/S8）。
// サーバー（U1）の出力は契約（PRESENT_AFTER_ATTRS）どおりの見本をここで作る（Before の <img data-pid>・afterHtml の data-pimg / data-pbg・src="data:,"）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  afterSrcDoc, shownAfterView, beforeImageTable, AFTER_PLACEHOLDER_IMG_SRC, AFTER_PLACEHOLDER_BG, placeholderStyleAttr, hasAfterParts, sniffDataUrl, beforeImagesOf, afterHtmlOf, AFTER_MOBILE_WIDTH, AFTER_TEXT, afterDownloadName,
} from '../../src/features/present/live/afterImages.ts';
import { frameAttrs } from '../../src/features/present/live/presentLiveModel.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { PRESENT_AFTER_CSP, PRESENT_AFTER_LIMITS, PRESENT_AFTER_PLACEHOLDER_SRC, isPresentAfterDataUrl } from '../../src/shared/ai/presentContract.ts';
import { importTsxSource } from './tsxBundle.mjs';

// 先頭のバイトが本物の形の data URL（中身はテスト用。PNG / JPEG / WebP の署名＋埋め草）
const PNG = (tag = 'A') => `data:image/png;base64,iVBORw0KGgoAAAANSUhEUg${tag.repeat(8)}`;
const JPEG = `data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ${'B'.repeat(8)}`;
const WEBP = `data:image/webp;base64,UklGRgAAAABXRUJQ${'C'.repeat(8)}`;
const LOGO = PNG('L');
const P1 = PNG('P');
const P2 = JPEG;

const IMAGES = [
  { id: 0, role: 'logo', w: 160, h: 40, bytes: LOGO.length },
  { id: 1, role: 'photo', w: 1200, h: 800, bytes: P1.length },
  { id: 2, role: 'photo', w: 800, h: 600, bytes: P2.length },
  { id: 3, role: 'skip', w: 10, h: 10, bytes: 10 },
  { id: 4, role: 'illustration', w: 4000, h: 2001, bytes: WEBP.length }, // 画素の上限（8,000,000）を超える
  { id: 5, role: 'illustration', w: 400, h: 400, bytes: WEBP.length },
];
const BEFORE = `<!DOCTYPE html><html><head><style>.x{background:url(x)} /* <img data-pid="9" src="${PNG('Z')}"> */</style></head><body>
<header><img data-pid="0" src="${LOGO}" alt="ロゴ"></header>
<img alt='写真 > 1' data-pid="1" src="${P1}">
<img src="${P2}" data-pid=2 class=a>
<img data-pid="3" src="${PNG('S')}"><img data-pid="4" src="${WEBP}"><img data-pid="5" src="${WEBP}">
<img data-pid="1" src="${P1}">
</body></html>`;

const AFTER = (body) => `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><style>img{background:#e5e7eb}</style></head><body>${body}</body></html>`;
const srcs = (html) => [...html.matchAll(/<img\b[^>]*>/g)].map((m) => (/\ssrc="([^"]*)"/.exec(m[0]) ?? [])[1] ?? null);

test('AC1: data-pimg の枠に Before の画像（ID が同じもの）が入る・余った枠はプレースホルダー', () => {
  const v = afterSrcDoc(AFTER('<header><img data-pimg="0" src="data:," alt="logo"></header><img data-pimg="1" src="data:,"><img data-pimg="2" src="data:,"/><img data-pimg="5" src="data:,"><img data-pimg="" src="data:,">'), BEFORE, IMAGES);
  assert.ok(v);
  assert.deepEqual(srcs(v.html), [LOGO, P1, P2, WEBP, AFTER_PLACEHOLDER_IMG_SRC]);
  assert.equal(v.swapped, 4);
  assert.equal(v.slots, 5);
  assert.match(v.html, /<img data-pimg="2"  src="[^"]+"\/>/, '自己終了タグの形を保つ');
  assert.ok(v.html.startsWith('<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy"'), 'サーバーの CSP meta はそのまま');
});

test('AC1: data-pbg（CSS の背景）にも入れる・既存の style は残す（12-08 は対象外だがサーバーが付けたら動く）', () => {
  const v = afterSrcDoc(AFTER('<div data-pbg="1" style="color:red;">a</div><section data-pbg="3">b</section>'), BEFORE, IMAGES);
  assert.equal(v.swapped, 1);
  assert.ok(v.html.includes(`<div data-pbg="1" style="color:red;background-image:url(&quot;${P1}&quot;)">a</div>`), '印が無い古い形は末尾に足す');
  assert.match(v.html, /<section data-pbg="3">b<\/section>/, 'skip の ID は何もしない');
});

test('C1: data-pbg の印 url(data:,) だけを画像に置き換える（サーバーのグラデーション・background-size 等は残す）。data-pbg="" は触らない', () => {
  const grad = 'background-image:linear-gradient(rgba(0,0,0,.4), rgba(0,0,0,.4)), url(data:,);background-size:cover;background-position:center;background-repeat:no-repeat';
  const empty = '<div data-pbg="" style="background-image:none;background:#e5e7eb">e</div>';
  const v = afterSrcDoc(AFTER(`<section data-pbg="1" style="${grad}">a</section>${empty}<p data-pbg='2' style='${grad}'>c</p>`), BEFORE, IMAGES);
  assert.equal(v.swapped, 2);
  const kept = (src) => `background-image:linear-gradient(rgba(0,0,0,.4), rgba(0,0,0,.4)), url(&quot;${src}&quot;);background-size:cover;background-position:center;background-repeat:no-repeat`;
  assert.ok(v.html.includes(`<section data-pbg="1" style="${kept(P1)}">a</section>`), 'グラデーションは残り、印だけが画像になる');
  assert.ok(v.html.includes(`<p data-pbg='2' style='${kept(P2)}'>c</p>`), '一重引用符の属性もそのまま');
  assert.ok(v.html.includes(empty), 'data-pbg="" は元のまま');
  assert.doesNotMatch(v.html, /url\(data:,\)/, '置き換えた枠に印は残らない');
});

test('C2: data-pbg の style の実体参照を二重にしない（&quot; は &amp;quot; にならない）', () => {
  const v = afterSrcDoc(AFTER('<div data-pbg="1" style="font-family:&quot;Example Font&quot;;background-image:url(data:,)">a</div><div data-pbg="2" style="font-family:&quot;Example Font&quot;">b</div>'), BEFORE, IMAGES);
  assert.equal(v.swapped, 2);
  assert.ok(v.html.includes(`style="font-family:&quot;Example Font&quot;;background-image:url(&quot;${P1}&quot;)"`), '印を置き換える形');
  assert.ok(v.html.includes(`style="font-family:&quot;Example Font&quot;;background-image:url(&quot;${P2}&quot;)"`), '印が無い形も同じ');
  assert.doesNotMatch(v.html, /&amp;quot;/);
});

test('C1（受入）: プレースホルダーの枠は透明な PNG ＋ 灰色の背景（data:, は読み込みに失敗して Chrome が壊れた画像のアイコンを出す）', () => {
  assert.notEqual(AFTER_PLACEHOLDER_IMG_SRC, PRESENT_AFTER_PLACEHOLDER_SRC);
  assert.equal(isPresentAfterDataUrl(AFTER_PLACEHOLDER_IMG_SRC), true);
  assert.equal(sniffDataUrl(AFTER_PLACEHOLDER_IMG_SRC), true, '先頭のバイトも PNG');
  assert.equal(AFTER_PLACEHOLDER_BG, 'background-color:#e5e7eb');
  const v = afterSrcDoc(AFTER(`<img data-pimg="0" src="data:," style="width:40px"><img data-pimg="9" src="data:,"><img data-pimg="" src="data:," style='font-family:&quot;X&quot;'><img data-pimg="7" style=height:3px src="data:,"/>`), BEFORE, IMAGES);
  assert.equal(v.swapped, 1);
  assert.equal(v.slots, 4);
  assert.deepEqual(srcs(v.html), [LOGO, AFTER_PLACEHOLDER_IMG_SRC, AFTER_PLACEHOLDER_IMG_SRC, AFTER_PLACEHOLDER_IMG_SRC]);
  assert.doesNotMatch(v.html, /src="data:,"/);
  assert.ok(v.html.includes('<img data-pimg="0"  style="width:40px" src="'), '置き換えた枠の style はそのまま');
  assert.ok(v.html.includes(`<img data-pimg="9"  src="${AFTER_PLACEHOLDER_IMG_SRC}" style="${AFTER_PLACEHOLDER_BG}">`), 'style が無ければ足す');
  assert.ok(v.html.includes(`style='font-family:&quot;X&quot;;${AFTER_PLACEHOLDER_BG}'`), '既存の style の末尾に足す・実体参照を二重にしない（C2 と同じ）');
  assert.ok(v.html.includes(`style="height:3px;${AFTER_PLACEHOLDER_BG}"`), '引用符なしの style は二重引用符で囲む');
  assert.doesNotMatch(v.html, /&amp;quot;/);
  assert.equal(placeholderStyleAttr('color:red;', '"'), `style="color:red;${AFTER_PLACEHOLDER_BG}"`);
});

test('AC8: 写真 1 枚を使うのは PRESENT_AFTER_LIMITS.photoUses 回まで（超えたらプレースホルダー）', () => {
  const v = afterSrcDoc(AFTER('<img data-pimg="1" src="data:,"><img data-pimg="1" src="data:,"><img data-pimg="1" src="data:,">'), BEFORE, IMAGES);
  assert.equal(PRESENT_AFTER_LIMITS.photoUses, 2);
  assert.deepEqual(srcs(v.html), [P1, P1, AFTER_PLACEHOLDER_IMG_SRC]);
  assert.equal(v.swapped, 2);
});

test('AC5（L5/S8）: skip・未登録・画素の上限超えの ID は使わない', () => {
  const v = afterSrcDoc(AFTER('<img data-pimg="3" src="data:,"><img data-pimg="4" src="data:,"><img data-pimg="7" src="data:,"><img data-pimg="9" src="data:,"><img data-pimg="01x" src="data:,">'), BEFORE, IMAGES);
  assert.deepEqual(srcs(v.html), Array(5).fill(AFTER_PLACEHOLDER_IMG_SRC));
  assert.equal(v.swapped, 0);
  assert.equal(v.slots, 5);
  assert.equal(beforeImageTable(BEFORE, new Set([0, 1, 2, 3, 4, 5, 9])).has(9), false, '<style> の中の文字列の <img> は拾わない');
});

test('AC5（L5）: 属性名は完全一致だけ（data-pimgx・x-data-pimg・data-pid2 は使わない）', () => {
  const before = `<img data-pid2="0" src="${LOGO}"><img x-data-pid="1" src="${P1}">`;
  assert.equal(beforeImageTable(before, new Set([0, 1])).size, 0);
  const v = afterSrcDoc(AFTER('<img data-pimgx="0" src="https://lh3.googleusercontent.com/a"><img x-data-pimg="1" src="data:,">'), BEFORE, IMAGES);
  assert.equal(v.swapped, 0);
  assert.equal(v.slots, 0, '枠と見なさない（サーバーが付けた属性だけが枠）');
});

test('AC5（S8）: Before の src は png・jpeg・webp の base64 で、先頭のバイトが宣言と一致するものだけ', () => {
  assert.equal(sniffDataUrl(LOGO), true);
  assert.equal(sniffDataUrl(JPEG), true);
  assert.equal(sniffDataUrl(WEBP), true);
  assert.equal(sniffDataUrl('data:image/png;base64,/9j/4AAQSkZJRgABAQ'), false, 'png と宣言して中身が JPEG');
  assert.equal(sniffDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(sniffDataUrl('data:image/gif;base64,R0lGODlhAQABAAAAACw='), false);
  assert.equal(sniffDataUrl('https://example.com/a.png'), false);
  assert.equal(sniffDataUrl('data:image/png;base64,iVBORw0KGgo"onerror="x'), false);
  const before = `<img data-pid="0" src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="><img data-pid="1" src="https://x.example/p.png"><img data-pid="2" src="data:image/png;base64,/9j/4AAQSkZJRgABAQ">`;
  assert.equal(beforeImageTable(before, new Set([0, 1, 2])).size, 0);
});

test('AC5: 同じ ID に違う src があれば、その ID は使わない（取り違えを出さない）', () => {
  const before = `<img data-pid="1" src="${P1}"><img data-pid="1" src="${PNG('Q')}">`;
  assert.equal(beforeImageTable(before, new Set([1])).has(1), false);
});

test('枠の src・srcset・sizes を消してから入れる（Stitch の外部 URL を残さない・srcset が src より優先されるのを防ぐ）', () => {
  const v = afterSrcDoc(AFTER('<img src="https://lh3.googleusercontent.com/x" srcset="https://a 1x, https://b 2x" sizes="100vw" data-pimg="0" alt="logo"><img data-pimg="" src="https://lh3.googleusercontent.com/y">'), BEFORE, IMAGES);
  assert.doesNotMatch(v.html, /googleusercontent|srcset|sizes=/);
  assert.deepEqual(srcs(v.html), [LOGO, AFTER_PLACEHOLDER_IMG_SRC]);
  assert.match(v.html, /alt="logo"/);
});

test('コメントの中の <img data-pimg> は枠にしない', () => {
  const v = afterSrcDoc(AFTER('<!-- <img data-pimg="0" src="data:,"> --><p>x</p>'), BEFORE, IMAGES);
  assert.equal(v.slots, 0);
  assert.match(v.html, /<!-- <img data-pimg="0" src="data:,"> -->/);
});

test('AC4: 材料が欠けたら null（今のスクリーンショット表示に戻る。エラーは出さない）', () => {
  const after = AFTER('<img data-pimg="0" src="data:,">');
  for (const a of [undefined, null, '', 1, {}]) assert.equal(afterSrcDoc(a, BEFORE, IMAGES), null, `afterHtml=${String(a)}`);
  for (const b of [undefined, null, '']) assert.equal(afterSrcDoc(after, b, IMAGES), null, `beforeHtml=${String(b)}`);
  // 0.58.0 より前の run（aigran 12-03 等）は beforeImages が無い
  for (const im of [undefined, null, 'x', [{ id: 0, role: 'logo' }], [{ id: 0, role: 'banner', w: 1, h: 1, bytes: 1 }], [{ ...IMAGES[0] }, { ...IMAGES[0] }]]) {
    assert.equal(afterSrcDoc(after, BEFORE, im), null, `beforeImages=${JSON.stringify(im)}`);
  }
  assert.equal(afterSrcDoc(`${after}<script>alert(1)</script>`, BEFORE, IMAGES), null, 'script が残った afterHtml は使わない（多重の防御）');
  assert.equal(afterSrcDoc('x'.repeat(PRESENT_AFTER_LIMITS.srcdocBytes + 1), BEFORE, IMAGES), null, 'srcdoc の上限を超える afterHtml');
  assert.equal(hasAfterParts(after, BEFORE, IMAGES), true);
  assert.equal(hasAfterParts(null, BEFORE, IMAGES), false);
  assert.equal(hasAfterParts(after, BEFORE, undefined), false);
});

test('AC8: srcdoc の上限（PRESENT_AFTER_LIMITS.srcdocBytes）を超える分の枠はプレースホルダー', () => {
  const big = (tag) => `data:image/png;base64,iVBORw0KGgoAAAANSUhEUg${tag.repeat(5 * 1024 * 1024)}`;
  const A = big('A');
  const B = big('B');
  const images = [{ id: 0, role: 'photo', w: 800, h: 600, bytes: A.length }, { id: 1, role: 'photo', w: 800, h: 600, bytes: B.length }];
  const before = `<img data-pid="0" src="${A}"><img data-pid="1" src="${B}">`;
  const v = afterSrcDoc(AFTER('<img data-pimg="0" src="data:,"><img data-pimg="1" src="data:,"><img data-pimg="0" src="data:,">'), before, images);
  assert.equal(v.swapped, 2);
  assert.equal(srcs(v.html)[2], AFTER_PLACEHOLDER_IMG_SRC);
  assert.ok(v.html.length <= PRESENT_AFTER_LIMITS.srcdocBytes);
});

test('通信口（presentApi の toRun / toVariant）: beforeImages は形を確かめたものだけ・afterHtml は文字列で上限以内だけ', () => {
  assert.deepEqual(beforeImagesOf(IMAGES), IMAGES);
  for (const x of [undefined, null, 'x', [{ id: -1, role: 'logo', w: 1, h: 1, bytes: 1 }]]) assert.equal(beforeImagesOf(x), null);
  assert.equal(afterHtmlOf('<p>a</p>'), '<p>a</p>');
  for (const x of [undefined, null, '', 5, 'x'.repeat(PRESENT_AFTER_LIMITS.srcdocBytes + 1)]) assert.equal(afterHtmlOf(x), null);
});

test('After の iframe: sandbox="" ・srcdoc の先頭（DOCTYPE の直後）に PRESENT_AFTER_CSP の meta', () => {
  const v = afterSrcDoc(AFTER('<img data-pimg="0" src="data:,">'), BEFORE, IMAGES);
  const a = frameAttrs('after', v.html, '案1');
  assert.equal(a.sandbox, '');
  assert.ok(a.srcDoc.startsWith(`<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP.replace(/'/g, "'")}">`));
});

const base = { by: 'u', expireAt: 9, attempt: 0, errorCode: null, execToken: null, leaseUntil: null, checkStatus: 'ok', check: { reflects: 'ok', concerns: [], unknownFacts: [] }, html: '<p>A</p>' };
const SITE_AFTER = AFTER('<header><img data-pimg="0" src="data:,"></header><img data-pimg="1" src="data:,">');
const variantsOf = (afterHtml0, afterHtml1) => [
  { ...base, index: 0, status: 'ready', screenshot: { mime: 'image/png', bytes: 10, chunks: 1 }, afterHtml: afterHtml0 },
  { ...base, index: 1, status: 'ready', screenshot: { mime: 'image/png', bytes: 10, chunks: 1 }, afterHtml: afterHtml1 },
];
const runOf = (o = {}) => ({ targetHost: 'ex.example', outline: { title: 'T', headings: [], nav: [], body: '' }, brief: null, beforeImages: IMAGES, ...o });
const shots = { 0: 'blob:http://localhost/s0', 1: 'blob:http://localhost/s1' };
const noop = () => undefined;

async function renderBA(props) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep } = await importTsxSource('export { BeforeAfterStep } from "@/features/present/live/LiveSteps";');
  return renderToStaticMarkup(createElement(BeforeAfterStep, { beforeHtml: BEFORE, shots, chosen: 0, ready: [0, 1], onChoose: noop, onBack: noop, ...props }));
}

test('AC1 画面: After 欄は今のサイトの画像を入れた iframe（sandbox=""・CSP meta）。0.59.0: 「元のデザイン」との切り替えは出さない', async () => {
  const html = await renderBA({ run: runOf(), variants: variantsOf(SITE_AFTER, null) });
  const iframes = html.match(/<iframe[^>]*>/g) ?? [];
  assert.equal(iframes.length, 2, 'Before と After');
  const after = iframes.find((f) => /今のサイトの画像/.test(f));
  assert.ok(after, 'After の iframe');
  assert.match(after, /sandbox=""/);
  assert.doesNotMatch(after, /allow-/);
  assert.match(after, /srcDoc="&lt;!DOCTYPE html&gt;&lt;meta http-equiv=&quot;Content-Security-Policy&quot; content=&quot;default-src &#x27;none&#x27;/);
  assert.doesNotMatch(after, /\ssrc="/);
  assert.match(after, new RegExp(AFTER_TEXT.site));
  assert.doesNotMatch(html, /元のデザイン|value="site"|value="original"/, '切り替えはない');
  // 0.71.0: 案のカード（role=group「比べる案」）のサムネイルは screenshot を使う。After の枠にスクリーンショットを出さない、は枠の側で確かめる（カードを除く）
  const withoutCards = html.replace(/<div[^>]*aria-label="比べる案"[\s\S]*?<\/div>/, '');
  assert.doesNotMatch(withoutCards, /<img[^>]*src="blob:http:\/\/localhost\/s0"/, 'スクリーンショットを出さない');
});

test('AC4 画面: afterHtml が無い案・古い run（beforeImages なし）・Before HTML なしは、今のスクリーンショット表示（切り替えも出さない）', async () => {
  for (const props of [
    { run: runOf(), variants: variantsOf(null, null) },
    { run: runOf({ beforeImages: undefined }), variants: variantsOf(SITE_AFTER, null) },
    { run: runOf(), variants: variantsOf(SITE_AFTER, null), beforeHtml: null },
  ]) {
    const html = await renderBA(props);
    assert.match(html, /<img[^>]*src="blob:http:\/\/localhost\/s0"/);
    assert.doesNotMatch(html, /今のサイトの画像/);
    assert.ok((html.match(/<iframe/g) ?? []).length <= 1, 'iframe は Before だけ（あれば）');
  }
});

test('0.59.0 shownAfterView: 組み立てられて 1 枚以上入れたときだけ HTML（0 枚・null はスクリーンショット）', () => {
  assert.equal(shownAfterView(null), null);
  assert.equal(shownAfterView({ html: '<p>a</p>', swapped: 0, slots: 2, crops: 0 }), null);
  const v = { html: '<p>a</p>', swapped: 1, slots: 2, crops: 0 };
  assert.equal(shownAfterView(v), v);
});

test('0.59.0 画面: 置き換えた枚数が 0 の案は Stitch のスクリーンショット（灰色の枠の HTML は出さない・切り替えも出さない）', async () => {
  const html = await renderBA({ run: runOf(), variants: variantsOf(AFTER('<img data-pimg="3" src="data:,">'), null) });
  assert.match(html, /<img[^>]*src="blob:http:\/\/localhost\/s0"/);
  assert.equal((html.match(/<iframe/g) ?? []).length, 1, 'iframe は Before だけ');
  assert.doesNotMatch(html, /今のサイトの画像|元のデザイン|value="original"/);
  const noShot = await renderBA({ run: runOf(), variants: variantsOf(AFTER('<img data-pimg="3" src="data:,">'), null), shots: {} });
  assert.match(noShot.match(/<[^>]*aria-label="新しいデザインを全画面で見る"[^>]*>/)[0], /disabled/, 'スクショも無ければ空の全画面を開かない');
});

test('U-3: brief.device が mobile の案は 390px で描く（パソコン向けは今までどおり 1280px から縮小）', async () => {
  assert.equal(AFTER_MOBILE_WIDTH, 390);
  const { fixedFrameScale } = await importTsxSource('export { fixedFrameScale } from "@/features/present/live/LiveFrame";');
  assert.deepEqual(fixedFrameScale(780, 390), { width: 390, scale: 1, left: 195 }, '広い欄は等倍で中央');
  assert.deepEqual(fixedFrameScale(195, 390), { width: 390, scale: 0.5, left: 0 }, '狭い欄は縮小');
  assert.deepEqual(fixedFrameScale(0, 390), { width: 390, scale: 1, left: 0 });
  const { readFileSync } = await import('node:fs');
  const steps = readFileSync(new URL('../../src/features/present/live/LiveSteps.tsx', import.meta.url), 'utf8');
  assert.match(steps, /fixedWidth=\{device === 'mobile' \? AFTER_MOBILE_WIDTH : undefined\}/);
  assert.match(steps, /device: run\.brief\?\.device === 'mobile' \? 'mobile' : 'desktop'/);
});

test('全画面（Before/After。0.60.0 で 3 案の一覧はなし）: After の HTML だけの案（スクリーンショットなし）も開ける・配線', async () => {
  const { readFileSync } = await import('node:fs');
  const steps = readFileSync(new URL('../../src/features/present/live/LiveSteps.tsx', import.meta.url), 'utf8');
  assert.match(steps, /const viewable = VARIANT_ORDER\.filter\(\(i\) => ready\.includes\(i\) && showable\(i\)\)/, '前後は案ボタンと同じ順（案1→2→3）');
  assert.match(steps, /<AfterDesign key=\{full\}/);
  assert.match(steps, /const after = afterPartsOf\(run, beforeHtml\)/);
  const api = readFileSync(new URL('../../src/features/present/live/presentApi.ts', import.meta.url), 'utf8');
  assert.match(api, /beforeImages: beforeImagesOf\(d\.beforeImages\)/);
  assert.match(api, /afterHtml: afterHtmlOf\(d\.afterHtml\)/);
  const html = await renderBA({ run: runOf(), variants: variantsOf(SITE_AFTER, null), shots: {} });
  assert.match(html, /aria-label="新しいデザインを全画面で見る"(?![^>]*disabled)/, 'スクショが無くても After の HTML があれば全画面を押せる');
  assert.doesNotMatch(html, /元のデザイン/, '切り替えは出さない');
});

test('C3: After の HTML が組み立てられない案（afterSrcDoc が null）でスクリーンショットも無ければ、全画面を押せない', async () => {
  const bad = AFTER('<script>x</script><img data-pimg="1" src="data:,">');
  assert.equal(hasAfterParts(bad, BEFORE, IMAGES), true, '材料はそろっている');
  assert.equal(afterSrcDoc(bad, BEFORE, IMAGES), null, 'でも組み立てられない');
  const html = await renderBA({ run: runOf(), variants: variantsOf(bad, null), shots: {} });
  assert.match(html, /<[^>]*aria-label="新しいデザインを全画面で見る"[^>]*>/);
  const btn = html.match(/<[^>]*aria-label="新しいデザインを全画面で見る"[^>]*>/)[0];
  assert.match(btn, /disabled/, '空の全画面を開かない');
  const ok = await renderBA({ run: runOf(), variants: variantsOf(SITE_AFTER, null), shots: {} });
  assert.doesNotMatch(ok.match(/<[^>]*aria-label="新しいデザインを全画面で見る"[^>]*>/)[0], /disabled/);
});

test('見本の通信口: run に beforeImages、案1・案2 に afterHtml（案3 は無し＝古い案と同じ）。Before と組み合わせると画像が入る', async () => {
  const q = [];
  const flush = () => { while (q.length) q.shift()(); };
  const port = createMockPresentPort({ schedule: (fn) => q.push(fn), now: () => 1_000 });
  const { runId } = await port.start({ requestId: 'req000009', url: 'https://example.com' });
  let run = null;
  let vars = [];
  port.watchRun(runId, (r) => { run = r; });
  port.watchVariants(runId, (v) => { vars = v; });
  flush();
  const { PRESENT_QUESTIONS } = await import('../../src/shared/ai/presentContract.ts');
  const { setChoices, hearingReady } = await import('../../src/features/present/live/presentLiveModel.ts');
  let all = {};
  for (const qq of PRESENT_QUESTIONS) if (qq.required) all = setChoices(all, qq, [qq.options[0].label]);
  await port.submitHearing({ runId, answers: hearingReady(all) });
  flush();
  const before = await port.loadBefore(runId);
  assert.ok(Array.isArray(run.beforeImages));
  assert.equal(vars[2].afterHtml, null);
  const v = afterSrcDoc(vars[0].afterHtml, before, run.beforeImages);
  assert.ok(v && v.swapped >= 3, `swapped=${v?.swapped}`);
  assert.ok(v.html.includes(AFTER_PLACEHOLDER_IMG_SRC), 'skip と割り当てなしの枠はプレースホルダー');
  assert.doesNotMatch(v.html, /src="data:,"/, '壊れた画像のアイコンになる印 data:, は srcdoc に残さない（受入 C1）');
  assert.doesNotMatch(vars[0].afterHtml, /<script|https?:\/\//);
});

test('afterDownloadName: ホスト-案N(-スマホ).html（www を外す・ファイル名に使えない字を消す・無ければ proposal）', () => {
  assert.equal(afterDownloadName('www.Bordertech.co.jp', 0, false), 'bordertech.co.jp-案1.html');
  assert.equal(afterDownloadName('aigran-recruit.net', 2, true), 'aigran-recruit.net-案3-スマホ.html');
  assert.equal(afterDownloadName('a/b\\c:d', 1, false), 'abcd-案2.html');
  assert.equal(afterDownloadName(null, 0, false), 'proposal-案1.html');
});

test('0.69.0 image2html: AI の写真（img[data-i2h-crop]＋検査に通る data:image）だけのページは Before・お客様の写真が無くても出す（アニメーションを残す）', () => {
  const body = `<style>@keyframes up{from{opacity:0}to{opacity:1}}</style><img data-i2h-crop="1" src="${WEBP}"><img data-i2h-crop="1" src="${PNG('K')}">`;
  const v = afterSrcDoc(AFTER(body), null, null, null);
  assert.ok(v);
  assert.equal(v.crops, 2);
  assert.equal(v.swapped, 0);
  assert.ok(v.html.includes('@keyframes up'));
  assert.equal(shownAfterView(v), v);
  assert.equal(hasAfterParts(AFTER(body), null, null, null), true);
});

test('0.69.0 image2html: 偽の印（src が data:image でない・先頭のバイトが違う）・印なしは数えない。stitch/gemini（印なし）は今までどおり null / 非表示', () => {
  assert.equal(afterSrcDoc(AFTER('<img data-i2h-crop="1" src="https://example.com/a.png">'), null, null, null), null);
  assert.equal(afterSrcDoc(AFTER(`<img data-i2h-crop="1" src="data:image/png;base64,${'A'.repeat(40)}">`), null, null, null), null);
  assert.equal(afterSrcDoc(AFTER(`<img src="${WEBP}">`), null, null, null), null);
  assert.equal(hasAfterParts(AFTER('<p>x</p>'), null, null, null), false);
  const v = afterSrcDoc(AFTER(`<img data-pimg="3" src="data:,">`), BEFORE, IMAGES, null);
  assert.equal(v.crops, 0);
  assert.equal(shownAfterView(v), null);
});
