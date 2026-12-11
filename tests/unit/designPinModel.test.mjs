// ピンの座標・新着・件数の純関数（src/features/design/pins/pinModel.ts。PLAN_DESIGN_PINS §6 Unit designPinModel。U3 の成果物）。
// U3 が入るまで赤（ファイルが無い）。関数名・引数は UT が決めた「想定 API」で、U3 はこれに合わせるか、違う名前なら UT に差し戻して合わせ直す:
//   toLogical({ px, py, scale, device }) → {x, y}   画面の px（縮小する箱の左上からの距離）→ 論理 px。整数・x は 0..幅-1 に収める・y は 0..20000
//   toScreen({ x, y, scale }) → {left, top}           論理 px → 箱の中の px（印は scale(1/s) で描くので位置だけ）
//   sortPins(pins) → pinNo 昇順の新しい配列（元を変えない）
//   newPinIds({ pins, side, lastOpenedAt }) → string[]   相手側が作成・編集（textSide !== side）し、textAt が lastOpenedAt（ms）より後のもの
//   pinCounts({ pins, variant, device, screen }) → { here, total }   未解決だけ。here＝その（案・端末・画面）、total＝この版の全体
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/designPinModel.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESIGN_PIN_WIDTH } from '../../src/shared/ai/designPins.ts';

const M = await import('../../src/features/design/pins/pinModel.ts');
const need = (name) => assert.equal(typeof M[name], 'function', `pinModel.ts が ${name} を export していない（U3）`);

test('toLogical / toScreen: s = 0.3 / 1 / 1.5（fill）で往復しても ±2 px 以内（AC-PIN-03/04）', () => {
  need('toLogical'); need('toScreen');
  for (const device of ['pc', 'tablet', 'phone']) for (const scale of [0.3, 0.5, 1, 1.5]) {
    for (const [x, y] of [[0, 0], [1, 1], [Math.floor(DESIGN_PIN_WIDTH[device] / 2), 333], [DESIGN_PIN_WIDTH[device] - 1, 12345], [17, 20000]]) {
      const { left, top } = M.toScreen({ x, y, scale });
      assert.equal(left, x * scale);
      assert.equal(top, y * scale);
      const back = M.toLogical({ px: left, py: top, scale, device });
      assert.ok(Math.abs(back.x - x) <= 2 && Math.abs(back.y - y) <= 2, `${device} s=${scale} (${x},${y}) → (${back.x},${back.y})`);
      assert.ok(Number.isInteger(back.x) && Number.isInteger(back.y));
    }
  }
});

test('toLogical: 整数にし、端末の幅と y の上限に収める（サーバーの範囲検査を通る値だけ作る）', () => {
  need('toLogical');
  const a = M.toLogical({ px: -5, py: -5, scale: 1, device: 'pc' });
  assert.deepEqual(a, { x: 0, y: 0 });
  const b = M.toLogical({ px: 99999, py: 99999 * 1, scale: 1, device: 'phone' });
  assert.deepEqual(b, { x: 389, y: 20000 });
  const c = M.toLogical({ px: 100.4, py: 50.6, scale: 1, device: 'pc' });
  assert.deepEqual(c, { x: 100, y: 51 });
  assert.deepEqual(M.toLogical({ px: 150, py: 300, scale: 1.5, device: 'pc' }), { x: 100, y: 200 });
  assert.deepEqual(M.toLogical({ px: 30, py: 60, scale: 0.3, device: 'tablet' }), { x: 100, y: 200 });
});

const pin = (o) => ({ id: `id${o.pinNo}`, schemaVersion: 1, revision: 2, variant: 'minimal', pageKey: 'top', screen: 0, pageLabel: '', device: 'pc', x: 1, y: 1, text: 't', resolved: false, side: 'afro', editSeq: 1, textSide: 'afro', createdAt: 0, updatedAt: 0, textAt: 1000, ...o });

