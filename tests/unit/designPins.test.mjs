// ピンの共有契約（IMPL_PLAN_STUDIO_IMAGES_PINS U1。DATA §6、REQ §7.2、SO2-TEST-17・19・22 の純粋な部分）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESIGN_PIN_COLLECTIONS, PIN_DEVICES, PIN_FRAME_HEIGHT, PIN_LIMITS, isPinTextSafe, parsePinInput, pinPolicy, roundPinX } from '../../src/shared/ai/designPins.ts';

const REQ = 'a1b2c3d4e5f6a7b8c9d0';
const create = (o = {}) => ({ projectId: 'p1', op: 'create', ctx: 'work', pageKey: 'a-home', variant: 'minimal', device: 'pc1280', x: 0.5, y: 100, text: '見出しを変更', requestId: REQ, ...o });
const PIN = 'f'.repeat(32);
const mut = (op, o = {}) => ({ projectId: 'p1', op, ctx: 'r1', pinId: PIN, baseSeq: 1, ...(op === 'edit' ? { text: 'x' } : {}), ...o });

test('端末の表と上限（D-U5・D-U9）', () => {
  assert.deepEqual(Object.keys(PIN_DEVICES), ['pc1280', 'tablet820', 'phone390']);
  assert.deepEqual([1280, 820, 390], Object.values(PIN_DEVICES).map((d) => d.width));
  assert.deepEqual([8000, 10000, 14000], Object.values(PIN_DEVICES).map((d) => d.height));
  assert.deepEqual([800, 1180, 844], Object.values(PIN_DEVICES).map((d) => d.screenHeight));
  assert.deepEqual(PIN_FRAME_HEIGHT, { pc1280: 8000, tablet820: 10000, phone390: 14000 });
  assert.deepEqual({ ...PIN_LIMITS }, { ...PIN_LIMITS, textChars: 500, revsPerPin: 50, perProject: 5000, perProjectPerDay: 600, perUserPerMinute: 30, perKey: 200 });
  assert.deepEqual([...DESIGN_PIN_COLLECTIONS], ['designPins', 'designPinEvents', 'designPinStats', 'designPinMeta', 'designPinRate']);
});
test('parsePinInput: 正常（text は trim・x は 4 桁）', () => {
  const r = parsePinInput(create({ text: '  こんにちは\n2 行目 ', x: 0.123456 }));
  assert.equal(r.ok, true); assert.equal(r.value.text, 'こんにちは\n2 行目'); assert.equal(r.value.x, 0.1235); assert.equal(roundPinX(1), 1);
  for (const op of ['edit', 'resolve', 'reopen', 'delete']) assert.equal(parsePinInput(mut(op)).ok, true, op);
  assert.equal(parsePinInput(create({ y: 7999 })).ok, true);
  assert.equal(parsePinInput(create({ device: 'phone390', y: 13999 })).ok, true);
  assert.equal(parsePinInput(create({ expectHtmlSha: 'a'.repeat(64) })).ok, true);
  assert.equal(parsePinInput(mut('edit', { ctx: 'r12' })).ok, true);
});
test('parsePinInput: 余分なキー・htmlSha・uid・authorSide・pinId を create に・x=1.5・NaN・Infinity・y=-1・y=H・小数・device="watch" は拒否（SO2-TEST-19）', () => {
  const bad = [
    create({ htmlSha: 'a'.repeat(64) }), create({ uid: 'u' }), create({ authorSide: 'client' }), create({ status: 'resolved' }), create({ pinId: PIN }),
    create({ x: 1.5 }), create({ x: -0.1 }), create({ x: NaN }), create({ x: Infinity }), create({ x: '0.5' }),
    create({ y: -1 }), create({ y: 8000 }), create({ y: 100.5 }), create({ y: NaN }), create({ device: 'tablet820', y: 10000 }), create({ device: 'phone390', y: 14000 }),
    create({ device: 'watch' }), create({ variant: 'x' }), create({ pageKey: '../x' }), create({ pageKey: '' }), create({ ctx: 'r0' }), create({ ctx: 'version:r1' }), create({ ctx: 'work ' }),
    create({ requestId: 'short' }), create({ requestId: undefined }), create({ projectId: '' }), create({ expectHtmlSha: 'x' }),
    mut('resolve', { text: 'x' }), mut('delete', { x: 1 }), mut('edit', { pageKey: 'a-home' }), mut('edit', { pinId: 'zz' }), mut('edit', { baseSeq: -1 }), mut('edit', { baseSeq: 1.5 }),
    { ...create(), op: 'move' }, null, 'x', [], { op: 'create' },
  ];
  for (const b of bad) assert.equal(parsePinInput(b).ok, false, JSON.stringify(b));
  assert.equal(parsePinInput(create({ htmlSha: 'a'.repeat(64) })).code, 'extra-key');
});
test('parsePinInput: 本文 — 空・空白だけ・500 字超（コードポイント）・制御・双方向制御・ゼロ幅は拒否。500 字ちょうど・サロゲートペアは可（SO2-TEST-22 の一部）', () => {
  for (const t of ['', '   ', 'a'.repeat(501), 'x\u0000y', 'x\u202Ey', 'x\u200By', 'x\u007Fy', 'x\uFEFFy', 5, null]) assert.equal(parsePinInput(create({ text: t })).ok, false, JSON.stringify(t));
  assert.equal(parsePinInput(create({ text: 'あ'.repeat(500) })).ok, true);
  assert.equal(parsePinInput(create({ text: '😀'.repeat(500) })).ok, true);
  assert.equal(parsePinInput(create({ text: '😀'.repeat(501) })).ok, false);
  assert.equal(parsePinInput(create({ text: 'a\tb\nc' })).ok, true);
  assert.equal(parsePinInput(create({ text: '<img src=x onerror=alert(1)>' })).ok, true, 'HTML は文字として受ける（表示側が文字として出す）');
  assert.equal(isPinTextSafe('a'), true); assert.equal(isPinTextSafe('a\u202Eb'), false);
});

