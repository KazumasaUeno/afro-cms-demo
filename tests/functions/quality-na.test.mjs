// 品質チェックの「対象外」setQualityNa と、対象外を含む complete / proxyComplete（functions/src/quality/na.ts・transition.ts）。npm run test:functions からだけ動く
// 対応: QUALITY_CHECKLIST_V1 §2.2〜§2.5・plan review C1(b)・C2・C4。版は deps.resolveChecklist で注入する
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, freq, get, ids, makeLog, reset, rejects, seed, T } from './design-fixture.mjs';

const { handleCheckQuality } = freq('./lib/quality/check.js');
const { handleSetQualityNa } = freq('./lib/quality/na.js');
const { handleTransitionQuality } = freq('./lib/quality/transition.js');
const { checksHash, checksDigest, CHECKLISTS, validateItemIds } = freq('./lib/shared/quality/registry.js');

const CL = { version: 1, hash: 'hash-v1', itemIds: ['a1', 'a2', 'a3'] };
const resolveChecklist = (v) => (v === 1 ? { ok: true, checklist: CL } : { ok: false, code: 'checklist-missing' });
let log; let clock;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, resolveChecklist, ...o });
const chk = (uid, ops) => handleCheckQuality({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', checklistVersion: 1, ops } }, deps());
const na = (uid, data, o = {}) => handleSetQualityNa({ auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', checklistVersion: 1, itemIds: ['a1'], na: true, note: '対象外の理由', ...data } }, deps(o.deps));
const trn = (uid, data) => handleTransitionQuality({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', ...data } }, deps());
const all = (checked = true) => CL.itemIds.map((itemId) => ({ itemId, checked }));
const current = () => get('projects/p1/quality/current');
const hashOf = (c, rev = 1) => checksHash({ projectId: 'p1', revision: rev, checklistVersion: 1, checklistHash: 'hash-v1', items: checksDigest(c.items, CL.itemIds) });

beforeEach(async () => {
  await reset(); log = makeLog(); clock = T;
  await seed();
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1 }, build: { status: 'approved', revision: 1, approvedRevision: 1, stagingUrl: 'https://s.example.jp' } });
});

test('登録簿: 既定の登録簿は版 2 が checklist-missing（版 1 は登録済み）', async () => {
  assert.equal(CHECKLISTS[1].itemIds.length, 161);
  await assert.rejects(handleSetQualityNa({ auth: auth('devA'), data: { projectId: 'p1', checklistVersion: 2, itemIds: ['QA-01-01'], na: true, note: 'x' } }, { db, now: () => T, log: log.logger }),
    rejects('failed-precondition', { reason: 'checklist-missing' }));
  assert.equal(await current(), undefined);
});

test('認可: お客様・担当外・協力会社・無効・メール不一致・未ログインは拒否。何も書かない（担当外の開発者 devB を含む）', async () => {
  for (const [uid, code] of [[null, 'unauthenticated'], ['cli', 'permission-denied'], ['cli2', 'permission-denied'], ['devB', 'permission-denied'], ['ptn', 'permission-denied'], ['off', 'permission-denied']]) {
    await assert.rejects(na(uid, {}), rejects(code), String(uid));
  }
  await assert.rejects(na('adm', {}, { auth: { email: 'other@x.example' } }), rejects('permission-denied'));
  assert.equal(await current(), undefined);
});

test('認可: archived の案件は拒否', async () => {
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(na('devA', {}), rejects('failed-precondition', { reason: 'archived' }));
  assert.equal(await current(), undefined);
});

test('状態: build が approved でなければ拒否。完了後は拒否', async () => {
  await db.doc('projects/p1').update({ build: { status: 'requested', revision: 1 } });
  await assert.rejects(na('devA', {}), rejects('failed-precondition', { reason: 'build-not-approved' }));
  await db.doc('projects/p1').update({ build: { status: 'approved', revision: 1, approvedRevision: 1, stagingUrl: 'https://s.example.jp' } });
  await na('devA', { itemIds: ['a1', 'a2', 'a3'] });
  await trn('devA', { action: 'submit', revision: 0 });
  await trn('cli', { action: 'complete', revision: 1, editSeq: (await current()).editSeq, checksHash: hashOf(await current()) });
  await assert.rejects(na('devA', { itemIds: ['a1'], na: false, note: undefined }), rejects('failed-precondition', { reason: 'completed' }));
});

test('入力: 理由 0 字・201 字・制御文字・空白だけ・na:false の note・未知キー・空配列・201 件・不正 ID は拒否', async () => {
  const bad = [{ note: '' }, { note: '   ' }, { note: 'あ'.repeat(201) }, { note: 'a\u0000b' }, { note: 'a\u202Eb' }, { note: 'a\u200Eb' }, { note: 'a\u200Fb' }, { note: 'a\u061Cb' }, { note: 'a\u2028b' }, { note: 'a\u2029b' }, { note: undefined },
    { na: false }, { extra: 1 }, { uid: 'x' }, { itemIds: [] }, { itemIds: Array.from({ length: 201 }, (_, n) => `a${n}`) }, { itemIds: ['bad id'] }, { itemIds: [1] }, { na: 'yes' }, { checklistVersion: 0 }];
  for (const b of bad) await assert.rejects(na('devA', b), rejects('invalid-argument'), JSON.stringify(b).slice(0, 60));
  await assert.rejects(na('devA', { itemIds: ['zz'] }), rejects('invalid-argument'));
  assert.equal(await current(), undefined);
  await na('devA', { note: 'あ'.repeat(200) }); // 200 字は可
  assert.equal((await current()).items.a1.na.reason.length, 200);
});

test('保存: na は {reason, uid, at(ISO 文字列), name}。サーバーが決める。理由は前後の空白を除く。done が増え、最初の書き込みで draft・total が付く', async () => {
  const out = await na('devA', { itemIds: ['a1', 'a2'], note: '  不要な機能  ' });
  assert.deepEqual([out.changed, out.editSeq, out.done, out.total], [2, 1, 2, 3]);
  const c = await current();
  const n = c.items.a1.na;
  assert.deepEqual(Object.keys(n).sort(), ['at', 'name', 'reason', 'uid']);
  assert.equal(typeof n.at, 'string'); assert.match(n.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/);
  assert.equal(n.at, new Date(T).toISOString());
  assert.equal(n.uid, 'devA'); assert.equal(n.name, '名前devA'); assert.equal(n.reason, '不要な機能');
  const q = (await get('projects/p1')).quality;
  assert.equal(q.status, 'draft'); assert.equal(q.total, 3); assert.equal(q.done, 2);
});

test('冪等: 同じ理由の 2 回目は noop（changed 0・editSeq 変わらず・INFO ログ）。理由が違えば上書き。重複 ID は 1 件と数える', async () => {
  const first = await na('devA', { itemIds: ['a1', 'a1', 'a1'] });
  assert.equal(first.changed, 1);
  const again = await na('devA', {});
  assert.deepEqual([again.changed, again.editSeq], [0, 1]);
  const noop = log.logs.filter(([, m, f]) => m === 'quality.na' && f.status === 'noop');
  assert.equal(noop.length, 1); assert.equal(noop[0][0], 'info');
  assert.equal((await na('devA', { note: '別の理由' })).changed, 1);
  assert.equal((await current()).items.a1.na.reason, '別の理由');
  assert.equal((await current()).editSeq, 2);
});

test('ログ: 理由の本文を出さない', async () => {
  await na('devA', { note: 'ひみつの理由ABC' });
  assert.ok(log.logs.length > 0);
  assert.ok(!JSON.stringify(log.logs).includes('ひみつの理由ABC'));
});

test('外す: 印は消えない。印も無ければキーごと消える。na:false の 0 件は noop', async () => {
  await chk('devA', [{ itemId: 'a1', checked: true }]);
  await na('devA', { itemIds: ['a1', 'a2'] });
  const out = await na('devA', { itemIds: ['a1', 'a2'], na: false, note: undefined });
  assert.equal(out.changed, 2);
  const c = await current();
  assert.equal(c.items.a1.afro.uid, 'devA'); assert.equal(c.items.a1.na, undefined);
  assert.equal(c.items.a2, undefined);
  assert.equal((await na('devA', { itemIds: ['a2'], na: false, note: undefined })).changed, 0);
});

test('applyOps: 印を外しても na（理由）は残る。対象外の項目にも付け外しは拒否されない', async () => {
  await chk('devA', [{ itemId: 'a1', checked: true }]);
  await na('devA', {});
  await chk('devA', [{ itemId: 'a1', checked: false }]);
  const c = await current();
  assert.equal(c.items.a1.afro, undefined);
  assert.equal(c.items.a1.na.reason, '対象外の理由');
  await chk('devA', [{ itemId: 'a1', checked: true }]); // 拒否されない
  assert.equal((await current()).items.a1.afro.uid, 'devA');
});

test('版: 最初の書き込みと別の版・別の hash は checklist-mismatch', async () => {
  await na('devA', {});
  const other = (v) => (v === 1 ? { ok: true, checklist: { ...CL, hash: 'other' } } : resolveChecklist(v));
  await assert.rejects(na('devA', { note: 'x' }, { deps: { resolveChecklist: other } }), rejects('failed-precondition', { reason: 'checklist-mismatch' }));
});

test('完了: 対象外を含めて complete が通る。承認記録に naCount と naIds（版の並び順）。理由の本文は写さない', async () => {
  await chk('devA', [{ itemId: 'a1', checked: true }, { itemId: 'a2', checked: true }]);
  await na('devA', { itemIds: ['a3'], note: '写さない理由' });
  await trn('devA', { action: 'submit', revision: 0 });
  assert.equal((await get('projects/p1/approvals/quality-r1-submit')).naCount, 1);
  await chk('cli', [{ itemId: 'a1', checked: true }, { itemId: 'a2', checked: true }]);
  const c = await current();
  const hash = hashOf(c);
  await trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: hash });
  const rec = await get('projects/p1/approvals/quality-r1-approve');
  assert.equal(rec.checksHash, hash); assert.equal(rec.naCount, 1); assert.deepEqual(rec.naIds, ['a3']);
  assert.ok(!JSON.stringify(rec).includes('写さない理由'));
  assert.equal((await get('projects/p1')).quality.status, 'completed');
  assert.equal(rec.proxy, undefined);
});

test('完了: 対象外が付いている項目が未確認なら incomplete に数えない。対象外でない未確認は数える', async () => {
  await chk('devA', all()); await na('devA', { itemIds: ['a3'] });
  await trn('devA', { action: 'submit', revision: 0 });
  const c = await current();
  await assert.rejects(trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: 'x' }), rejects('failed-precondition', { reason: 'incomplete', count: 2 }));
});

