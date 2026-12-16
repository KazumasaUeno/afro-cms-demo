// 段階 5〜8 段 0（U-0R）の storage.rules（DATA §3.2・ST-07・R-5・PR §4 G-3）。実行: node scripts/test-storage.mjs（Firestore と Storage のエミュレータ）
// G-3: Firestore 参照は 2 ちょうど（accounts・projects）。役割 × 文書ありなしの表で確かめる
import { after, before, describe, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { ref, uploadBytes, deleteObject, getBytes } from 'firebase/storage';
import { EMULATOR_PROJECT_ID } from '../../scripts/firebase-projects.mjs';

const hostOf = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} がありません。node scripts/test-storage.mjs（emulators:exec）から実行してください`);
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(v);
  if (!m) throw new Error(`${name}=${v} はローカルのエミュレータではありません`);
  return { host: m[1], port: Number(m[2]) };
};
let env;
before(async () => {
  if (!String(process.env.GCLOUD_PROJECT).startsWith('demo-')) throw new Error('demo- 以外では動かしません');
  env = await initializeTestEnvironment({
    projectId: EMULATOR_PROJECT_ID,
    firestore: { ...hostOf('FIRESTORE_EMULATOR_HOST'), rules: readFileSync('firestore.rules', 'utf8') },
    storage: { ...hostOf('FIREBASE_STORAGE_EMULATOR_HOST'), rules: readFileSync('storage.rules', 'utf8') },
  });
});
after(async () => { await env?.clearFirestore(); await env?.clearStorage(); await env?.cleanup(); });

const acct = (role, over = {}) => ({ role, name: 'n', email: `${role}@x.example`, status: 'active', ...over });
async function world(accounts) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const { doc, setDoc } = await import('firebase/firestore');
    await setDoc(doc(db, 'projects/p1'), { memberUids: ['dev1'] });
    for (const [uid, a] of Object.entries(accounts)) await setDoc(doc(db, `accounts/${uid}`), a);
  });
}
const png = new Uint8Array([137, 80, 78, 71]);
// accounts の email は acct(role) の `${role}@x.example`。uid の接頭辞（dev1→dev）と role（developer）が違うので対応表を通す（これを通さないと開発者の token.email が一致せず拒否される＝テスト側の種の誤り）
const ROLE_OF_PREFIX = { dev: 'developer' };
const emailOf = (uid) => { const p = uid.replace(/\d+$/, ''); return `${ROLE_OF_PREFIX[p] ?? p}@x.example`; };
const ctxOf = (uid, token = {}) => env.authenticatedContext(uid, { email: emailOf(uid), email_verified: true, ...token });
const up = (c, path, data = png, contentType = 'image/png') => uploadBytes(ref(c.storage(), path), data, { contentType });

describe('ST-07・G-3: cms-uploads/{pid}/{uid}/{uploadId} への upload（役割 × 文書ありなし）', () => {
  const ACCTS = { admin1: acct('admin'), dev1: acct('developer'), dev2: acct('developer'), client1: acct('client', { projectId: 'p1' }), client2: acct('client', { projectId: 'p2' }), adminOff: acct('admin', { status: 'disabled' }) };
  test('admin・担当・その案件のお客様は自分の uid の下に作成できる', async () => {
    await world(ACCTS);
    for (const uid of ['admin1', 'dev1', 'client1']) await assertSucceeds(up(ctxOf(uid), `cms-uploads/p1/${uid}/u-${uid}`));
  });
  test('担当外の開発者・他案件のお客様・無効アカウント・accounts の無い uid・メール不一致・未検証メールは拒否', async () => {
    await world({ ...ACCTS, ghostMail: acct('admin', { email: 'other@x.example' }) });
    await assertFails(up(ctxOf('dev2'), 'cms-uploads/p1/dev2/u1'));
    await assertFails(up(ctxOf('client2'), 'cms-uploads/p1/client2/u1'));
    await assertFails(up(ctxOf('adminOff', { email: 'admin@x.example' }), 'cms-uploads/p1/adminOff/u1'));
    await assertFails(up(ctxOf('nobody'), 'cms-uploads/p1/nobody/u1'));
    await assertFails(up(ctxOf('ghostMail', { email: 'admin@x.example' }), 'cms-uploads/p1/ghostMail/u1'));
    await assertFails(up(ctxOf('admin1', { email_verified: false }), 'cms-uploads/p1/admin1/u1'));
    await assertFails(env.unauthenticatedContext() && up(env.unauthenticatedContext(), 'cms-uploads/p1/admin1/u1'));
  });
  test('他人の uid の下・20MB 超・image 以外の contentType・上書き・削除は拒否', async () => {
    await world(ACCTS);
    await assertFails(up(ctxOf('admin1'), 'cms-uploads/p1/dev1/u1'));
    await assertFails(up(ctxOf('admin1'), 'cms-uploads/p1/admin1/big', new Uint8Array(20 * 1024 * 1024 + 1)));
    await assertFails(up(ctxOf('admin1'), 'cms-uploads/p1/admin1/html', new TextEncoder().encode('<html></html>'), 'text/html'));
    await assertFails(up(ctxOf('admin1'), 'cms-uploads/p1/admin1/svg', new TextEncoder().encode('<svg/>'), 'image/svg+xml'));
    await assertSucceeds(up(ctxOf('admin1'), 'cms-uploads/p1/admin1/once'));
    await assertFails(up(ctxOf('admin1'), 'cms-uploads/p1/admin1/once'));
    await assertFails(deleteObject(ref(ctxOf('admin1').storage(), 'cms-uploads/p1/admin1/once')));
  });
  test('他の prefix（cms/{pid}/assets・cms-dryrun・cms/{pid}/layout・その他）はクライアントの書き込みが全拒否', async () => {
    await world(ACCTS);
    for (const p of ['cms/p1/assets/a1/x.png', 'cms-dryrun/p1/index.html', 'cms/p1/layout/l.html', 'other/x.png']) await assertFails(up(ctxOf('admin1'), p));
  });
  test('読み取り: cms-uploads は誰も不可。cms/{pid}/assets は同じ役割の判定、cms-dryrun は admin・担当のみ', async () => {
    await world(ACCTS);
    await env.withSecurityRulesDisabled(async (c) => { for (const p of ['cms-uploads/p1/admin1/r', 'cms/p1/assets/a1/x.png', 'cms-dryrun/p1/index.html']) await uploadBytes(ref(c.storage(), p), png, { contentType: 'image/png' }); });
    const get = (uid, p) => getBytes(ref(ctxOf(uid).storage(), p));
    await assertFails(get('admin1', 'cms-uploads/p1/admin1/r'));
    await assertSucceeds(get('client1', 'cms/p1/assets/a1/x.png'));
    await assertFails(get('client2', 'cms/p1/assets/a1/x.png'));
    await assertSucceeds(get('dev1', 'cms-dryrun/p1/index.html'));
    await assertFails(get('client1', 'cms-dryrun/p1/index.html'));
    await assertFails(get('dev2', 'cms-dryrun/p1/index.html'));
  });
});
