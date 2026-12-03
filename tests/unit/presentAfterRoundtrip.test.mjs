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