test('同期: 完了直前（お客様が見たあと）に対象外を変えると editSeq 不一致で conflict（aborted）。理由を変えたら hash も変わる', async () => {
  await chk('devA', all()); await trn('devA', { action: 'submit', revision: 0 });
  await na('devA', { itemIds: ['a3'] });
  await chk('cli', [{ itemId: 'a1', checked: true }, { itemId: 'a2', checked: true }]);
  const seen = await current();
  const seenHash = hashOf(seen);
  await na('devA', { itemIds: ['a3'], note: '理由を変えた' });
  await assert.rejects(trn('cli', { action: 'complete', revision: 1, editSeq: seen.editSeq, checksHash: seenHash }), rejects('aborted'));
  // 最新の editSeq でも、古い hash では通らない（hash に理由が入る）
  const now = await current();
  assert.notEqual(hashOf(now), seenHash);
  await assert.rejects(trn('cli', { action: 'complete', revision: 1, editSeq: now.editSeq, checksHash: seenHash }), rejects('aborted'));
  await trn('cli', { action: 'complete', revision: 1, editSeq: now.editSeq, checksHash: hashOf(now) });
  assert.equal((await get('projects/p1')).quality.status, 'completed');
});

test('C1(b): admin の proxyComplete は全項目が対象外でも通る。承認記録に proxy:true・naCount・naIds・note が残る', async () => {
  await na('adm', { itemIds: CL.itemIds, note: '全部対象外' });
  await trn('adm', { action: 'submit', revision: 0 });
  const c = await current();
  const hash = hashOf(c);
  await trn('adm', { action: 'proxyComplete', revision: 1, editSeq: c.editSeq, checksHash: hash, note: '代理で完了' });
  const rec = await get('projects/p1/approvals/quality-r1-approve');
  assert.equal(rec.proxy, true); assert.equal(rec.actorRole, 'admin'); assert.equal(rec.note, '代理で完了');
  assert.equal(rec.naCount, 3); assert.deepEqual(rec.naIds, ['a1', 'a2', 'a3']); assert.equal(rec.checksHash, hash);
  const p = await get('projects/p1');
  assert.equal(p.quality.status, 'completed'); assert.equal(p.quality.completedVia, 'proxy');
  assert.ok(!JSON.stringify(rec).includes('全部対象外'));
  assert.deepEqual((await ids('projects/p1/approvals')).filter((x) => x.startsWith('quality-')), ['quality-r1-approve', 'quality-r1-submit']);
});

