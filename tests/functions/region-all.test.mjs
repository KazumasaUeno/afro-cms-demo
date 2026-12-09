// 全エンドポイントのリージョン（QA BLOCKER 2026-12-09）: functions/src/index.ts の `export * from './build'` などは setGlobalOptions より先に評価されるため、
// 各 barrel が region を明示していないと us-central1 の既定値でデプロイされる。ビルド済みの functions/lib/index.js を読み、
// export された全エンドポイントの __endpoint.region が ['asia-northeast1'] だけであることを確かめる（us-central1 が 1 つでもあれば落ちる）。
// npm run test:functions（emulators:exec。ビルド済み lib が要る）から動く。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const idx = new URL('../../functions/lib/index.js', import.meta.url);
assert.ok(existsSync(idx), 'functions/lib/index.js がありません（npm run build:functions）');
const lib = createRequire(import.meta.url)('../../functions/lib/index.js');
const endpoints = Object.entries(lib).filter(([, v]) => v && typeof v === 'function' && v.__endpoint);

test('全エンドポイントが asia-northeast1 だけ（us-central1 なし）', () => {
  assert.ok(endpoints.length >= 30, `エンドポイント数が少なすぎる（${endpoints.length}）。読み込みに失敗していないか`);
  const bad = endpoints.filter(([, v]) => JSON.stringify(v.__endpoint.region) !== JSON.stringify(['asia-northeast1'])).map(([k, v]) => `${k}=${JSON.stringify(v.__endpoint.region)}`);
  assert.deepEqual(bad, [], `region が asia-northeast1 でない: ${bad.join(', ')}`);
});

test('段階 5〜8 の関数が全部エンドポイントとして出ている（barrel の取りこぼし検出）', () => {
  const names = new Set(endpoints.map(([k]) => k));
  for (const n of ['transitionBuild', 'checkQuality', 'transitionQuality', 'requestDiagnosis', 'shareDiagnosis', 'createFollowUpProject', 'diagnoseSiteTask', 'saveCmsPage', 'cmsTick']) assert.ok(names.has(n), `${n} がエンドポイントにない`);
});

test('段階 5〜8 の callable は全体既定に頼らず SA・メモリ・時間・最大台数を持つ（global options の評価順に依存しない）', () => {
  for (const n of ['transitionBuild', 'checkQuality', 'transitionQuality', 'requestDiagnosis', 'shareDiagnosis', 'createFollowUpProject']) {
    const e = lib[n].__endpoint;
    assert.ok(e.serviceAccountEmail, `${n}: serviceAccountEmail`);
    assert.ok(e.availableMemoryMb, `${n}: availableMemoryMb`);
    assert.ok(e.timeoutSeconds, `${n}: timeoutSeconds`);
    assert.ok(e.maxInstances, `${n}: maxInstances`);
  }
});