test('sortPins: pinNo 昇順・元の配列を変えない・同じ入力で同じ並び', () => {
  need('sortPins');
  const input = [pin({ pinNo: 3 }), pin({ pinNo: 1 }), pin({ pinNo: 10 }), pin({ pinNo: 2 })];
  const copy = [...input];
  assert.deepEqual(M.sortPins(input).map((p) => p.pinNo), [1, 2, 3, 10], '数として並べる（文字列順なら 1,10,2,3）');
  assert.deepEqual(input, copy);
  assert.deepEqual(M.sortPins([]), []);
});

test('newPinIds: 相手側が作成・編集したピンで、最後に開いた時刻より後のものだけ（SA-5）', () => {
  need('newPinIds');
  const pins = [
    pin({ pinNo: 1, side: 'client', textSide: 'client', textAt: 2000 }),          // 相手の新規 → 新着
    pin({ pinNo: 2, side: 'client', textSide: 'client', textAt: 500 }),           // 相手だが開く前 → 新着でない
    pin({ pinNo: 3, side: 'afro', textSide: 'afro', textAt: 2000 }),              // 自分のもの → 新着でない
    pin({ pinNo: 4, side: 'afro', textSide: 'client', textAt: 3000, editSeq: 2 }), // 自分のピンを相手が編集 → 新着
    pin({ pinNo: 5, side: 'client', textSide: 'afro', textAt: 3000, editSeq: 2 }), // 相手のピンを自分が編集 → 新着でない
    pin({ pinNo: 6, side: 'client', textSide: 'client', textAt: 1000 }),          // 境界（同時刻）は新着でない
  ];
  assert.deepEqual([...M.newPinIds({ pins, side: 'afro', lastOpenedAt: 1000 })].sort(), ['id1', 'id4']);
  assert.deepEqual([...M.newPinIds({ pins, side: 'client', lastOpenedAt: 1000 })].sort(), ['id3', 'id5']);
  assert.deepEqual([...M.newPinIds({ pins, side: 'afro', lastOpenedAt: 0 })].sort(), ['id1', 'id2', 'id4', 'id6']);
  assert.deepEqual([...M.newPinIds({ pins: [], side: 'afro', lastOpenedAt: 0 })], []);
});

test('pinCounts: 未解決だけ。その（案・端末・画面）と版の全体の内訳（OP の「未解決: このページ・PC a 件 ／ この版の全体 b 件」）', () => {
  need('pinCounts');
  const pins = [
    pin({ pinNo: 1 }), pin({ pinNo: 2 }), pin({ pinNo: 3, resolved: true }),
    pin({ pinNo: 4, device: 'phone' }), pin({ pinNo: 5, screen: 1, pageKey: 'a-shop' }), pin({ pinNo: 6, variant: 'creative' }),
  ];
  assert.deepEqual(M.pinCounts({ pins, variant: 'minimal', device: 'pc', screen: 0 }), { here: 2, total: 5 });
  assert.deepEqual(M.pinCounts({ pins, variant: 'minimal', device: 'phone', screen: 0 }), { here: 1, total: 5 });
  assert.deepEqual(M.pinCounts({ pins, variant: 'minimal', device: 'pc', screen: 1 }), { here: 1, total: 5 });
  assert.deepEqual(M.pinCounts({ pins, variant: 'premium', device: 'pc', screen: 0 }), { here: 0, total: 5 });
  assert.deepEqual(M.pinCounts({ pins: [], variant: 'minimal', device: 'pc', screen: 0 }), { here: 0, total: 0 });
});

test('pins/ の純粋性: pinModel.ts は React・@/store・useDemo・designVariants を import しない', async () => {
  const fs = await import('node:fs');
  const code = fs.readFileSync(new URL('../../src/features/design/pins/pinModel.ts', import.meta.url), 'utf8');
  assert.ok(!/from ['"](react|@\/store|@\/data\/designs)/.test(code) && !/useDemo|designVariants/.test(code));
});
