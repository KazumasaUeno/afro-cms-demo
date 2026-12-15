// ライブ提案の PDF（PRESENT_LIVE_PLAN AC6・AC18・§7。2026-12-08 ユーザー決定: 3 案の After だけ・画面と同じ After・長いページは複数ページ）。
// 入れる案の順・失敗した案は飛ばす・画面と同じ HTML（afterSrcDoc → shownAfterView → frameSrcDoc）・無ければスクリーンショット・ページの分け方・割り付け・
// 描画は script を動かさない iframe（sandbox に allow-scripts なし）で CSP を残す・入口が重い部品を静的に読まないこと。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  presentPdfSources, presentPdfLayout, pageSliceHeight, pageOverlap, splitPages, presentPdfPageLabel, isTruncated, neutralizeCss, listenersRunIn, imageDataUrl, bytesToBase64, presentPdfFileName,
  wrapLines, presentPdfDescBlock, PRESENT_PDF_DESC, PT_MM,
  PRESENT_PDF_ERROR_MESSAGE, PRESENT_PDF_MAX_PAGES_PER_VARIANT, PRESENT_PDF_OVERLAP_PX, PDF_DESKTOP_WIDTH,
} from '../../src/features/present/live/pdf/presentPdfDoc.ts';
import { afterSrcDoc, shownAfterView, AFTER_MOBILE_WIDTH } from '../../src/features/present/live/afterImages.ts';
import { frameSrcDoc, buildPdfInput, pendingShots, PDF_SHOT_WAIT_MS, LIVE_TEXT } from '../../src/features/present/live/presentLiveModel.ts';
import { PRESENT_AFTER_CSP, PRESENT_SIZE_LIMITS } from '../../src/shared/ai/presentContract.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

// 今のサイトの画像（presentAfterImages.test.mjs と同じ形の見本）
const LOGO = `data:image/png;base64,iVBORw0KGgoAAAANSUhEUg${'L'.repeat(8)}`;
const P1 = `data:image/png;base64,iVBORw0KGgoAAAANSUhEUg${'P'.repeat(8)}`;
const IMAGES = [
  { id: 0, role: 'logo', w: 160, h: 40, bytes: LOGO.length },
  { id: 1, role: 'photo', w: 1200, h: 800, bytes: P1.length },
];
const BEFORE = `<!DOCTYPE html><html><body><img data-pid="0" src="${LOGO}"><img data-pid="1" src="${P1}"></body></html>`;
const AFTER = (body) => `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"></head><body>${body}</body></html>`;
const SITE_AFTER = AFTER('<header><img data-pimg="0" src="data:,"></header><img data-pimg="1" src="data:,"><p>案</p>');
const NO_SWAP_AFTER = AFTER('<img data-pimg="" src="data:,">'); // 画像が 1 枚も入らない → 画面はスクリーンショット

function input(over = {}) {
  return {
    targetHost: 'example.com', createdAt: Date.UTC(2026, 11, 8, 3), device: 'desktop', beforeHtml: BEFORE, beforeImages: IMAGES,
    variants: [
      { index: 0, ok: true, afterHtml: SITE_AFTER, screenshot: PNG },
      { index: 1, ok: true, afterHtml: SITE_AFTER, screenshot: PNG },
      { index: 2, ok: true, afterHtml: SITE_AFTER, screenshot: PNG },
    ],
    ...over,
  };
}

test('AC1: 入るのは案1→案3 の After だけ（順は index。並びが逆でも）', () => {
  const v = input().variants;
  const s = presentPdfSources(input({ variants: [v[2], v[0], v[1]] }));
  assert.deepEqual(s.map((x) => [x.index, x.kind]), [[0, 'html'], [1, 'html'], [2, 'html']]);
});

test('AC1: 作成できなかった案・無い案は飛ばす（空のページを作らない）。0 案なら空', () => {
  const v = input().variants;
  assert.deepEqual(presentPdfSources(input({ variants: [v[0], { ...v[1], ok: false }] })).map((x) => x.index), [0]);
  assert.deepEqual(presentPdfSources(input({ variants: [] })), []);
  assert.deepEqual(presentPdfSources(input({ variants: [{ ...v[0], ok: false }] })), []);
});

