// stage-7 CMS サーバーのレビュー指摘の修正（code review Request changes / security 条件つき承認）。
// callables.ts の runSave / runTransition / runDeliver / runTick を、最小の Firestore 代役（stg58Cms/_fakeDb.mjs）で動かす。
// Index・競合の実挙動はエミュレータ（tests/functions/stg58-cms-emu.test.mjs）。ここは「この計画・この順序・この書き込み」を固定する
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { caller, project, page as pageOf, draft as draftOf, doc, NOW, codeOf, read } from './stg58Cms/_f.mjs';
import { fakeDb, authOf, seedProject } from './stg58Cms/_fakeDb.mjs';

const C = await import('../../functions/src/cms/callables.ts');
const T = await import('../../functions/src/cms/transition.ts');
const D = await import('../../functions/src/cms/deliver.ts');
const K = await import('../../functions/src/cms/publish/keys.ts');
void createRequire;

const at = (min) => new Date(NOW.getTime() + min * 60_000);
const img = (id) => ({ type: 'doc', content: [{ type: 'image', attrs: { assetId: id, alt: 'a' } }] });
const base = (o = {}) => ({ projectId: 'p1', title: 'About', slug: 'about', doc: doc('x'), seoTitle: '', seoDescription: '', type: 'page', ...o });
const save = (db, o, now = at(0), uid = 'client1') => C.runSave(db, authOf(uid), base(o), now);
const trans = (db, o, now = at(1), uid = 'client1') => C.runTransition(db, authOf(uid), { projectId: 'p1', ...o }, now);
const rejects = async (p) => { try { await p; } catch (e) { return `${e.code}${e.reason ? `:${e.reason}` : ''}`; } return null; };
const mk = () => { const db = fakeDb(); seedProject(db); return db; };
const events = (db) => db.list('projects/p1/cmsEvents/').map((k) => db.read(k));

// ログの捕捉（firebase-functions の logger は stdout/stderr へ JSON を書く）
async function withLogs(fn) {
  const lines = []; const ow = process.stdout.write.bind(process.stdout); const ew = process.stderr.write.bind(process.stderr);
  const cap = (w) => (c, ...r) => { lines.push(String(c)); return w(c, ...r); };
  process.stdout.write = cap(() => true); process.stderr.write = cap(() => true);
  try { const out = await fn(); return { out, lines }; } finally { process.stdout.write = ow; process.stderr.write = ew; }
}

// ───────── 1. excludedPaths は publishTargets/{pid} から TX の中で読む ─────────
test('1: slug の除外は publishTargets.excludedPaths（正本）で効く。案件ドキュメント側の値は見ない', async () => {
  const db = mk();
  db.put('publishTargets/p1', { mode: 'dryrun', excludedPaths: ['secret'] });
  db.put('projects/p1', { ...db.read('projects/p1'), excludedPaths: ['about'] }); // 古い・別の場所の値（使われない）
  assert.equal(await rejects(save(db, { requestId: 'r1', baseEditSeq: 0, slug: 'secret' })), 'invalid-argument:slug:excluded');
  assert.equal(db.list('projects/p1/cmsPages/').length, 0, '拒否したら何も書かない');
  const ok = await save(db, { requestId: 'r2', baseEditSeq: 0, slug: 'about' });
  assert.equal(ok.editSeq, 1);
});
test('1: 公開先が未設定なら除外は無し（slug は通る）', async () => {
  const db = mk();
  assert.equal((await save(db, { requestId: 'r1', baseEditSeq: 0, slug: 'secret' })).editSeq, 1);
});
test('1: readBundle は publishTargets を TX で読む（書き込みより前）。project.excludedPaths に反映', async () => {
  const db = mk(); db.put('publishTargets/p1', { excludedPaths: ['a', 'b', 7] });
  const b = await db.runTransaction((tx) => C.readBundle(tx, db, 'p1', 'none'));
  assert.deepEqual(b.project.excludedPaths, ['a', 'b']);
});

