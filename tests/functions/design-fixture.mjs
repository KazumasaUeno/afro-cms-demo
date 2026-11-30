// デザインの callable のテストの共通部品（design-save / design-submit / design-transition。*.test.mjs ではないので単体では動かない）。
// Firestore エミュレータ（demo-afro-cms 固定）に Admin SDK で書く。npm run test:functions からだけ使う
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertDemoProject, emulatorHostFromEnv } from '../rules/guard.mjs';

export const PROJECT = assertDemoProject(process.env.GCLOUD_PROJECT);
const fsHost = emulatorHostFromEnv('FIRESTORE_EMULATOR_HOST');
export const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp, getApps } = freq('firebase-admin/app');
const { getFirestore, Timestamp } = freq('firebase-admin/firestore');
const { contentHashOf: sitemapHashOf } = freq('./lib/sitemap/version.js');

if (getApps().length === 0) initializeApp({ projectId: PROJECT });
export const db = getFirestore();
export { Timestamp };
export const T = Date.parse('2026-11-29T03:00:00Z');

export const auth = (uid, o = {}) => ({ uid, token: { email: o.email ?? `${uid}@x.example`, email_verified: o.verified ?? true } });
export const get = async (p) => (await db.doc(p).get()).data();
export const ids = async (c) => (await db.collection(c).get()).docs.map((d) => d.id).sort();

export const rejects = (code, details) => (e) => {
  assert.equal(e.code, code, `code ${e.code} (${JSON.stringify(e.details)})`);
  if (details) for (const [k, v] of Object.entries(details)) assert.deepEqual(e.details?.[k], v, `details.${k}`);
  return true;
};

export function makeLog() {
  const logs = [];
  const logger = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
  return { logs, logger };
}

/** 回答（A の 4 問がそろう） */
export const fullAnswers = () => ({
  'q-design-dislike': '写真が暗い', 'q-image': '誠実で相談しやすい', 'q-design-ref': 'https://example.jp の見せ方', 'q-design-sp': '電話ボタンを大きく',
});

const node = (id, label, path, kind) => ({ id, position: { x: 0, y: 0 }, data: { label, path, kind } });
export const sitemapAfter = () => ({
  nodes: [node('a-home', 'トップ', '/', 'home'), node('a-shop', 'ショップ', '/shop', 'section'), node('a-contact', 'お問い合わせ', '/contact', 'cta')],
  edges: [{ id: 'a-home-a-shop', source: 'a-home', target: 'a-shop' }, { id: 'a-home-a-contact', source: 'a-home', target: 'a-contact' }],
});

/**
 * アカウント: adm（admin・担当外）・devA（担当）・devB（担当外）・cli（p1 のお客様）・cli2（p2 のお客様）・
 * ptn（協力会社＝役割なし）・off（担当だが disabled）。案件 p1: 要件定義書 approved r2・サイトマップ approved r1（版あり）
 */
export async function seed({ sitemap = true } = {}) {
  const acct = (uid, role, o = {}) => db.doc(`accounts/${uid}`).set({
    schemaVersion: 1, status: o.status ?? 'active', email: `${uid}@x.example`, role, name: `名前${uid}`, ...(o.projectId ? { projectId: o.projectId } : {}),
  });
  await Promise.all([
    acct('adm', 'admin'), acct('devA', 'developer'), acct('devB', 'developer'), acct('cli', 'client', { projectId: 'p1' }),
    acct('cli2', 'client', { projectId: 'p2' }), acct('ptn', 'partner'), acct('off', 'developer', { status: 'disabled' }),
  ]);
  const smv = { schemaVersion: 1, revision: 1, before: { nodes: [], edges: [] }, after: sitemapAfter() };
  const smHash = sitemapHashOf(smv);
  await db.doc('projects/p1').set({
    schemaVersion: 1, clientName: '株式会社テスト', siteName: 'TEST SHOP', siteUrl: 'https://test.example', industry: '飲食', accent: '#2F6FDE',
    memberUids: ['devA', 'off'], archived: false,
    requirements: { status: 'approved', revision: 2, approvalId: 'requirements-r2-approve' },
    ...(sitemap ? { sitemap: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: smHash } } : {}),
  });
  await db.doc('projects/p1/approvals/requirements-r2-approve').set({
    schemaVersion: 1, kind: 'requirements', action: 'approve', revision: 2, answers: { 'q-strength': '焙煎したての豆', 'q-target': '地域の人', 'q-cv': '' },
  });
  if (sitemap) await db.doc('projects/p1/sitemapVersions/r1').set({ ...smv, contentHash: smHash });
  return { smHash };
}

/** エミュレータを空にして、ログ・時計を戻す */
export async function reset() {
  const r = await fetch(`http://${fsHost.host}:${fsHost.port}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  assert.equal(r.status, 200);
}

/** TX の直前（resolveCaller の後）に文書を変える db（判定が TX の外の古い値を使っていれば通ってしまう） */
export const racing = (path, patch) => ({ doc: (p) => db.doc(p), runTransaction: async (fn) => { await db.doc(path).update(patch); return db.runTransaction(fn); } });

/**
 * H-1 の認可行列（DT-01/DT-02）。編集系（save・submit・withdraw・reopen）の拒否と許可。
 * [名前, uid, auth の上書き, 期待のコード]。件数は報告に記録する
 */
export const EDITOR_DENY = [
  ['未ログイン', null, {}, 'unauthenticated'],
  ['担当外の開発者', 'devB', {}, 'permission-denied'],
  ['協力会社', 'ptn', {}, 'permission-denied'],
  ['自案件のお客様', 'cli', {}, 'permission-denied'],
  ['他案件のお客様', 'cli2', {}, 'permission-denied'],
  ['無効（disabled）', 'off', {}, 'permission-denied'],
  ['メール不一致', 'adm', { email: 'other@x.example' }, 'permission-denied'],
  ['email_verified=false', 'devA', { verified: false }, 'permission-denied'],
];
export const EDITOR_ALLOW = [['admin（担当外）', 'adm'], ['担当の開発者', 'devA']];