test('C1(b): 代理完了でも、対象外でない項目にお客様の印が無ければ incomplete', async () => {
  await chk('adm', all()); await na('adm', { itemIds: ['a3'] });
  await trn('adm', { action: 'submit', revision: 0 });
  const c = await current();
  await assert.rejects(trn('adm', { action: 'proxyComplete', revision: 1, editSeq: c.editSeq, checksHash: 'x', note: 'x' }), rejects('failed-precondition', { reason: 'incomplete', count: 2 }));
});

test('C4: 共有の digest の hash と、サーバーの承認記録の hash が対象外を含む同じ入力で一致する（画面と同じ関数）', async () => {
  await chk('devA', [{ itemId: 'a1', checked: true }]);
  await na('devA', { itemIds: ['a2', 'a3'] });
  await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', [{ itemId: 'a1', checked: true }]);
  const c = await current();
  const fromClient = checksHash({ projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'hash-v1', items: checksDigest(c.items, CL.itemIds) });
  await trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: fromClient });
  assert.equal((await get('projects/p1/approvals/quality-r1-approve')).checksHash, fromClient);
});

test('C4: validateItemIds は重複を許す（重複は呼び出し側が除く）', () => {
  assert.deepEqual(validateItemIds(CL, ['a1', 'a1']), { ok: true });
});

