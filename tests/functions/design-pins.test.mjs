// デザインのピン callable（functions/src/design/pin.ts。PLAN_DESIGN_PINS §4.2・§6。THREAT §5.2 F-01..F-07・F-10..F-16、AC-PIN-01/05/07/08/09/10/11/15/17/18/20/21/23）。
// npm run test:functions -- tests/functions/design-pins.test.mjs からだけ動く（エミュレータ専用）。U2 が入るまで赤（lib/design/pin.js が無い）。
// F-08・F-09・F-17 は design-pins-abuse.test.mjs
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CANARY, EVENTS, P, PINS, REVS, createEventId, createInput, db, dumpAll, eventDocs, frozenSnapshot, freq, assertNothingWritten,
  get, ids, makeCaller, makeLog, pinDocs, pinSeed, reset, revDoc, T,
} from './design-pins-fixture.mjs';
import { rejects, racing } from './design-fixture.mjs';

const { makeDesignFunctions } = freq('./lib/design/index.js');
const { FieldValue } = freq('firebase-admin/firestore');
const readSrc = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

let log;
let clock;
let call;
beforeEach(async () => {
  await reset();
  log = makeLog(); clock = { t: T };
  ({ call } = makeCaller({ clock, log }));
  await pinSeed();
});
const create = (uid, o = {}, opt) => call(uid, createInput(o), opt);
const edit = (uid, pinId, o = {}, opt) => call(uid, { op: 'edit', projectId: 'p1', pinId, baseEditSeq: 1, text: '直しました', ...o }, opt);
const resolve = (uid, pinId, resolved = true, opt) => call(uid, { op: 'resolve', projectId: 'p1', pinId, resolved }, opt);
const del = (uid, pinId, opt) => call(uid, { op: 'delete', projectId: 'p1', pinId }, opt);
const A20 = 'a'.repeat(20);
/** 前の版（r1）のピンを Admin で直接置く（今の版は r2。C-12） */
async function oldVersionPin(no = 1) {
  const ref = db.collection(PINS).doc();
  await ref.set({
    schemaVersion: 1, revision: 1, variant: 'minimal', pageKey: 'top', screen: 0, pageLabel: '', device: 'pc', x: 5, y: 6, pinNo: no, text: '古い版のピン', resolved: false,
    side: 'afro', createdAt: new Date(T), updatedAt: new Date(T), editSeq: 1, textSide: 'afro', textAt: new Date(T),
  });
  await db.doc(`${REVS}/r1`).set({ schemaVersion: 1, revision: 1, nextPinNo: no + 1, activeCount: 1, byKey: { 'minimal|pc|0': 1 }, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 1, updatedAt: new Date(T) });
  return ref.id;
}

/* ---------- 作成の形（AC-PIN-01・C-3・C-10） ---------- */

test('create: stored shape, screen/pageLabel from the version (C-3/C-10), pinNo per version, side from the caller', async () => {
  const a = await create('devA', { text: '  トップ\r\n2行目  ' });
  assert.match(a.pinId, /^[A-Za-z0-9]{20}$/);
  assert.deepEqual({ pinNo: a.pinNo, replayed: a.replayed }, { pinNo: 1, replayed: false });
  const s = await create('cli', { pageKey: 'a-shop', device: 'phone', x: 389, y: 20000, variant: 'creative' });
  const c = await create('adm', { pageKey: 'a-contact', device: 'tablet', x: 0, y: 0, variant: 'premium' });
  assert.deepEqual([s.pinNo, c.pinNo], [2, 3]);
  const pa = await get(`${PINS}/${a.pinId}`);
  assert.deepEqual(Object.keys(pa).sort(), ['createdAt', 'device', 'editSeq', 'pageKey', 'pageLabel', 'pinNo', 'resolved', 'revision', 'schemaVersion', 'screen', 'side', 'text', 'textAt', 'textSide', 'updatedAt', 'variant', 'x', 'y']);
  assert.deepEqual({ ...pa, createdAt: 0, updatedAt: 0, textAt: 0 }, {
    schemaVersion: 1, revision: 2, variant: 'minimal', pageKey: 'top', screen: 0, pageLabel: '', device: 'pc', x: 100, y: 200, pinNo: 1, text: 'トップ\n2行目',
    resolved: false, side: 'afro', createdAt: 0, updatedAt: 0, editSeq: 1, textSide: 'afro', textAt: 0,
  });
  assert.equal(pa.createdAt.toMillis(), T);
  const ps = await get(`${PINS}/${s.pinId}`);
  assert.deepEqual([ps.screen, ps.pageLabel, ps.side, ps.textSide], [1, 'ショップ', 'client', 'client']);
  const pc = await get(`${PINS}/${c.pinId}`);
  assert.deepEqual([pc.screen, pc.pageLabel, pc.side], [2, 'お問い合わせ', 'afro']);
  assert.ok(!JSON.stringify([pa, ps, pc]).match(/"(devA|cli|adm)"|名前|@x\.example/), 'uid・名前・メールを入れない（MUST-D4。値 "client" に "cli" が含まれるので、uid は引用符つきの完全一致で探す）');
  const r = await revDoc(2);
  assert.deepEqual({ ...r, updatedAt: 0 }, {
    schemaVersion: 1, revision: 2, nextPinNo: 4, activeCount: 3, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 3, updatedAt: 0,
    byKey: { 'minimal|pc|0': 1, 'creative|phone|1': 1, 'premium|tablet|2': 1 },
  });
  assert.equal(await revDoc(1), undefined, '他の版の集計に触れない');
});

