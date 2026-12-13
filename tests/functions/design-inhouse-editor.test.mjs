// assertInHouseDesignEditor（IMPL_PLAN_STUDIO_AI_ONLY U0 ④・P-8）。npm run test:functions からだけ動く。
// 社内（admin・affiliation internal の担当開発者）→可。協力会社・所属なし（fail-closed）・担当外・無効・お客様・archived→拒否。
// 既存の assertDesignEditor は変えない（同じ入力で協力会社の担当も通ることを固定＝build・quality・save・designRequest の挙動が変わらない）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { db, freq, reset, seed } from './design-fixture.mjs';

const { assertDesignEditor, assertInHouseDesignEditor } = freq('./lib/design/common.js');
const { resolveCaller } = freq('./lib/ai/authz.js');

const auth = (uid, o = {}) => ({ uid, token: { email: o.email ?? `${uid}@x.example`, email_verified: o.verified ?? true } });
async function run(fn, uid, o = {}) {
  const a = auth(uid, o);
  const caller = await resolveCaller(db, a);
  const [p, acc] = await Promise.all([db.doc('projects/p1').get(), db.doc(`accounts/${uid}`).get()]);
  return fn(caller, a.token.email, p, acc);
}
const code = async (fn, uid, o) => { try { await run(fn, uid, o); return 'ok'; } catch (e) { return e.code === 'failed-precondition' ? `${e.code}:${e.details?.reason}` : e.code; } };

beforeEach(async () => {
  await reset(); await seed();
  const acct = (uid, role, extra = {}) => db.doc(`accounts/${uid}`).set({ schemaVersion: 1, status: 'active', email: `${uid}@x.example`, role, name: uid, ...extra });
  await Promise.all([
    acct('inH', 'developer', { affiliation: 'internal' }),
    acct('partnerDev', 'developer', { affiliation: 'partner', partnerCompany: 'X社' }),
    acct('noAff', 'developer'),
    acct('inOut', 'developer', { affiliation: 'internal' }),
    acct('adm2', 'admin', { affiliation: 'partner' }),
  ]);
  await db.doc('projects/p1').update({ memberUids: ['inH', 'partnerDev', 'noAff', 'devA', 'off'] });
});

test('許可: admin（担当外・所属の値に関わらず）・担当の社内開発者', async () => {
  for (const uid of ['adm', 'adm2', 'inH']) assert.equal(await code(assertInHouseDesignEditor, uid), 'ok', uid);
});
test('拒否: 協力会社の担当 → permission-denied（旧 assertDesignEditor は通す＝共有の認可は変えていない）', async () => {
  assert.equal(await code(assertInHouseDesignEditor, 'partnerDev'), 'permission-denied');
  assert.equal(await code(assertDesignEditor, 'partnerDev'), 'ok');
});
test('拒否: 所属が無い開発者（fail-closed）・担当外の社内開発者・無効・お客様・他案件のお客様・協力会社アカウント・未ログイン相当', async () => {
  assert.equal(await code(assertInHouseDesignEditor, 'noAff'), 'permission-denied');
  assert.equal(await code(assertInHouseDesignEditor, 'inOut'), 'permission-denied');
  assert.equal(await code(assertInHouseDesignEditor, 'off'), 'permission-denied');
  assert.equal(await code(assertInHouseDesignEditor, 'cli'), 'permission-denied');
  assert.equal(await code(assertInHouseDesignEditor, 'cli2'), 'permission-denied');
  assert.equal(await code(assertInHouseDesignEditor, 'ptn'), 'permission-denied');
  assert.equal(await code(assertInHouseDesignEditor, 'adm', { email: 'other@x.example' }), 'permission-denied');
  assert.equal(await code(assertInHouseDesignEditor, 'inH', { verified: false }), 'permission-denied');
});
test('拒否の文言は担当外・所属違いで同じ（理由を漏らさない）／archived は archived／案件が無いと permission-denied', async () => {
  const msg = async (uid) => { try { await run(assertInHouseDesignEditor, uid); } catch (e) { return `${e.code}|${e.message}|${JSON.stringify(e.details ?? null)}`; } };
  assert.equal(await msg('partnerDev'), await msg('inOut'));
  await db.doc('projects/p1').update({ archived: true });
  assert.equal(await code(assertInHouseDesignEditor, 'inH'), 'failed-precondition:archived');
  assert.equal(await code(assertInHouseDesignEditor, 'partnerDev'), 'failed-precondition:archived');
  await db.doc('projects/p1').delete();
  assert.equal(await code(assertInHouseDesignEditor, 'adm'), 'permission-denied');
});