// ───────── 2. pageId はサーバーが決める ─────────
test('2: 作成はクライアントの pageId を使わない（偽の ID では作られない）', async () => {
  const db = mk();
  const r = await save(db, { requestId: 'r1', baseEditSeq: 0, pageId: 'victim-page' });
  assert.notEqual(r.pageId, 'victim-page'); assert.equal(db.read('projects/p1/cmsPages/victim-page'), undefined);
  assert.ok(db.read(`projects/p1/cmsPages/${r.pageId}`));
});
test('2: 同じ作成（requestId）の再送は同じ page を返し、二重に作らない（duplicate＋WARN）', async () => {
  const db = mk();
  const a = await save(db, { requestId: 'r1', baseEditSeq: 0 });
  const { out: b, lines } = await withLogs(() => save(db, { requestId: 'r1', baseEditSeq: 0 }, at(1)));
  assert.equal(b.pageId, a.pageId); assert.equal(b.duplicate, true);
  assert.equal(db.list('projects/p1/cmsPages/').filter((k) => k.split('/').length === 4).length, 1);
  assert.ok(lines.some((l) => l.includes('cms.save.duplicate')), 'WARN が出る');
});
test('2: 削除→同じ slug で再作成しても ID がぶつからない（古い event の ID と衝突しない）。再作成した page を何度操作しても動く', async () => {
  const db = mk();
  const a = await save(db, { requestId: 'r1', baseEditSeq: 0 });
  await trans(db, { pageId: a.pageId, action: 'delete', editSeq: a.editSeq });
  const b = await save(db, { requestId: 'r2', baseEditSeq: 0 }, at(2));
  assert.notEqual(b.pageId, a.pageId);
  await trans(db, { pageId: b.pageId, action: 'requestReview', editSeq: b.editSeq }, at(3));
  const cur = db.read(`projects/p1/cmsPages/${b.pageId}`);
  await trans(db, { pageId: b.pageId, action: 'withdrawReview', editSeq: cur.editSeq }, at(4));
  await trans(db, { pageId: b.pageId, action: 'delete', editSeq: cur.editSeq }, at(5));
  const del = events(db).filter((e) => e.action === 'delete');
  assert.equal(del.length, 2); assert.notEqual(del[0].pageId, del[1].pageId);
  assert.equal(db.list('projects/p1/cmsEvents/').length, events(db).length);
});
test('2: 既存 page への保存は渡した pageId のまま（更新は ID を変えない）', async () => {
  const db = mk();
  const a = await save(db, { requestId: 'r1', baseEditSeq: 0 });
  const b = await save(db, { requestId: 'r2', baseEditSeq: 1, pageId: a.pageId, doc: doc('y') }, at(1));
  assert.equal(b.pageId, a.pageId); assert.equal(b.editSeq, 2);
});
test('2: 存在しない pageId で baseEditSeq > 0 の保存（古い画面）は conflict。勝手に作らない', async () => {
  const db = mk();
  assert.equal(await rejects(save(db, { requestId: 'r1', baseEditSeq: 2, pageId: 'gone' })), 'aborted:conflict');
  assert.equal(db.list('projects/p1/cmsPages/').length, 0);
});

// ───────── L2: 重複のとき slug の鍵を書かない ─────────
test('L2: event が重複（同じ ID の 2 回目）なら slug の鍵を作らない・消さない', async () => {
  const db = mk();
  const a = await save(db, { requestId: 'r1', baseEditSeq: 0 });
  // 保存で withdraw event を作る場面: review 中の page を保存すると withdraw event（id 固定）。同じ計画を 2 回適用する
  await trans(db, { pageId: a.pageId, action: 'requestReview', editSeq: a.editSeq });
  const cur = db.read(`projects/p1/cmsPages/${a.pageId}`);
  const s1 = await save(db, { requestId: 'r2', baseEditSeq: cur.editSeq, pageId: a.pageId, slug: 'about-2' }, at(2));
  assert.equal(s1.duplicate, false);
  const before = db.list('projects/p1/cmsSlugs/');
  assert.deepEqual(before, ['projects/p1/cmsSlugs/page:about-2']);
  // 状態を巻き戻して同じ requestId 以外の保存で同じ withdraw ID を再現する: page を review・reviewSeq 同じに戻す
  const p = db.read(`projects/p1/cmsPages/${a.pageId}`);
  db.put(`projects/p1/cmsPages/${a.pageId}`, { ...p, status: 'review', lastRequestId: 'r-old', slug: 'about', slugKey: 'page:about' });
  const r = await save(db, { requestId: 'r3', baseEditSeq: p.editSeq, pageId: a.pageId, slug: 'about-3' }, at(2));
  assert.equal(r.duplicate, true);
  assert.deepEqual(db.list('projects/p1/cmsSlugs/'), before, 'slug の鍵は変わらない');
});