test('create: event c-{sha256(uid:requestId)[0:32]} has who/side/pinSide but no text/x/y/pageLabel (MUST-L1)', async () => {
  const input = createInput({ text: `本文${CANARY}`, pageKey: 'a-shop' });
  const out = await call('cli', input);
  const id = createEventId('cli', input.requestId);
  assert.deepEqual(await ids(EVENTS), [id]);
  const e = await get(`${EVENTS}/${id}`);
  for (const k of ['schemaVersion', 'kind', 'pinId', 'pinNo', 'revision', 'variant', 'pageKey', 'device', 'side', 'pinSide', 'byUid', 'byRole', 'at', 'status']) assert.ok(k in e, k);
  assert.deepEqual({ kind: e.kind, pinId: e.pinId, pinNo: e.pinNo, revision: e.revision, side: e.side, pinSide: e.pinSide, byUid: e.byUid, byRole: e.byRole, status: e.status },
    { kind: 'created', pinId: out.pinId, pinNo: 1, revision: 2, side: 'client', pinSide: 'client', byUid: 'cli', byRole: 'client', status: 'requested' });
  for (const k of ['text', 'x', 'y', 'pageLabel']) assert.ok(!(k in e), `記録に ${k} を入れない`);
  assert.ok(!JSON.stringify(e).includes(CANARY));
});

test('pinNo is per version and never reused after delete', async () => {
  const a = await create('devA');
  const b = await create('devA');
  await del('devA', b.pinId);
  const c = await create('devA');
  assert.deepEqual([a.pinNo, b.pinNo, c.pinNo], [1, 2, 3]);
  const r = await revDoc(2);
  assert.deepEqual([r.nextPinNo, r.activeCount, r.deletedCount, r.createdTotal], [4, 2, 1, 3]);
});

test('create: variant not offered / pageKey not in the version → invalid-argument, nothing written (§5.2)', async () => {
  await reset(); await pinSeed({ offered: ['minimal', 'creative'] });
  await assert.rejects(create('devA', { variant: 'premium' }), rejects('invalid-argument'));
  await assert.rejects(create('devA', { pageKey: 'a-nope' }), rejects('invalid-argument'));
  await assertNothingWritten();
});

/* ---------- 認可（F-01・F-02・AC-PIN-10/11） ---------- */

const DENY = [
  ['担当外の開発者', 'devB', {}], ['協力会社（役割なし）', 'ptn', {}], ['他案件のお客様', 'cli2', {}], ['無効（disabled）', 'off', {}],
  ['メール不一致', 'adm', { email: 'other@x.example' }], ['email_verified=false', 'devA', { verified: false }], ['メール不一致（お客様）', 'cli', { email: 'o@x.example' }],
];
const ALLOW = [['admin（担当外）', 'adm', 'afro'], ['担当の開発者（所属なし）', 'devA', 'afro'], ['担当の協力会社の開発者', 'devP', 'afro'], ['自案件のお客様', 'cli', 'client']];

