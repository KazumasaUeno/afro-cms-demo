// SO-TEST-11（IMPL_PLAN_STUDIO_AI_ONLY U7。P-6・SEC HIGH-4）: purgeStudioAiProject は designVersions（目録・aiHtml・孤児を含む）を消さない。
// 版を消す経路は無い＝無期限に保持（保持期間・退会時の扱いは G-LEGAL の判断待ち）。STUDIO_AI_COLLECTIONS_EXPECTED を増やさずに済んでいることの確認でもある
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, freq, get, ids, makeLog, reset, seed, T } from './design-fixture.mjs';

const h = freq('./lib/studioAi/handlers.js');
const { STUDIO_AI_PROJECT_COLLECTIONS } = freq('./lib/ai/shared/studioAiContract.js');
let log;
const deps = () => ({ db, now: () => T, log: log.logger, flags: () => ({ mode: 'on', allowlist: [] }), cost: () => ({ ok: true, params: { jpyPerUsd: 160, stitchJpyPerScreen: 50 } }), tasks: { enqueue: async () => 'enqueued' } });

beforeEach(async () => { await reset(); log = makeLog(); await seed(); });

test('SO-TEST-11 purge 後も承認済みの AI 版の親子（目録・aiHtml）と孤児 aiHtml が残る。消すコレクションに designVersions は無い', async () => {
  assert.ok(!STUDIO_AI_PROJECT_COLLECTIONS.includes('designVersions'));
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: null, activePageKey: null, lockUntil: 0 });
  await db.doc('projects/p1/studioAiPages/a-shop').set({ x: 1 });
  await db.doc('projects/p1/designVersions/r1').set({ revision: 1, source: 'ai', status: 'approved', htmlHashes: ['h1'] });
  await db.doc('projects/p1/designVersions/r1/aiHtml/h1').set({ html: '<p>x</p>', htmlSha256: 'h1', bytes: 8 });
  await db.doc('projects/p1/designVersions/r2/aiHtml/orphan').set({ html: '<p>o</p>', htmlSha256: 'orphan', bytes: 8 }); // 親の無い孤児
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps());
  assert.deepEqual(await ids('projects/p1/studioAiPages'), [], 'スタジオ AI の区画は消える');
  assert.equal((await get('projects/p1/designVersions/r1')).status, 'approved');
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiHtml'), ['h1']);
  assert.deepEqual(await ids('projects/p1/designVersions/r2/aiHtml'), ['orphan']);
});

// U8b（SO2-TEST-24・SO2-SEC-24・CR 条件 2）: purge はピン（作業中・各版・Revs・event・stats・meta・rate）を消す。版の文書・aiHtml・aiImg は残る。件数で示す
test('SO2-TEST-24 purge: 作業中・各版のピンと Revs・event・stats・meta・rate が 0 件になる。版文書・aiHtml・aiImg は残る', async () => {
  const { DESIGN_PIN_COLLECTIONS } = freq('./lib/design/pinsContract.js');
  assert.deepEqual([...DESIGN_PIN_COLLECTIONS], ['designPins', 'designPinEvents', 'designPinStats', 'designPinMeta', 'designPinRate']);
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: null, activePageKey: null, lockUntil: 0 });
  await db.doc('projects/p1/designVersions/r1').set({ revision: 1, source: 'ai', status: 'approved', htmlHashes: ['h1'] });
  await db.doc('projects/p1/designVersions/r1/aiHtml/h1').set({ html: '<p>x</p>', htmlSha256: 'h1', bytes: 8 });
  await db.doc('projects/p1/designVersions/r1/aiImg/i1').set({ sha: 'i1', bytes: 3 });
  await db.doc('projects/p1/designVersions/r2/aiHtml/orphan').set({ html: '<p>o</p>', htmlSha256: 'orphan', bytes: 8 }); // 親の無い版（孤児）にもピンがありうる
  const put = (p) => db.doc(p).set({ text: 'ピン', seq: 1 });
  await Promise.all([
    put('projects/p1/designPins/w1'), put('projects/p1/designPins/w1/revs/1'), put('projects/p1/designPins/w2'),
    put('projects/p1/designVersions/r1/designPins/v1'), put('projects/p1/designVersions/r1/designPins/v1/revs/1'), put('projects/p1/designVersions/r1/designPins/v2'),
    put('projects/p1/designVersions/r2/designPins/v3'), put('projects/p1/designVersions/r2/designPins/v3/revs/1'),
    put('projects/p1/designPinEvents/e1'), put('projects/p1/designPinStats/a-home'), put('projects/p1/designPinMeta/project'), put('projects/p1/designPinRate/adm'),
  ]);
  const count = async (cg) => (await db.collectionGroup(cg).get()).size;
  assert.deepEqual([await count('designPins'), await count('revs')], [5, 3]);
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps());
  const after = { designPins: await count('designPins'), revs: await count('revs'), events: await count('designPinEvents'), stats: await count('designPinStats'), meta: await count('designPinMeta'), rate: await count('designPinRate') };
  console.log(`purge pins after: ${JSON.stringify(after)}`);
  assert.deepEqual(after, { designPins: 0, revs: 0, events: 0, stats: 0, meta: 0, rate: 0 });
  assert.equal((await get('projects/p1/designVersions/r1')).status, 'approved', '版文書は残る');
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiHtml'), ['h1']);
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiImg'), ['i1']);
  assert.deepEqual(await ids('projects/p1/designVersions/r2/aiHtml'), ['orphan']);
});

