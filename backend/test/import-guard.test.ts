import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scan, specifiers, FORBIDDEN } from '../src/platform/lint/import-guard.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fx = (p: string) => join(here, 'fixtures', p);
const backend = join(here, '..');

test('detects static, subpath, dynamic, require, export-from imports of Firebase', () => {
  const specs = scan([fx('bad')], true).map((x) => x.specifier).sort();
  assert.deepEqual(specs, ['@firebase/app', 'firebase-admin', 'firebase-admin/app', 'firebase-functions/v2', 'firebase/firestore']);
});
test('ignores comments that merely mention firebase (strings are scanned conservatively: a false positive is acceptable)', () => {
  assert.deepEqual(scan([fx('good')], true), []);
});
test('transitive: a relative import that itself pulls Firebase is caught with its chain', () => {
  const v = scan([join(fx('transitive'), 'entry.ts')], true);
  assert.equal(v.length, 1);
  assert.equal(v[0]!.specifier, 'firebase-admin');
  assert.equal(v[0]!.chain.length, 2);
});
test('FORBIDDEN pattern does not hit look-alikes; specifiers() covers all import forms', () => {
  for (const ok of ['node:fs', './firebase.ts', 'firebase-tools-not', 'my-firebase', '@aws-sdk/client-dynamodb']) assert.equal(FORBIDDEN.test(ok), false, ok);
  for (const bad of ['firebase', 'firebase/app', 'firebase-admin', 'firebase-admin/firestore', 'firebase-functions', '@google-cloud/firestore']) assert.equal(FORBIDDEN.test(bad), true, bad);
  assert.deepEqual(specifiers("import a from 'x'; import('y'); require('z'); export { q } from 'w'; import 'side';"), ['x', 'y', 'z', 'w', 'side']);
});
test('REAL backend/contracts + backend/src: 0 Firebase imports (fixtures excluded)', () => {
  assert.deepEqual(scan([join(backend, 'contracts'), join(backend, 'src')]), []);
});
