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
