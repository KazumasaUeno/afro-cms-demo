// デザイン要件定義の回答の保存 callable（functions/src/design/save.ts。LIVE_DESIGN_IMPL_PLAN §4 U-F1・Q-17〜Q-21、LIVE_DESIGN_DATA §2.2・§3.1・§3.2 の save の行）。
// npm run test:functions からだけ動く。本体 handleSaveDesignAnswers を Admin SDK（Firestore エミュレータ）で直接呼ぶ。export（functions/src/index.ts）は INT
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  auth, db, EDITOR_ALLOW, EDITOR_DENY, freq, fullAnswers, get, makeLog, racing, rejects, reset, seed, T,
} from './design-fixture.mjs';

const { handleSaveDesignAnswers } = freq('./lib/design/save.js');
const { makeDesignFunctions } = freq('./lib/design/index.js');

const REQ = 'projects/p1/design/requirements';
const CANARY = 'CANARY-DSAVE-4e1a';
let log;
let clock;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, ...o });
const save = (uid, data = {}, o = {}) => handleSaveDesignAnswers(
  { auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', baseEditSeq: 0, answers: fullAnswers(), ...data } }, deps(o.deps),
);
const reqDoc = () => get(REQ);

beforeEach(async () => {
  await reset();
  log = makeLog(); clock = T;
  await seed();
});

// ---------- 認可（H-1・DT-01/DT-02） ----------
test(`authz matrix save (DT-01/DT-02): 拒否 ${EDITOR_DENY.length} 件・許可 ${EDITOR_ALLOW.length} 件`, async () => {
  for (const [name, uid, a, code] of EDITOR_DENY) {
    await assert.rejects(save(uid, {}, { auth: a }), rejects(code), name);
  }
  assert.equal(await reqDoc(), undefined, '拒否は何も書かない');
  let seq = 0;
  for (const [name, uid] of EDITOR_ALLOW) {
    const out = await save(uid, { baseEditSeq: seq });
    assert.equal(out.editSeq, seq + 1, name);
    seq = out.editSeq;
  }
});
test('client role denied: 自案件のお客様も保存できない（お客様は transition の approve だけ）', async () => {
  await assert.rejects(save('cli'), rejects('permission-denied'));
  assert.equal(await reqDoc(), undefined);
});
test('assignment removed before TX → denied（TX 内の案件で判定）', async () => {
  await assert.rejects(save('devA', {}, { deps: { db: racing('projects/p1', { memberUids: ['off'] }) } }), rejects('permission-denied'));
  assert.equal(await reqDoc(), undefined);
});
test('account disabled before TX → denied（TX 内の accounts で判定）', async () => {
  await assert.rejects(save('devA', {}, { deps: { db: racing('accounts/devA', { status: 'disabled' }) } }), rejects('permission-denied'));
  await seed();
  await assert.rejects(save('devA', {}, { deps: { db: racing('accounts/devA', { email: 'moved@x.example' }) } }), rejects('permission-denied'));
});

// ---------- 前提 ----------
test('archived blocks save（事前・TX の直前）', async () => {
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(save('adm'), rejects('failed-precondition', { reason: 'archived' }));
  await seed();
  await assert.rejects(save('devA', {}, { deps: { db: racing('projects/p1', { archived: true }) } }), rejects('failed-precondition', { reason: 'archived' }));
  assert.equal(await reqDoc(), undefined);
});
test('save in requested/approved rejected (AC-08/AC-12)・none と draft は通る', async () => {
  for (const status of ['requested', 'approved']) {
    await db.doc('projects/p1').update({ design: { status, revision: 1 } });
    await assert.rejects(save('devA'), rejects('failed-precondition', { reason: 'state' }), status);
  }
  assert.equal(await reqDoc(), undefined);
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1 } });
  assert.equal((await save('devA')).editSeq, 1);
});
test('要件定義書の状態・AI 実行中は問わない（DATA §3.1）', async () => {
  await db.doc('projects/p1').update({ requirements: { status: 'draft', revision: 3 } });
  await db.doc('projects/p1/aiDrafts/design').set({ job: { state: 'running', leaseUntil: new Date(T + 60_000) } });
  assert.equal((await save('devA')).editSeq, 1);
});