// SO2-TEST-14（T-14）: purge・ページ削除で作業中の画像が 0 件。版の画像は残る（残ることを明示）。ページ削除はそのページの作業中ピン・stats も消す（データ最小化）
test('SO2-TEST-14 purge: 全ページの作業中の画像（studioAiImages）が 0 件。版の aiImg は残る', async () => {
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: null, activePageKey: null, lockUntil: 0 });
  for (const pk of ['a-home', 'a-shop']) {
    await db.doc(`projects/p1/studioAiPages/${pk}`).set({ x: 1 });
    await db.doc(`projects/p1/studioAiPages/${pk}/studioAiImages/${'1'.repeat(64)}`).set({ bytes: 3 });
    await db.doc(`projects/p1/studioAiPages/${pk}/studioAiImages/${'2'.repeat(64)}`).set({ bytes: 3 });
  }
  await db.doc('projects/p1/designVersions/r1/aiImg/i1').set({ sha: 'i1', bytes: 3 });
  const count = async () => (await db.collectionGroup('studioAiImages').get()).size;
  assert.equal(await count(), 4);
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps());
  assert.equal(await count(), 0, 'purge 後の作業中の画像');
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiImg'), ['i1'], '版の画像は残る');
});

test('SO2-TEST-14 deleteStudioAiPage: そのページの作業中の画像が 0 件（他ページは残る）。作業中のピン（＋revs）が消え、stats は版の計数を残したままピンの分だけ戻り、meta.total が減る。再実行でも正しい', async () => {
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: null, activePageKey: null, lockUntil: 0 });
  for (const pk of ['a-home', 'a-shop']) {
    await db.doc(`projects/p1/studioAiPages/${pk}`).set({ x: 1 });
    await db.doc(`projects/p1/studioAiPages/${pk}/studioAiImages/${'1'.repeat(64)}`).set({ bytes: 3 });
  }
  await db.doc('projects/p1/designVersions/r1/aiImg/i1').set({ sha: 'i1', bytes: 3 });
  const pin = (o) => ({ text: 'ピン', seq: 1, variant: 'minimal', device: 'pc1280', status: 'open', authorSide: 'client', ...o });
  const put = (p, o = {}) => db.doc(p).set(o);
  await Promise.all([
    put('projects/p1/designPins/s1', pin({ pageKey: 'a-shop', ctx: 'work' })), put('projects/p1/designPins/s1/revs/1', { text: 'old' }),
    put('projects/p1/designPins/s2', pin({ pageKey: 'a-shop', ctx: 'work', status: 'resolved', authorSide: 'internal' })),
    put('projects/p1/designPins/h1', pin({ pageKey: 'a-home', ctx: 'work' })),
    put('projects/p1/designVersions/r1/designPins/v1', pin({ pageKey: 'a-shop', ctx: 'r1' })),
    put('projects/p1/designPinStats/a-shop', { open: 2, openClient: 2, keys: { 'work|minimal|pc1280': 2, 'r1|minimal|pc1280': 1 } }),
    put('projects/p1/designPinStats/a-home', { open: 1, openClient: 1, keys: { 'work|minimal|pc1280': 1 } }),
    put('projects/p1/designPinMeta/project', { total: 4 }),
  ]);
  // 途中で止まった後の再実行: s1 だけ先に消えている（同じ関数）。続きから正しく数える
  const { deleteWorkPinForPageDelete } = freq('./lib/design/pins.js');
  assert.equal(await deleteWorkPinForPageDelete(db, log.logger, 'p1', 's1'), true);
  assert.equal(await deleteWorkPinForPageDelete(db, log.logger, 'p1', 's1'), false, '既に無ければ何もしない（二重に引かない）');
  await h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-shop' } }, deps());
  assert.deepEqual(await ids('projects/p1/studioAiPages/a-shop/studioAiImages'), [], '消したページの画像 0 件');
  assert.equal((await ids('projects/p1/studioAiPages/a-home/studioAiImages')).length, 1, '他ページは残る');
  assert.deepEqual(await ids('projects/p1/designPins'), ['h1']);
  assert.deepEqual(await ids('projects/p1/designPins/s1/revs'), []);
  const st = await get('projects/p1/designPinStats/a-shop');
  assert.deepEqual([st.open, st.openClient, st.keys['work|minimal|pc1280'], st.keys['r1|minimal|pc1280']], [1, 1, 0, 1], '版の計数は残り、作業中の分だけ戻る');
  assert.deepEqual((await get('projects/p1/designPinStats/a-home')).keys, { 'work|minimal|pc1280': 1 }, '他ページの stats は無傷');
  assert.equal((await get('projects/p1/designPinMeta/project')).total, 2, '版のピン 1 ＋ 他ページ 1');
  assert.ok(!log.logs.some((x) => x[1] === 'design.invariant'), '計数が負にならない');
  assert.deepEqual(await ids('projects/p1/designVersions/r1/designPins'), ['v1'], '版のピンは版の持ち物');
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiImg'), ['i1']);
});

