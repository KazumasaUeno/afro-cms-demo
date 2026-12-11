// ピンメモの Rules（docs/design/PLAN_DESIGN_PINS.md §4.3・§6・G-R1。THREAT MUST-D1〜D3・C-2）。
// U1 が R-01〜R-06 の最小版を書く（UT が拡張する）。R-03 が G-R1: お客様の list（revision 条件つき）が Rules で証明できるか。
//  R-01 お客様の `revision ==` の list は通る／R-02 `revision <=` の list は通る
//  R-03 条件なしの list・未来の revision の list は拒否（G-R1 の本体）／R-04 担当の開発者は所属を問わず読める・担当外は拒否
//  R-05 他案件・無効のお客様・draft は拒否／R-06 全員の書き込み拒否、designPinEvents・designPinRate は admin も拒否
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { createRulesEnv } from './guard.mjs';
import { collection, deleteDoc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { T0, dbAs, designSeed, designSummary, doc, setDoc, updateDoc } from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const PINS = `${P}/designPins`;
const REVS = `${P}/designPinRevs`;
const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const pinDoc = (revision, no) => ({
  schemaVersion: 1, revision, variant: 'minimal', pageKey: 'top', screen: 0, pageLabel: '', device: 'pc', x: 10, y: 10, pinNo: no, text: 'ここを直してください',
  resolved: false, side: 'afro', createdAt: T0, updatedAt: T0, editSeq: 1, textSide: 'afro', textAt: T0,
});
const revDoc = (revision) => ({ schemaVersion: 1, revision, nextPinNo: 3, activeCount: 2, byKey: { 'minimal|pc|0': 2 }, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 2, updatedAt: T0 });
/** 案件 p1 に design の要約（rev 2・状態 state）とピン（r1 に 2 件・r2 に 1 件・r3 に 1 件＝未来）を置く */
async function seedPins(state = 'requested') {
  await designSeed(env, { state, rev: 2 });
  await raw(async (db) => {
    await setDoc(doc(db, `${PINS}/a1`), pinDoc(1, 1));
    await setDoc(doc(db, `${PINS}/a2`), pinDoc(1, 2));
    await setDoc(doc(db, `${PINS}/b1`), pinDoc(2, 1));
    await setDoc(doc(db, `${PINS}/f1`), pinDoc(3, 1)); // 要約の revision（2）より未来
    await setDoc(doc(db, `${REVS}/r1`), revDoc(1));
    await setDoc(doc(db, `${REVS}/r2`), revDoc(2));
    await setDoc(doc(db, `${REVS}/r3`), revDoc(3));
  });
}
const listBy = (uid, cond) => getDocs(cond ? query(collection(dbAs(env, uid), PINS), ...cond) : collection(dbAs(env, uid), PINS));
const STAFF = ['admin1', 'devA', 'devB']; // admin・担当の社内・担当の協力会社（UD-9: 所属を問わない）

describe('ピンの Rules（G-R1）', () => {
  test('R-01 client list with revision == current is allowed (requested/approved)', async () => {
    for (const state of ['requested', 'approved']) {
      await seedPins(state);
      const snap = await assertSucceeds(listBy('client1', [where('revision', '==', 2)]));
      assert.equal(snap.size, 1);
      const old = await assertSucceeds(listBy('client1', [where('revision', '==', 1)]));
      assert.equal(old.size, 2);
      const revs = await assertSucceeds(getDocs(query(collection(dbAs(env, 'client1'), REVS), where('revision', '==', 2))));
      assert.equal(revs.size, 1);
    }
  });

  test('R-02 client list with revision <= current is allowed', async () => {
    await seedPins('requested');
    const snap = await assertSucceeds(listBy('client1', [where('revision', '<=', 2)]));
    assert.equal(snap.size, 3);
    await assertSucceeds(getDocs(query(collection(dbAs(env, 'client1'), REVS), where('revision', '<=', 2))));
  });

  test('R-03 (G-R1) client list without revision condition or with a future revision is denied', async () => {
    await seedPins('requested');
    await assertFails(listBy('client1', null));                                // 条件なし
    await assertFails(listBy('client1', [where('revision', '==', 3)]));        // 未来の版
    await assertFails(listBy('client1', [where('revision', '<=', 3)]));        // 未来を含む
    await assertFails(listBy('client1', [where('revision', '>=', 1)]));        // 上限なし
    await assertFails(listBy('client1', [where('side', '==', 'afro')]));       // revision と無関係
    await assertFails(getDocs(collection(dbAs(env, 'client1'), REVS)));
    // get: 今の版以前は読める・未来は読めない
    await assertSucceeds(getDoc(doc(dbAs(env, 'client1'), `${PINS}/b1`)));
    await assertSucceeds(getDoc(doc(dbAs(env, 'client1'), `${PINS}/a1`)));
    await assertFails(getDoc(doc(dbAs(env, 'client1'), `${PINS}/f1`)));
    await assertFails(getDoc(doc(dbAs(env, 'client1'), `${REVS}/r3`)));
  });

  test('R-04 admin and assigned developers (any affiliation) read freely, unassigned and disabled are denied', async () => {
    await seedPins('requested');
    for (const uid of STAFF) {
      assert.equal((await assertSucceeds(listBy(uid, null))).size, 4);
      await assertSucceeds(getDocs(collection(dbAs(env, uid), REVS)));
      await assertSucceeds(getDoc(doc(dbAs(env, uid), `${PINS}/f1`)));
    }
    for (const uid of ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff']) {
      await assertFails(listBy(uid, null));
      await assertFails(getDoc(doc(dbAs(env, uid), `${PINS}/a1`)));
      await assertFails(getDocs(collection(dbAs(env, uid), REVS)));
    }
  });

  test('R-05 other-project/disabled client and draft status are denied for the client', async () => {
    await seedPins('requested');
    for (const uid of ['client2', 'clientOff']) {
      await assertFails(listBy(uid, [where('revision', '==', 2)]));
      await assertFails(getDoc(doc(dbAs(env, uid), `${PINS}/b1`)));
    }
    // draft（取り下げ・やり直し中）はお客様に出さない。要約が無い案件は式のエラー＝拒否
    await raw((db) => updateDoc(doc(db, P), { design: { ...designSummary({ state: 'draft', rev: 2 }) } }));
    await assertFails(listBy('client1', [where('revision', '==', 2)]));
    await assertFails(getDoc(doc(dbAs(env, 'client1'), `${PINS}/b1`)));
    await assertSucceeds(listBy('devA', null));
    await designSeed(env, { state: 'none' });
    await raw((db) => setDoc(doc(db, `${PINS}/a1`), pinDoc(1, 1)));
    await assertFails(listBy('client1', [where('revision', '==', 1)]));
  });

  test('R-06 every client write is denied; designPinEvents and designPinRate are denied even to admin', async () => {
    await seedPins('requested');
    const ALL = ['admin1', 'devA', 'devB', 'client1', 'devC', 'client2'];
    for (const uid of ALL) {
      const db = dbAs(env, uid);
      await assertFails(setDoc(doc(db, `${PINS}/n1`), pinDoc(2, 9)));
      await assertFails(updateDoc(doc(db, `${PINS}/b1`), { text: '書き換え' }));
      await assertFails(deleteDoc(doc(db, `${PINS}/b1`)));
      await assertFails(setDoc(doc(db, `${REVS}/r2`), revDoc(2)));
      await assertFails(updateDoc(doc(db, `${REVS}/r2`), { activeCount: 0 }));
      await assertFails(deleteDoc(doc(db, `${REVS}/r2`)));
    }
    await raw(async (db) => {
      await setDoc(doc(db, `${P}/designPinEvents/e1`), { schemaVersion: 1, kind: 'created', at: T0 });
      await setDoc(doc(db, `${P}/designPinRate/current`), { schemaVersion: 1, dayCount: 1 });
    });
    for (const uid of ['admin1', 'devA', 'client1']) {
      const db = dbAs(env, uid);
      await assertFails(getDoc(doc(db, `${P}/designPinEvents/e1`)));
      await assertFails(getDocs(collection(db, `${P}/designPinEvents`)));
      await assertFails(getDoc(doc(db, `${P}/designPinRate/current`)));
      await assertFails(setDoc(doc(db, `${P}/designPinEvents/e2`), { kind: 'created' }));
      await assertFails(setDoc(doc(db, `${P}/designPinRate/current`), { dayCount: 0 }));
    }
    // 既存のデザインの文書は影響を受けない（回帰の入口。全体は design.test.mjs）
    await assertSucceeds(getDoc(doc(dbAs(env, 'client1'), `${P}/designVersions/r2`)));
  });
});