// ───────── 3. 公開・復元で assetIds / coverAssetId を doc から数え直す ─────────
test('3: publish は page.assetIds・coverAssetId を公開する doc から数え直す（古い assetIds を持ち越さない）', () => {
  const b = T.buildPublish(pageOf({ assetIds: ['old', 'old2'], coverAssetId: 'old' }), draftOf({ doc: img('a1'), coverAssetId: 'c1' }), NOW);
  assert.deepEqual([...b.page.assetIds].sort(), ['a1', 'c1']); assert.equal(b.page.coverAssetId, 'c1');
  const n = T.buildPublish(pageOf({ assetIds: ['old'], coverAssetId: 'old' }), draftOf({ doc: doc('t'), coverAssetId: null }), NOW);
  assert.deepEqual(n.page.assetIds, []); assert.equal(n.page.coverAssetId, null);
});
const restorePlan = (o = {}) => T.planTransition({
  caller: caller('client'), project: project(), page: pageOf({ assetIds: ['cur'], coverAssetId: 'cur' }), draft: draftOf({ doc: img('cur'), coverAssetId: 'cur' }),
  published: { doc: img('pub') }, versions: [{ seq: 1, snap: { title: 'Old', doc: img('a1'), seoTitle: '', seoDescription: '', coverAssetId: 'c1' } }],
  action: 'restore', args: { editSeq: 3, versionSeq: 1 }, assets: new Set(['a1', 'c1']), now: NOW, ...o,
});
test('3: restore は page.assetIds・coverAssetId を復元した doc に合わせる（公開中の画像は保護に残す）', () => {
  const p = restorePlan();
  assert.deepEqual([...p.page.assetIds].sort(), ['a1', 'c1', 'pub']); assert.equal(p.page.coverAssetId, 'c1');
  assert.equal(p.draftCopy.coverAssetId, 'c1');
});
test('3: restore が参照する画像が無ければ failed-precondition（asset-missing）。assets 未指定でも通さない', () => {
  assert.equal(codeOf(() => restorePlan({ assets: new Set(['a1']) })), 'failed-precondition');
  assert.equal(codeOf(() => restorePlan({ assets: undefined })), 'failed-precondition');
  assert.equal(codeOf(() => restorePlan({ assets: new Set(['c1']) })), 'failed-precondition');
});
test('3: restore（TX）: 版の画像が消えていれば何も書かずに拒否。在れば復元して assetIds が合う', async () => {
  const db = mk();
  db.put('projects/p1/cmsAssets/a1', { name: 'x' });
  const a = await save(db, { requestId: 'r1', baseEditSeq: 0, doc: img('a1') });
  const b = await save(db, { requestId: 'r2', baseEditSeq: 1, pageId: a.pageId, doc: doc('no image') }, at(1));
  assert.deepEqual(db.read(`projects/p1/cmsPages/${a.pageId}`).assetIds, []);
  const vseq = Number(db.list(`projects/p1/cmsPages/${a.pageId}/versions/`)[0].split('/').pop());
  await trans(db, { pageId: a.pageId, action: 'restore', editSeq: b.editSeq, versionSeq: vseq }, at(2));
  assert.deepEqual(db.read(`projects/p1/cmsPages/${a.pageId}`).assetIds, ['a1']);
  // 画像を消して（assetIds から外れた状態を作り）もう一度戻す → 拒否
  await save(db, { requestId: 'r3', baseEditSeq: 3, pageId: a.pageId, doc: doc('again') }, at(3));
  db._store.delete('projects/p1/cmsAssets/a1');
  const evBefore = db.list('projects/p1/cmsEvents/').length;
  assert.equal(await rejects(trans(db, { pageId: a.pageId, action: 'restore', editSeq: 4, versionSeq: vseq }, at(4))), 'failed-precondition:asset-missing');
  assert.equal(db.list('projects/p1/cmsEvents/').length, evBefore);
});

