// デザインスタジオ AI の Rules（docs/design/DATA_STUDIO_AI_DESIGN.md §10・THREAT_STUDIO_AI_DESIGN.md T-04 / TEST-04）
// - 書き込み（create・update・delete）はクライアント全員拒否（admin を含む。書くのは Admin SDK だけ）
// - 読み取り: studioAi*（印・案の型・lock・ページ・案の HTML・run）は admin と担当（協力会社を含む）。お客様・担当外・無効・未ログインは不可
// - admin だけ: studioAiParts（今のサイトの本文）・studioAiReservations（費用の予約）・studioUsage（使用額）
// - design/{sid} の中に新しい文書を入れない（C-04c）
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, collectionGroup, deleteDoc, getDoc, getDocs, query, setDoc as setDocFs, where } from 'firebase/firestore';
import { createRulesEnv } from './guard.mjs';
import { dbAs, doc, seed, updateDoc } from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const unauth = () => env.unauthenticatedContext().firestore();

/** 読み取りの対象（path は文書、col はその親コレクション）。standard=admin・担当が読める／adminOnly=admin だけ */
const STANDARD = [
  { name: 'studioAi/targets', path: `${P}/studioAi/targets`, col: `${P}/studioAi` },
  { name: 'studioAi/style', path: `${P}/studioAi/style`, col: `${P}/studioAi` },
  { name: 'studioAi/lock', path: `${P}/studioAi/lock`, col: `${P}/studioAi` },
  { name: 'studioAiTargetLog', path: `${P}/studioAiTargetLog/l1`, col: `${P}/studioAiTargetLog` },
  { name: 'studioAiPages', path: `${P}/studioAiPages/a-home`, col: `${P}/studioAiPages` },
  { name: 'studioAiVariants', path: `${P}/studioAiPages/a-home/studioAiVariants/minimal-a`, col: `${P}/studioAiPages/a-home/studioAiVariants` },
  { name: 'studioAiRuns', path: `${P}/studioAiRuns/r1`, col: `${P}/studioAiRuns` },
];
const ADMIN_ONLY = [
  { name: 'studioAiParts(brief)', path: `${P}/studioAiPages/a-home/studioAiParts/brief`, col: `${P}/studioAiPages/a-home/studioAiParts` },
  { name: 'studioAiReservations', path: `${P}/studioAiRuns/r1/studioAiReservations/studio_r1_brief_x_1_1_1`, col: `${P}/studioAiRuns/r1/studioAiReservations` },
  { name: 'studioUsage', path: 'studioUsage/202612', col: 'studioUsage' },
  { name: 'studioUsage/byProject', path: 'studioUsage/202612/byProject/p1', col: 'studioUsage/202612/byProject' },
];
const ALL = [...STANDARD, ...ADMIN_ONLY];

async function seedStudio() {
  await seed(env);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const t of ALL) await setDocFs(doc(db, t.path), { schemaVersion: 1, probe: t.name });
    // 他案件（p2。devC だけが担当）。p1 の担当は p2 を読めないこと
    await setDocFs(doc(db, 'projects/p2/studioAiPages/a-home'), { schemaVersion: 1 });
    await setDocFs(doc(db, 'projects/p2/studioAiRuns/r9'), { schemaVersion: 1 });
  });
}

const get = (uid, path) => getDoc(doc(uid === 'unauth' ? unauth() : dbAs(env, uid), path));
const list = (uid, col) => getDocs(collection(uid === 'unauth' ? unauth() : dbAs(env, uid), col));

describe('T-04 読み取り: admin・担当（社内・協力会社）は studioAi*', () => {
  test('admin・社内の担当・協力会社の担当は get / list できる（標準の 7 種）', async () => {
    await seedStudio();
    for (const uid of ['admin1', 'devA', 'devB']) {
      for (const t of STANDARD) {
        await assertSucceeds(get(uid, t.path));
        await assertSucceeds(list(uid, t.col));
      }
    }
  });
  test('admin1 は 2 人目の admin（admin2）でも同じ（案件の担当でなくても admin）', async () => {
    await seedStudio();
    for (const t of STANDARD) { await assertSucceeds(get('admin2', t.path)); await assertSucceeds(list('admin2', t.col)); }
  });
});

describe('T-04 読み取り: 本文・予約・使用額は admin だけ（担当の開発者も不可）', () => {
  test('admin は読める', async () => {
    await seedStudio();
    for (const t of ADMIN_ONLY) { await assertSucceeds(get('admin1', t.path)); await assertSucceeds(list('admin1', t.col)); }
  });
  test('社内の担当・協力会社の担当は get も list も拒否', async () => {
    await seedStudio();
    for (const uid of ['devA', 'devB']) {
      for (const t of ADMIN_ONLY) { await assertFails(get(uid, t.path)); await assertFails(list(uid, t.col)); }
    }
  });
});