test(`F-01/F-02 authz matrix, all ops: 拒否 ${DENY.length}×4・未ログイン 4・許可 ${ALLOW.length}×4`, async () => {
  const mine = await create('devA');
  const before = JSON.stringify([await pinDocs(), await eventDocs(), await revDoc(2)]);
  const ops = (uid, a) => [
    () => create(uid, {}, { auth: a }), () => edit(uid, mine.pinId, {}, { auth: a }), () => resolve(uid, mine.pinId, true, { auth: a }), () => del(uid, mine.pinId, { auth: a }),
  ];
  for (const [name, uid, a] of DENY) for (const run of ops(uid, a)) await assert.rejects(run(), rejects('permission-denied'), name);
  for (const run of ops(null, {})) await assert.rejects(run(), rejects('unauthenticated'));
  assert.equal(JSON.stringify([await pinDocs(), await eventDocs(), await revDoc(2)]), before, '拒否は 1 バイトも書かない');
  for (const [name, uid, side] of ALLOW) {
    const c = await create(uid);
    assert.equal((await get(`${PINS}/${c.pinId}`)).side, side, name);
    assert.deepEqual(await edit(uid, c.pinId, { baseEditSeq: 1 }), { editSeq: 2 }, name);
    assert.deepEqual(await resolve(uid, c.pinId, true), { resolved: true, changed: true }, name);
    assert.deepEqual(await del(uid, c.pinId), { deleted: true }, name);
  }
});

test('F-01 other / nonexistent projectId → permission-denied for every role, nothing written (C-13)', async () => {
  await db.doc('projects/p2').set({ schemaVersion: 1, clientName: '他社', siteName: 'X', memberUids: [], archived: false, design: { status: 'requested', revision: 2 } });
  for (const uid of ['cli', 'devA', 'devP', 'adm']) {
    for (const projectId of ['p2', 'zz-none']) {
      if (uid === 'adm' && projectId === 'p2') continue; // admin は担当外でも書ける（存在する案件）
      await assert.rejects(call(uid, createInput({ projectId })), rejects('permission-denied'), `${uid}/${projectId}`);
      await assert.rejects(call(uid, { op: 'delete', projectId, pinId: A20 }), rejects('permission-denied'), `${uid}/${projectId}`);
    }
  }
  await assertNothingWritten();
  assert.deepEqual(await ids('projects/p2/designPins'), []);
});

test('assignment removed / account disabled between resolve and TX → denied (TX 内の判定)', async () => {
  const mine = await create('adm');
  await assert.rejects(create('devA', {}, { deps: { db: racing('projects/p1', { memberUids: ['off'] }) } }), rejects('permission-denied'));
  await reset(); await pinSeed();
  const again = await create('adm');
  await assert.rejects(call('devA', { op: 'delete', projectId: 'p1', pinId: again.pinId }, { deps: { db: racing('accounts/devA', { status: 'disabled' }) } }), rejects('permission-denied'));
  assert.ok(mine.pinId);
});

/* ---------- F-03 他案件・存在しない・削除済み・前の版 ---------- */

test('F-03 other project pinId / nonexistent / deleted → the same not-found; previous version → version-changed (C-12)', async () => {
  const other = db.doc(`projects/p2/designPins/${'b'.repeat(20)}`);
  await db.doc('projects/p2').set({ schemaVersion: 1, memberUids: [], archived: false, design: { status: 'requested', revision: 2 } });
  await other.set({ schemaVersion: 1, revision: 2, text: '他案件', editSeq: 1, resolved: false, side: 'afro' });
  const gone = await create('devA');
  await del('devA', gone.pinId);
  const probes = { other: 'b'.repeat(20), none: 'c'.repeat(20), deleted: gone.pinId };
  const seen = [];
  for (const uid of ['devA', 'cli', 'adm']) {
    for (const pinId of Object.values(probes)) {
      for (const run of [() => edit(uid, pinId), () => resolve(uid, pinId, true), () => del(uid, pinId)]) {
        await assert.rejects(run(), (e) => { seen.push([e.code, JSON.stringify(e.details ?? null), e.message].join('|')); return true; });
      }
    }
  }
  assert.equal(new Set(seen).size, 1, `3 通りの理由で応答（code・details・message）が 1 つ: ${[...new Set(seen)].join(' / ')}`);
  assert.ok(seen[0].startsWith('not-found|'));
  assert.equal((await other.get()).data().text, '他案件', '他案件のピンは変わらない');

  const old = await oldVersionPin();
  const before = JSON.stringify(await get(`${PINS}/${old}`));
  for (const uid of ['devA', 'cli', 'devP']) {
    await assert.rejects(edit(uid, old), rejects('failed-precondition', { reason: 'version-changed' }));
    await assert.rejects(resolve(uid, old, true), rejects('failed-precondition', { reason: 'version-changed' }));
    await assert.rejects(del(uid, old), rejects('failed-precondition', { reason: 'version-changed' }));
  }
  assert.equal(JSON.stringify(await get(`${PINS}/${old}`)), before);
  assert.equal((await revDoc(1)).activeCount, 1);
});

/* ---------- F-04 パス・キーの注入 / F-10 入力 / F-05 偽申告 ---------- */