// ───────── 4. 配信で画像ファイルを置く ─────────
const LAYOUT = D.DEFAULT_LAYOUT;
function deliverDeps(o = {}) {
  const puts = [];
  return { puts, d: { storage: { async put(k, b, m) { puts.push({ k, bytes: b.length, ct: m?.contentType }); } }, getIdToken: async () => 't', layoutHtml: LAYOUT, readAsset: async (id) => Buffer.from(`bytes-${id}`), ...o } };
}
const pubDoc = (o = {}) => ({ title: 'About', doc: img('a1'), seoTitle: 'T', seoDescription: 'D', coverAssetId: 'c1', ...o });
const job = { id: 'pg1-p1', kind: 'publish', publishSeq: 1, pageId: 'pg1' };
const deliver = (dd, o = {}) => D.deliverJob({ job, project: project(), page: pageOf({ publishSeq: 1 }), published: pubDoc(), target: { mode: 'dryrun' }, env: {}, now: NOW, deps: dd.d, ...o });
test('4: 公開版が参照する画像（本文・カバー）を /_cms/assets/{id}.webp として置く。HTML より先。DryRun は dryrun prefix の中', async () => {
  const dd = deliverDeps(); const r = await deliver(dd);
  assert.equal(r.state, 'dryrun');
  assert.deepEqual(dd.puts.map((x) => x.k), ['cms-dryrun/p1/pg1-p1/_cms/assets/a1.webp', 'cms-dryrun/p1/pg1-p1/_cms/assets/c1.webp', 'cms-dryrun/p1/pg1-p1/p/about/index.html']);
  assert.deepEqual(r.keys, ['p/about/index.html', '_cms/assets/a1.webp', '_cms/assets/c1.webp']);
  assert.equal(dd.puts[0].bytes, 'bytes-a1'.length);
});
test('4: 画像を読めない・読み出し口が無いときは公開済みにしない（retry。黙って画像無しで公開しない）', async () => {
  const none = deliverDeps({ readAsset: undefined }); const r1 = await deliver(none);
  assert.equal(r1.state, 'retry'); assert.equal(r1.lastError.code, 'asset-reader-missing'); assert.equal(none.puts.length, 0);
  const bad = deliverDeps({ readAsset: async () => { throw Object.assign(new Error('x'), { code: 'not-found' }); } }); const r2 = await deliver(bad);
  assert.equal(r2.state, 'retry'); assert.equal(bad.puts.length, 0, 'HTML も置かない');
});
test('4: 画像が無い公開は今までどおり HTML 1 件だけ', async () => {
  const dd = deliverDeps(); const r = await deliver(dd, { published: pubDoc({ doc: doc('t'), coverAssetId: null }) });
  assert.deepEqual(r.keys, ['p/about/index.html']); assert.equal(dd.puts.length, 1);
});
test('4: 画像キーは publish/keys.ts の assetRelKey で作る。形式外の ID は拒否（パスを作らせない）', () => {
  assert.equal(K.assetRelKey('ab12'), '_cms/assets/ab12.webp');
  for (const bad of ['../x', 'A', 'a/b', '', 'a.b']) assert.throws(() => K.assetRelKey(bad), /invalid asset id/);
  assert.equal(K.buildKey('asset', 'ab12', 'sites/x/'), 'sites/x/_cms/assets/ab12.webp');
});
test('4: callables は Storage の cms/{pid}/assets/{id}/main.webp を readAsset へ渡す（finalize が置く場所と同じ）', () => {
  assert.match(read('functions/src/cms/callables.ts'), /cms\/\$\{pid\}\/assets\/\$\{id\}\/main\.webp/);
});

