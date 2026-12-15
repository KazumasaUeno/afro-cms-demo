// ライブ営業プレゼンの Rules（PRESENT_LIVE_PLAN §4・§7 Authz・§8 U5・SEC-M5）。
// 読めるのは run を作った管理者だけ（全階層）。他の管理者・開発者・お客様・無効な管理者・未ログインは親も子も読めない。書き込みは誰も不可（Functions だけ）。presentUsage は管理者なら読める
import { after, before, beforeEach, describe, test } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { createRulesEnv } from './guard.mjs';
import { T0, dbAs, doc, seed, setDoc, updateDoc } from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const RUN = 'presentRuns/run1';
// 0.66.0: 写真（photo-{n}）とスマホ案（m{i} / m{i}-{n}）も同じ規則で守られること（SEC MEDIUM-1）
const CHILDREN = ['presentParts/before', 'presentVariants/0', 'presentBlobs/0-0', 'presentReservations/k1', 'presentParts/photo-0', 'presentVariants/m0', 'presentBlobs/m0-0'];
const base = { by: 'admin1', expireAt: T0 };

beforeEach(async () => {
  await seed(env);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, RUN), { ...base, requestId: 'r1', createdAt: T0, state: 'ready', stage: 'done', gen: 1, spentJpy: 10, reservedJpy: 0 });
    await setDoc(doc(db, `${RUN}/presentParts/before`), { ...base, html: '<p>x</p>' });
    await setDoc(doc(db, `${RUN}/presentVariants/0`), { ...base, status: 'ready', attempt: 0 });
    await setDoc(doc(db, `${RUN}/presentBlobs/0-0`), { ...base, n: 0 });
    await setDoc(doc(db, `${RUN}/presentParts/photo-0`), { ...base, data: 'data:image/webp;base64,AA==' });
    await setDoc(doc(db, `${RUN}/presentVariants/m0`), { ...base, status: 'ready', attempt: 0 });
    await setDoc(doc(db, `${RUN}/presentBlobs/m0-0`), { ...base, n: 0 });
    await setDoc(doc(db, `${RUN}/presentReservations/k1`), { ...base, monthKey: '2026-12', worstJpy: 37, stitchUnits: 0, state: 'settled' });
    await setDoc(doc(db, 'presentRuns/run2'), { by: 'admin2', expireAt: T0, requestId: 'r2', createdAt: T0, state: 'ready' });
    await setDoc(doc(db, 'presentUsage/2026-12'), { spentJpy: 10, reservedJpy: 0, stitchUnits: 0, runs: 1 });
  });
});

describe('作った管理者（admin1）', () => {
  test('run と子（photo-{n}・m{i} を含む）を get できる', async () => {
    const db = dbAs(env, 'admin1');
    await assertSucceeds(getDoc(doc(db, RUN)));
    for (const c of CHILDREN) await assertSucceeds(getDoc(doc(db, `${RUN}/${c}`)));
  });
  test('自分の run の子を list できる（親の by で判定）', async () => {
    const db = dbAs(env, 'admin1');
    for (const c of ['presentParts', 'presentVariants', 'presentBlobs', 'presentReservations']) await assertSucceeds(getDocs(collection(db, `${RUN}/${c}`)));
  });
  test('最近の run（by == 自分 orderBy createdAt desc limit 5）を list できる・by で絞らない list は拒否', async () => {
    const db = dbAs(env, 'admin1');
    await assertSucceeds(getDocs(query(collection(db, 'presentRuns'), where('by', '==', 'admin1'), orderBy('createdAt', 'desc'), limit(5))));
    await assertFails(getDocs(collection(db, 'presentRuns')));
  });
});

describe('他の管理者（admin2）', () => {
  test('admin1 の run と子（photo-{n}・m{i} を含む）の get は拒否', async () => {
    const db = dbAs(env, 'admin2');
    await assertFails(getDoc(doc(db, RUN)));
    for (const c of CHILDREN) await assertFails(getDoc(doc(db, `${RUN}/${c}`)));
  });
  test('admin1 の run の子の list は拒否・admin1 の by で絞った run の list も拒否', async () => {
    const db = dbAs(env, 'admin2');
    for (const c of ['presentParts', 'presentVariants', 'presentBlobs', 'presentReservations']) await assertFails(getDocs(collection(db, `${RUN}/${c}`)));
    await assertFails(getDocs(query(collection(db, 'presentRuns'), where('by', '==', 'admin1'))));
  });
  test('自分の run（run2）は get できる', async () => {
    await assertSucceeds(getDoc(doc(dbAs(env, 'admin2'), 'presentRuns/run2')));
  });
});

for (const uid of ['devA', 'devB', 'client1', 'adminOff']) {
  test(`${uid}: run・子・presentUsage のどれも読めない`, async () => {
    const db = dbAs(env, uid);
    await assertFails(getDoc(doc(db, RUN)));
    for (const c of CHILDREN) await assertFails(getDoc(doc(db, `${RUN}/${c}`)));
    await assertFails(getDocs(collection(db, `${RUN}/presentVariants`)));
    await assertFails(getDoc(doc(db, 'presentUsage/2026-12')));
  });
}

test('admin1 の uid でも email が accounts と違うトークン（なりすまし）は読めない', async () => {
  await assertFails(getDoc(doc(dbAs(env, 'admin1', { email: 'other@afro.example' }), RUN)));
});

test('未ログイン: run・子・presentUsage を読めない', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, RUN)));
  for (const c of CHILDREN) await assertFails(getDoc(doc(db, `${RUN}/${c}`)));
  await assertFails(getDoc(doc(db, 'presentUsage/2026-12')));
});

describe('書き込みは誰も不可（Functions の Admin SDK だけ）', () => {
  for (const uid of ['admin1', 'admin2', 'devA', 'client1']) {
    test(`${uid}: run・子・presentUsage の作成・更新・削除は拒否`, async () => {
      const db = dbAs(env, uid);
      await assertFails(setDoc(doc(db, 'presentRuns/new1'), { by: uid, expireAt: T0, state: 'fetched' }));
      await assertFails(updateDoc(doc(db, RUN), { state: 'failed' }));
      await assertFails(deleteDoc(doc(db, RUN)));
      for (const c of CHILDREN) {
        await assertFails(setDoc(doc(db, `${RUN}/${c}`), { by: 'admin1', expireAt: T0 }));
        await assertFails(updateDoc(doc(db, `${RUN}/${c}`), { by: 'admin1' }));
        await assertFails(deleteDoc(doc(db, `${RUN}/${c}`)));
      }
      await assertFails(setDoc(doc(db, 'presentUsage/2026-12'), { spentJpy: 0 }));
      await assertFails(updateDoc(doc(db, 'presentUsage/2026-12'), { reservedJpy: 0 }));
      await assertFails(deleteDoc(doc(db, 'presentUsage/2026-12')));
    });
  }
});

describe('presentUsage（数値だけ）', () => {
  test('有効な管理者なら誰でも get・list できる', async () => {
    for (const uid of ['admin1', 'admin2']) {
      const db = dbAs(env, uid);
      await assertSucceeds(getDoc(doc(db, 'presentUsage/2026-12')));
      await assertSucceeds(getDocs(collection(db, 'presentUsage')));
    }
  });
});