test('F-04 pinId / pageKey injection → invalid-argument and no other doc changes', async () => {
  const snap = await frozenSnapshot();
  for (const pinId of ['a/b', '..', `../p2/designPins/${'a'.repeat(5)}`, 'a'.repeat(19), 'a'.repeat(21), 'a b'.padEnd(20, 'x'), '', 5, null, undefined, `${'a'.repeat(19)}\n`]) {
    await assert.rejects(edit('devA', pinId), rejects('invalid-argument'), JSON.stringify(pinId));
    await assert.rejects(resolve('devA', pinId), rejects('invalid-argument'), JSON.stringify(pinId));
    await assert.rejects(del('devA', pinId), rejects('invalid-argument'), JSON.stringify(pinId));
  }
  for (const pageKey of ['a.b', '`', '__name__', 'a/b', 'A', '', 'a-nope', 'x'.repeat(65), 5, null, 'a b', '$(x)']) {
    await assert.rejects(create('devA', { pageKey }), rejects('invalid-argument'), JSON.stringify(pageKey));
  }
  for (const projectId of ['../x', 'p1/designPins', '', 5, 'a b']) {
    await assert.rejects(create('devA', { projectId }), (e) => ['invalid-argument', 'permission-denied'].includes(e.code), JSON.stringify(projectId));
  }
  await assertNothingWritten();
  assert.deepEqual(await frozenSnapshot(), snap);
});

test('F-10 position / text / type bounds → invalid-argument, details carry no value', async () => {
  const bad = [
    { x: -1 }, { x: 1280 }, { x: 1.5 }, { x: '10' }, { x: NaN }, { x: null }, { y: -1 }, { y: 20001 }, { y: 0.5 }, { y: '5' },
    { device: 'tablet', x: 820 }, { device: 'phone', x: 390 }, { device: 'watch' }, { device: 'PC' }, { variant: 'x' }, { variant: 'MINIMAL' }, { variant: undefined },
    { revision: '2' }, { revision: 1.5 }, { revision: 0 }, { revision: -1 }, { revision: null },
    { text: '' }, { text: '   ' }, { text: 'あ'.repeat(501) }, { text: '😀'.repeat(501) }, { text: Array(21).fill('a').join('\n') }, { text: 5 }, { text: null }, { text: undefined }, { text: ['a'] },
    { requestId: 'x' }, { requestId: undefined }, { requestId: '3f2b8c1e-5a4d-1e9f-8b7a-1c2d3e4f5a6b' }, { requestId: 5 },
    ...['\u0000', '\u0007', '\u001B', '\u007F', '\u0085', '​', '‎', '‮', '⁠', '⁦', '﻿', ' ', ' ', '؜', '᠎'].map((c) => ({ text: `前${c}${CANARY}後` })),
  ];
  for (const o of bad) {
    await assert.rejects(create('devA', o), (e) => {
      assert.equal(e.code, 'invalid-argument', JSON.stringify(o));
      assert.ok(!JSON.stringify([e.message, e.details]).includes(CANARY), '値を返さない');
      return true;
    });
  }
  await assert.rejects(call('devA', 'x'), rejects('invalid-argument'));
  await assert.rejects(call('devA', null), rejects('invalid-argument'));
  await assert.rejects(call('devA', { projectId: 'p1' }), rejects('invalid-argument'), 'op なし');
  await assert.rejects(call('devA', createInput({ op: 'nuke' })), rejects('invalid-argument'));
  await assertNothingWritten();
  // 境界の内側は通る
  for (const o of [{ x: 0, y: 0 }, { x: 1279, y: 20000 }, { device: 'tablet', x: 819 }, { device: 'phone', x: 389 }, { text: 'あ'.repeat(500) }, { text: '😀'.repeat(500) }, { text: Array(20).fill('a').join('\n') }, { text: '日本語\n改行\tタブ ！？' }]) {
    await create('devA', o).catch((e) => assert.fail(`${JSON.stringify(o).slice(0, 80)}: ${e.code}`));
  }
  // edit / resolve の入力
  const p = await create('devA');
  for (const o of [{ text: '' }, { text: 'あ'.repeat(501) }, { baseEditSeq: -1 }, { baseEditSeq: 1.5 }, { baseEditSeq: '1' }, { baseEditSeq: null }, { text: '‮' }]) {
    await assert.rejects(edit('devA', p.pinId, o), rejects('invalid-argument'), JSON.stringify(o));
  }
  // resolve() ヘルパーは resolved の既定値が true なので undefined を渡せない。生の入力で呼ぶ（キーなし・undefined も拒否されること）
  for (const resolved of ['true', 1, null, undefined]) await assert.rejects(call('devA', { op: 'resolve', projectId: 'p1', pinId: p.pinId, resolved }), rejects('invalid-argument'), String(resolved));
  await assert.rejects(call('devA', { op: 'resolve', projectId: 'p1', pinId: p.pinId }), rejects('invalid-argument'), 'resolved キーなし');
});