// ───────── 6. runDeliver: lease 回復・時刻・cancelled の掃除 ─────────
function seedPublish(db, o = {}) {
  db.put('projects/p1/cmsPages/pg1', { pageId: 'pg1', type: 'page', slug: 'about', publishSeq: 1, hasPublished: true, deliveryState: { seq: 1, state: 'pending', at: 'x' }, ...o.page });
  db.put('projects/p1/cmsPages/pg1/body/published', { title: 'About', doc: doc('hi'), seoTitle: '', seoDescription: '' });
  db.put('projects/p1/publishJobs/pg1-p1', { id: 'pg1-p1', kind: 'publish', pageId: 'pg1', publishSeq: 1, state: 'queued', attempts: 0, keys: [], ...o.job });
}
const io = () => { const puts = []; return { puts, put: async (k) => { puts.push(k); } }; };
const iso = (d) => d.toISOString();

test('6: lease 切れの回復は attempts を増やす（クラッシュし続ける job が無限に回らない）', async () => {
  const db = mk(); seedPublish(db, { job: { state: 'running', attempts: 2, leaseUntil: iso(at(-1)) } });
  const r = await C.runDeliver(db, 'p1', 'pg1-p1', at(0), io());
  assert.equal(r.state, 'dryrun');
  const j = db.read('projects/p1/publishJobs/pg1-p1');
  assert.equal(j.attempts, 3); assert.equal(j.state, 'dryrun');
});
test('6: 回復が上限（8 回）に達したら実行せず failed（lease-expired）。page.deliveryState も failed。WARN/ERROR が出る', async () => {
  const db = mk(); seedPublish(db, { job: { state: 'running', attempts: 7, leaseUntil: iso(at(-1)) } });
  const sink = io();
  const { out, lines } = await withLogs(() => C.runDeliver(db, 'p1', 'pg1-p1', at(0), sink));
  assert.equal(out.state, 'skipped'); assert.equal(sink.puts.length, 0, '配信しない');
  const j = db.read('projects/p1/publishJobs/pg1-p1');
  assert.equal(j.state, 'failed'); assert.equal(j.attempts, 8); assert.equal(j.lastError.code, 'lease-expired'); assert.equal(j.leaseUntil, undefined);
  assert.equal(db.read('projects/p1/cmsPages/pg1').deliveryState.state, 'failed');
  assert.ok(lines.some((l) => l.includes('cms.deliver.lease-exhausted')));
});
test('6: クラッシュを繰り返す job は 8 回目で止まる（lease を切らし続けるループ）', async () => {
  const db = mk(); seedPublish(db, { job: { state: 'queued', attempts: 0 } });
  let runs = 0;
  for (let i = 0; i < 12; i++) {
    const j = db.read('projects/p1/publishJobs/pg1-p1');
    if (j.state === 'failed') break;
    // 実行中に落ちた状態を作る（running のまま lease だけ過ぎている）
    db.put('projects/p1/publishJobs/pg1-p1', { ...j, state: 'running', leaseUntil: iso(at(-1)) });
    const sink = io(); sink.put = async () => { runs++; throw Object.assign(new Error('boom'), { code: 'crash' }); };
    await C.runDeliver(db, 'p1', 'pg1-p1', at(0), sink).catch(() => undefined);
    // 落ちた実行は結果を書けない: 最後の書き込み（lease 取得）だけが残った状態に戻す
    const after = db.read('projects/p1/publishJobs/pg1-p1');
    if (after.state !== 'failed') db.put('projects/p1/publishJobs/pg1-p1', { ...after, state: 'running', leaseUntil: iso(at(-1)), attempts: Math.max(after.attempts, j.attempts + 1) });
  }
  assert.equal(db.read('projects/p1/publishJobs/pg1-p1').state, 'failed');
  assert.ok(runs <= 8, `実行は ${runs} 回`);
});
test('6: 時刻は使う場所ごとに取り直す（関数の clock）。lease と完了時刻が同じ古い now にならない', async () => {
  const db = mk(); seedPublish(db);
  let n = 0; const clock = () => new Date(NOW.getTime() + (n++) * 60_000);
  await C.runDeliver(db, 'p1', 'pg1-p1', clock, io());
  const j = db.read('projects/p1/publishJobs/pg1-p1');
  assert.ok(n >= 3, `clock は ${n} 回呼ばれた`);
  assert.ok(Date.parse(j.doneAt) > NOW.getTime() + 60_000, `doneAt=${j.doneAt}`);
});
test('6: tick の clock が job ごとに使われる（固定の now を渡さない）', () => {
  const s = read('functions/src/cms/callables.ts');
  assert.match(s, /runDeliver\(db, j\.pid, j\.id, clock, o\.io\)/); assert.match(s, /\(\) => new Date\(\)\);\r?\n/);
});
test('6: 段階・archived で配信しなかったら page.deliveryState を「配信待ち」のまま残さない', async () => {
  const db = mk(); seedPublish(db); db.put('projects/p1', { ...db.read('projects/p1'), archived: true });
  const sink = io(); const r = await C.runDeliver(db, 'p1', 'pg1-p1', at(0), sink);
  assert.equal(r.state, 'cancelled'); assert.equal(sink.puts.length, 0);
  assert.equal(db.read('projects/p1/publishJobs/pg1-p1').state, 'superseded');
  assert.equal(db.read('projects/p1/cmsPages/pg1').deliveryState, undefined);
});
test('6: 公開先の疎通確認（verify）が cancelled になったら、公開先は verifying のまま残らず dryrun に戻る（理由つき）', async () => {
  const db = mk(); db.put('projects/p1', { ...db.read('projects/p1'), archived: true });
  const upd = iso(at(0)); db.put('publishTargets/p1', { mode: 'verifying', updatedAt: upd, baseUrl: 'https://x.invalid' });
  db.put(`projects/p1/publishJobs/verify-${Date.parse(upd)}`, { id: `verify-${Date.parse(upd)}`, kind: 'verify', state: 'queued', attempts: 0, keys: [] });
  await C.runDeliver(db, 'p1', `verify-${Date.parse(upd)}`, at(1), io());
  const t = db.read('publishTargets/p1');
  assert.equal(t.mode, 'dryrun'); assert.equal(t.lastError.code, 'cancelled-archived');
});
test('6: 配信が成功した page は deliveryState が dryrun（従来どおり）', async () => {
  const db = mk(); seedPublish(db);
  await C.runDeliver(db, 'p1', 'pg1-p1', at(0), io());
  assert.equal(db.read('projects/p1/cmsPages/pg1').deliveryState.state, 'dryrun');
});

