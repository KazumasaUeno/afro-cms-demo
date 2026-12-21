// 移行の書き込み停止 F-3: firestore.freeze.rules（scripts/gen-freeze-rules.mjs が firestore.rules から生成）の挙動。実行: npm run test:rules（エミュレータ。JDK 21 と firebase-tools 15 が要る）
// (1) 読み取りの結果が今の Rules と同じ（役割 × 全 match パス × get。実際の世界 seed() の文書と、各パスへ 1 件ずつ置いた文書の両方）
// (2) 全 match パスで、どの役割の create・update・delete も拒否（対照: 今の Rules では admin の accounts 更新が通る）
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, setDoc, updateDoc } from 'firebase/firestore';
import { concreteMatchPaths } from '../../scripts/gen-freeze-rules.mjs';
import { createRulesEnv, readRules } from './guard.mjs';
import { dbAs, seed, stamp } from './fixtures.mjs';

const FREEZE = readFileSync(new URL('../../firestore.freeze.rules', import.meta.url), 'utf8');
const PATHS = concreteMatchPaths(readRules());
const PERSONAS = ['admin1', 'admin2', 'devA', 'devB', 'devC', 'client1', 'client2', 'devOff'];
const dbOf = (env, who) => (who === 'anon' ? env.unauthenticatedContext().firestore() : dbAs(env, who));

// 実際の世界（seed）で読めるパスの例
const REAL = ['accounts/admin1', 'accounts/devA', 'accounts/client1', 'invites/newdev@afro.example', 'projects/p1', 'projects/p2', 'projects/p1/requirements/current',
  'projects/p1/approvals/requirements-r1-submit', 'siteKeys/example.co.jp', 'aiUsage/2026-12', 'publishTargets/p1'];
const LISTS = ['accounts', 'invites', 'projects', 'projects/p1/approvals', 'projects/p1/requirements'];

async function probe(env) {
  await seed(env, { reqState: 'approved' });
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const segs of PATHS) await setDoc(doc(ctx.firestore(), segs.join('/')), { probe: true, projectId: 'p1' });
  });
  const out = [];
  const tryRead = async (label, p) => { try { await p(); out.push(`${label}=ok`); } catch { out.push(`${label}=denied`); } };
  for (const who of ['anon', ...PERSONAS]) {
    const db = dbOf(env, who);
    for (const p of REAL) await tryRead(`${who} get ${p}`, () => getDoc(doc(db, p)));
    for (const segs of PATHS) await tryRead(`${who} get ${segs.join('/')}`, () => getDoc(doc(db, segs.join('/'))));
    for (const c of LISTS) await tryRead(`${who} list ${c}`, () => getDocs(query(collection(db, c), limit(5))));
  }
  return out;
}

describe('停止版 Firestore Rules（firestore.freeze.rules）', () => {
  let normalEnv; let freezeEnv; let normalOutcomes;
  before(async () => {
    assert.ok(PATHS.length >= 50, `match パスの列挙が少なすぎる（${PATHS.length}）`);
    normalEnv = await createRulesEnv();
    normalOutcomes = await probe(normalEnv);
    await normalEnv.clearFirestore();
    await normalEnv.cleanup();
    freezeEnv = await createRulesEnv({ rules: FREEZE });
  });
  after(async () => { await freezeEnv?.clearFirestore(); await freezeEnv?.cleanup(); });

  test('読み取り: 今の Rules と同じ結果（役割 × パス。成功も拒否も一致）', async () => {
    const freezeOutcomes = await probe(freezeEnv);
    assert.equal(freezeOutcomes.length, normalOutcomes.length);
    assert.deepEqual(freezeOutcomes.filter((x, i) => x !== normalOutcomes[i]), [], '読み取りの結果が今と違う');
    const oks = normalOutcomes.filter((x) => x.endsWith('=ok')).length;
    assert.ok(oks >= 50, `今の Rules で読めた件数が少なすぎる（${oks}）。検査が空振りしている`);
    assert.ok(normalOutcomes.some((x) => x.endsWith('=denied')));
  });

  test('書き込み: 全 match パス × 全役割で create・update・delete が拒否', async () => {
    await seed(freezeEnv);
    await freezeEnv.withSecurityRulesDisabled(async (ctx) => {
      for (const segs of PATHS) await setDoc(doc(ctx.firestore(), segs.join('/')), { probe: true });
    });
    let attempts = 0;
    for (const who of ['anon', ...PERSONAS]) {
      const db = dbOf(freezeEnv, who);
      for (const segs of PATHS) {
        const exist = segs.join('/');
        const fresh = [...segs.slice(0, -1), `${segs[segs.length - 1]}-new`].join('/');
        await assertFails(setDoc(doc(db, fresh), { probe: true })); // create
        await assertFails(setDoc(doc(db, exist), { probe: false })); // 上書き（update）
        await assertFails(updateDoc(doc(db, exist), { probe: false }));
        await assertFails(deleteDoc(doc(db, exist)));
        attempts += 4;
      }
    }
    assert.ok(attempts >= 50 * 4 * 9, `書き込みの試行が少ない（${attempts}）`);
  });

  test('書き込み: 実際の世界の文書（accounts・projects・invites・approvals）も、admin を含め拒否', async () => {
    await seed(freezeEnv, { reqState: 'approved' });
    const admin = dbAs(freezeEnv, 'admin1');
    await assertFails(updateDoc(doc(admin, 'accounts/devA'), { devRole: 'バックエンド', ...stamp('admin1') }));
    await assertFails(updateDoc(doc(admin, 'invites/newdev@afro.example'), { status: 'revoked' }));
    await assertFails(setDoc(doc(admin, 'projects/p9'), { schemaVersion: 1 }));
    await assertFails(deleteDoc(doc(admin, 'projects/p1')));
    await assertSucceeds(getDoc(doc(admin, 'accounts/devA'))); // 読み取りは通る
  });
});

describe('対照: 今の Rules では同じ書き込みが通る（検査が「全部拒否される環境」で空振りしていない）', () => {
  let env;
  before(async () => { env = await createRulesEnv(); });
  after(async () => { await env?.clearFirestore(); await env?.cleanup(); });
  test('admin は accounts/devA を更新できる', async () => {
    await seed(env);
    await assertSucceeds(updateDoc(doc(dbAs(env, 'admin1'), 'accounts/devA'), { devRole: 'バックエンド', ...stamp('admin1') }));
  });
});