test('F-05 偽申告: side / byUid / pinNo / createdAt / editSeq / pinId / screen を入れる → invalid-argument。正常な作成の side はトークンの役割どおり', async () => {
  const extras = [{ side: 'afro' }, { side: 'client' }, { byUid: 'adm' }, { byRole: 'admin' }, { byName: 'x' }, { pinNo: 99 }, { createdAt: 1 }, { updatedAt: 1 }, { editSeq: 5 }, { pinId: A20 }, { screen: 1 }, { pageLabel: 'x' }, { resolved: true }, { textSide: 'afro' }, { [CANARY]: 1 }];
  for (const e of extras) {
    await assert.rejects(create('cli', e), (err) => { assert.equal(err.code, 'invalid-argument', JSON.stringify(e)); assert.ok(!JSON.stringify(err.details ?? '').includes(CANARY)); return true; });
  }
  await assert.rejects(edit('cli', A20, { side: 'afro' }), rejects('invalid-argument'));
  await assert.rejects(edit('cli', A20, { editSeq: 9 }), rejects('invalid-argument'));
  await assert.rejects(call('cli', { op: 'resolve', projectId: 'p1', pinId: A20, resolved: true, resolvedSide: 'afro' }), rejects('invalid-argument'));
  await assert.rejects(call('cli', { op: 'delete', projectId: 'p1', pinId: A20, side: 'afro' }), rejects('invalid-argument'));
  await assertNothingWritten();
  const fromClient = await create('cli');
  const fromStaff = await create('devA');
  assert.equal((await get(`${PINS}/${fromClient.pinId}`)).side, 'client');
  assert.equal((await get(`${PINS}/${fromStaff.pinId}`)).side, 'afro');
});

/* ---------- F-06・F-07 状態 ---------- */

test('F-06 none / draft / archived / 古い revision → failed-precondition(state / archived / version-changed)', async () => {
  for (const [name, design] of [['none', FieldValue.delete()], ['draft', { status: 'draft', revision: 2 }], ['rev 0', { status: 'requested', revision: 0 }]]) {
    await db.doc(P).update({ design });
    for (const uid of ['devA', 'cli', 'adm']) await assert.rejects(create(uid), rejects('failed-precondition', { reason: 'state' }), `${name}/${uid}`);
  }
  await db.doc(P).update({ design: { status: 'requested', revision: 2 }, archived: true });
  for (const uid of ['devA', 'cli', 'adm']) await assert.rejects(create(uid), rejects('failed-precondition', { reason: 'archived' }), uid);
  await db.doc(P).update({ archived: false });
  for (const revision of [1, 3, 99]) for (const uid of ['devA', 'cli']) await assert.rejects(create(uid, { revision }), rejects('failed-precondition', { reason: 'version-changed' }), `rev ${revision}`);
  await assertNothingWritten();
});

test('AC-PIN-17/18: 状態が TX の直前に変わる（取り下げ・版の更新）→ 古い判定で通らない', async () => {
  await assert.rejects(create('devA', {}, { deps: { db: racing(P, { design: { status: 'draft', revision: 2 } }) } }), rejects('failed-precondition', { reason: 'state' }));
  await reset(); await pinSeed();
  await assert.rejects(create('cli', {}, { deps: { db: racing(P, { design: { status: 'requested', revision: 3 } }) } }), rejects('failed-precondition', { reason: 'version-changed' }));
  await assertNothingWritten();
});

test('F-07 approved: お客様もスタッフも全 op ができ、要約・版・承認・メモの文書は 1 バイトも変わらない（Q-P1=B・T-14・MUST-A6）', async () => {
  await reset(); await pinSeed({ status: 'approved' });
  await db.doc(`${P}/design/memo`).set({ schemaVersion: 1, notes: { minimal: 'メモ' }, editSeq: 1 });
  const snap = await frozenSnapshot();
  for (const uid of ['cli', 'devA', 'adm', 'devP']) {
    const c = await create(uid);
    await edit(uid, c.pinId);
    await resolve(uid, c.pinId, true);
    await resolve(uid, c.pinId, false);
    await del(uid, c.pinId);
  }
  assert.deepEqual(await frozenSnapshot(), snap);
  assert.equal((await get(P)).design.status, 'approved');
  assert.deepEqual(await ids(PINS), []);
});

