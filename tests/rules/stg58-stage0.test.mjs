// 段階 5〜8 段 0（U-0R）の Rules（DATA §3.2・§3.3、PR §4 G-1〜G-3、脅威モデル ST-01）。実行: node scripts/test-rules.mjs tests/rules/stg58-stage0.test.mjs
// 新しい書き込み経路はすべて callable（Admin SDK）。クライアントの書き込みは管理者を含め全拒否。読み取りだけ条件つき
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { deleteDoc, getDoc, getDocs, collection } from 'firebase/firestore';
import { createRulesEnv, readRules } from './guard.mjs';
import { T0, createProjectBatch, dbAs, doc, seed, setDoc, sitemapSeed, siteApproveBatch, siteProxyBatch, siteReopenBatch, siteWithdrawBatch, stamp, updateDoc, proxyApproveBatch, scheduleSeed, schedSaveBatch } from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const ALL = ['admin1', 'devA', 'devB', 'client1'];
const SUMMARY = (k) => ({ [k]: { state: 'x' } });

describe('Q01・Q06・Q07・Q08・Q11・Q16・O03: 要約キー build / quality / operation はクライアントから書けない（管理者を含む）', () => {
  for (const k of ['build', 'quality', 'operation']) {
    for (const uid of ALL) {
      test(`${uid}: p1 に ${k} を update → 拒否`, async () => {
        await seed(env);
        await assertFails(updateDoc(doc(dbAs(env, uid), P), { ...SUMMARY(k), ...stamp(uid) }));
      });
    }
    test(`${k} を持つ案件の create → 拒否（作成時に偽の要約を持たせない）`, async () => {
      await seed(env);
      await assertFails(createProjectBatch(dbAs(env, 'devA'), { uid: 'devA', mutate: { project: { [k]: { state: 'x' } } } }));
    });
    test(`${k} を持つ案件でも基本情報の編集は通る（hasOnly に入っている＝既存の操作を壊さない）`, async () => {
      await seed(env);
      await raw((db) => updateDoc(doc(db, P), SUMMARY(k)));
      await assertSucceeds(updateDoc(doc(dbAs(env, 'devA'), P), { siteName: '新しい名前', ...stamp('devA') }));
    });
    test(`${k} が map でない値を raw で入れた案件は基本情報の編集が拒否（is map）`, async () => {
      await seed(env);
      await raw((db) => updateDoc(doc(db, P), { [k]: 'x' }));
      await assertFails(updateDoc(doc(dbAs(env, 'devA'), P), { siteName: '新しい名前', ...stamp('devA') }));
    });
  }
});

const COLLS = ['quality/current', 'cmsPages/pg1', 'cmsPages/pg1/body/b1', 'cmsPages/pg1/versions/v1', 'cmsAssets/a1', 'cmsEvents/e1', 'cmsSlugs/s1', 'publishJobs/pg1-p1', 'diagnoses/d1-1', 'reports/r1'];
describe('F-1: 新しいサブコレクションの書き込みは全員拒否（create・update・delete）', () => {
  for (const c of COLLS) for (const uid of ALL) {
    test(`${uid}: ${c} の create・update・delete → 拒否`, async () => {
      await seed(env);
      await raw((db) => setDoc(doc(db, `${P}/${c}`), { schemaVersion: 1, at: T0, status: 'draft' }));
      const db = dbAs(env, uid);
      await assertFails(setDoc(doc(db, `${P}/${c.replace(/\/[^/]+$/, '/new1')}`), { schemaVersion: 1, at: T0 }));
      await assertFails(updateDoc(doc(db, `${P}/${c}`), { status: 'published' }));
      await assertFails(deleteDoc(doc(db, `${P}/${c}`)));
    });
  }
  for (const top of ['publishTargets/p1', 'aiDiagnosisUsage/202612']) for (const uid of ALL) {
    test(`${uid}: ${top} の書き込み → 拒否`, async () => {
      await seed(env);
      await assertFails(setDoc(doc(dbAs(env, uid), top), { a: 1 }));
    });
  }
});

