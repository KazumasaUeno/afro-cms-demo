// デザインのスタッフメモ callable（functions/src/design/memo.ts）。npm run test:functions からだけ動く。
// U8b（DATA_STUDIO_IMAGES_PINS §6.6・D-U7・SO2-TEST-25）: saveDesignMemo は書き込みを拒否する（failed-precondition memo-readonly）。既存の文書は読むだけで残る
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auth, db, EDITOR_ALLOW, EDITOR_DENY, freq, get, ids, makeLog, rejects, reset, seed, T } from './design-fixture.mjs';

const { handleSaveDesignMemo } = freq('./lib/design/memo.js');
const { makeDesignFunctions } = freq('./lib/design/index.js');

const MEMO = 'projects/p1/design/memo';
const CANARY = 'CANARY-DMEMO-7b3c';
let log;
const deps = () => ({ db, now: () => T, log: log.logger });
const save = (uid, data = {}, o = {}) => handleSaveDesignMemo(
  { auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', baseEditSeq: 0, variant: 'minimal', text: 'メモ', ...data } }, deps(),
);
const EXISTING = { schemaVersion: 1, notes: { minimal: '前のメモ' }, editSeq: 3 };

beforeEach(async () => {
  await reset();
  log = makeLog();
  await seed();
  await db.doc(MEMO).set(EXISTING);
});

test(`SO2-TEST-25 全役割（admin・開発者・担当外・お客様・協力会社・無効）の直呼び出しが memo-readonly。文書・記録は不変（役割の表 ${EDITOR_DENY.length + EDITOR_ALLOW.length} 行）`, async () => {
  const rows = [...EDITOR_DENY.filter(([, uid]) => uid), ...EDITOR_ALLOW.map(([n, u]) => [n, u, {}])];
  let n = 0;
  for (const [name, uid, a] of rows) {
    await assert.rejects(save(uid, {}, { auth: a }), rejects('failed-precondition', { reason: 'memo-readonly' }), name);
    n += 1;
  }
  assert.ok(n >= 9);
  assert.deepEqual(await get(MEMO), EXISTING, '既存のメモは読むだけで残る');
  assert.deepEqual(await ids('projects/p1/designMemoEvents'), []);
});
test('未ログインは unauthenticated のまま', async () => {
  await assert.rejects(save(null), rejects('unauthenticated'));
});
test('入力検査より前に拒否する: 不正な入力・未知のキー・他案件・存在しない案件でも同じ memo-readonly', async () => {
  for (const data of [{ text: 5 }, { variant: 'x' }, { [CANARY]: 1 }, { projectId: '../x' }, { projectId: 'nope' }, { baseEditSeq: -1 }]) {
    await assert.rejects(save('devA', data), rejects('failed-precondition', { reason: 'memo-readonly' }), JSON.stringify(Object.keys(data)));
  }
  await assert.rejects(handleSaveDesignMemo({ auth: auth('devA'), data: 'x' }, deps()), rejects('failed-precondition', { reason: 'memo-readonly' }));
  assert.deepEqual(await get(MEMO), EXISTING);
});
test('案件がアーカイブでも・デザインの状態が何でも書き込まない（旧経路を残さない）', async () => {
  await db.doc('projects/p1').update({ archived: true, design: { status: 'approved', revision: 1, approvedRevision: 1 } });
  await assert.rejects(save('adm'), rejects('failed-precondition', { reason: 'memo-readonly' }));
  assert.deepEqual(await get(MEMO), EXISTING);
});
test('ログと details に本文・未知キー名・案件の値を出さない', async () => {
  await assert.rejects(save('devA', { text: `${CANARY}-本文`, [CANARY]: 1 }), (e) => {
    assert.ok(!JSON.stringify([e.message, e.details]).includes(CANARY));
    return true;
  });
  const dump = JSON.stringify(log.logs);
  assert.ok(log.logs.length >= 1 && !dump.includes(CANARY) && !dump.includes('株式会社テスト'));
  assert.ok(log.logs.every(([, m]) => m === 'design.memo'));
});
test('wiring: makeDesignFunctions は saveDesignMemo と designPin を持つ・functions/src/index.ts の export に両方（B-1）', async () => {
  const f = makeDesignFunctions({ enforceAppCheck: false, cors: true });
  assert.equal(typeof f.saveDesignMemo, 'function');
  assert.equal(typeof f.designPin, 'function');
  const src = readFileSync(new URL('../../functions/src/index.ts', import.meta.url), 'utf8');
  assert.match(src, /export const \{[^}]*\bdesignPin\b[^}]*\} = design;/);
  assert.match(src, /export const \{[^}]*\bsaveDesignMemo\b[^}]*\} = design;/);
  assert.match(readFileSync(new URL('../../functions/lib/index.js', import.meta.url), 'utf8'), /\bdesignPin\b/, 'ビルド結果（lib/index.js）にも designPin');
});