/* ---------- F-11 冪等 ---------- */

test('F-11 同じ requestId の 2 回目は同じ pinId（replayed）・別ユーザーの同じ requestId は別のピン・削除後も同じ pinId', async () => {
  const input = createInput();
  const a = await call('devA', input);
  const again = await call('devA', input);
  assert.deepEqual(again, { pinId: a.pinId, pinNo: a.pinNo, replayed: true });
  assert.equal((await pinDocs()).length, 1);
  assert.equal((await revDoc(2)).createdTotal, 1);
  const other = await call('cli', { ...input });
  assert.notEqual(other.pinId, a.pinId, '他人の pinId を返さない');
  assert.equal(other.replayed, false);
  assert.equal((await pinDocs()).length, 2);
  await del('devA', a.pinId);
  const afterDelete = await call('devA', input);
  assert.equal(afterDelete.pinId, a.pinId, '削除後の再送も同じ pinId（画面には出ない）');
  assert.equal(afterDelete.replayed, true);
  assert.equal((await pinDocs()).length, 1, 'ピンを作り直さない');
  const rev = await revDoc(2);
  assert.deepEqual([rev.activeCount, rev.createdTotal], [1, 2]);
});

test('F-11 再送の前に版が変わった／取り下げられた → 再送でも version-changed / state（書かない・replayed にならない。DATA §5.2 手順 4 が op より前）', async () => {
  const input = createInput();
  const a = await call('devA', input);
  await db.doc(P).update({ design: { status: 'requested', revision: 3 } });
  await assert.rejects(call('devA', input), rejects('failed-precondition', { reason: 'version-changed' }));
  await db.doc(P).update({ design: { status: 'draft', revision: 2 } });
  await assert.rejects(call('devA', input), rejects('failed-precondition', { reason: 'state' }));
  await db.doc(P).update({ design: { status: 'requested', revision: 2 } });
  assert.deepEqual(await call('devA', input), { pinId: a.pinId, pinNo: a.pinNo, replayed: true }, '元の状態へ戻れば再送は同じ pinId');
  assert.equal((await pinDocs()).length, 1);
});

test('F-11 same requestId but another place → already-exists (クライアントの誤り)', async () => {
  const input = createInput();
  await call('devA', input);
  await assert.rejects(call('devA', { ...input, pageKey: 'a-shop' }), rejects('already-exists'));
  await assert.rejects(call('devA', { ...input, device: 'phone' }), rejects('already-exists'));
  await assert.rejects(call('devA', { ...input, variant: 'creative' }), rejects('already-exists'));
  assert.equal((await pinDocs()).length, 1);
});

/* ---------- 編集・解決・削除（F-16・F-12・F-13・AC-PIN-05/07/08/09） ---------- */