// ---------- editSeq（X-5） ----------
test('baseEditSeq stale → conflict（文書なし＝0）', async () => {
  await assert.rejects(save('devA', { baseEditSeq: 1 }), rejects('aborted', { reason: 'conflict' }));
  assert.equal(await reqDoc(), undefined);
  await save('devA');
  await assert.rejects(save('devA', { baseEditSeq: 0 }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(save('devA', { baseEditSeq: 2 }), rejects('aborted', { reason: 'conflict' }));
  assert.equal((await reqDoc()).editSeq, 1);
});
test('editSeq missing on existing doc (CR-7): 文書があり editSeq が無い → 0 とみなし保存できる（永久に conflict にしない）', async () => {
  await db.doc('projects/p1/design/requirements').set({ schemaVersion: 1, answers: {} });
  await assert.rejects(save('devA', { baseEditSeq: 1 }), rejects('aborted', { reason: 'conflict' }));
  await save('devA');
  assert.equal((await reqDoc()).editSeq, 1);
});
test('2 tabs: later save conflict（同じ editSeq から 2 回 → 2 回目は aborted・中身は 1 回目）', async () => {
  await save('devA', { answers: { ...fullAnswers(), 'q-brand': 'タブ1' } });
  await assert.rejects(save('adm', { answers: { ...fullAnswers(), 'q-brand': 'タブ2' } }), rejects('aborted', { reason: 'conflict' }));
  const r = await reqDoc();
  assert.equal(r.answers['q-brand'], 'タブ1');
  assert.equal(r.editSeq, 1);
  assert.equal(r.updatedBy, 'devA');
});

// ---------- サーバーが決める項目 ----------
test('保存: 丸ごと置換・editSeq+1・schemaVersion 1・updatedAt/By', async () => {
  await save('devA', { answers: { 'q-image': 'a', 'q-brand': 'b' } });
  clock = T + 1000;
  await save('devA', { baseEditSeq: 1, answers: { 'q-image': 'a2' } });
  const r = await reqDoc();
  assert.deepEqual(Object.keys(r).sort(), ['answerMeta', 'answers', 'editSeq', 'savedByName', 'schemaVersion', 'updatedAt', 'updatedBy']);
  assert.deepEqual(r.answers, { 'q-image': 'a2' });
  assert.equal(r.editSeq, 2);
  assert.equal(r.schemaVersion, 1);
  assert.equal(r.updatedBy, 'devA');
  assert.equal(r.updatedAt.toMillis(), T + 1000);
  assert.equal((await get('projects/p1')).design, undefined, '要約を作らない（案件文書に触れない）');
});
test('answerMeta set only for changed qids, byUid = caller', async () => {
  await save('devA', { answers: { 'q-image': 'a', 'q-brand': 'b' } });
  clock = T + 5000;
  await save('adm', { baseEditSeq: 1, answers: { 'q-image': 'a', 'q-brand': 'b2', 'q-design-media': 'c' } });
  const m = (await reqDoc()).answerMeta;
  assert.deepEqual(Object.keys(m).sort(), ['q-brand', 'q-design-media', 'q-image']);
  assert.equal(m['q-image'].byUid, 'devA');
  assert.equal(m['q-image'].at.toMillis(), T);
  assert.equal(m['q-brand'].byUid, 'adm');
  assert.equal(m['q-brand'].at.toMillis(), T + 5000);
  assert.equal(m['q-design-media'].byUid, 'adm');
  for (const v of Object.values(m)) assert.deepEqual(Object.keys(v).sort(), ['at', 'byUid']);
});
test('removed qid drops meta（キーは常に answers と同じ）', async () => {
  await save('devA', { answers: { 'q-image': 'a', 'q-brand': 'b' } });
  await save('devA', { baseEditSeq: 1, answers: { 'q-image': 'a' } });
  const r = await reqDoc();
  assert.deepEqual(Object.keys(r.answers), ['q-image']);
  assert.deepEqual(Object.keys(r.answerMeta), ['q-image']);
  await save('devA', { baseEditSeq: 2, answers: {} });
  const r2 = await reqDoc();
  assert.deepEqual(r2.answers, {});
  assert.deepEqual(r2.answerMeta, {});
});
test('savedByName from accounts, input ignored/rejected', async () => {
  await save('devA');
  assert.equal((await reqDoc()).savedByName, '名前devA');
  await db.doc('accounts/adm').update({ name: '管理者の新しい名前' });
  await save('adm', { baseEditSeq: 1 });
  assert.equal((await reqDoc()).savedByName, '管理者の新しい名前');
});
test('input savedByName/answerMeta/editSeq → invalid-argument（field input・unknown_key。何も書かない）', async () => {
  for (const extra of [{ savedByName: '偽名' }, { answerMeta: {} }, { editSeq: 9 }, { updatedBy: 'x' }, { [CANARY]: 1 }]) {
    await assert.rejects(save('devA', extra), rejects('invalid-argument', { field: 'input', code: 'unknown_key' }), Object.keys(extra)[0]);
  }
  assert.equal(await reqDoc(), undefined);
});
test('入力の形: baseEditSeq が整数でない・負・欠け、projectId の形、answers の欠け → invalid-argument', async () => {
  for (const [d, field] of [[{ baseEditSeq: 1.5 }, 'baseEditSeq'], [{ baseEditSeq: -1 }, 'baseEditSeq'], [{ baseEditSeq: '0' }, 'baseEditSeq'], [{ projectId: 'p/1' }, 'projectId']]) {
    await assert.rejects(save('devA', d), rejects('invalid-argument', { field }));
  }
  await assert.rejects(
    handleSaveDesignAnswers({ auth: auth('devA'), data: { projectId: 'p1', baseEditSeq: 0 } }, deps()),
    rejects('invalid-argument', { field: 'input', code: 'required' }),
  );
});

// ---------- 文字の規則（validateDesignAnswers） ----------
test('answers 121/601/empty/C0/U+202E/unknown qid rejected（details は {field answers, count}）', async () => {
  const BAD = [
    ['text 121', { 'q-image': 'あ'.repeat(121) }],
    ['longtext 601', { 'q-design-sp': 'あ'.repeat(601) }],
    ['空文字', { 'q-image': '' }],
    ['空白だけ', { 'q-image': '   ' }],
    ['C0（text の改行）', { 'q-image': 'a\nb' }],
    ['C0（longtext の TAB）', { 'q-design-sp': 'a\tb' }],
    ['U+202E', { 'q-brand': 'a‮b' }],
    ['未知の qid', { 'q-unknown': 'a' }],
    ['値が配列', { 'q-image': ['a'] }],
    ['answers が配列', []],
  ];
  for (const [name, answers] of BAD) {
    await assert.rejects(save('devA', { answers }), rejects('invalid-argument', { field: 'answers', count: 1 }), name);
  }
  await assert.rejects(save('devA', { answers: { 'q-image': '', 'q-unknown': 'x' } }), rejects('invalid-argument', { field: 'answers', count: 2 }));
  assert.equal(await reqDoc(), undefined);
  // 上限ちょうど・longtext の改行は通る
  assert.equal((await save('devA', { answers: { 'q-image': 'あ'.repeat(120), 'q-design-sp': `${'あ'.repeat(300)}\n${'い'.repeat(299)}` } })).editSeq, 1);
});

// ---------- ログ（DS-22） ----------
test('details/log carry codes only (DT-34): 入力の文字列がログと details に無い', async () => {
  const errors = [];
  await save('devA', { answers: { 'q-image': `${CANARY}${'x'.repeat(130)}` } }).catch((e) => errors.push(e));
  await save('devA', { answers: { [`q-${CANARY}`]: CANARY } }).catch((e) => errors.push(e));
  await save('devA', { [CANARY]: CANARY }).catch((e) => errors.push(e));
  assert.equal(errors.length, 3);
  await save('devA', { answers: { 'q-image': CANARY } });
  const dump = JSON.stringify({ logs: log.logs, errors: errors.map((e) => ({ code: e.code, message: e.message, details: e.details })) });
  assert.doesNotMatch(dump, new RegExp(CANARY));
  assert.doesNotMatch(dump, /名前devA/);
  assert.ok(log.logs.every(([, m]) => m === 'design.answers'));
  assert.deepEqual(log.logs.at(-1).slice(0, 2), ['info', 'design.answers']);
  assert.equal(log.logs.at(-1)[2].status, 'saved');
});

// ---------- 配線の形 ----------
test('関数定義: saveDesignAnswers・submitDesign は callable で Secret を持たない', () => {
  const fns = makeDesignFunctions({ enforceAppCheck: false, cors: false });
  for (const name of ['saveDesignAnswers', 'submitDesign']) {
    const ep = fns[name].__endpoint;
    assert.ok(ep?.callableTrigger, name);
    assert.equal((ep.secretEnvironmentVariables ?? []).length, 0, name);
  }
});