// ───────── 7. redeliverAll ─────────
function seedMany(db, pid, n, prefix) {
  for (let i = 0; i < n; i++) db.put(`projects/${pid}/cmsPages/${prefix}${i}`, { pageId: `${prefix}${i}`, type: 'page', slug: `${prefix}${i}`, hasPublished: true, publishSeq: 1 });
}
test('7: 案件指定の redeliverAll は他案件に押し出されない（その案件の下を引く）', async () => {
  const db = mk(); db.put('projects/p2', { requirements: { status: 'approved' }, design: { status: 'approved' }, build: { status: 'approved' }, quality: { status: 'completed', done: 1, total: 1 }, operation: { reviewCount: 0 } });
  seedMany(db, 'p2', 150, 'x'); seedMany(db, 'p1', 3, 'm');
  const sink = io();
  const r = await C.runTick(db, at(0), { projectId: 'p1', redeliverAll: true, io: sink, clock: () => at(0) });
  assert.equal(db.list('projects/p1/publishJobs/').length, 3); assert.equal(db.list('projects/p2/publishJobs/').length, 0);
  assert.equal(r.delivered, 3);
});
test('7: 全案件の redeliverAll は 100 件で区切り、切り捨てたことを WARN（cms.tick.redeliver-truncated）で残す', async () => {
  const db = mk(); seedMany(db, 'p1', 120, 'm');
  const { out, lines } = await withLogs(() => C.runTick(db, at(0), { redeliverAll: true, io: io(), clock: () => at(0) }));
  assert.equal(db.list('projects/p1/publishJobs/').length, 100); assert.equal(out.delivered, 100);
  assert.ok(lines.some((l) => l.includes('cms.tick.redeliver-truncated')));
});
test('7: 100 件ちょうどなら切り捨て WARN は出ない', async () => {
  const db = mk(); seedMany(db, 'p1', 100, 'm');
  const { lines } = await withLogs(() => C.runTick(db, at(0), { redeliverAll: true, io: io(), clock: () => at(0) }));
  assert.ok(!lines.some((l) => l.includes('redeliver-truncated')));
});
test('7: firestore.indexes.json に cmsPages.hasPublished の collection group の fieldOverride がある', () => {
  const j = JSON.parse(read('firestore.indexes.json'));
  const o = j.fieldOverrides.find((x) => x.collectionGroup === 'cmsPages' && x.fieldPath === 'hasPublished');
  assert.ok(o, 'fieldOverride が無い');
  assert.ok(o.indexes.some((x) => x.queryScope === 'COLLECTION_GROUP' && x.order === 'ASCENDING'));
});

