// 移行の書き込み停止 F-3: storage.freeze.rules（scripts/gen-freeze-rules.mjs が storage.rules から生成）の挙動。実行: node scripts/test-storage.mjs（Firestore と Storage のエミュレータ。JDK 21 が要る）
// (1) 読み取りの結果が今の storage.rules と同じ (2) 全 match パスでアップロード・上書き・削除が拒否（対照: 今の Rules では cms-uploads への作成が通る）
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { ref, uploadBytes, deleteObject, getBytes } from 'firebase/storage';
import { doc, setDoc } from 'firebase/firestore';
import { EMULATOR_PROJECT_ID } from '../../scripts/firebase-projects.mjs';
import { concreteMatchPaths } from '../../scripts/gen-freeze-rules.mjs';

const hostOf = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} がありません。node scripts/test-storage.mjs（emulators:exec）から実行してください`);
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(v);
  if (!m) throw new Error(`${name}=${v} はローカルのエミュレータではありません`);
  return { host: m[1], port: Number(m[2]) };
};
const PATHS = concreteMatchPaths(readFileSync('storage.rules', 'utf8')).map((s) => s.join('/')).filter((p) => !p.startsWith('r0a'));
const png = new Uint8Array([137, 80, 78, 71]);
const acct = (role, over = {}) => ({ role, name: 'n', email: `${role}@x.example`, status: 'active', ...over });
const ACCTS = { admin1: acct('admin'), dev1: acct('developer'), client1: acct('client', { projectId: 'p1' }) };
const emailOf = (uid) => ({ admin1: 'admin@x.example', dev1: 'developer@x.example', client1: 'client@x.example' }[uid]);

async function makeEnv(storageRulesFile) {
  if (!String(process.env.GCLOUD_PROJECT).startsWith('demo-')) throw new Error('demo- 以外では動かしません');
  return initializeTestEnvironment({
    projectId: EMULATOR_PROJECT_ID,
    firestore: { ...hostOf('FIRESTORE_EMULATOR_HOST'), rules: readFileSync('firestore.rules', 'utf8') },
    storage: { ...hostOf('FIREBASE_STORAGE_EMULATOR_HOST'), rules: readFileSync(storageRulesFile, 'utf8') },
  });
}
async function world(env) {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'projects/p1'), { memberUids: ['dev1'] });
    for (const [uid, a] of Object.entries(ACCTS)) await setDoc(doc(ctx.firestore(), `accounts/${uid}`), a);
    // 各パスへ 1 つずつオブジェクトを置く（k1 は案件 p1 に差し替える）
    for (const p of PATHS) await uploadBytes(ref(ctx.storage(), p.replace(/\bk1\b/, 'p1')), png, { contentType: 'image/png' });
  });
}
const ctxOf = (env, uid) => env.authenticatedContext(uid, { email: emailOf(uid), email_verified: true });
const WHO = ['admin1', 'dev1', 'client1', 'anon'];
const storageOf = (env, who) => (who === 'anon' ? env.unauthenticatedContext() : ctxOf(env, who)).storage();
const asP1 = (p) => p.replace(/\bk1\b/, 'p1');

async function readOutcomes(env) {
  await world(env);
  const out = [];
  for (const who of WHO) for (const p of PATHS) {
    try { await getBytes(ref(storageOf(env, who), asP1(p))); out.push(`${who} get ${p}=ok`); } catch { out.push(`${who} get ${p}=denied`); }
  }
  return out;
}

describe('停止版 Storage Rules（storage.freeze.rules）', () => {
  let normal; let freeze; let normalOutcomes;
  before(async () => {
    assert.ok(PATHS.length >= 4, `match パスの列挙が少なすぎる（${PATHS.length}）`);
    normal = await makeEnv('storage.rules');
    normalOutcomes = await readOutcomes(normal);
    await normal.clearFirestore(); await normal.clearStorage(); await normal.cleanup();
    freeze = await makeEnv('storage.freeze.rules');
  });
  after(async () => { await freeze?.clearFirestore(); await freeze?.clearStorage(); await freeze?.cleanup(); });

  test('読み取り: 今の storage.rules と同じ結果（成功も拒否も一致）', async () => {
    const outcomes = await readOutcomes(freeze);
    assert.deepEqual(outcomes.filter((x, i) => x !== normalOutcomes[i]), []);
    assert.ok(normalOutcomes.filter((x) => x.endsWith('=ok')).length >= 3, '今の Rules で読めた件数が少なすぎる（検査が空振り）');
  });

  test('書き込み: 全 match パス × 全役割で新規アップロード・上書き・削除が拒否', async () => {
    await world(freeze);
    let n = 0;
    for (const who of WHO) for (const p of PATHS) {
      const st = storageOf(freeze, who);
      const exist = asP1(p);
      const fresh = `${exist}-new`;
      await assertFails(uploadBytes(ref(st, fresh), png, { contentType: 'image/png' }));
      await assertFails(uploadBytes(ref(st, exist), png, { contentType: 'image/png' }));
      await assertFails(deleteObject(ref(st, exist)));
      n += 3;
    }
    assert.ok(n >= 4 * 4 * 3);
  });

  test('cms-uploads への本人のアップロード（今は通る形）も拒否される', async () => {
    await world(freeze);
    await assertFails(uploadBytes(ref(ctxOf(freeze, 'admin1').storage(), 'cms-uploads/p1/admin1/u-1'), png, { contentType: 'image/png' }));
  });
});

describe('対照: 今の storage.rules では本人の cms-uploads への作成が通る', () => {
  let env;
  before(async () => { env = await makeEnv('storage.rules'); });
  after(async () => { await env?.clearFirestore(); await env?.clearStorage(); await env?.cleanup(); });
  test('admin1 は cms-uploads/p1/admin1/… に作成できる', async () => {
    await world(env);
    await assertSucceeds(uploadBytes(ref(ctxOf(env, 'admin1').storage(), 'cms-uploads/p1/admin1/u-2'), png, { contentType: 'image/png' }));
  });
});