test('F-16 edit: baseEditSeq 不一致は aborted{conflict}・同じ文は書かない・editSeq/textSide/textAt/event e-{pinId}-{editSeq}', async () => {
  const c = await create('devA', { text: '元' });
  await assert.rejects(edit('adm', c.pinId, { baseEditSeq: 0 }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(edit('adm', c.pinId, { baseEditSeq: 2 }), rejects('aborted', { reason: 'conflict' }));
  assert.deepEqual(await edit('devA', c.pinId, { baseEditSeq: 1, text: '元' }), { editSeq: 1 }, '同じ本文は書かない');
  assert.equal((await eventDocs()).length, 1);
  clock.t = T + 5000;
  assert.deepEqual(await edit('cli', c.pinId, { baseEditSeq: 1, text: ' 新しい本文 ' }), { editSeq: 2 });
  await assert.rejects(edit('devA', c.pinId, { baseEditSeq: 1, text: '遅れた編集' }), rejects('aborted', { reason: 'conflict' }), '同じ base からの 2 回目');
  const p = await get(`${PINS}/${c.pinId}`);
  assert.deepEqual([p.text, p.editSeq, p.side, p.textSide, p.updatedAt.toMillis(), p.textAt.toMillis(), p.createdAt.toMillis()], ['新しい本文', 2, 'afro', 'client', T + 5000, T + 5000, T]);
  const e = await get(`${EVENTS}/e-${c.pinId}-2`);
  assert.deepEqual([e.kind, e.side, e.pinSide, e.byUid, e.editSeq, e.pinId], ['edited', 'client', 'afro', 'cli', 2, c.pinId]);
  for (const k of ['text', 'x', 'y']) assert.ok(!(k in e));
  assert.ok(!JSON.stringify(e).includes('新しい本文'));
});

test('resolve: 目標の値・同じ値は changed:false で書かない・戻せる・記録は解決/再開', async () => {
  const c = await create('devA');
  const n0 = (await eventDocs()).length;
  assert.deepEqual(await resolve('cli', c.pinId, false), { resolved: false, changed: false });
  assert.equal((await eventDocs()).length, n0, 'no-op は記録しない');
  assert.deepEqual(await resolve('cli', c.pinId, true), { resolved: true, changed: true });
  assert.deepEqual(await resolve('devA', c.pinId, true), { resolved: true, changed: false }, '同時に押しても反転しない（E-3）');
  let p = await get(`${PINS}/${c.pinId}`);
  assert.deepEqual([p.resolved, p.resolvedSide, p.editSeq, p.text], [true, 'client', 1, 'ここを直してください'], '本文の編集ではないので editSeq は不変');
  assert.ok(p.resolvedAt);
  assert.deepEqual(await resolve('devA', c.pinId, false), { resolved: false, changed: true });
  p = await get(`${PINS}/${c.pinId}`);
  assert.equal(p.resolved, false);
  assert.deepEqual((await eventDocs()).map((e) => e.kind).sort(), ['created', 'resolved', 'unresolved']);
  assert.equal((await revDoc(2)).activeCount, 1, '解決しても件数は減らない');
});

test('F-12 お客様がスタッフのピンを削除 → 記録 d-{pinId} 1 件（操作者 client・対象の作成側 afro）・本文と座標が無い・集計', async () => {
  const c = await create('devA', { text: `本文${CANARY}`, pageKey: 'a-shop' });
  assert.deepEqual(await del('cli', c.pinId), { deleted: true });
  const e = await get(`${EVENTS}/d-${c.pinId}`);
  assert.deepEqual([e.kind, e.side, e.pinSide, e.byUid, e.byRole, e.pinId, e.pinNo, e.revision, e.pageKey, e.variant, e.device], ['deleted', 'client', 'afro', 'cli', 'client', c.pinId, 1, 2, 'a-shop', 'minimal', 'pc']);
  for (const k of ['text', 'x', 'y', 'pageLabel']) assert.ok(!(k in e), k);
  assert.equal((await eventDocs()).filter((x) => x.kind === 'deleted').length, 1);
  const r = await revDoc(2);
  assert.deepEqual([r.activeCount, r.deletedCount, r.deletedBy, r.byKey['minimal|pc|1'] ?? 0], [0, 1, { afro: 0, client: 1 }, 0]);
  await assert.rejects(del('cli', c.pinId), rejects('not-found'), '2 回目は not-found');
  assert.equal((await revDoc(2)).deletedCount, 1, '二重に数えない');
  const own = await create('cli');
  await del('devP', own.pinId);
  assert.deepEqual((await revDoc(2)).deletedBy, { afro: 1, client: 1 });
});

test('F-13 削除後、どのコレクション・文書にも本文が残らない（番兵）', async () => {
  const c = await call('cli', createInput({ text: `秘密${CANARY}` }));
  await edit('devA', c.pinId, { text: `編集後${CANARY}` });
  await resolve('adm', c.pinId, true);
  assert.ok((await dumpAll()).includes(CANARY), '前提: 削除前は本文がある');
  await del('devA', c.pinId);
  assert.ok(!(await dumpAll()).includes(CANARY), '本文が残っていない');
  assert.equal((await db.collection(PINS).get()).size, 0, '墓石の文書も無い');
  assert.ok(!JSON.stringify(log.logs).includes(CANARY));
});

/* ---------- F-14・F-15 個人情報・ログ ---------- */

test('F-14 お客様が読める文書（ピン・版の集計）に uid・name・email・actor のキーが無い', async () => {
  const c = await create('cli');
  await edit('devA', c.pinId);
  await resolve('adm', c.pinId, true);
  await create('devA');
  const keys = (o, out = []) => { for (const [k, v] of Object.entries(o ?? {})) { out.push(k); if (v && typeof v === 'object' && !v.toMillis) keys(v, out); } return out; };
  for (const d of [...(await pinDocs()), await revDoc(2)]) {
    // キー名は完全一致で見る（byKey・deletedBy は集計のキーで個人ではない。/by[A-Z]/i は byKey に当たる）
    assert.deepEqual(keys(d).filter((k) => /^(uid|byUid|byRole|byName|actor|name|email|mail)$/i.test(k) || /uid|mail|actor/i.test(k)), [], '個人を特定するキーなし');
    assert.ok(!JSON.stringify(d).match(/"(devA|adm|cli)"|名前|@x\.example/), 'uid の値なし（"client" の "cli" には当たらない）');
  }
});

test('F-15 番兵の本文を使った全 op の後、ログ・HttpsError に番兵が無い。ログは design.pin の許した項目だけ（MUST-P1）', async () => {
  const text = `秘密${CANARY}`;
  const c = await call('cli', createInput({ text, pageKey: 'a-shop', x: 777, y: 888 }));
  await edit('cli', c.pinId, { text: `${text}2` });
  await resolve('cli', c.pinId, true);
  await assert.rejects(edit('cli', c.pinId, { baseEditSeq: 1, text }), rejects('aborted'));
  await assert.rejects(call('cli', createInput({ text: `${text}‮` })), rejects('invalid-argument'));
  await assert.rejects(call('cli', createInput({ text, [CANARY]: 1 })), rejects('invalid-argument'));
  await assert.rejects(call('cli2', createInput({ text })), (e) => { assert.ok(!JSON.stringify([e.message, e.details]).includes(CANARY)); return e.code === 'permission-denied'; });
  await assert.rejects(call('cli', createInput({ text, pageKey: CANARY.toLowerCase() })), (e) => { assert.ok(!JSON.stringify([e.message, e.details]).toLowerCase().includes(CANARY.toLowerCase())); return true; });
  await del('cli', c.pinId);
  const dump = JSON.stringify(log.logs);
  assert.ok(log.logs.length >= 8);
  assert.ok(!dump.toLowerCase().includes(CANARY.toLowerCase()), 'ログに本文・未知キー名・pageKey を出さない');
  assert.ok(!dump.includes('777') && !dump.includes('888') && !dump.includes('a-shop'), '座標・pageKey を出さない');
  assert.ok(!dump.includes('株式会社テスト') && !dump.includes('test.example'));
  assert.ok(log.logs.every(([, m]) => m === 'design.pin'));
  const ALLOWED = new Set(['event', 'op', 'status', 'projectId', 'uid', 'pinId', 'revision', 'side', 'errorCode', 'durationMs', 'field', 'code', 'reason']);
  for (const [, , f] of log.logs) for (const k of Object.keys(f)) assert.ok(ALLOWED.has(k), `ログのキー ${k}`);
  for (const [, , f] of log.logs) if (f.status === 'rejected') assert.ok(f.errorCode);
});

test('MUST-P2: designPayload・プレゼン・版の取り込み元がピンのコレクションを読まない（静的）', () => {
  for (const f of ['functions/src/ai/designPayload.ts', 'functions/src/ai/designRequest.ts', 'functions/src/ai/generateDesignCopy.ts', 'functions/src/design/submit.ts']) {
    assert.ok(!/designPin/.test(readSrc(f)), f);
  }
  const dir = new URL('../../src/features/present/', import.meta.url);
  for (const f of fs.readdirSync(dir)) if (/\.(ts|tsx)$/.test(f)) assert.ok(!/designPin/i.test(fs.readFileSync(new URL(f, dir), 'utf8')), `present/${f}`);
});

/* ---------- 配線（impact k）・ほか ---------- */

test('wiring: makeDesignFunctions exposes designPin; functions/src/index.ts destructures it (not a bare onCall)', () => {
  const f = makeDesignFunctions({ enforceAppCheck: false, cors: true });
  assert.equal(typeof f.designPin, 'function');
  const index = readSrc('functions/src/index.ts');
  assert.match(index, /\bdesignPin\b/);
  assert.ok(!/onCall\([^)]*designPin/.test(index), 'index.ts に直接 onCall を書かない');
  assert.match(readSrc('functions/src/design/index.ts'), /designPin/);
});

test('ops never write outside pins/revs/events/rate (T-14): project summary・versions・approvals unchanged across a mixed run', async () => {
  const snap = await frozenSnapshot();
  const a = await create('devA');
  const b = await create('cli', { pageKey: 'a-contact' });
  await edit('devA', a.pinId); await resolve('cli', a.pinId, true); await del('devA', b.pinId);
  assert.deepEqual(await frozenSnapshot(), snap);
  assert.deepEqual((await db.doc(P).get()).data().design, { status: 'requested', revision: 2 });
});

test('create in r2 never touches r1 aggregates or r1 pins (AC-PIN-15 の周辺)', async () => {
  const old = await oldVersionPin();
  await create('devA');
  assert.equal((await revDoc(1)).activeCount, 1);
  assert.equal((await get(`${PINS}/${old}`)).text, '古い版のピン');
});
