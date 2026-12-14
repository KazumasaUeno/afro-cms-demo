// ピンの画面部品の純粋ロジック（IMPL_PLAN_STUDIO_IMAGES_PINS U9。AC-P-02・04・10・11・14、SO2-TEST-20・21）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEVICE_CHOICES, checkPinText, clickToPin, countOpen, newPinRequestId, parseCoordInput, pinAccess, pinErrorText, pinNumber, pinToBox,
  pinViewportOverride, scrollTopForPin, pinAccessOf, pinRowOps, buildPinOpInput, effectiveWorkSha, splitPins, stageBox, stageScale, withPinViewport, PIN_READONLY_TEXT,
} from '../../src/features/studioAi/pins/pinGeometry.ts';
import { PIN_DEVICES, PIN_DEVICE_IDS, PIN_REQUEST_ID_RE, parsePinInput, pinPolicy } from '../../src/shared/ai/designPins.ts';
import { frameAttrs } from '../../src/features/present/live/presentLiveModel.ts';

test('端末: 幅 1280/820/390・固定の高さ 8000/10000/14000', () => {
  assert.deepEqual(DEVICE_CHOICES.map((d) => d.width), [1280, 820, 390]);
  assert.deepEqual(PIN_DEVICE_IDS.map((d) => PIN_DEVICES[d].height), [8000, 10000, 14000]);
});
test('stageScale / stageBox: 欄に収める（拡大しない）。測れないときは 1', () => {
  assert.equal(stageScale(640, 'pc1280'), 0.5); assert.equal(stageScale(2000, 'pc1280'), 1); assert.equal(stageScale(0, 'pc1280'), 1); assert.equal(stageScale(NaN, 'phone390'), 1);
  assert.deepEqual(stageBox('pc1280', 0.5), { width: 640, height: 4000 });
});
test('AC-P-02: 3 端末 × 縮尺 3 種で クリック → 保存値 → 表示位置 が往復一致する', () => {
  for (const device of PIN_DEVICE_IDS) {
    const f = PIN_DEVICES[device];
    for (const s of [1, 0.5, 0.3]) {
      const b = stageBox(device, s);
      for (const [fx, fy] of [[0, 0], [0.25, 0.1], [0.5, 0.5], [0.9, 0.999]]) {
        const px = b.width * fx, py = b.height * fy;
        const pin = clickToPin({ px, py, scale: s, device });
        assert.ok(pin, `${device} s=${s}`);
        assert.ok(Number.isInteger(pin.y) && pin.y >= 0 && pin.y < f.height); assert.ok(pin.x >= 0 && pin.x <= 1);
        const back = pinToBox(pin, s, device);
        assert.ok(Math.abs(back.left - px) <= f.width * s * 0.00006 + 1e-6, `x ${device} s=${s}`);
        assert.ok(Math.abs(back.top - py) <= s + 1e-6, `y ${device} s=${s}`);
        // 別の縮尺で描き直しても同じ位置（文書上の点が同じ）
        const other = pinToBox(pin, 1, device);
        assert.ok(Math.abs(other.top - pin.y) < 1e-9);
      }
    }
  }
});
test('AC-P-02: H 以上（下端より下）・箱の外・非数のクリックは置かせない', () => {
  assert.equal(clickToPin({ px: 10, py: 8000, scale: 1, device: 'pc1280' }), null);
  assert.equal(clickToPin({ px: 10, py: 7999, scale: 1, device: 'pc1280' }).y, 7999);
  assert.equal(clickToPin({ px: 10, py: 4000.5, scale: 0.5, device: 'pc1280' }), null, 'y=8001 相当');
  assert.equal(clickToPin({ px: -1, py: 5, scale: 1, device: 'pc1280' }), null);
  assert.equal(clickToPin({ px: 1281, py: 5, scale: 1, device: 'pc1280' }), null);
  assert.equal(clickToPin({ px: 5, py: -1, scale: 1, device: 'phone390' }), null);
  assert.equal(clickToPin({ px: NaN, py: 5, scale: 1, device: 'phone390' }), null);
  // 計算した結果はサーバーの入力検査（parsePinInput）を通る
  const pin = clickToPin({ px: 333, py: 777, scale: 0.75, device: 'tablet820' });
  const r = parsePinInput({ projectId: 'p1', op: 'create', ctx: 'work', pageKey: 'top', variant: 'minimal', device: 'tablet820', x: pin.x, y: pin.y, text: 'a', requestId: newPinRequestId() });
  assert.equal(r.ok, true);
});
test('AC-P-14: 座標入力（x は %・y は px）。範囲外・小数の y・非数は拒否', () => {
  assert.deepEqual(parseCoordInput('50', '120', 'pc1280'), { x: 0.5, y: 120 });
  assert.deepEqual(parseCoordInput(12.34567, 0, 'phone390'), { x: 0.1235, y: 0 });
  for (const [x, y] of [['101', '0'], ['-1', '0'], ['50', '8000'], ['50', '1.5'], ['', '5'], ['a', '5'], ['50', '-1'], [NaN, 1], [null, 1]]) assert.equal(parseCoordInput(x, y, 'pc1280'), null, `${x},${y}`);
  assert.equal(parseCoordInput('50', '13999', 'phone390').y, 13999); assert.equal(parseCoordInput('50', '14000', 'phone390'), null);
});
test('scrollTopForPin: ピンが見える範囲の上から 1/4 に来る（負にならない）', () => {
  assert.equal(scrollTopForPin({ y: 4000 }, 0.5, 400), 1900); assert.equal(scrollTopForPin({ y: 10 }, 1, 800), 0);
});
const pin = (o) => ({ id: 'i', pageKey: 'top', variant: 'minimal', device: 'pc1280', ctx: 'work', htmlSha: 'a'.repeat(64), x: 0.1, y: 5, text: 't', status: 'open', authorSide: 'afro', mine: true, seq: 1, createdAt: 1, ...o });
test('AC-P-04: 今の HTML のピンと前の版のピンに分ける（別の場所は出さない・解決の状態は保つ）', () => {
  const cur = 'a'.repeat(64), old = 'b'.repeat(64);
  const pins = [pin({ id: '1', createdAt: 3 }), pin({ id: '2', htmlSha: old, status: 'resolved', createdAt: 1 }), pin({ id: '3', device: 'phone390' }), pin({ id: '4', pageKey: 'x' }), pin({ id: '5', variant: 'premium' }), pin({ id: '6', createdAt: 2 })];
  const r = splitPins(pins, { pageKey: 'top', variant: 'minimal', device: 'pc1280', curSha: cur });
  assert.deepEqual(r.current.map((p) => p.id), ['6', '1']); assert.deepEqual(r.previous.map((p) => p.id), ['2']); assert.equal(r.previous[0].status, 'resolved');
  const none = splitPins(pins, { pageKey: 'top', variant: 'minimal', device: 'pc1280', curSha: null });
  assert.equal(none.current.length, 0); assert.equal(none.previous.length, 3);
  assert.equal(pinNumber(r.current, '1'), 2); assert.equal(countOpen(pins), 5);
});
test('R-2: 固定の高さ用の上書き CSS は名目の画面の高さ。head の直後（無ければ先頭）へ入る', () => {
  assert.ok(pinViewportOverride('phone390').includes('844px')); assert.ok(pinViewportOverride('tablet820').includes('1180px')); assert.ok(pinViewportOverride('pc1280').includes('800px'));
  const a = withPinViewport('<!DOCTYPE html><html><head><title>t</title></head><body></body></html>', 'pc1280');
  assert.ok(a.indexOf('data-pin-vh') < a.indexOf('<title>')); assert.ok(a.startsWith('<!DOCTYPE html>'));
  assert.ok(withPinViewport('<p>x</p>', 'pc1280').startsWith('<style data-pin-vh>'));
  assert.ok(withPinViewport('<!DOCTYPE html><p>x</p>', 'pc1280').startsWith('<!DOCTYPE html><style'));
});
test('本文の検査: 空・500 字超・制御／双方向制御は拒否。数えるのはコードポイント', () => {
  assert.equal(checkPinText('  ').reason, 'empty'); assert.equal(checkPinText('a'.repeat(500)).ok, true); assert.equal(checkPinText('a'.repeat(501)).reason, 'too-long');
  assert.equal(checkPinText('😀'.repeat(500)).ok, true); assert.equal(checkPinText('😀'.repeat(501)).ok, false);
  for (const bad of ['a\u202Eb', 'a\u0000b', 'a\u200Bb']) assert.equal(checkPinText(bad).reason, 'bad-char');
  assert.equal(checkPinText('<img src=x onerror=alert(1)>').ok, true, 'HTML は文字として扱う（出力側で文字のまま出す）');
});
test('requestId: サーバーの形（16〜64 字）。毎回違う', () => {
  const a = newPinRequestId(), b = newPinRequestId();
  assert.match(a, PIN_REQUEST_ID_RE); assert.notEqual(a, b);
});
test('政策の表示: 協力会社・担当外は読むだけ。お客様は on かつ requested の現行版だけ。archived・旧版は理由つき', () => {
  const ver = { customerVisible: true, status: 'requested', current: true };
  const base = { mode: 'on', ctx: 'r2', archived: false, version: ver };
  assert.deepEqual(pinAccess({ ...base, role: 'partner' }), { canCreate: false, readOnlyReason: 'role' });
  assert.deepEqual(pinAccess({ ...base, role: 'none' }), { canCreate: false, readOnlyReason: 'role' });
  assert.deepEqual(pinAccess({ ...base, role: 'client' }), { canCreate: true, readOnlyReason: null });
  assert.equal(pinAccess({ ...base, role: 'client', mode: 'internal' }).readOnlyReason, 'mode');
  assert.equal(pinAccess({ ...base, role: 'client', ctx: 'work', version: undefined }).canCreate, false);
  assert.equal(pinAccess({ ...base, role: 'client', version: { ...ver, status: 'approved' } }).readOnlyReason, 'not-open');
  assert.equal(pinAccess({ ...base, role: 'internal', archived: true }).readOnlyReason, 'archived');
  assert.equal(pinAccess({ ...base, role: 'admin', version: { ...ver, current: false } }).readOnlyReason, 'old-version');
  assert.deepEqual(pinAccess({ mode: 'internal', ctx: 'work', archived: false, role: 'internal' }), { canCreate: true, readOnlyReason: null });
  for (const r of ['role', 'mode', 'archived', 'not-open', 'old-version']) assert.ok(PIN_READONLY_TEXT[r]);
  assert.ok(pinErrorText('html-changed').includes('作り直')); assert.ok(pinErrorText('zzz').includes('保存できません')); assert.ok(pinErrorText(undefined));
});
test('AC-P-10・AC-P-11・SO2-TEST-20/21: ピン部品に innerHTML 系が無い／agentId を渡さない／iframe は LiveFrame（sandbox・CSP 固定）だけ', () => {
  for (const f of ['PinStage.tsx', 'PinList.tsx', 'PinWorkspace.tsx', 'pinGeometry.ts', 'pinPort.ts']) {
    const src = readFileSync(new URL(`../../src/features/studioAi/pins/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<![:'"])\/\/.*$/gm, '');
    assert.ok(!/dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|contentDocument|contentWindow|postMessage/.test(src), `${f}: 禁止 API`);
    assert.ok(!/agentId/.test(src), `${f}: agentId を渡さない`);
    assert.ok(!/<iframe|component="iframe"/.test(src), `${f}: iframe は LiveFrame だけ`);
  }
  const stage = readFileSync(new URL('../../src/features/studioAi/pins/PinStage.tsx', import.meta.url), 'utf8');
  assert.ok(/<LiveFrame kind="after"/.test(stage));
  const a = frameAttrs('after', '<p>x</p>', 't'); assert.equal(a.sandbox, '');
});

const H = 'a'.repeat(64), H2 = 'b'.repeat(64);
const mkPin = (o = {}) => ({ id: 'f'.repeat(32), pageKey: 'p', variant: 'minimal', device: 'pc1280', ctx: 'work', htmlSha: H, x: 0.5, y: 10, text: 't', status: 'open', authorSide: 'afro', mine: true, seq: 3, createdAt: 1, ...o });
test('buildPinOpInput: pinId・baseSeq(=pin.seq)・ピンの ctx。edit だけ text(trim)。余分なキー無し', () => {
  const pin = mkPin({ ctx: 'r2' });
  assert.deepEqual(buildPinOpInput('resolve', { projectId: 'P', pin }), { projectId: 'P', op: 'resolve', ctx: 'r2', pinId: pin.id, baseSeq: 3 });
  assert.deepEqual(buildPinOpInput('edit', { projectId: 'P', pin, text: ' hi ' }), { projectId: 'P', op: 'edit', ctx: 'r2', pinId: pin.id, baseSeq: 3, text: 'hi' });
  for (const op of ['resolve', 'reopen', 'delete', 'edit']) assert.ok(parsePinInput(buildPinOpInput(op, { projectId: 'P', pin, text: 'x' })).ok, op);
});
test('pinRowOps: 作り直された案の前のピン（work・htmlSha≠curSha）は解決・未解決に戻すだけ。今の案のピン・curSha を渡さない呼び出しは従来どおり', () => {
  const int = pinAccessOf({ mode: 'on', ctx: 'work', archived: false, role: 'internal' });
  const adm = pinAccessOf({ mode: 'on', ctx: 'work', archived: false, role: 'admin' });
  const NEW = 'b'.repeat(64);
  for (const acc of [int, adm]) {
    assert.deepEqual(pinRowOps(acc, mkPin(), 'work', NEW), { toggle: true, edit: false, delete: false }, '前の版（sha が違う）');
    assert.deepEqual(pinRowOps(acc, mkPin({ status: 'resolved' }), 'work', NEW), { toggle: true, edit: false, delete: false }, '解決済みも未解決に戻すだけ');
    assert.deepEqual(pinRowOps(acc, mkPin(), 'work', null), { toggle: true, edit: false, delete: false }, '今の sha が不明');
    assert.deepEqual(pinRowOps(acc, mkPin(), 'work', H), { toggle: true, edit: true, delete: true }, '今の案のピン');
    assert.deepEqual(pinRowOps(acc, mkPin(), 'work'), { toggle: true, edit: true, delete: true }, 'curSha 無しは判定しない');
  }
  const r = pinPolicy({ op: 'edit', role: 'internal', mode: 'on', ctx: 'work', archived: false, pin: { status: 'open', mine: true, stale: true } });
  assert.deepEqual([r.ok, r.reason], [false, 'old-version']);
  assert.equal(pinPolicy({ op: 'resolve', role: 'internal', mode: 'on', ctx: 'work', archived: false, pin: { status: 'open', mine: true, stale: true } }).ok, true);
});
test('pinRowOps: 社内は自分のピンを編集・削除・解決／他人のピンは解決のみ／admin は削除可／お客様は自分の未解決ピン／前の版は解決のみ／協力会社は無し', () => {
  const work = { mode: 'on', ctx: 'work', archived: false };
  const int = pinAccessOf({ ...work, role: 'internal' });
  assert.deepEqual(pinRowOps(int, mkPin(), 'work'), { toggle: true, edit: true, delete: true });
  assert.deepEqual(pinRowOps(int, mkPin({ mine: false }), 'work'), { toggle: true, edit: false, delete: false });
  assert.equal(pinRowOps(pinAccessOf({ ...work, role: 'admin' }), mkPin({ mine: false }), 'work').delete, true);
  assert.deepEqual(pinRowOps(pinAccessOf({ ...work, role: 'partner' }), mkPin(), 'work'), { toggle: false, edit: false, delete: false });
  assert.deepEqual(pinRowOps(int, mkPin({ ctx: 'r1' }), 'work'), { toggle: true, edit: false, delete: false });
  const cli = pinAccessOf({ mode: 'on', ctx: 'r2', archived: false, role: 'client', version: { customerVisible: true, status: 'requested', current: true } });
  assert.deepEqual(pinRowOps(cli, mkPin({ ctx: 'r2', authorSide: 'client' }), 'r2'), { toggle: true, edit: true, delete: true });
  assert.equal(pinRowOps(cli, mkPin({ ctx: 'r2', status: 'resolved' }), 'r2').delete, false);
  assert.deepEqual(pinRowOps({ canCreate: true, readOnlyReason: null }, mkPin(), 'work'), { toggle: false, edit: false, delete: false });
  assert.equal(pinRowOps(pinAccessOf({ ...work, archived: true, role: 'internal' }), mkPin(), 'work').toggle, false);
});
test('effectiveWorkSha: curSha(hex64) 優先・無ければスロットの htmlSha256・どちらも無ければ null。古いページのピンは「前の版」に落ちない', () => {
  assert.equal(effectiveWorkSha(H, H2), H); assert.equal(effectiveWorkSha(null, H2), H2); assert.equal(effectiveWorkSha('zz', H2), H2);
  assert.equal(effectiveWorkSha(null, undefined), null); assert.equal(effectiveWorkSha(undefined, 'short'), null);
  const at = { pageKey: 'p', variant: 'minimal', device: 'pc1280', curSha: effectiveWorkSha(undefined, H) };
  assert.equal(splitPins([mkPin()], at).current.length, 1);
});
test('PinWorkspace: 下書きは開始時の sha を送り、sha 変化で破棄・sha 無しは置けない文言', () => {
  const src = readFileSync(new URL('../../src/features/studioAi/pins/PinWorkspace.tsx', import.meta.url), 'utf8');
  assert.ok(/expectHtmlSha: draft\.sha/.test(src)); assert.ok(/draft\.sha !== p\.curSha/.test(src)); assert.ok(/PIN_NO_SHA_TEXT/.test(src));
  assert.ok(pinErrorText('state').length > 0);
});