describe('ST-01: cmsEvents は追記のみ（管理者でも消せない・書き換えられない）。O01: 読み取り', () => {
  test('admin1 は cmsEvents を get できるが delete・update は拒否', async () => {
    await seed(env);
    await raw((db) => setDoc(doc(db, `${P}/cmsEvents/e1`), { schemaVersion: 1, action: 'publish', at: T0 }));
    const db = dbAs(env, 'admin1');
    await assertSucceeds(getDoc(doc(db, `${P}/cmsEvents/e1`)));
    await assertFails(deleteDoc(doc(db, `${P}/cmsEvents/e1`)));
    await assertFails(updateDoc(doc(db, `${P}/cmsEvents/e1`), { action: 'x' }));
  });
  test('読み取り: 担当 devA・お客様 client1 は get 可、担当外 devC・他案件の client2 は拒否', async () => {
    await seed(env);
    await raw((db) => setDoc(doc(db, `${P}/cmsPages/pg1`), { schemaVersion: 1, status: 'draft', at: T0 }));
    await assertSucceeds(getDoc(doc(dbAs(env, 'devA'), `${P}/cmsPages/pg1`)));
    await assertSucceeds(getDoc(doc(dbAs(env, 'client1'), `${P}/cmsPages/pg1`)));
    await assertFails(getDoc(doc(dbAs(env, 'devC'), `${P}/cmsPages/pg1`)));
    await assertFails(getDoc(doc(dbAs(env, 'client2'), `${P}/cmsPages/pg1`)));
  });
  test('cmsSlugs・aiDiagnosisUsage は読み取りも全員拒否。publishJobs・diagnoses はお客様拒否・担当と admin は可', async () => {
    await seed(env);
    await raw(async (db) => { for (const p of ['cmsSlugs/s1', 'publishJobs/j1', 'diagnoses/d1-1']) await setDoc(doc(db, `${P}/${p}`), { a: 1 }); await setDoc(doc(db, 'aiDiagnosisUsage/202612'), { n: 1 }); });
    await assertFails(getDoc(doc(dbAs(env, 'admin1'), `${P}/cmsSlugs/s1`)));
    await assertFails(getDoc(doc(dbAs(env, 'admin1'), 'aiDiagnosisUsage/202612')));
    for (const p of ['publishJobs/j1', 'diagnoses/d1-1']) {
      await assertSucceeds(getDoc(doc(dbAs(env, 'devA'), `${P}/${p}`)));
      await assertSucceeds(getDoc(doc(dbAs(env, 'admin1'), `${P}/${p}`)));
      await assertFails(getDoc(doc(dbAs(env, 'client1'), `${P}/${p}`)));
    }
  });
  test('quality/current: お客様は依頼前（none・未設定）は読めず、requested・completed で読める。list は admin・担当だけ', async () => {
    await seed(env);
    await raw((db) => setDoc(doc(db, `${P}/quality/current`), { schemaVersion: 1, items: {} }));
    await assertFails(getDoc(doc(dbAs(env, 'client1'), `${P}/quality/current`)));
    await assertSucceeds(getDoc(doc(dbAs(env, 'devA'), `${P}/quality/current`)));
    for (const st of ['requested', 'completed']) {
      await raw((db) => updateDoc(doc(db, P), { quality: { status: st } }));
      await assertSucceeds(getDoc(doc(dbAs(env, 'client1'), `${P}/quality/current`)));
      await assertFails(getDoc(doc(dbAs(env, 'client2'), `${P}/quality/current`)));
    }
    await assertFails(getDocs(collection(dbAs(env, 'client1'), `${P}/quality`)));
  });
});

describe('X03: 承認記録の kind build / quality / cms はクライアントから作れない', () => {
  for (const kind of ['build', 'quality', 'cms']) for (const uid of ALL) {
    test(`${uid}: approvals に kind ${kind} を create → 拒否`, async () => {
      await seed(env);
      await assertFails(setDoc(doc(dbAs(env, uid), `${P}/approvals/${kind}-r1-approve`), { schemaVersion: 1, kind, action: 'approve', revision: 1, actorUid: uid, at: stamp(uid).updatedAt }));
    });
  }
});

