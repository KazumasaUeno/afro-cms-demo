// F2（U0）: スタジオ worker の出口は image2html（Claude + Gemini）。Stitch の部品・Secret を使わない。エミュレータ不要（ビルド済み lib を読むだけ）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const { STUDIO_LIVE_OPTS, STUDIO_WORKER, studioWorkerSecretNames } = freq('./lib/studioAi/index.js');
const { resolveLiveAdapters } = freq('./lib/present/index.js');
const log = { info() {}, warn() {}, error() {} };
const COST = { jpyPerUsd: 160, stitchJpyPerScreen: 50 };

test('F2: スタジオの出口は image2html（present の既定 stitch に依存しない）', () => {
  assert.equal(STUDIO_LIVE_OPTS.provider, 'image2html');
  const live = resolveLiveAdapters({ anthropic: 'a', stitch: '', gemini: 'g' }, COST, log, STUDIO_LIVE_OPTS);
  assert.ok(live); assert.equal(live.provider, 'image2html');
});
test('F2: Stitch の鍵が空でも動く／Gemini の鍵が空なら null（fail-closed）。Stitch の鍵だけでは動かない', () => {
  assert.ok(resolveLiveAdapters({ anthropic: 'a', stitch: '', gemini: 'g' }, COST, log, STUDIO_LIVE_OPTS));
  assert.equal(resolveLiveAdapters({ anthropic: 'a', stitch: '', gemini: '' }, COST, log, STUDIO_LIVE_OPTS), null);
  assert.equal(resolveLiveAdapters({ anthropic: 'a', stitch: 'stitch-key', gemini: '' }, COST, log, STUDIO_LIVE_OPTS), null);
  assert.equal(resolveLiveAdapters({ anthropic: '', stitch: '', gemini: 'g' }, COST, log, STUDIO_LIVE_OPTS), null);
});
test('F2: Secret は ANTHROPIC+GEMINI だけ（STITCH を含まない）', () => {
  for (const m of ['internal', 'on']) assert.deepEqual(studioWorkerSecretNames({ STUDIO_AI_MODE: m }), ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY']);
  assert.deepEqual(studioWorkerSecretNames({ STUDIO_AI_MODE: 'off' }), []);
});
test('F2: studioAi のソースに Stitch の鍵・生成部品・画像取得の参照が無い', () => {
  const src = (f) => readFileSync(new URL(`../../functions/src/studioAi/${f}`, import.meta.url), 'utf8');
  const idx = src('index.ts'); const wk = src('worker.ts');
  assert.ok(!/secretValue\('STITCH_API_KEY'\)|'STITCH_API_KEY'\]/.test(idx), 'index.ts は STITCH_API_KEY を結ばない');
  assert.ok(!/createStitchGenerator/.test(idx + wk));
  assert.ok(!/fetchStitchImages|stitchSlotUrls|images!\.stitch/.test(wk), 'worker.ts は Stitch の画像を取らない');
});
test('F2: スタジオ worker は present の image2html と同じ 2GiB・timeout 720 のまま', () => {
  assert.equal(STUDIO_WORKER.memory, '2GiB'); assert.equal(STUDIO_WORKER.timeoutSeconds, 720);
});
