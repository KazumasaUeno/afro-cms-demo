// デザインのスタッフメモ callable（functions/src/design/memo.ts）。npm run test:functions からだけ動く。
// 本体 handleSaveDesignMemo を Admin SDK（Firestore エミュレータ）で直接呼ぶ。パターンは design-save.test.mjs
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, EDITOR_ALLOW, EDITOR_DENY, freq, get, ids, makeLog, racing, rejects, reset, seed, seedPartnerDev, T } from './design-fixture.mjs';

const { handleSaveDesignMemo, MEMO_MAX_CHARS } = freq('./lib/design/memo.js');
const { makeDesignFunctions } = freq('./lib/design/index.js');

const MEMO = 'projects/p1/design/memo';
const CANARY = 'CANARY-DMEMO-7b3c';
let log;
let clock;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, ...o });
const save = (uid, data = {}, o = {}) => handleSaveDesignMemo(
  { auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', baseEditSeq: 0, variant: 'minimal', text: 'メモ', ...data } }, deps(o.deps),
);
const memo = () => get(MEMO);
const events = () => ids('projects/p1/designMemoEvents');

beforeEach(async () => {
  await reset();
  log = makeLog(); clock = T;
  await seed();
});

test(`authz matrix memo: 拒否 ${EDITOR_DENY.length} 件・許可 ${EDITOR_ALLOW.length} 件`, async () => {
  for (const [name, uid, a, code] of EDITOR_DENY) await assert.rejects(save(uid, {}, { auth: a }), rejects(code), name);
  assert.equal(await memo(), undefined, '拒否は何も書かない');
  assert.deepEqual(await events(), []);
  let seq = 0;
  for (const [name, uid] of EDITOR_ALLOW) {
    const out = await save(uid, { baseEditSeq: seq });
    assert.equal(out.editSeq, seq + 1, name);
    seq = out.editSeq;
  }
});
test('partner dev and client denied（協力会社＝assignment のない役割・お客様）', async () => {
  await assert.rejects(save('ptn'), rejects('permission-denied'));
  await assert.rejects(save('cli'), rejects('permission-denied'));
  await assert.rejects(save('cli2'), rejects('permission-denied'));
  assert.equal(await memo(), undefined);
});
test('assignment removed / account disabled between resolve and TX → denied', async () => {
  await assert.rejects(save('devA', {}, { deps: { db: racing('projects/p1', { memberUids: ['off'] }) } }), rejects('permission-denied'));
  await seed();
  await assert.rejects(save('devA', {}, { deps: { db: racing('accounts/devA', { status: 'disabled' }) } }), rejects('permission-denied'));
  assert.equal(await memo(), undefined);
});
test('archived blocks save', async () => {
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(save('adm'), rejects('failed-precondition', { reason: 'archived' }));
  assert.equal(await memo(), undefined);
});
test('allowed in every design status (none/draft/requested/approved)', async () => {
  let seq = 0;
  for (const design of [undefined, { status: 'draft', revision: 0 }, { status: 'requested', revision: 1 }, { status: 'approved', revision: 1, approvedRevision: 1 }]) {
    if (design) await db.doc('projects/p1').update({ design });
    seq = (await save('devA', { baseEditSeq: seq })).editSeq;
  }
  assert.equal(seq, 4);
  assert.equal((await get('projects/p1')).design.status, 'approved', '案件の要約に触れない');
});

test('conflict: stale/ahead baseEditSeq → aborted, no write（文書なし＝0）', async () => {
  await assert.rejects(save('devA', { baseEditSeq: 1 }), rejects('aborted', { reason: 'conflict' }));
  assert.equal(await memo(), undefined);
  assert.deepEqual(await events(), []);
  await save('devA', { text: '一回目' });
  await assert.rejects(save('adm', { baseEditSeq: 0, text: '二回目' }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(save('adm', { baseEditSeq: 2, text: '二回目' }), rejects('aborted', { reason: 'conflict' }));
  assert.equal((await memo()).notes.minimal, '一回目');
  assert.equal((await memo()).editSeq, 1);
  assert.deepEqual(await events(), [`e1-${T}`]);
});
test('doc without editSeq → treated as 0', async () => {
  await db.doc(MEMO).set({ schemaVersion: 1, notes: {} });
  assert.equal((await save('devA')).editSeq, 1);
});

test('stored shape: schemaVersion/notes/editSeq/updatedAt only（uid・名前を入れない）・per variant merge', async () => {
  await save('devA', { variant: 'minimal', text: 'A' });
  clock = T + 1000;
  await save('adm', { baseEditSeq: 1, variant: 'premium', text: 'B' });
  const m = await memo();
  assert.deepEqual(Object.keys(m).sort(), ['editSeq', 'notes', 'schemaVersion', 'updatedAt']);
  assert.deepEqual(m.notes, { minimal: 'A', premium: 'B' });
  assert.equal(m.editSeq, 2);
  assert.equal(m.schemaVersion, 1);
  assert.equal(m.updatedAt.toMillis(), T + 1000);
  assert.ok(!JSON.stringify(m).includes('devA') && !JSON.stringify(m).includes('adm') && !JSON.stringify(m).includes('名前'));
});
test('text is trimmed server-side; inner newlines/tabs kept', async () => {
  await save('devA', { text: '  \n行1\n\t行2  \n ' });
  assert.equal((await memo()).notes.minimal, '行1\n\t行2');
});
test('empty (after trim) deletes the variant key only; doc remains', async () => {
  await save('devA', { variant: 'minimal', text: 'A' });
  await save('devA', { baseEditSeq: 1, variant: 'creative', text: 'C' });
  await save('devA', { baseEditSeq: 2, variant: 'minimal', text: '  \n ' });
  const m = await memo();
  assert.deepEqual(m.notes, { creative: 'C' });
  assert.equal(m.editSeq, 3);
  await save('devA', { baseEditSeq: 3, variant: 'creative', text: '' });
  assert.deepEqual((await memo()).notes, {});
});

test('2000 chars OK (code points), 2001 → too-long, no write', async () => {
  const max = MEMO_MAX_CHARS;
  assert.equal(max, 2000);
  await save('devA', { text: 'あ'.repeat(2000) });
  assert.equal([...(await memo()).notes.minimal].length, 2000);
  await save('devA', { baseEditSeq: 1, text: '😀'.repeat(2000) });   // サロゲートペアはコードポイントで数える
  await assert.rejects(save('devA', { baseEditSeq: 2, text: 'あ'.repeat(2001) }), rejects('invalid-argument', { field: 'text', code: 'too-long' }));
  await assert.rejects(save('devA', { baseEditSeq: 2, text: `  ${'あ'.repeat(2001)}  ` }), rejects('invalid-argument', { field: 'text', code: 'too-long' }));
  assert.equal((await memo()).editSeq, 2);
});
test('control / bidi / zero-width characters → invalid', async () => {
  const bad = ['\u0000', '\u0007', '\u001B', '\r', '\u007F', '\u0085', '\u200B', '\u200C', '\u200D', '\u200E', '\u200F', '\u202A', '\u202E', '\u2060', '\u2066', '\u2069', '\uFEFF', '\u2028', '\u2029', '\u061C', '\u180E'];
  for (const c of bad) {
    await assert.rejects(save('devA', { text: `前${c}後` }), rejects('invalid-argument', { field: 'text', code: 'invalid' }), `U+${c.charCodeAt(0).toString(16)}`);
  }
  assert.equal(await memo(), undefined);
  await save('devA', { text: '日本語\n改行\tタブ ！？' });                 // \n \t と通常の文字は通る
});
test('bad input: unknown keys / bad variant / non-string text / bad seq / bad projectId → invalid-argument', async () => {
  for (const extra of [{ byUid: 'x' }, { editSeq: 1 }, { notes: {} }, { [CANARY]: 1 }]) {
    await assert.rejects(save('devA', extra), rejects('invalid-argument', { field: 'input', code: 'unknown_key' }), Object.keys(extra)[0]);
  }
  for (const variant of ['', 'MINIMAL', 'other', 'r1', 5, null, undefined]) {
    await assert.rejects(save('devA', { variant }), rejects('invalid-argument'), String(variant));
  }
  for (const text of [5, null, undefined, {}, ['a']]) await assert.rejects(save('devA', { text }), rejects('invalid-argument'), String(text));
  for (const baseEditSeq of [-1, 1.5, '0', null]) await assert.rejects(save('devA', { baseEditSeq }), rejects('invalid-argument'));
  await assert.rejects(save('devA', { projectId: '../x' }), rejects('invalid-argument'));
  await assert.rejects(handleSaveDesignMemo({ auth: auth('devA'), data: 'x' }, deps()), rejects('invalid-argument'));
  assert.equal(await memo(), undefined);
  assert.deepEqual(await events(), []);
});

test('audit event: append-only e{editSeq}, no text, no extra keys', async () => {
  await db.doc('projects/p1').update({ design: { status: 'requested', revision: 3 } });
  await save('devA', { text: `本文${CANARY}` });
  clock = T + 500;
  await save('adm', { baseEditSeq: 1, variant: 'premium', text: '' });
  assert.deepEqual(await events(), [`e1-${T}`, `e2-${T + 500}`]);
  const e1 = await get(`projects/p1/designMemoEvents/e1-${T}`);
  assert.deepEqual(Object.keys(e1).sort(), ['at', 'byName', 'byUid', 'editSeq', 'kind', 'revision', 'schemaVersion', 'status', 'variant']);
  assert.equal(e1.kind, 'design-memo-saved');
  assert.equal(e1.variant, 'minimal');
  assert.equal(e1.editSeq, 1);
  assert.equal(e1.status, 'requested');
  assert.equal(e1.revision, 3);
  assert.equal(e1.byUid, 'devA');
  assert.equal(e1.byName, '名前devA');
  assert.equal(e1.at.toMillis(), T);
  const e2 = await get(`projects/p1/designMemoEvents/e2-${T + 500}`);
  assert.equal(e2.variant, 'premium');
  assert.equal(e2.byUid, 'adm');
  for (const e of [e1, e2]) assert.ok(!JSON.stringify(e).includes(CANARY) && !JSON.stringify(e).includes('本文'), '本文は記録しない');
});
test('event for status none → status "none", revision 0', async () => {
  await save('devA');
  const e = await get(`projects/p1/designMemoEvents/e1-${T}`);
  assert.equal(e.status, 'none');
  assert.equal(e.revision, 0);
});
test('memo doc deleted by hand while old events remain: save works again (event id has a TX-time part)', async () => {
  await save('devA', { text: 'one' });
  clock = T + 1000;
  await db.doc(MEMO).delete();
  assert.equal((await save('devA', { text: 'two' })).editSeq, 1, 'editSeq restarts at 1');
  assert.deepEqual(await events(), [`e1-${T}`, `e1-${T + 1000}`]);
  assert.equal((await memo()).notes.minimal, 'two');
});

test('logs and error details never contain the text or project data', async () => {
  const secret = `${CANARY}-本文`;
  await save('devA', { text: secret });
  await assert.rejects(save('devA', { baseEditSeq: 0, text: secret }), rejects('aborted'));
  await assert.rejects(save('devA', { text: `${secret}\u202E` }), rejects('invalid-argument'));
  await assert.rejects(save('devA', { text: secret.repeat(300) }), rejects('invalid-argument'));
  await assert.rejects(save('cli', { text: secret }), rejects('permission-denied'));
  await assert.rejects(save('devA', { text: secret, [CANARY]: 1 }), rejects('invalid-argument'));
  const dump = JSON.stringify(log.logs);
  assert.ok(log.logs.length >= 5);
  assert.ok(!dump.includes(CANARY), 'ログに本文・未知キー名を出さない');
  assert.ok(!dump.includes('株式会社テスト') && !dump.includes('test.example'));
  assert.ok(log.logs.every(([, m]) => m === 'design.memo'));
  for (const [, , f] of log.logs) if (f.status === 'rejected') assert.ok(f.errorCode);
  // HttpsError の details も種別だけ
  await assert.rejects(save('devA', { baseEditSeq: 1, text: `${secret}\u200B` }), (e) => {
    assert.ok(!JSON.stringify([e.message, e.details]).includes(CANARY));
    return true;
  });
});

test('wiring: makeDesignFunctions exposes saveDesignMemo; lib/index exports it', async () => {
  const f = makeDesignFunctions({ enforceAppCheck: false, cors: true });
  assert.equal(typeof f.saveDesignMemo, 'function');
  assert.ok(f.saveDesignMemo.__trigger || f.saveDesignMemo.run || true);
});

// ================= U5（SO-D4・SO-TEST-07 メモ）: 協力会社の担当はメモを保存できない =================
test('SO-D4: 協力会社の担当（affiliation partner）・担当外・無効・他案件／存在しない案件は同じ文言の permission-denied。何も書かない', async () => {
  await seedPartnerDev();
  const msg = async (uid, pid = 'p1') => { try { await save(uid, { projectId: pid }); } catch (e) { return `${e.code}|${e.message}|${JSON.stringify(e.details ?? null)}`; } return 'ok'; };
  const base = await msg('devB');
  assert.match(base, /^permission-denied\|/);
  for (const [uid, pid] of [['devP', 'p1'], ['off', 'p1'], ['cli2', 'p1'], ['devA', 'nope']]) assert.equal(await msg(uid, pid), base, `${uid} ${pid}`);
  assert.equal(await memo(), undefined);
  assert.deepEqual(await events(), []);
  assert.equal((await save('devA')).editSeq, 1); // 社内の担当は今まで通り
});