// ================= ゲート（PR §4）。段 0 の Rules 変更の前後で比べる。落ちたら U-0R を止めて lead へ =================
describe('G-1・G-2: Rules の量（1000 式・参照の上限）', () => {
  // BASELINE: サイトマップ（DD 計測 2026-11-29。DATA §3.3）。順序は SITE_PATHS の並び。スケジュール internal は k=4
  const BASELINE = { site: [6, 12, 5, 11, 7, 13, 6, 13], schedInternal: 4 };
  const PAD = '    function pad10() { return 1 == 1 && 2 == 2 && 3 == 3 && 4 == 4 && 5 == 5 && 6 == 6 && 7 == 7 && 8 == 8 && 9 == 9 && 10 == 10; }\n';
  const pads = (k) => Array.from({ length: k }, () => 'pad10() && ').join('');
  const nopes = (k) => Array.from({ length: k }, (_, i) => `!exists(/databases/$(db)/documents/nope/n${i}) && `).join('');
  function probeRules(fn, inject) {
    let r = readRules().replace(/\r\n/g, '\n');
    r = r.replace('    match /projects/{pid} {', `    match /probe/{id} { allow create: if authed() && ${inject}true; }\n    match /projects/{pid} {`);
    if (!fn) return r.replace('    function authed()', PAD + '    function authed()');
    const anchor = `    function ${fn}(`;
    assert.equal(r.split(anchor).length - 1, 1, fn);
    r = r.replace(anchor, PAD + anchor);
    return r.replace(new RegExp(`(function ${fn}\\([^)]*\\) \\{[\\s\\S]*?return)\\b`), `$1 ${inject}`);
  }
  async function passes(p, inject) {
    const e = await createRulesEnv({ rules: probeRules(p.fn, inject) });
    try { await p.seed(e); return await p.run(e).then(() => true, () => false); } finally { await e.cleanup(); }
  }
  async function maxK(p, make, hi = 20) {
    if (!(await passes(p, make(0)))) return -1;
    let lo = 0;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (await passes(p, make(mid))) lo = mid; else hi = mid - 1; }
    return lo;
  }
  const SITE = [
    ['siteProjOk', (e) => sitemapSeed(e, { state: 'requested' }), (e) => siteApproveBatch(dbAs(e, 'client1'))],
    ['siteApprOk', (e) => sitemapSeed(e, { state: 'requested' }), (e) => siteApproveBatch(dbAs(e, 'client1'))],
    ['siteProjOk', (e) => sitemapSeed(e, { state: 'requested' }), (e) => siteProxyBatch(dbAs(e, 'admin1'))],
    ['siteApprOk', (e) => sitemapSeed(e, { state: 'requested' }), (e) => siteProxyBatch(dbAs(e, 'admin1'))],
    ['siteProjOk', (e) => sitemapSeed(e, { state: 'requested' }), (e) => siteWithdrawBatch(dbAs(e, 'admin1'), { uid: 'admin1' })],
    ['siteApprOk', (e) => sitemapSeed(e, { state: 'requested' }), (e) => siteWithdrawBatch(dbAs(e, 'admin1'), { uid: 'admin1' })],
    ['siteProjOk', (e) => sitemapSeed(e, { state: 'approved' }), (e) => siteReopenBatch(dbAs(e, 'admin1'), { uid: 'admin1' })],
    ['siteApprOk', (e) => sitemapSeed(e, { state: 'approved' }), (e) => siteReopenBatch(dbAs(e, 'admin1'), { uid: 'admin1' })],
  ].map(([fn, seedFn, run]) => ({ fn, seed: seedFn, run }));
  test('G-1: TEST-09 の k（pad10 の個数）が基準より 1 つも減らない（サイトマップ 8 経路・スケジュール internal）', { timeout: 900_000 }, async () => {
    const got = [];
    for (const p of SITE) got.push(await maxK(p, pads));
    const sched = await maxK({ fn: 'schedIntUpdateOk', seed: (e) => scheduleSeed(e, { state: 'approved' }), run: (e) => schedSaveBatch(dbAs(e, 'admin1'), { uid: 'admin1' }) }, pads);
    console.log(`[measure] G-1 site k=${got.join('/')} schedInternal k=${sched}（基準 ${BASELINE.site.join('/')}・${BASELINE.schedInternal}）`);
    got.forEach((k, i) => assert.ok(k >= BASELINE.site[i], `G-1: サイトマップ経路 ${i} の k が ${BASELINE.site[i]} → ${k} に減った。U-0R を止めて lead へ`));
    assert.ok(sched >= BASELINE.schedInternal, `G-1: internal の同時保存の k が ${BASELINE.schedInternal} → ${sched} に減った。U-0R を止めて lead へ`);
  });
  test('G-2: 要件定義書の代理承認の get/getAfter は 20 のうち余り ≧ 4（TODO.md:30 の推定 約 9/20）', { timeout: 900_000 }, async () => {
    const { seedAi } = await import('./aiFixtures.mjs');
    const { FULL_ANSWERS } = await import('./fixtures.mjs');
    const { MAX_GENERATED_V3, proposalV3 } = await import('./aiFixturesV3.mjs');
    const p = { fn: 'proxyApproveOk', seed: (e) => seedAi(e, { reqState: 'analyzed', proposal: proposalV3(MAX_GENERATED_V3), answers: FULL_ANSWERS }),
      run: (e) => proxyApproveBatch(dbAs(e, 'admin1'), { answers: FULL_ANSWERS, proposal: proposalV3(MAX_GENERATED_V3) }) };
    const ref = await maxK(p, nopes);
    console.log(`[measure] G-2 代理承認の exists の余り ${ref}/20`);
    assert.ok(ref >= 4, `G-2: 参照の余りが ${ref}（≧ 4 が合格線）。計測値を TODO.md から消して記録へ・lead へ`);
  });
});
