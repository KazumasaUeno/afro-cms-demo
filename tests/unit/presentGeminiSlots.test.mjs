// 0.68.3: Gemini が出す写真の枠（<img src=placehold.co>・background-image）が、サーバーの buildAfterHtml で画像の枠（data-pimg / data-pbg）になり、
// 画面の afterSrcDoc で今のサイトの画像（ダミー）に差し替わる（swapped > 0 → shownAfterView が HTML の After を出す＝アバターも出る）。
// functions/lib（ビルド済み）を使う。実行: npm run test:unit（先に functions をビルド）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterSrcDoc, shownAfterView } from '../../src/features/present/live/afterImages.ts';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { buildAfterHtml } = req(join(libDir, 'present/afterHtml.js'));
const { sanitizeStitchHtml } = req(join(libDir, 'present/stitchHtml.js'));

const PNG = (t) => `data:image/png;base64,iVBORw0KGgoAAAANSUhEUg${t.repeat(8)}`;
const RAW = '<!DOCTYPE html><html><head><title>t</title></head><body><header><h1>店</h1></header>' +
  '<img src="https://placehold.co/1200x600" alt="ヒーロー写真" width="1200" height="600" class="w-full object-cover">' +
  '<section style="background-image:url(https://placehold.co/800x400);min-height:200px"><p>本文</p></section>' +
  '<img src="https://placehold.co/400x300" alt="スタッフ" width="400" height="300"></body></html>';

test('gemini html with placehold.co slots → afterHtml slots → afterSrcDoc swapped > 0 with dummy images', async () => {
  const stored = sanitizeStitchHtml(RAW);
  assert.ok(stored && /placehold\.co/.test(stored));
  const images = [{ id: 1, role: 'photo', w: 1200, h: 800, bytes: 100 }, { id: 2, role: 'photo', w: 800, h: 600, bytes: 100 }];
  const built = await buildAfterHtml(stored, null, images, {});
  assert.equal(built.status, 'ok');
  assert.ok(built.html && /data-pimg/.test(built.html));
  const before = '<html><body><img data-pid="1" src="' + PNG('A') + '"><img data-pid="2" src="' + PNG('B') + '"></body></html>';
  const view = afterSrcDoc(built.html, before, images);
  assert.ok(view && view.slots >= 2, JSON.stringify(view && { s: view.slots, w: view.swapped }));
  assert.ok(view.swapped > 0);
  assert.ok(shownAfterView(view));
});
