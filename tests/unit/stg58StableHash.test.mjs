// 承認連鎖 hash の正規化（F2）: Timestamp を含む記録と、同じ時刻の ISO 文字列の記録で stable() が一致する
// functions/lib が要る（先に npm --prefix functions run build）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../functions/lib/build/common.js');
const { stable } = createRequire(import.meta.url)(lib);
const ts = (ms) => ({ toMillis: () => ms });
const ms = Date.UTC(2026, 11, 9, 1, 2, 3, 456);
const iso = new Date(ms).toISOString();

test('stable(): Timestamp 入りの記録 == 同じ時刻の ISO 文字列の記録', () => {
  assert.equal(stable({ id: 'a', at: ts(ms), n: 1 }), stable({ n: 1, at: iso, id: 'a' }));
});
test('stable(): 時刻が違えば変わる・undefined は除く', () => {
  assert.notEqual(stable({ at: ts(ms) }), stable({ at: ts(ms + 1) }));
  assert.equal(stable({ a: 1, b: undefined }), stable({ a: 1 }));
});