// ───────── 8. 予約中の unpublish / restore は cancelSchedule を残す ─────────
const sched = () => pageOf({ status: 'scheduled', scheduledAt: '2026-12-12T00:00:00.000Z', scheduledByUid: 'client-1', hasPublished: true, publishSeq: 1, eventSeq: 4 });
test('8: 予約中の unpublish は unpublish event に加えて cancelSchedule event を残す（ID は世代つき）', () => {
  const p = T.planTransition({ caller: caller('client'), project: project(), page: sched(), draft: draftOf(), action: 'unpublish', args: { editSeq: 3 }, now: NOW });
  assert.equal(p.event.action, 'unpublish');
  assert.deepEqual(p.extraEvents.map((e) => [e.action, e.id]), [['cancelSchedule', 'pg1-e5-cancelSchedule']]);
  assert.equal(p.page.status, 'draft'); assert.equal(p.page.scheduledAt, undefined); assert.equal(p.page.eventSeq, 5);
});
test('8: 予約中の restore は restore event に加えて cancelSchedule を残し、eventSeq は 2 進む', () => {
  const p = restorePlan({ page: sched() });
  assert.equal(p.event.id, 'pg1-e6-restore'); assert.deepEqual(p.extraEvents.map((e) => e.id), ['pg1-e5-cancelSchedule']); assert.equal(p.page.eventSeq, 6);
});
test('8: 予約でない unpublish / restore には余計な event を足さない', () => {
  const p = T.planTransition({ caller: caller('client'), project: project(), page: pageOf({ hasPublished: true, publishSeq: 1 }), draft: draftOf(), action: 'unpublish', args: { editSeq: 3 }, now: NOW });
  assert.equal(p.extraEvents, undefined); assert.equal(restorePlan().extraEvents, undefined);
});
test('8: TX で書かれる: 予約中に unpublish すると cmsEvents に unpublish と cancelSchedule の両方', async () => {
  const db = mk();
  const a = await save(db, { requestId: 'r1', baseEditSeq: 0 });
  await trans(db, { pageId: a.pageId, action: 'publish', editSeq: a.editSeq });
  const c1 = db.read(`projects/p1/cmsPages/${a.pageId}`);
  const b = await save(db, { requestId: 'r2', baseEditSeq: c1.editSeq, pageId: a.pageId, doc: doc('next') }, at(2));
  await trans(db, { pageId: a.pageId, action: 'schedule', editSeq: b.editSeq, scheduledAt: at(60).toISOString() }, at(3));
  const c2 = db.read(`projects/p1/cmsPages/${a.pageId}`);
  await trans(db, { pageId: a.pageId, action: 'unpublish', editSeq: c2.editSeq }, at(4));
  const acts = events(db).map((e) => e.action).sort();
  assert.deepEqual(acts, ['cancelSchedule', 'publish', 'schedule', 'unpublish']);
});
test('8: 本番ビルドにエミュレータ専用のシナリオが無い（transaction.ts は tests/ へ移した）', () => {
  assert.equal(read('functions/src/cms/callables.ts').includes('scenario'), false);
  assert.throws(() => read('functions/src/cms/transaction.ts'), /ENOENT/);
  assert.doesNotMatch(read('functions/src/cms/transition.ts'), /transaction\.ts/);
  assert.doesNotMatch(read('functions/src/cms/save.ts'), /transaction\.ts/);
});

