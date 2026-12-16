// 0.58.0 サーバーの buildAfterHtml の出力を、画面の afterSrcDoc にそのまま通す往復の試験（12-03 レビュー F7）。
// - サーバー側は functions/lib（npm run test:functions か functions の tsc で作る）を require する。無ければ作り方を書いて失敗する（skip しない）
// - 画面側は src/features/present/live/afterImages.ts を読み取りだけで import する（tests/unit/register.mjs の解決）
// - 顧客データは使わない（合成の PNG と架空の Stitch 見本だけ）。外部へ送らない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterSrcDoc } from '@/features/present/live/afterImages';
import { importTsxSource } from './tsxBundle.mjs';

const libDir = fileURLToPath(new URL('../../functions/lib/', import.meta.url));
const req = createRequire(import.meta.url);
const lib = (p) => {
  const f = libDir + p;
  if (!existsSync(f)) throw new Error(`${f} がありません（先に npm run test:functions か functions の tsc でビルドする）`);
  return req(f);
};

const CFG = '<script id="tailwind-config">tailwind.config = { theme: { extend: { colors: { "primary-container": "#123456" } } } }</script>';
const STITCH_RAW = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script>${CFG}
<style>.hero{background:url("https://lh3.googleusercontent.com/a")}</style></head>
<body class="bg-primary-container"><header class="flex"><img alt="Bakery logo" class="h-10" src="https://lh3.googleusercontent.com/logo"><a href="https://x.example/">メニュー</a></header>
<main><img alt="パン" class="w-full" src="https://lh3.googleusercontent.com/p1" onerror="alert(1)"><div class="h-40" style="background-image: linear-gradient(#0000,#0008), url('https://lh3.googleusercontent.com/p2')">季節</div>
<img/src=x onerror=alert(1)><img src="https://lh3.googleusercontent.com/p3"></main></body></html>`;

test('F7 往復: サーバーの After HTML を画面の afterSrcDoc に通すと、枠がすべて Before の画像に置き換わる（script・on*= なし）', async () => {
  const { parseTailwindConfig, buildAfterHtml, unsafeAfterHtml } = lib('present/afterHtml.js');
  const { annotateBeforeImages } = lib('present/imageInventory.js');
  const { sanitizeStitchHtml } = lib('present/stitchHtml.js');
  const { mockSolidPng } = lib('present/mock.js');
  const png = (w, h) => 'data:image/png;base64,' + Buffer.from(mockSolidPng(w, h, '#336699', false)).toString('base64');

  const before = annotateBeforeImages(
    `<html><head></head><body><header><a href="#"><img src="${png(695, 208)}" width="170" height="40" alt="サンプル"></a></header>` +
      `<main><img src="${png(640, 420)}"><img src="${png(1200, 800)}"><img src="${png(800, 600)}"></main></body></html>`,
  );
  assert.deepEqual(before.images.map((i) => i.role), ['logo', 'photo', 'photo', 'photo']);

  const built = await buildAfterHtml(sanitizeStitchHtml(STITCH_RAW), parseTailwindConfig(STITCH_RAW), before.images);
  assert.equal(built.status, 'ok', built.status);
  const view = afterSrcDoc(built.html, before.html, before.images);
  assert.ok(view, 'afterSrcDoc が null');
  assert.ok(view.slots > 0, `slots=${view.slots}`);
  assert.equal(view.swapped, view.slots, `swapped=${view.swapped} slots=${view.slots}`);
  assert.ok(!/<script/i.test(view.html));
  // on*= はタグを読んで属性名で見る（base64 の …/onAb= に誤って当てない）
  assert.equal(unsafeAfterHtml(view.html), false);
  assert.ok(view.html.includes('data:image/png;base64,'), '画像が入っている');
});

// 0.60.0 統合（A × C）: パック（pw-*・マスコットの枠）付きの After を画面の afterSrcDoc に通すと、マスコットの枠も Before のイラストで埋まり、
// Before/After の画面（C1）は pw-* のクラスがあっても After の iframe を出す
test('0.60.0 往復: storybook のパック付き After → afterSrcDoc でマスコットの枠も埋まる・BeforeAfterStep は iframe で描く', async () => {
  const { parseTailwindConfig, buildAfterHtml, unsafeAfterHtml } = lib('present/afterHtml.js');
  const { annotateBeforeImages } = lib('present/imageInventory.js');
  const { sanitizeStitchHtml } = lib('present/stitchHtml.js');
  const { mockSolidPng } = lib('present/mock.js');
  const { presentMascotPick } = lib('ai/shared/presentContract.js');
  const png = (w, h, alpha = false) => 'data:image/png;base64,' + Buffer.from(mockSolidPng(w, h, '#336699', alpha)).toString('base64');
  const before = annotateBeforeImages(
    `<html><head></head><body><main><img src="${png(1200, 800)}"><img src="${png(800, 600)}"><img src="${png(400, 400, true)}"></main></body></html>`,
  );
  const mascotId = presentMascotPick(before.images).mascotId;
  assert.notEqual(mascotId, null, `イラストが 1 枚ある roles=${before.images.map((i) => i.role)}`);
  const stitch = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">${CFG}</head><body class="bg-primary-container"><main>` +
    `<section><h1>はじめての<br>保育園さがし</h1><p>見学受付中</p><img src="https://lh3.googleusercontent.com/p1"></section>` +
    `<section><h2>園の特長</h2><img src="https://lh3.googleusercontent.com/p2"></section><section><h2>アクセス</h2><p>駅から5分</p></section></main></body></html>`;
  const built = await buildAfterHtml(sanitizeStitchHtml(stitch), parseTailwindConfig(stitch), before.images, { pack: { index: 2, persona: 'storybook' } });
  assert.equal(built.status, 'ok', built.status);
  assert.equal(built.pack?.key, 'v3-storybook');
  assert.ok(built.pack.mascotSlots > 0, `mascotSlots=${built.pack.mascotSlots}`);
  assert.match(built.html, /<body class="[^"]*pw-root pw-v3 pw-p-v3-storybook/);
  const view = afterSrcDoc(built.html, before.html, before.images);
  assert.ok(view, 'afterSrcDoc が null');
  assert.equal(view.swapped, view.slots, `swapped=${view.swapped} slots=${view.slots}`);
  const mascots = [...view.html.matchAll(/<img\b[^>]*class="pw-mascot[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.equal(mascots.length, built.pack.mascotSlots);
  for (const t of mascots) assert.match(t, /src="data:image\/png;base64,/, 'マスコットの枠に Before のイラスト');
  assert.ok(!/<script/i.test(view.html));
  assert.equal(unsafeAfterHtml(view.html), false);

  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep } = await importTsxSource('export { BeforeAfterStep } from "@/features/present/live/LiveSteps";');
  const base = { by: 'u', expireAt: 9, attempt: 0, errorCode: null, execToken: null, leaseUntil: null, checkStatus: 'ok', check: { reflects: 'ok', concerns: [], unknownFacts: [] }, html: '<p>A</p>' };
  const variants = [{ ...base, index: 2, status: 'ready', screenshot: { mime: 'image/png', bytes: 10, chunks: 1 }, afterHtml: built.html }];
  const run = { targetHost: 'ex.example', outline: { title: 'T', headings: [], nav: [], body: '' }, brief: null, beforeImages: before.images };
  const html = renderToStaticMarkup(createElement(BeforeAfterStep, { run, beforeHtml: before.html, variants, shots: { 2: 'blob:http://localhost/s2' }, chosen: 2, ready: [2], onChoose: () => {} }));
  const iframes = html.match(/<iframe[^>]*>/g) ?? [];
  assert.equal(iframes.length, 2, 'Before と After の iframe');
  const after = iframes.find((f) => /pw-p-v3-storybook/.test(f));
  assert.ok(after, 'After の iframe に pw-* のクラスが残る');
  assert.match(after, /sandbox=""/);
  // 0.71.0: カード（role=group「比べる案」）のサムネイルは screenshot。After の枠が戻らないことは、カードを除いて確かめる
  const withoutCards = html.replace(/<div[^>]*aria-label="比べる案"[\s\S]*?<\/div>/, '');
  assert.doesNotMatch(withoutCards, /<img[^>]*src="blob:http:\/\/localhost\/s2"/, 'スクリーンショットに戻らない');
});
