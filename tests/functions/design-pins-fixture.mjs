// ピンの callable（functions/src/design/pin.ts の handleDesignPin。PLAN_DESIGN_PINS §4.2）のテストの共通部品。*.test.mjs ではない。
// 既存の design-fixture.mjs は import だけ（変更しない）。npm run test:functions からだけ使う（エミュレータ専用）。
// 契約の前提: lib/design/pin.js が `handleDesignPin(req, deps)`（deps = {db, now, log}。handleSaveDesignMemo と同じ）を export する
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { auth, db, freq, get, ids, makeLog, reset, seed, T, Timestamp } from './design-fixture.mjs';

export { auth, db, freq, get, ids, makeLog, reset, seed, T, Timestamp };
export const { handleDesignPin } = freq('./lib/design/pin.js');

export const P = 'projects/p1';
export const PINS = `${P}/designPins`;
export const REVS = `${P}/designPinRevs`;
export const EVENTS = `${P}/designPinEvents`;
export const RATE = `${P}/designPinRate/current`;
export const CANARY = 'CANARY-PIN-5e1d';

/** pageKey は版の pages の key。screen = 添字+1（C-3）。ラベルは pageLabel に写される（C-10） */
export const PAGES = [{ key: 'a-shop', label: 'ショップ' }, { key: 'a-contact', label: 'お問い合わせ' }];

const variantDoc = (pages) => ({
  meta: { label: 'Design A', name: 'テスト', tagline: '', description: '', palette: ['#000', '#111', '#222', '#333'], fonts: '' },
  ctx: { siteName: 'TEST SHOP', pages: pages.map((p) => ({ ...p, path: `/${p.key}`, lead: '', blocks: [], cta: false })) },
});
/** 版 r{revision}（不変）。offered を絞れる（not_offered の検査） */
export async function putVersion(revision, { offered = ['minimal', 'creative', 'premium'], pages = PAGES } = {}) {
  await db.doc(`${P}/designVersions/r${revision}`).set({
    schemaVersion: 1, revision, templateVersion: 't', offered, copySource: 'rule', contentHash: `h${revision}`,
    variants: Object.fromEntries(offered.map((v) => [v, variantDoc(pages)])),
  });
}

/** seed()（design-fixture）＋ design の要約と版 r1..r{revision}。既定: requested・rev 2（r1 は前の版） */
export async function pinSeed({ status = 'requested', revision = 2, offered, pages } = {}) {
  await seed();
  // devP＝担当の協力会社の開発者（affiliation partner。UD-9・AR-4: 全 op が通る）。devA は affiliation 無し。devB は担当外
  await db.doc('accounts/devP').set({ schemaVersion: 1, status: 'active', email: 'devP@x.example', role: 'developer', name: '名前devP', affiliation: 'partner', partnerCompany: '協力会社' });
  await db.doc(P).update({ memberUids: ['devA', 'off', 'devP'] });
  if (status !== 'none') {
    await db.doc(P).update({ design: { status, revision, ...(status === 'approved' ? { approvedRevision: revision } : {}) } });
    for (let r = 1; r <= revision; r++) await putVersion(r, { offered, pages });
  }
}

const uuidV4 = () => randomUUID();
/** 作成の入力。requestId は毎回新しい UUID v4 */
export const createInput = (o = {}) => ({
  op: 'create', projectId: 'p1', requestId: uuidV4(), revision: 2, variant: 'minimal', pageKey: 'top', device: 'pc', x: 100, y: 200, text: 'ここを直してください', ...o,
});

/** 1 回の呼び出し（本体を Admin SDK で直接呼ぶ）。deps は { db, now, log } を上書きできる */
export function makeCaller({ clock, log }) {
  const deps = (o = {}) => ({ db, now: () => clock.t, log: log.logger, ...o });
  const call = (uid, data, o = {}) => handleDesignPin({ auth: uid ? auth(uid, o.auth) : null, data }, deps(o.deps));
  return { call, deps };
}

export const sha = (s) => createHash('sha256').update(s).digest('hex');
/** 冪等の記録の ID（PLAN §4.1: c-{sha256(uid:requestId) 先頭 32 hex}） */
export const createEventId = (uid, requestId) => `c-${sha(`${uid}:${requestId}`).slice(0, 32)}`;

export const pinDocs = async () => (await db.collection(PINS).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
export const eventDocs = async () => (await db.collection(EVENTS).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
export const revDoc = (n) => get(`${REVS}/r${n}`);

/** 全コレクション（案件配下）の JSON を 1 本に連結（番兵の検索用） */
export async function dumpAll() {
  const cols = ['designPins', 'designPinRevs', 'designPinEvents', 'designPinRate'];
  const out = {};
  for (const c of cols) out[c] = (await db.collection(`${P}/${c}`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  out.project = await get(P);
  out.versions = await ids(`${P}/designVersions`);
  return JSON.stringify(out);
}

/** 案件の要約・版・承認・メモなど「ピンが触ってはいけない」文書のスナップショット（T-14・MUST-A6） */
export async function frozenSnapshot() {
  const snap = {};
  for (const path of [P, `${P}/designVersions/r1`, `${P}/designVersions/r2`, `${P}/design/memo`, `${P}/design/requirements`]) {
    const s = await db.doc(path).get();
    snap[path] = s.exists ? JSON.stringify(s.data(), (k, v) => (v && typeof v === 'object' && typeof v.toMillis === 'function' ? { ts: v.toMillis() } : v)) : null;
  }
  snap.approvals = await ids(`${P}/approvals`);
  snap.versions = await ids(`${P}/designVersions`);
  return snap;
}

/** ピンの文書・集計・記録がすべて空 */
export async function assertNothingWritten(msg = '何も書かれない') {
  assert.deepEqual(await ids(PINS), [], `${msg}: pins`);
  assert.deepEqual(await ids(REVS), [], `${msg}: revs`);
  assert.deepEqual(await ids(EVENTS), [], `${msg}: events`);
}

/** 明示的なエラーだけを許す（internal・details の無い不明なエラーは不可）。F-17 ④ */
export const EXPLICIT = new Set(['aborted', 'not-found', 'resource-exhausted', 'failed-precondition']);