// ───────── L4 / L5 / L6（静的に固定できるもの）─────────
test('L4: deleteCmsAsset・setPublishTarget も段階・archived を検査する（stageOk）', () => {
  const s = read('functions/src/cms/callables.ts');
  const del = s.slice(s.indexOf('export const deleteCmsAsset'), s.indexOf('export const setPublishTarget'));
  const set = s.slice(s.indexOf('export const setPublishTarget'), s.indexOf('export const retryPublish'));
  assert.match(del, /stageOk\(/); assert.match(set, /stageOk\(/);
});
test('L5: finalize は alt / page の制御文字を拒否し、失敗したら staging（と書いた本体）を消す', () => {
  const s = read('functions/src/cms/callables.ts');
  const fin = s.slice(s.indexOf('export const finalizeCmsAsset'), s.indexOf('export const deleteCmsAsset'));
  assert.match(fin, /hasControl\(d\[f\]/); assert.match(fin, /catch \(e\)[\s\S]*file\.delete\(\{ ignoreNotFound: true \}\)[\s\S]*throw e/);
});
test('L6: enforceAppCheck を false にしている理由がコメントにある（全体適用 ENFORCE_APP_CHECK は保留中）', () => {
  const s = read('functions/src/cms/callables.ts');
  assert.match(s.slice(0, s.indexOf('const CMS_DEFAULT_OPTS')), /ENFORCE_APP_CHECK/);
});

// ───────── 5. ST-01 の期待値（エミュレータ suite と同じ流れを代役で固定。ID が変わったらどちらも気づく）─────────
test('5/ST-01: 51 回保存 + publish→unpublish→delete で残る event は 3 件ちょうど（ID は世代つき）。版は 50 で切れる', async () => {
  const db = mk();
  const first = await save(db, { requestId: 's-0', baseEditSeq: 0 });
  let seq = first.editSeq;
  for (let i = 1; i < 51; i++) seq = (await save(db, { pageId: first.pageId, requestId: `s-${i}`, baseEditSeq: seq, doc: doc(`v${i}`) }, at(i))).editSeq;
  assert.equal(db.list(`projects/p1/cmsPages/${first.pageId}/versions/`).length, 50);
  for (const [i, action] of ['publish', 'unpublish', 'delete'].entries()) {
    const cur = db.read(`projects/p1/cmsPages/${first.pageId}`);
    await trans(db, { pageId: first.pageId, action, editSeq: cur.editSeq }, at(60 + i));
  }
  const ev = events(db).sort((a, b) => a.at.localeCompare(b.at));
  assert.deepEqual(ev.map((e) => e.action), ['publish', 'unpublish', 'delete']);
  assert.deepEqual(db.list('projects/p1/cmsEvents/').map((k) => k.split('/').pop()).sort(), [`${first.pageId}-e1-delete`, `${first.pageId}-p1-publish`, `${first.pageId}-p2-unpublish`]);
  assert.deepEqual(db.list('projects/p1/publishJobs/').map((k) => k.split('/').pop()), [`${first.pageId}-p1`, `${first.pageId}-p2`]);
  assert.equal(db.read(`projects/p1/cmsPages/${first.pageId}`), undefined);
  assert.equal(db.list(`projects/p1/cmsPages/${first.pageId}/versions/`).length, 0);
});
test('5: エミュレータ suite が test:functions の対象（tests/functions/*.test.mjs）に居て、本番ビルドを読む', () => {
  const t = read('tests/functions/stg58-cms-emu.test.mjs'); const s = read('tests/functions/stg58-cms-emu-scenarios.mjs');
  assert.match(t, /scenarioSaveManyPublishUnpublishDelete/); assert.match(s, /lib\/cms\/callables\.js/);
  assert.match(read('scripts/test-functions.mjs'), /tests\/functions\/\*\.test\.mjs/);
});