describe('T-04 読み取り: お客様・担当外・無効・未ログインは全部拒否', () => {
  test('お客様（自分の案件のお客様・他社のお客様・無効なお客様）は 11 種すべて get / list 拒否＝お客様の分岐が無い（AC-04）', async () => {
    await seedStudio();
    for (const uid of ['client1', 'client2', 'clientOff']) {
      for (const t of ALL) { await assertFails(get(uid, t.path)); await assertFails(list(uid, t.col)); }
    }
  });
  test('担当外の開発者（devC は p1 の担当でない・所属なし・協力会社 P2）は p1 を拒否', async () => {
    await seedStudio();
    for (const uid of ['devC', 'devNoAff', 'devP2']) {
      for (const t of ALL) { await assertFails(get(uid, t.path)); await assertFails(list(uid, t.col)); }
    }
  });
  test('無効なアカウント（担当の devOff・admin の adminOff）は拒否', async () => {
    await seedStudio();
    for (const uid of ['devOff', 'adminOff']) {
      for (const t of ALL) { await assertFails(get(uid, t.path)); await assertFails(list(uid, t.col)); }
    }
  });
  test('未ログインは拒否', async () => {
    await seedStudio();
    for (const t of ALL) { await assertFails(get('unauth', t.path)); await assertFails(list('unauth', t.col)); }
  });
  test('p1 の担当は他案件（p2）の studioAi を読めない', async () => {
    await seedStudio();
    await assertFails(get('devA', 'projects/p2/studioAiPages/a-home'));
    await assertFails(list('devA', 'projects/p2/studioAiRuns'));
    await assertSucceeds(get('devC', 'projects/p2/studioAiPages/a-home'));
  });
  test('collection group の横断 list は誰でも拒否（admin も。定期の片付けは Admin SDK）', async () => {
    await seedStudio();
    for (const uid of ['admin1', 'devA', 'client1']) {
      await assertFails(getDocs(query(collectionGroup(dbAs(env, uid), 'studioAiRuns'), where('state', 'in', ['queued', 'brief']))));
      await assertFails(getDocs(collectionGroup(dbAs(env, uid), 'studioAiVariants')));
    }
  });
});

describe('T-04 書き込み: 誰も書けない（admin・担当・お客様のすべて。create・update・delete）', () => {
  test('11 種 × 全ロール × create / 上書き / update / delete が拒否。既存文書は変わらない', async () => {
    await seedStudio();
    const roles = ['admin1', 'admin2', 'devA', 'devB', 'devC', 'client1', 'client2', 'unauth'];
    for (const uid of roles) {
      const db = uid === 'unauth' ? unauth() : dbAs(env, uid);
      for (const t of ALL) {
        await assertFails(setDocFs(doc(db, t.path), { schemaVersion: 1, forged: true }));                 // 既存への上書き
        await assertFails(updateDoc(doc(db, t.path), { forged: true }));
        await assertFails(deleteDoc(doc(db, t.path)));
        await assertFails(setDocFs(doc(db, `${t.col}/new-${uid}`), { schemaVersion: 1 }));                // 新規の create
      }
    }
    // 変わっていない（admin で読み直す）
    for (const t of ALL) {
      const s = await get('admin1', t.path);
      assert.equal(s.exists(), true, t.name);
      assert.equal(s.data().forged, undefined, t.name);
    }
  });
  test('案の HTML の 2 スロット（a / b）・run の予約を新しく作る書き込みも拒否（Admin SDK だけ）', async () => {
    await seedStudio();
    for (const uid of ['admin1', 'devA']) {
      const db = dbAs(env, uid);
      await assertFails(setDocFs(doc(db, `${P}/studioAiPages/a-home/studioAiVariants/creative-b`), { html: '<script>1</script>' }));
      await assertFails(setDocFs(doc(db, `${P}/studioAiRuns/r2/studioAiReservations/studio_r2_variant_minimal_1_1_1`), { state: 'open' }));
      await assertFails(setDocFs(doc(db, 'studioUsage/202701'), { spentJpy: 0 }));
    }
  });
});

describe('C-04c design/{sid} の中に新しい文書を入れない', () => {
  test('Rules: design/{sid} と designVersions の match の中に studioAi が無い', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const m = rules.match(/match \/design\/\{sid\} \{[\s\S]*?\n      \}\n/);
    assert.ok(m, 'design の match が見つかる');
    assert.ok(!/studio/i.test(m[0]), 'design の match に studio の記述が無い');
  });
  test('design/studioAi・design/targets を admin が読もうとしても拒否（design の許す sid は 3 つだけ）', async () => {
    await seed(env);
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDocFs(doc(ctx.firestore(), `${P}/design/studioAi`), { x: 1 });
      await setDocFs(doc(ctx.firestore(), `${P}/design/targets`), { x: 1 });
    });
    await assertFails(get('admin1', `${P}/design/studioAi`));
    await assertFails(get('devA', `${P}/design/targets`));
  });
  test('studioAi のコレクション名の一覧は Rules の match と一致（新しいコレクションの追加漏れ＝既定拒否に気づく）', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const names = [...rules.matchAll(/match \/(studio[A-Za-z]*)\//g)].map((m) => m[1]).sort();
    // studioAiImages は studioAiPages の下位コレクション（purge・ページ削除の再帰削除で消える）。STUDIO_AI_COLLECTIONS_EXPECTED は意図して増やさない
    assert.deepEqual([...new Set(names)], ['studioAi', 'studioAiImages', 'studioAiParts', 'studioAiPages', 'studioAiReservations', 'studioAiRuns', 'studioAiTargetLog', 'studioAiVariants', 'studioUsage'].sort());
  });
});