// ---- pinPolicy: 役割 × mode × ctx × status × 作成者（SO2-TEST-17。全行を直に呼ぶ） ----
const verReq = { customerVisible: true, status: 'requested', current: true };
const base = (o) => ({ op: 'create', role: 'admin', mode: 'on', ctx: 'r1', archived: false, version: verReq, pin: { status: 'open', mine: true }, ...o });
const code = (o) => { const r = pinPolicy(base(o)); return r.ok ? `ok:${r.side}` : `${r.code}${r.reason ? `:${r.reason}` : ''}`; };

test('pinPolicy: 協力会社・担当外は全 op 拒否（AC-P-03。ctx・mode を問わない）', () => {
  for (const role of ['partner', 'none']) for (const op of ['create', 'edit', 'resolve', 'reopen', 'delete']) for (const ctx of ['work', 'r1']) for (const mode of ['off', 'internal', 'on'])
    assert.equal(code({ role, op, ctx, mode, version: ctx === 'work' ? undefined : verReq }), 'permission-denied', `${role}/${op}/${ctx}/${mode}`);
});
test('pinPolicy: 社内（admin・internal）— 作業中は全 op 可。edit は自分のピンだけ・delete は admin 全部／internal 自分だけ', () => {
  for (const role of ['admin', 'internal']) for (const mode of ['internal', 'on']) for (const op of ['create', 'resolve', 'reopen']) assert.equal(code({ role, mode, op, ctx: 'work', version: undefined }), 'ok:afro', `${role}/${mode}/${op}`);
  assert.equal(code({ role: 'admin', op: 'edit', ctx: 'work', version: undefined, pin: { status: 'open', mine: false } }), 'permission-denied');
  assert.equal(code({ role: 'admin', op: 'edit', ctx: 'work', version: undefined }), 'ok:afro');
  assert.equal(code({ role: 'admin', op: 'delete', ctx: 'work', version: undefined, pin: { status: 'resolved', mine: false } }), 'ok:afro');
  assert.equal(code({ role: 'internal', op: 'delete', ctx: 'work', version: undefined, pin: { status: 'open', mine: false } }), 'permission-denied');
  assert.equal(code({ role: 'internal', op: 'delete', ctx: 'work', version: undefined }), 'ok:afro');
  for (const op of ['resolve', 'reopen']) assert.equal(code({ role: 'internal', op, ctx: 'work', version: undefined, pin: { status: 'open', mine: false } }), 'ok:afro', '解決・未解決に戻すは全部');
});
test('pinPolicy: 社内 × 版 — requested の現行版は全 op／承認済みは resolve・reopen だけ／旧版・取り下げは resolve・reopen だけ（Q-1）', () => {
  for (const op of ['create', 'edit', 'resolve', 'reopen', 'delete']) assert.equal(code({ op, role: 'admin' }), 'ok:afro', op);
  for (const op of ['create', 'edit', 'delete']) assert.equal(code({ op, version: { ...verReq, status: 'approved' } }), 'failed-precondition:not-open', `approved/${op}`);
  for (const op of ['resolve', 'reopen']) assert.equal(code({ op, version: { ...verReq, status: 'approved' } }), 'ok:afro', `approved/${op}`);
  for (const v of [{ ...verReq, current: false }, { ...verReq, status: 'other' }]) {
    for (const op of ['create', 'edit', 'delete']) assert.equal(code({ op, version: v }), 'failed-precondition:old-version', `${JSON.stringify(v)}/${op}`);
    for (const op of ['resolve', 'reopen']) assert.equal(code({ op, version: v }), 'ok:afro');
  }
  // internal の間（mode=internal）も社内は版のピンを置ける（customerVisible=false の版）
  assert.equal(code({ op: 'create', mode: 'internal', version: { customerVisible: false, status: 'requested', current: true } }), 'ok:afro');
});
test('pinPolicy: archived は全 op failed-precondition（社内・お客様とも）', () => {
  for (const role of ['admin', 'internal', 'client']) for (const op of ['create', 'edit', 'resolve', 'reopen', 'delete']) assert.equal(code({ role, op, archived: true }), 'failed-precondition:archived', `${role}/${op}`);
});
test('pinPolicy: お客様 — 作業中は拒否（permission-denied）。mode≠on・版が非公開・requested でない・旧版は not-open（internal ではサーバーが拒否）', () => {
  for (const op of ['create', 'edit', 'resolve', 'reopen', 'delete']) assert.equal(code({ role: 'client', op, ctx: 'work', version: undefined }), 'permission-denied', `work/${op}`);
  for (const mode of ['off', 'internal']) for (const op of ['create', 'edit', 'delete']) assert.equal(code({ role: 'client', mode, op }), 'failed-precondition:not-open', `${mode}/${op}`);
  for (const v of [{ ...verReq, customerVisible: false }, { ...verReq, status: 'approved' }, { ...verReq, status: 'other' }, { ...verReq, current: false }])
    for (const op of ['create', 'edit', 'resolve', 'reopen', 'delete']) assert.equal(code({ role: 'client', op, version: v }), 'failed-precondition:not-open', `${JSON.stringify(v)}/${op}`);
});
test('pinPolicy: お客様 — requested の間: 作成可・自分のピンだけ編集・解決・戻す・削除（削除は未解決だけ）。他人のピンは permission-denied', () => {
  assert.equal(code({ role: 'client', op: 'create' }), 'ok:client');
  for (const op of ['edit', 'resolve', 'reopen']) {
    assert.equal(code({ role: 'client', op }), 'ok:client', op);
    assert.equal(code({ role: 'client', op, pin: { status: 'open', mine: false } }), 'permission-denied', `${op}/他人`);
  }
  assert.equal(code({ role: 'client', op: 'delete' }), 'ok:client');
  assert.equal(code({ role: 'client', op: 'delete', pin: { status: 'resolved', mine: true } }), 'failed-precondition:not-open', '解決済みは削除できない');
  assert.equal(code({ role: 'client', op: 'delete', pin: { status: 'open', mine: false } }), 'permission-denied');
});
test('pinPolicy: 入力が不正（ctx の形・pin 無しの edit・版なしの r1）は拒否。判定表の全行（役割 5 × mode 3 × ctx 2 × op 5 × archived 2 × 版の状態 4 × pin 4）は throw しない', () => {
  assert.equal(code({ ctx: 'x' }), 'permission-denied'); assert.equal(code({ op: 'edit', pin: undefined }), 'permission-denied'); assert.equal(code({ version: undefined }), 'permission-denied'); assert.equal(code({ op: 'burn' }), 'permission-denied');
  let n = 0;
  const vers = [verReq, { ...verReq, customerVisible: false }, { ...verReq, status: 'approved' }, { ...verReq, current: false }];
  const pins = [{ status: 'open', mine: true }, { status: 'open', mine: false }, { status: 'resolved', mine: true }, { status: 'resolved', mine: false }];
  for (const role of ['admin', 'internal', 'partner', 'client', 'none']) for (const mode of ['off', 'internal', 'on']) for (const ctx of ['work', 'r1']) for (const op of ['create', 'edit', 'resolve', 'reopen', 'delete'])
    for (const archived of [false, true]) for (const version of ctx === 'work' ? [undefined] : vers) for (const pin of pins) {
      const r = pinPolicy({ op, role, mode, ctx, archived, version, pin });
      n += 1;
      assert.equal(typeof r.ok, 'boolean');
      // 不変条件: お客様のピンは work に無い／お客様は mode on 以外で通らない／協力会社・担当外は通らない
      if (r.ok && r.side === 'client') { assert.equal(ctx !== 'work' && mode === 'on' && role === 'client', true); assert.equal(archived, false); assert.equal(version.status, 'requested'); }
      if (role === 'partner' || role === 'none') assert.equal(r.ok, false);
      if (archived) assert.equal(r.ok, false);
    }
  assert.ok(n > 1000, String(n));
});