// U7（IMPL_PLAN_STUDIO_HTML_IO ⑤）: purge は手直しの系列（designRefine・designRefineMeta）を消さない（Retain）
test('HIO purge 後も手直しの系列（頭・pages・html・audit）と designRefineMeta が残る', async () => {
  assert.ok(!STUDIO_AI_PROJECT_COLLECTIONS.includes('designRefine') && !STUDIO_AI_PROJECT_COLLECTIONS.includes('designRefineMeta'));
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: null, activePageKey: null, lockUntil: 0 });
  await db.doc('projects/p1/designRefine/r1').set({ root: 1, cur: 1 });
  await db.doc('projects/p1/designRefine/r1/pages/a-shop').set({ cur: 1, curSha: 'h1' });
  await db.doc('projects/p1/designRefine/r1/html/h1').set({ html: '<p>x</p>', bytes: 8 });
  await db.doc('projects/p1/designRefine/r1/audit/a1').set({ op: 'import' });
  await db.doc('projects/p1/designRefineMeta/m1').set({ n: 1 });
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps());
  assert.equal((await get('projects/p1/designRefine/r1')).cur, 1);
  assert.deepEqual(await ids('projects/p1/designRefine/r1/pages'), ['a-shop']);
  assert.deepEqual(await ids('projects/p1/designRefine/r1/html'), ['h1']);
  assert.deepEqual(await ids('projects/p1/designRefine/r1/audit'), ['a1']);
  assert.deepEqual(await ids('projects/p1/designRefineMeta'), ['m1']);
});