test('AC2: After は画面と同じ HTML（afterSrcDoc → shownAfterView → frameSrcDoc の CSP meta）。今のサイトの画像が入っている', () => {
  const [s] = presentPdfSources(input());
  const view = shownAfterView(afterSrcDoc(SITE_AFTER, BEFORE, IMAGES));
  assert.equal(s.kind, 'html');
  assert.equal(s.srcdoc, frameSrcDoc(view.html, 'after'), 'LiveFrame kind="after" と同じ srcdoc');
  assert.ok(s.srcdoc.includes(LOGO) && s.srcdoc.includes(P1), 'ロゴと写真');
  assert.ok(s.srcdoc.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"'), 'CSP は先頭');
});

test('AC2: 画面がスクリーンショットに戻る案（afterHtml なし・画像が 1 枚も入らない・材料なし）は PDF もスクリーンショット。どちらも無い案は飛ばす', () => {
  const v = input().variants;
  const s = presentPdfSources(input({ variants: [{ ...v[0], afterHtml: null }, { ...v[1], afterHtml: NO_SWAP_AFTER, screenshot: JPEG }, { ...v[2], afterHtml: null, screenshot: null }] }));
  assert.deepEqual(s.map((x) => [x.index, x.kind]), [[0, 'image'], [1, 'image']]);
  assert.equal(s[0].dataUrl, `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
  assert.ok(s[1].dataUrl.startsWith('data:image/jpeg;base64,'));
  assert.deepEqual(presentPdfSources(input({ beforeImages: null })).map((x) => x.kind), ['image', 'image', 'image'], '古い run（beforeImages なし）');
  assert.deepEqual(presentPdfSources(input({ beforeHtml: null })).map((x) => x.kind), ['image', 'image', 'image'], 'Before の HTML なし');
  assert.deepEqual(presentPdfSources(input({ variants: [{ ...v[0], afterHtml: null, screenshot: SVG }] })), [], 'SVG は画像にしない');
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

test('AC3 割り付け: スマホ向けは A4 縦・390px を 105mm、パソコン向けは A4 横・1280px を 277mm（画面と同じ描画幅）', () => {
  const m = presentPdfLayout('mobile');
  assert.equal(m.orientation, 'portrait');
  assert.equal(m.renderWidth, AFTER_MOBILE_WIDTH);
  assert.ok(m.contentX + m.contentW <= m.pageW && m.contentY + m.contentH <= m.pageH && m.labelY + m.labelH <= m.contentY);
  // 16px の本文が 10pt 以上（1pt = 0.3528mm）
  assert.ok((16 * m.contentW) / m.renderWidth / 0.3528 >= 10);
  const d = presentPdfLayout('desktop');
  assert.equal(d.orientation, 'landscape');
  assert.equal(d.renderWidth, PDF_DESKTOP_WIDTH);
  assert.ok(d.contentX + d.contentW <= d.pageW && d.contentY + d.contentH <= d.pageH && d.labelY + d.labelH <= d.contentY);
  assert.ok((16 * d.contentW) / d.renderWidth / 0.3528 >= 9);
  assert.match(read('src/features/present/live/LiveFrame.tsx'), new RegExp(`BEFORE_DESKTOP_WIDTH = ${PDF_DESKTOP_WIDTH};`), '画面のパソコン幅と同じ');
  assert.equal(pageSliceHeight(m, 390), Math.floor((m.contentH / m.contentW) * 390));
  assert.ok(Math.abs(pageSliceHeight(d, 2560) - 2 * pageSliceHeight(d, 1280)) <= 1, 'スクリーンショットは幅に比例');
});

test('AC3 ページの分け方（純粋関数）: 縮めずに切る・最後は残りだけ・重なり・上限・不正値', () => {
  assert.deepEqual(splitPages(2500, 1000), [{ y: 0, h: 1000 }, { y: 1000, h: 1000 }, { y: 2000, h: 500 }]);
  assert.deepEqual(splitPages(1000, 1000), [{ y: 0, h: 1000 }]);
  assert.deepEqual(splitPages(400, 1000), [{ y: 0, h: 400 }]);
  assert.deepEqual(splitPages(2000, 1000, 32), [{ y: 0, h: 1000 }, { y: 968, h: 1000 }, { y: 1936, h: 64 }]);
  assert.deepEqual(splitPages(1968, 1000, 32), [{ y: 0, h: 1000 }, { y: 968, h: 1000 }], '重なりで収まれば余分なページを作らない');
  assert.deepEqual(splitPages(3000, 100, 80).slice(0, 2), [{ y: 0, h: 100 }, { y: 50, h: 100 }], '重なりはページの半分まで');
  assert.equal(splitPages(1e7, 1000).length, PRESENT_PDF_MAX_PAGES_PER_VARIANT);
  for (const [t, s] of [[0, 1000], [-5, 1000], [NaN, 1000], [1000, 0], [1000, NaN]]) assert.deepEqual(splitPages(t, s), [], `${t}/${s}`);
  // 全部のページで切れ目なく覆う（重なりあり）
  const pages = splitPages(7777, 1006, 32);
  assert.equal(pages[0].y, 0);
  assert.equal(pages.at(-1).y + pages.at(-1).h, 7777);
  for (let i = 1; i < pages.length; i++) assert.ok(pages[i].y <= pages[i - 1].y + pages[i - 1].h);
  assert.equal(pageOverlap(presentPdfLayout('mobile'), 390), PRESENT_PDF_OVERLAP_PX);
  assert.equal(pageOverlap(presentPdfLayout('mobile'), 780), PRESENT_PDF_OVERLAP_PX * 2);
});

test('ラベルは「案N　p / q」。上限で切った案は最後のページに「（以降省略）」（C-1）', () => {
  assert.equal(presentPdfPageLabel(0, 1, 3), '案1　1 / 3');
  assert.equal(presentPdfPageLabel(2, 4, 4), '案3　4 / 4');
  const pages = splitPages(1e6, 1000);
  assert.equal(isTruncated(1e6, pages), true);
  assert.equal(isTruncated(2500, splitPages(2500, 1000)), false);
  assert.equal(isTruncated(2000, splitPages(2000, 1000, 32)), false);
  assert.equal(isTruncated(10, []), false);
  assert.equal(presentPdfPageLabel(0, 20, 20, true), '案1　20 / 20（以降省略）');
  assert.equal(presentPdfPageLabel(0, 19, 20, true), '案1　19 / 20');
});

test('C-3: HTML の案にもその案のスクリーンショットを添える（描けなければそれを使う）。無ければ null', () => {
  const v = input().variants;
  const [a, b] = presentPdfSources(input({ variants: [v[0], { ...v[1], screenshot: null }] }));
  assert.equal(a.fallbackDataUrl, `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
  assert.equal(b.fallbackDataUrl, null);
  const render = read('src/features/present/live/pdf/presentPdfRender.ts');
  assert.match(render, /source\.fallbackDataUrl/);
  assert.match(render, /if \(count === 0\) throw/, '1 ページも無いときだけ失敗');
  assert.match(render, /TOTAL_TIMEOUT_MS = 60_000/, 'S-4 全体の締め切り');
});

test('C-2: 読み込み中のスクリーンショットは待つ（上限つき）。失敗（null）・スクリーンショットなし・未完成の案は待たない', () => {
  const shot = { mime: 'image/png', bytes: 1, chunks: 1 };
  const vs = [{ index: 0, status: 'ready', screenshot: shot }, { index: 1, status: 'ready', screenshot: shot }, { index: 2, status: 'ready', screenshot: null }, { index: 1, status: 'failed', screenshot: shot }];
  assert.deepEqual(pendingShots(vs.slice(0, 3), {}), [0, 1]);
  assert.deepEqual(pendingShots(vs.slice(0, 3), { 0: PNG, 1: null }), []);
  assert.deepEqual(pendingShots([vs[3]], {}), []);
  assert.ok(PDF_SHOT_WAIT_MS > 0 && PDF_SHOT_WAIT_MS <= 15000);
  assert.match(read('src/features/present/live/LivePresentPage.tsx'), /pendingShots\(latest\.current\.variants, latest\.current\.shots, \{ docs: latest\.current\.mobiles, shots: latest\.current\.mobileShots \}\)\.length && Date\.now\(\) < until/);
});

test('S-2: CSS の外部参照はエスケープ・image-set・@import も無効にする。data: と危なくない CSS はそのまま', () => {
  const ok = '.a{color:red;background:url(data:image/png;base64,AAAA)}';
  assert.equal(neutralizeCss(ok), ok);
  for (const bad of ['.a{background:url(https://x.example/a.png)}', '.a{background:\\75rl(https://x.example/a.png)}', '.a{background:\\75 rl(/a.png)}', '@\\69mport "https://x.example/a.css";',
    '@import url(/a.css);', '.a{background-image:image-set("https://x.example/a.png" 1x)}', '.a{background:-webkit-image-set(url(//x.example/a.png) 1x)}', ".a{background:URL( 'https://x.example/a' )}"]) {
    const out = neutralizeCss(bad);
    assert.doesNotMatch(out, /(^|[^-])url\(\s*(?!['"]?\s*data:)|(^|[^-])image-set\(|@import/i, `${bad} -> ${out}`);
  }
});

test('ファイル名は OS で使えない文字を _ に、URL なしは「URLなし」', () => {
  assert.equal(presentPdfFileName({ targetHost: 'a:b/c', createdAt: Date.UTC(2026, 11, 8, 3) }), 'ライブ提案_a_b_c_2026-12-08.pdf');
  assert.ok(presentPdfFileName({ targetHost: null, createdAt: 0 }).startsWith('ライブ提案_URLなし_'));
  assert.ok(PRESENT_PDF_ERROR_MESSAGE.includes('もう一度'));
});

test('buildPdfInput: 画面の After と同じ材料（afterPartsOf）・ready だけ ok・スクリーンショットは生のバイト', () => {
  const run = { targetHost: 'example.com', createdAt: 5 };
  const V = (index, o) => ({ index, status: 'ready', afterHtml: SITE_AFTER, ...o });
  const input2 = buildPdfInput(run, [V(0), V(1, { status: 'failed', afterHtml: undefined })], { 0: PNG }, { beforeHtml: BEFORE, beforeImages: IMAGES, device: 'mobile' });
  assert.deepEqual(input2.variants.map((v) => [v.index, v.ok, v.afterHtml, v.screenshot]), [[0, true, SITE_AFTER, PNG], [1, false, null, null]]);
  assert.equal(input2.device, 'mobile');
  assert.equal(input2.beforeHtml, BEFORE);
  assert.equal(input2.beforeImages, IMAGES);
  const page = read('src/features/present/live/LivePresentPage.tsx');
  assert.match(page, /buildPdfInput\(runView \?\? run, cur\.variants, cur\.shots, afterPartsOf\(runView \?\? run, beforeHtml\), \{ docs: cur\.mobiles, shots: cur\.mobileShots \}\)/, '画面の After と同じ afterPartsOf（0.66.0: 写真の画像を足した runView）');
  assert.match(page, /<BeforeAfterStep\s+run=\{runView \?\? run\}/, '画面の After も同じ runView');
});

test('AC4 描画: script を動かさない（sandbox は allow-same-origin だけ）・CSP の meta を残す・data: 以外の画像は消す・外部へ読みに行かない', () => {
  const render = read('src/features/present/live/pdf/presentPdfRender.ts');
  assert.match(render, /setAttribute\('sandbox', 'allow-same-origin'\)/);
  assert.equal((render.match(/setAttribute\('sandbox'/g) ?? []).length, 1, 'sandbox を付けるのは 1 か所');
  assert.doesNotMatch(render, /'sandbox', '[^']*allow-scripts/);
  assert.match(render, /cspMetaOf\(srcdoc\)/, 'frameSrcDoc の CSP meta を入れ直す');
  assert.match(render, /new DOMParser\(\)\.parseFromString/);
  assert.match(render, /useCORS: false, allowTaint: false/);
  assert.doesNotMatch(render, /proxy:/);
  assert.match(render, /frame\.remove\(\)/, '後片付け');
  assert.match(render, /if \(!sources\.length\) throw/, '0 案は例外（画面が AC18 の文言）');
  assert.doesNotMatch(render, /innerHTML/, 'アプリの DOM に After の HTML を入れない');
  assert.match(render, /allow-scripts を足すと.*Critical/, 'allow-scripts を足さない注意書き');
  assert.match(render, /'name', 'form', 'background'/, 'S-1/S-3: name・form・background を消す');
  assert.match(render, /HREF_TAGS = new Set\(\['use', 'feimage', 'image', 'a'\]\)/);
  assert.match(render, /doc\.defaultView !== win \|\| !\(doc\.images instanceof/, 'S-1: clobbering の確認');
  assert.match(render, /loaded\.cancel\(\)/, '早く失敗しても読み込みの時計を止める');
});

test('入口 index.ts は jspdf / html2canvas-pro を静的に読まず、連打は同じ処理を待つ', () => {
  const idx = read('src/features/present/live/pdf/index.ts');
  assert.ok(!/from ['"](jspdf|html2canvas-pro)['"]/.test(idx));
  assert.ok(idx.includes("import('./presentPdfRender')"));
  assert.ok(/if \(inFlight\) return inFlight/.test(idx));
});

test('WebKit: 描く文書で listener が呼ばれなければ描かずにスクリーンショットへ（sandbox は緩めない）', () => {
  assert.equal(listenersRunIn({ createElement: () => new EventTarget() }), true);
  const dead = { createElement: () => ({ addEventListener() {}, dispatchEvent() { return true; } }) };
  assert.equal(listenersRunIn(dead), false);
  const render = read('src/features/present/live/pdf/presentPdfRender.ts');
  assert.match(render, /if \(!listenersRunIn\(doc\)\) throw/);
  assert.ok(render.indexOf('listenersRunIn(doc)') > render.indexOf('frame document tampered'), 'clobbering の確認の後');
  assert.ok(render.indexOf('listenersRunIn(doc)') < render.indexOf('await html2canvas('), 'html2canvas の前');
});

test('N-1: 危ない CSS はほどいた文字列をそのまま返さない（CSS のエスケープで </style> を作らせない・二重のエスケープで url( を戻させない）', () => {
  const BS = String.fromCharCode(92);
  // ブラウザと同じ 1 回だけのほどき方
  const cssDecode = (s) => s.replace(new RegExp(BS + BS + '([0-9a-f]{1,6})\\s?|' + BS + BS + '(.)', 'gis'), (_, h, c) => (h ? String.fromCodePoint(parseInt(h, 16)) : c));
  const breakout = `.a{background:url(https://x.example/a.png)} ${BS}3c /style${BS}3e<img name=images>`;
  const out = neutralizeCss(breakout);
  assert.doesNotMatch(out, /[<>]/, out);
  assert.doesNotMatch(out, /<\/style/i);
  assert.match(cssDecode(out), /blocked-url\(/);
  const double = `.a{background:url(https://x.example/a.png)} .b{background:${BS}5c${BS}5c 75rl(https://x.example/b.png)}`;
  assert.doesNotMatch(cssDecode(neutralizeCss(double)), /(^|[^-\w])url\(\s*(?!['"]?\s*data:)/i, neutralizeCss(double));
  // 危なくない CSS は元のまま（エスケープも元のまま）
  const ok = `.a{content:"${BS}3c"}`;
  assert.equal(neutralizeCss(ok), ok);
  const render = read('src/features/present/live/pdf/presentPdfRender.ts');
  assert.match(render, /assertCleanFrame\(doc, win\);\r?\n/, '読み込んだ文書を描く前に確かめる');
  assert.match(render, /\[name\],\[form\],\$\{STRIP_SELECTOR\}/);
  assert.match(render, /doc\.body instanceof W\.HTMLBodyElement/);
  assert.match(render, /doc\.fonts instanceof W\.FontFaceSet/);
});

test('セキュリティ LOW: 16 進のエスケープの後の \\r\\n は 1 つの空白（CSS の構文）。\\r\\n をはさんでも url( / </style> を見逃さず、戻しても安全', () => {
  const BS = String.fromCharCode(92);
  // ブラウザと同じほどき方（前処理で CRLF・CR・FF を LF にしてから、16 進の後の空白を 1 つ食う）
  const cssDecode = (s) => s.replace(/\r\n?|\f/g, '\n').replace(new RegExp(BS + BS + '([0-9a-f]{1,6})[ \\t\\n]?|' + BS + BS + '(.)', 'gis'), (_, h, c) => (h ? String.fromCodePoint(parseInt(h, 16)) : c));
  const URL_LIVE = /(^|[^-\w])url\(\s*(?!['"]?\s*data:)/i;
  for (const ws of ['\r\n', '\n', '\r', '\f', '\t', ' ']) {
    const hidden = `.a{background:${BS}75${ws}rl(https://x.example/a.png)}`;
    assert.match(cssDecode(hidden), URL_LIVE, `見本の前提: ブラウザでは url( になる (${JSON.stringify(ws)})`);
    const out = neutralizeCss(hidden);
    assert.notEqual(out, hidden, `検出する (${JSON.stringify(ws)})`);
    assert.doesNotMatch(cssDecode(out), URL_LIVE, `${JSON.stringify(ws)} -> ${out}`);
    assert.match(cssDecode(out), /blocked-url\(/);
  }
  const breakout = `.a{background:url(https://x.example/a.png)} ${BS}3c\r\n/style${BS}3e\r\n<img name=images>`;
  const out = neutralizeCss(breakout);
  assert.doesNotMatch(out, /[<>]/, out);
  assert.doesNotMatch(out, /<\/style/i, 'HTML として読み直しても </style> にならない');
  assert.match(cssDecode(out), /blocked-url\(/);
  // 16 進の後の CRLF だけを食い、続く文字は食わない
  assert.match(cssDecode(neutralizeCss(`.a{background:url(https://x.example/a.png)} ${BS}3c\r\nab`)), /<ab/);
  // 危なくない CSS は元のまま（CRLF も元のまま）
  const ok = `.a{content:"${BS}3c\r\n"}`;
  assert.equal(neutralizeCss(ok), ok);
});

// ---------------------------------------------------------------------------
// 2026-12-08 ユーザー決定: 各案の 1 ページ目に、その案の説明（brief.directions[index]）を全文
// ---------------------------------------------------------------------------

const DIR = '今の見た目を残し、求人検索と応募ボタンを上部に整理。写真はそのまま大きく使い、スマホでも迷わず応募できる構成にします。';
/** 1 文字 = 1 単位の幅（等幅の見本） */
const mono = (s) => [...s].length;

test('説明: buildPdfInput は brief.directions[index] を各案に渡す。brief が無い run は null。source にも入る（前後の空白を除く）', () => {
  const V = (index) => ({ index, status: 'ready', afterHtml: null, screenshot: null });
  const withBrief = buildPdfInput({ targetHost: 'a', createdAt: 1, brief: { directions: ['一', '二', '三'] } }, [V(2), V(0)], {}, { beforeHtml: null, beforeImages: null, device: 'desktop' });
  assert.deepEqual(withBrief.variants.map((v) => v.description), ['三', '一']);
  const none = buildPdfInput({ targetHost: 'a', createdAt: 1 }, [V(0)], {}, { beforeHtml: null, beforeImages: null, device: 'desktop' });
  assert.equal(none.variants[0].description, null);
  const v = input().variants;
  const s = presentPdfSources(input({ variants: [{ ...v[0], description: `  ${DIR} ` }, { ...v[1], afterHtml: null, description: null }] }));
  assert.deepEqual(s.map((x) => [x.kind, x.description]), [['html', DIR], ['image', '']]);
  const render = read('src/features/present/live/pdf/presentPdfRender.ts');
  assert.match(render, /kind: 'image', dataUrl: shot, description: source\.description/, 'スクリーンショットに戻した案も説明を入れる');
});

test('説明の折り返し（純粋関数）: 省略しない・幅を超えない・句読点を行頭に置かない・英単語を切らない・改行を保つ', () => {
  const lines = wrapLines(DIR, 20, mono);
  assert.equal(lines.join(''), DIR, '全文（1 文字も落とさない）');
  for (const l of lines) assert.ok(mono(l) <= 21, `幅（句読点のぶら下げ 1 文字まで）: ${l}`);
  for (const l of lines.slice(1)) assert.doesNotMatch(l, /^[、。）」]/, `行頭: ${l}`);
  assert.deepEqual(wrapLines('あいう。えお', 3, mono), ['あいう。', 'えお'], '句点は前の行の末');
  assert.deepEqual(wrapLines('応募 button を上に', 9, mono), ['応募 button', 'を上に'], '英単語は切らない');
  assert.deepEqual(wrapLines('supercalifragilistic', 8, mono), ['supercal', 'ifragili', 'stic'], '幅より長い 1 語だけ切る');
  assert.deepEqual(wrapLines('一行目\n二行目', 10, mono), ['一行目', '二行目']);
  assert.deepEqual(wrapLines('短い', 10, mono), ['短い']);
  assert.deepEqual(wrapLines('', 10, mono), []);
});

test('説明の割り付け（純粋関数）: ラベルの下に 11pt・その分 After を下げて短くする（重ならない）。空なら null', () => {
  for (const device of ['mobile', 'desktop']) {
    const L = presentPdfLayout(device);
    // 全角 1 文字 = 文字の大きさの幅
    const measure = (s, fontMm) => mono(s) * fontMm;
    const b = presentPdfDescBlock(DIR, L, measure);
    assert.ok(b, device);
    assert.equal(b.fontMm, PRESENT_PDF_DESC.fontPt * PT_MM, `${device}: 11pt`);
    assert.ok(b.fontMm / PT_MM >= 11 - 1e-9 && b.fontMm / PT_MM <= 12);
    assert.equal(b.lines.join(''), DIR, `${device}: 全文`);
    for (const l of b.lines) assert.ok(measure(l, b.fontMm) <= L.contentW + 1e-9, `${device}: 句読点のぶら下げを含めて画像の幅に収まる`);
    assert.ok(b.y >= L.labelY + L.labelH, `${device}: ラベルの下`);
    assert.ok(b.y + b.h <= b.contentY, `${device}: 説明と After が重ならない`);
    assert.ok(Math.abs(b.contentY + b.contentH - (L.contentY + L.contentH)) < 1e-9, `${device}: After の下端は 2 ページ目以降と同じ（ページからはみ出さない）`);
    assert.ok(b.contentH >= PRESENT_PDF_DESC.minAfterMm);
  }
  const L = presentPdfLayout('mobile');
  assert.equal(presentPdfDescBlock('', L, () => 1), null);
  assert.equal(presentPdfDescBlock('   ', L, () => 1), null);
  // 長い説明: 8pt まで小さくして全文を出す（収まるうちは省略しない）
  const mid = DIR.repeat(20);
  const b = presentPdfDescBlock(mid, L, (s, f) => mono(s) * f);
  assert.equal(b.lines.join(''), mid);
  assert.equal(b.truncated, false);
  assert.ok(b.fontMm >= PRESENT_PDF_DESC.minFontPt * PT_MM - 1e-9 && b.fontMm < PRESENT_PDF_DESC.fontPt * PT_MM);
});

test('説明の上限（純粋関数）: 8pt でも After が minAfterMm を下回る極端に長い説明は、入る行までで切って末尾を「…」（1 ページ目からはみ出さない）', () => {
  for (const device of ['mobile', 'desktop']) {
    const L = presentPdfLayout(device);
    const measure = (s, f) => mono(s) * f;
    for (const long of [DIR.repeat(60), 'あ'.repeat(5000), '応募 button を上に。'.repeat(400), `${DIR}\n`.repeat(200)]) {
      const b = presentPdfDescBlock(long, L, measure);
      const tag = `${device}/${long.length}`;
      assert.equal(b.truncated, true, tag);
      assert.ok(Math.abs(b.fontMm - PRESENT_PDF_DESC.minFontPt * PT_MM) < 1e-9, `${tag}: 8pt`);
      assert.ok(b.lines.at(-1).endsWith('…'), `${tag}: 末尾は「…」`);
      const noWs = (x) => x.replace(/\s+/g, '');
      assert.ok(noWs(long).startsWith(noWs(b.lines.join('').slice(0, -1))), `${tag}: 先頭から順に（途中を飛ばさない）`);
      for (const l of b.lines) assert.ok(measure(l, b.fontMm) <= L.contentW + 1e-9, `${tag}: 幅に収まる: ${l}`);
      assert.equal(b.h, b.lines.length * b.lineMm, tag);
      assert.ok(b.contentH >= PRESENT_PDF_DESC.minAfterMm - 1e-9, `${tag}: After は minAfterMm 以上`);
      assert.ok(b.y + b.h <= b.contentY, `${tag}: 重ならない`);
      assert.ok(Math.abs(b.contentY + b.contentH - (L.contentY + L.contentH)) < 1e-9, `${tag}: ページからはみ出さない`);
      // 1 行増やすと minAfterMm を割る（入るだけ出している）
      assert.ok(L.contentH - (b.lines.length + 1) * b.lineMm - PRESENT_PDF_DESC.gapMm < PRESENT_PDF_DESC.minAfterMm, `${tag}: 入る行まで出す`);
    }
  }
  // ページが極端に低くても 1 行は出す
  const tiny = presentPdfDescBlock(DIR.repeat(30), { contentW: 100, contentY: 10, contentH: 40 }, (s, f) => mono(s) * f);
  assert.equal(tiny.lines.length, 1);
  assert.ok(tiny.lines[0].endsWith('…'));
});

test('説明のある 1 ページ目は After が短い（splitPages の firstSlicePx）。2 ページ目から通常の高さ・覆い漏れなし', () => {
  assert.deepEqual(splitPages(2500, 1000, 0, 20, 600), [{ y: 0, h: 600 }, { y: 600, h: 1000 }, { y: 1600, h: 900 }]);
  assert.deepEqual(splitPages(500, 1000, 32, 20, 600), [{ y: 0, h: 500 }]);
  assert.deepEqual(splitPages(2000, 1000, 32, 20, 600), [{ y: 0, h: 600 }, { y: 568, h: 1000 }, { y: 1536, h: 464 }]);
  assert.deepEqual(splitPages(2500, 1000, 0, 20, 0), splitPages(2500, 1000), '不正な 1 ページ目は通常の高さ');
  assert.deepEqual(splitPages(2500, 1000, 0, 20, 5000), splitPages(2500, 1000), '1 ページ目は通常より高くしない');
  const L = presentPdfLayout('desktop');
  const b = presentPdfDescBlock(DIR, L, (s, f) => mono(s) * f);
  const first = pageSliceHeight({ contentW: L.contentW, contentH: b.contentH }, 1280);
  const pages = splitPages(9000, pageSliceHeight(L, 1280), 32, 20, first);
  assert.equal(pages[0].h, first);
  assert.ok(first < pageSliceHeight(L, 1280));
  assert.equal(pages.at(-1).y + pages.at(-1).h, 9000);
  for (let i = 1; i < pages.length; i++) assert.ok(pages[i].y <= pages[i - 1].y + pages[i - 1].h);
});

test('U3 会社ロゴ: 1 ページ目の左上（contentY より上）・縦横比を保つ・ラベルはロゴの右・public に実ファイルがある', async () => {
  const { presentPdfLogoBox, PDF_LOGO_ASPECT } = await import('../../src/features/present/live/pdf/presentPdfDoc.ts');
  for (const dev of ['mobile', 'desktop']) {
    const L = presentPdfLayout(dev);
    const b = presentPdfLogoBox(L);
    assert.ok(b.y >= 0 && b.y + b.h <= L.contentY, `${dev}: ロゴは contentY より上`);
    assert.ok(Math.abs(b.w / b.h - PDF_LOGO_ASPECT) < 1e-9);
    assert.ok(b.labelX >= b.x + b.w && b.labelX + b.labelW <= L.contentX + L.contentW, `${dev}: ラベルはロゴの右・内容幅の中`);
  }
  assert.ok(fs.existsSync(path.join(root, 'public/afrofair-logo-vertical.webp')));
  assert.match(read('src/features/present/live/pdf/presentPdfRender.ts'), /afrofair-logo-vertical\.webp/);
});

test('U3 会社ロゴ: デモ /present とライブ提案の見出しの左端に置く（alt・白い板）。生成サイトと管理枠には置かない', () => {
  for (const f of ['src/features/present/PresentPage.tsx', 'src/features/present/live/LivePresentPage.tsx']) {
    const s = read(f);
    assert.ok(s.indexOf('<BrandLogoPlate />') > 0, `${f}: 会社ロゴを置く`);
    assert.ok(!s.includes('<LogoMark size={28} />'), `${f}: 見出しに旧マークを重ねない（ロゴと重複）`);
  }
  const plate = read('src/components/layout/BrandLogoPlate.tsx');
  assert.match(plate, /alt="Afrofair Internet"/);
  assert.match(plate, /bgcolor: '#fff'/);
  for (const f of ['src/components/layout/AppShell.tsx', 'src/features/present/live/afterImages.ts']) {
    if (fs.existsSync(path.join(root, f))) assert.doesNotMatch(read(f), /BrandLogoPlate|afrofair-logo/, `${f}: 置かない`);
  }
});

test('2026-12-11: PDF は動きを止めて描く（After の動きは opacity:0 から始まり、html2canvas-pro の複製で最初からやり直すので、止めないと案が消える・薄くなる）', () => {
  const render = read('src/features/present/live/pdf/presentPdfRender.ts');
  assert.match(render, /PDF_STILL_STYLE = '<style>\*,\*::before,\*::after\{animation:none!important;transition:none!important\}<\/style>'/);
  const fn = render.slice(render.indexOf('export function rasterSafeHtml'), render.indexOf('function waitLoad'));
  assert.match(fn, /doc\.head\.insertAdjacentHTML\('beforeend', PDF_STILL_STYLE\)/, 'head の最後（After の style より後）に入れる');
  assert.ok(fn.indexOf('PDF_STILL_STYLE') > fn.indexOf("querySelectorAll('style')"), 'neutralizeCss の掃除の後に入れる（自分の style は掃除しない）');
  // 前提: After の keyframes は from だけで最後の形を決めていない（止めると元の見た目＝見える形になる）
  for (const f of ['functions/src/present/afterPacks.ts', 'functions/src/present/afterHtml.ts']) {
    assert.doesNotMatch(read(f), /(?:to|100%)\{[^}]*opacity:0/, `${f}: 最後の形で消える keyframes があると、止めた PDF と画面が食い違う`);
  }
});
