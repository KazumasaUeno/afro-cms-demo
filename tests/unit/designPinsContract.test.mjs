// ピンメモの共有契約（src/shared/ai/designPins.ts。PLAN_DESIGN_PINS §4.1・§4.2・§6 Unit）。U1 の純関数が対象で、U2〜U5 を待たない。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/designPinsContract.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../../src/shared/ai/designPins.ts';
import { MEMO_FORBIDDEN_CHARS } from '../../src/features/design/designMemo.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('device widths equal previews/shared.tsx DEVICE_WIDTH', () => {
  const m = /DEVICE_WIDTH[^=]*=\s*\{([^}]*)\}/.exec(read('src/features/design/previews/shared.tsx'));
  assert.ok(m, 'DEVICE_WIDTH が見つからない');
  const w = Object.fromEntries([...m[1].matchAll(/(\w+)\s*:\s*(\d+)/g)].map((x) => [x[1], Number(x[2])]));
  assert.deepEqual(C.DESIGN_PIN_WIDTH, w);
  assert.deepEqual([...C.DESIGN_PIN_DEVICES].sort(), Object.keys(w).sort());
});

test('DESIGN_TEXT_BAD_CHARS: same source as the memo callable BAD_CHARS and the old client value', () => {
  // 旧 memo.ts（C-8 の前。コミット 3d70f36）の BAD_CHARS をそのまま固定する。C-8 の後の memo.ts は共有の定数を import するだけ（複製を持たない＝MUST-I5）
  const OLD_MEMO_BAD_CHARS = String.raw`/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u2028\u2029\u061C\u180E]/`;
  assert.equal(C.DESIGN_TEXT_BAD_CHARS.toString(), OLD_MEMO_BAD_CHARS, '値は 1 文字も変わらない');
  const memoSrc = read('functions/src/design/memo.ts');
  assert.match(memoSrc, /import \{ DESIGN_TEXT_BAD_CHARS \} from '\.\.\/ai\/shared\/designPins'/);
  assert.match(memoSrc, /const BAD_CHARS = DESIGN_TEXT_BAD_CHARS;/);
  assert.doesNotMatch(memoSrc, /const BAD_CHARS = \//, 'memo.ts に正規表現の複製を置かない');
  assert.equal(C.DESIGN_TEXT_BAD_CHARS.source, MEMO_FORBIDDEN_CHARS.source, 'designMemo.ts の MEMO_FORBIDDEN_CHARS と 1 文字も違わない');
  assert.equal(C.DESIGN_TEXT_BAD_CHARS.flags, MEMO_FORBIDDEN_CHARS.flags);
});

test('MEMO_FORBIDDEN_CHARS is the same object as DESIGN_TEXT_BAD_CHARS (impact d: 再 export。U3 で緑)', () => {
  assert.equal(MEMO_FORBIDDEN_CHARS, C.DESIGN_TEXT_BAD_CHARS);
});

test('functions/ generated copy is identical (ai:check の代わりに内容を比較)', () => {
  assert.equal(read('functions/src/ai/shared/designPins.ts').replace(/^\/\/.*\n/gm, ''), read('src/shared/ai/designPins.ts').replace(/^\/\/.*\n/gm, ''));
});

test('limits and demo constants', () => {
  assert.equal(C.DEMO_PIN_REVISION, 1);
  assert.equal(C.DEMO_PIN_LIMIT, 50);
  assert.equal(C.DESIGN_PIN_LIMIT_PER_REV, 200);
  assert.equal(C.DESIGN_PIN_LIMIT_PER_KEY, 50);
  assert.equal(C.DESIGN_PIN_CREATED_TOTAL_MAX, 1000);
  assert.equal(C.DESIGN_PIN_RATE_PER_USER_MIN, 30);
  assert.equal(C.DESIGN_PIN_RATE_PER_PROJECT_DAY, 600);
  assert.equal(C.DESIGN_PIN_MAX_Y, 20000);
  assert.equal(C.DESIGN_PIN_TEXT_MAX, 500);
  assert.equal(C.DESIGN_PIN_TEXT_LINES, 20);
});

test('regexes: pinId / requestId / pageKey', () => {
  for (const ok of ['a'.repeat(20), 'AbCdEfGhIjKlMnOpQrSt', '01234567890123456789']) assert.ok(C.DESIGN_PIN_ID_RE.test(ok), ok);
  for (const bad of ['', 'a'.repeat(19), 'a'.repeat(21), `${'a'.repeat(9)}/${'a'.repeat(10)}`, '../'.padEnd(20, 'a'), 'a b'.padEnd(20, 'a'), `${'a'.repeat(19)}\n`]) assert.ok(!C.DESIGN_PIN_ID_RE.test(bad), JSON.stringify(bad));
  assert.ok(C.DESIGN_PIN_REQUEST_ID_RE.test('3f2b8c1e-5a4d-4e9f-8b7a-1c2d3e4f5a6b'));
  for (const bad of ['', 'x', '3f2b8c1e-5a4d-1e9f-8b7a-1c2d3e4f5a6b', '3f2b8c1e-5a4d-4e9f-cb7a-1c2d3e4f5a6b', '3F2B8C1E-5A4D-4E9F-8B7A-1C2D3E4F5A6B', '3f2b8c1e-5a4d-4e9f-8b7a-1c2d3e4f5a6b0']) assert.ok(!C.DESIGN_PIN_REQUEST_ID_RE.test(bad), bad);
  for (const ok of ['top', 'a-shop', 'a1', 'x'.repeat(64)]) assert.ok(C.DESIGN_PIN_PAGE_KEY_RE.test(ok), ok);
  for (const bad of ['', 'a.b', '`', '__name__', '-a', 'A', 'a/b', 'x'.repeat(65), 'a b', 'a\n']) assert.ok(!C.DESIGN_PIN_PAGE_KEY_RE.test(bad), JSON.stringify(bad));
});

test('checkPinText: trim・CRLF・コードポイント・行数・BAD_CHARS', () => {
  assert.deepEqual(C.checkPinText('  行1\r\n行2\r  '), { ok: true, text: '行1\n行2' });
  assert.deepEqual(C.checkPinText('\t行1\n\t行2'), { ok: true, text: '行1\n\t行2' }, '先頭のタブは trim される・中のタブは残る');
  for (const v of [5, null, undefined, {}, ['a']]) assert.deepEqual(C.checkPinText(v), { ok: false, code: 'type' });
  for (const v of ['', '   ', '\n\n']) assert.deepEqual(C.checkPinText(v), { ok: false, code: 'empty' });
  assert.equal(C.checkPinText('あ'.repeat(500)).ok, true);
  assert.deepEqual(C.checkPinText('あ'.repeat(501)), { ok: false, code: 'too-long' });
  assert.equal(C.checkPinText('😀'.repeat(500)).ok, true, 'サロゲートペアは 1 文字');
  assert.deepEqual(C.checkPinText('😀'.repeat(501)), { ok: false, code: 'too-long' });
  assert.equal(C.checkPinText(Array(20).fill('a').join('\n')).ok, true);
  assert.deepEqual(C.checkPinText(Array(21).fill('a').join('\n')), { ok: false, code: 'too-many-lines' });
  const bad = ['\u0000', '\u0007', '\u001B', '\u007F', '\u0085', '\u200B', '\u200D', '\u200F', '\u202A', '\u202E', '\u2060', '\u2066', '\u2069', '\uFEFF', '\u2028', '\u2029', '\u061C', '\u180E'];
  for (const c of bad) assert.deepEqual(C.checkPinText(`前${c}後`), { ok: false, code: 'bad-chars' }, `U+${c.charCodeAt(0).toString(16)}`);
  assert.equal(C.checkPinText('日本語\n改行\tタブ ！？').ok, true);
});

test('pinKeyOf: 列挙値と数字だけ', () => {
  assert.equal(C.pinKeyOf('minimal', 'pc', 0), 'minimal|pc|0');
  assert.equal(C.pinKeyOf('premium', 'phone', 2), 'premium|phone|2');
  for (const [v, d, s] of [['x', 'pc', 0], ['minimal', 'watch', 0], ['minimal', 'pc', 3], ['minimal', 'pc', -1], ['minimal', 'pc', 1.5], ['minimal', 'pc', '1'], ['minimal|', 'pc', 0], ['minimal', 'pc|0', 0], ['minimal', 'pc', NaN], [undefined, 'pc', 0], ['__proto__', 'pc', 0]]) {
    assert.equal(C.pinKeyOf(v, d, s), null, JSON.stringify([v, d, s]));
  }
});

test('pinPositionOk: 整数・幅の内側・y 0..20000', () => {
  assert.equal(C.pinPositionOk('pc', 0, 0), true);
  assert.equal(C.pinPositionOk('pc', 1279, 20000), true);
  assert.equal(C.pinPositionOk('phone', 389, 5), true);
  for (const [d, x, y] of [['pc', -1, 0], ['pc', 1280, 0], ['tablet', 820, 0], ['phone', 390, 0], ['pc', 0, -1], ['pc', 0, 20001], ['pc', 1.5, 0], ['pc', 0, 1.5], ['pc', '10', 0], ['pc', 0, '10'], ['pc', NaN, 0], ['pc', Infinity, 0], ['pc', null, 0]]) {
    assert.equal(C.pinPositionOk(d, x, y), false, JSON.stringify([d, x, y]));
  }
});

const goodPin = () => ({
  schemaVersion: 1, revision: 1, variant: 'minimal', pageKey: 'top', screen: 0, pageLabel: '', device: 'pc', x: 10, y: 20, pinNo: 1, text: '本文',
  resolved: false, side: 'afro', createdAt: 0, updatedAt: 0, editSeq: 1, textSide: 'afro', textAt: 0,
});
test('pinDocOf: 正しい文書は通り、型の合わない文書は null（MUST-X2・U-02 のモデル部分）', () => {
  assert.ok(C.pinDocOf(goodPin()));
  assert.ok(C.pinDocOf({ ...goodPin(), resolvedSide: 'client', resolvedAt: 1 }));
  assert.ok(C.pinDocOf({ ...goodPin(), pageKey: 'a-shop', screen: 1, pageLabel: 'ショップ', device: 'phone', x: 389 }));
  const mut = {
    'not object': null, array: [], string: 'x',
    'schemaVersion 2': { schemaVersion: 2 }, 'x string': { x: '10' }, 'x float': { x: 1.5 }, 'x out of width': { x: 1280 }, 'x negative': { x: -1 }, 'y too big': { y: 20001 },
    'x NaN': { x: NaN }, 'device bad': { device: 'watch' }, 'variant bad': { variant: 'x' }, 'pageKey bad': { pageKey: 'a.b' }, 'pageKey css': { pageKey: 'a;b{}' },
    'screen 3': { screen: 3 }, 'screen string': { screen: '0' }, 'pinNo 0': { pinNo: 0 }, 'editSeq 0': { editSeq: 0 }, 'revision 0': { revision: 0 },
    'text number': { text: 5 }, 'text empty': { text: '' }, 'text huge': { text: 'a'.repeat(1001) }, 'resolved string': { resolved: 'false' },
    'side bad': { side: 'admin' }, 'textSide bad': { textSide: 'x' }, 'resolvedSide bad': { resolvedSide: 'x' }, 'pageLabel long': { pageLabel: 'a'.repeat(61) },
    'phone x 390': { device: 'phone', x: 390 },
  };
  for (const [name, o] of Object.entries(mut)) {
    const input = o === null || Array.isArray(o) || typeof o === 'string' ? o : { ...goodPin(), ...o };
    assert.equal(C.pinDocOf(input), null, name);
  }
  assert.equal(C.pinDocOf(undefined), null);
  const missing = goodPin(); delete missing.device;
  assert.equal(C.pinDocOf(missing), null, 'device 欠落');
});

test('pinRevDocOf', () => {
  const good = { schemaVersion: 1, revision: 1, nextPinNo: 1, activeCount: 0, byKey: {}, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 0, updatedAt: 0 };
  assert.ok(C.pinRevDocOf(good));
  assert.ok(C.pinRevDocOf({ ...good, byKey: { 'minimal|pc|0': 0, 'minimal|pc|1': 3 } }), '0 のキーを許す');
  for (const o of [{ byKey: { a: -1 } }, { byKey: [] }, { activeCount: -1 }, { nextPinNo: 0 }, { deletedBy: { afro: 0 } }, { schemaVersion: 2 }, { createdTotal: 1.5 }]) assert.equal(C.pinRevDocOf({ ...good, ...o }), null, JSON.stringify(o));
  assert.equal(C.pinRevDocOf(null), null);
});

test('DESIGN_PIN_INPUT_KEYS: 操作ごとの許すキー（side・by*・pinNo・時刻・editSeq は含まない）', () => {
  assert.deepEqual(Object.keys(C.DESIGN_PIN_INPUT_KEYS).sort(), ['create', 'delete', 'edit', 'resolve']);
  for (const keys of Object.values(C.DESIGN_PIN_INPUT_KEYS)) for (const k of ['side', 'byUid', 'pinNo', 'createdAt', 'updatedAt', 'editSeq', 'screen', 'pageLabel']) assert.ok(!keys.includes(k), k);
  assert.ok(C.DESIGN_PIN_INPUT_KEYS.edit.includes('baseEditSeq'));
  assert.ok(!C.DESIGN_PIN_INPUT_KEYS.create.includes('pinId'), '作成は pinId を受け取らない（MUST-I2。サーバーが採番）');
});
