// 0.68.2: スクリーンショット表示の After にも AI アバターを出す（スクリーンショットを包む HTML・canvas の上限）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shotAvatarHtml, shotCanvasSize } from '../../src/features/present/live/shotAvatarDoc.ts';

test('shotAvatarHtml: data:image だけを <img> に包み、alt は escape する', () => {
  const h = shotAvatarHtml('data:image/jpeg;base64,AAAA', 'A"<案>');
  assert.ok(h.includes('<img src="data:image/jpeg;base64,AAAA" alt="A&quot;&lt;案&gt;">'));
  assert.ok(!h.includes('<script'));
});

test('shotAvatarHtml: blob: / data:text/html / 属性を壊す文字 / 空は null', () => {
  assert.equal(shotAvatarHtml('blob:https://x/1', 'a'), null);
  assert.equal(shotAvatarHtml('data:text/html;base64,AAAA', 'a'), null);
  assert.equal(shotAvatarHtml('data:image/jpeg;base64,AA"onerror=1', 'a'), null);
  assert.equal(shotAvatarHtml(null, 'a'), null);
});

test('shotCanvasSize: 小さければそのまま、巨大なら辺・面積の上限に収める', () => {
  assert.deepEqual(shotCanvasSize(1280, 3000), { w: 1280, h: 3000 });
  const big = shotCanvasSize(1280, 30000);
  assert.ok(big.h <= 16000 && big.w * big.h <= 16_000_000);
  assert.equal(shotCanvasSize(0, 10), null);
});

test('AfterDesign: アバターがあるときだけスクリーンショットを枠へ渡し、無ければ ShotView のまま（ソースの形）', () => {
  const src = readFileSync('src/features/present/live/LiveSteps.tsx', 'utf8');
  assert.match(src, /useShotAvatarHtml\(shot, !!agentId && !view, title\)/);
  assert.match(src, /return <ShotView v=\{v\} shot=\{shot\}/);
});