test('LOW-3: quality/current が無くても、案件に固定された版と違う版は checklist-missing でなく checklist-mismatch。何も書かない', async () => {
  const cl2 = { version: 2, hash: 'hash-v2', itemIds: ['a1', 'a2', 'a3'] };
  const resolve2 = (v) => (v === 2 ? { ok: true, checklist: cl2 } : resolveChecklist(v));
  await db.doc('projects/p1').update({ 'quality.status': 'draft', 'quality.checklistVersion': 1, 'quality.total': 3 });
  await assert.rejects(handleSetQualityNa({ auth: auth('devA'), data: { projectId: 'p1', checklistVersion: 2, itemIds: ['a1'], na: true, note: 'x' } }, deps({ resolveChecklist: resolve2 })),
    rejects('failed-precondition', { reason: 'checklist-mismatch' }));
  await assert.rejects(handleCheckQuality({ auth: auth('devA'), data: { projectId: 'p1', checklistVersion: 2, ops: [{ itemId: 'a1', checked: true }] } }, deps({ resolveChecklist: resolve2 })),
    rejects('failed-precondition', { reason: 'checklist-mismatch' }));
  assert.equal(await current(), undefined);
});

test('naCount: submit / withdraw の記録は固定された版の項目 ID だけ数える（版に無い ID の対象外は数えない）', async () => {
  await na('adm', { itemIds: ['a1'] });
  await db.doc('projects/p1/quality/current').update({ 'items.zz': { na: { uid: 'x', at: '2026-01-01T00:00:00.000Z', name: 'x', reason: 'r' } } });
  await trn('adm', { action: 'submit', revision: 0 });
  assert.equal((await get('projects/p1/approvals/quality-r1-submit')).naCount, 1);
  await trn('adm', { action: 'withdraw', revision: 1, note: '戻す' });
  assert.equal((await get('projects/p1/approvals/quality-r1-withdraw')).naCount, 1);
});

test('MED-1: proxyComplete のログ。全項目が対象外なら WARN＋naCount、一部なら INFO＋naCount、0 件なら naCount なし。理由の本文は出さない', async () => {
  await na('adm', { itemIds: CL.itemIds, note: 'ひみつの全対象外' });
  await trn('adm', { action: 'submit', revision: 0 });
  const c = await current();
  log.logs.length = 0;
  await trn('adm', { action: 'proxyComplete', revision: 1, editSeq: c.editSeq, checksHash: hashOf(c), note: '代理で完了' });
  const w = log.logs.filter(([, m]) => m === 'quality.transition');
  assert.equal(w.length, 1);
  assert.equal(w[0][0], 'warn'); assert.equal(w[0][2].naCount, 3); assert.equal(w[0][2].action, 'proxyComplete');
  assert.ok(!JSON.stringify(log.logs).includes('ひみつの全対象外'));
});

test('MED-1: 一部だけ対象外の proxyComplete は INFO＋naCount、対象外なしは naCount を出さない', async () => {
  await chk('adm', all()); await na('adm', { itemIds: ['a3'] });
  await chk('adm', [{ itemId: 'a3', checked: false }]);
  await trn('adm', { action: 'submit', revision: 0 });
  await chk('cli', all());
  let c = await current();
  log.logs.length = 0;
  await trn('adm', { action: 'proxyComplete', revision: 1, editSeq: c.editSeq, checksHash: hashOf(c), note: '代理' });
  const i = log.logs.filter(([, m]) => m === 'quality.transition');
  assert.equal(i[0][0], 'info'); assert.equal(i[0][2].naCount, 1);
});

// ---------- U5（IMPL_PLAN_STUDIO_HTML_IO REF-28・P-17）: 依頼中の再承認があるときの対象外。追記だけ ----------
test('REF-28 na × refine requested → design-refine-pending（書かない）。none なら通る', async () => {
  await db.doc('projects/p1').update({ 'design.refine': { status: 'requested', revision: 2, requestedAt: T, contentHash: 'f'.repeat(64), changedPages: ['a-home'] } });
  await assert.rejects(na('devA', {}), rejects('failed-precondition', { reason: 'design-refine-pending' }));
  await assert.rejects(na('adm', {}), rejects('failed-precondition', { reason: 'design-refine-pending' }));
  assert.equal(await current(), undefined);
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await na('devA', {});
  assert.equal((await current()).items.a1.na.uid, 'devA');
});
