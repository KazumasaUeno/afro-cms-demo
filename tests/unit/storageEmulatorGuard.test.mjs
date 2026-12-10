// 最終修正 B: Functions エミュレータで Storage エミュレータが無いまま Storage へ出ない（本物の storage.googleapis.com へ行かない）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { assertStorageSafe } from '../../functions/src/cms/storageGuard.ts';

test('エミュレータで STORAGE_EMULATOR_HOST が無ければ throw', () => {
  assert.throws(() => assertStorageSafe({ FUNCTIONS_EMULATOR: 'true' }), /storage access blocked/);
  assert.throws(() => assertStorageSafe({ FUNCTIONS_EMULATOR: 'true', STORAGE_EMULATOR_HOST: '' }), /storage access blocked/);
});

test('Storage エミュレータがあれば通る・本番（FUNCTIONS_EMULATOR が true でない）は何もしない', () => {
  assert.doesNotThrow(() => assertStorageSafe({ FUNCTIONS_EMULATOR: 'true', STORAGE_EMULATOR_HOST: '127.0.0.1:9199' }));
  assert.doesNotThrow(() => assertStorageSafe({ K_SERVICE: 'cmsDeliver' }));
  assert.doesNotThrow(() => assertStorageSafe({}));
});

test('functions/src で getStorage を直接呼ぶのは bucket.ts だけ（全ての出口が安全弁を通る）', () => {
  const hits = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts') && /getStorage\s*\(/.test(readFileSync(p, 'utf8'))) hits.push(p.split(String.fromCharCode(92)).join('/')); } };
  walk('functions/src');
  assert.deepEqual(hits, ['functions/src/cms/bucket.ts']);
});

test('エミュレータの起動・テストの対象に storage が入っている', () => {
  for (const f of ['scripts/emulators.mjs', 'scripts/test-functions.mjs']) assert.match(readFileSync(f, 'utf8'), /'firestore,auth,functions,storage'/, f);
});
