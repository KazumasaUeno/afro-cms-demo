// トップデザインの Rules（docs/design/LIVE_DESIGN_IMPL_PLAN.md §3 Rules・§4 U1-0・U1-1・U1-2・§7、データ設計 LIVE_DESIGN_DATA.md §2・§3.2・§9.1、
// 脅威モデル docs/reviews/2026-11-29-live-design-threat-model.md DS-7・DS-21・DT-33）。
// 段 0（U1-0）: 案件の design キーを許す（作成時は禁止）・design/*・designVersions/* は全拒否・承認の記録 kind design は全拒否。
//   既存の分岐（基本情報・アーカイブ・アサイン・相談・要件定義書・スケジュール・サイトマップ）は design キーを持つ案件でも通り、
//   どの既存分岐からも design は書けない（既存分岐の ch.hasOnly に design を入れない＝D-22）
// 中身（版文書・internal・submit）は callable（Admin SDK）だけが書く。中身の検査は tests/functions/design-*.test.mjs
import { after, before, describe, test } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { createRulesEnv } from './guard.mjs';
import { collection, deleteDoc, getDoc, getDocs } from 'firebase/firestore';
import {
  ANSWERS, PROPOSAL, USERS, approvalDoc, approveBatch, createProjectBatch, dbAs, doc, proxyApproveBatch, seed, serverTimestamp, setDoc, stamp, submitBatch, updateDoc, withdrawBatch, writeBatch,
  scheduleSeed, schedApproveBatch, schedInitBatch, schedProxyBatch, schedReopenBatch, schedSaveBatch, schedSubmitBatch, schedWithdrawBatch,
  siteApproveBatch, siteProxyBatch, siteReopenBatch, siteWithdrawBatch, sitemapSeed,
  designInternalDoc, designLogDoc, designReqDoc, designSeed, designSummary, designVersionDoc, dsgnApproveBatch, dsgnHash, dsgnProxyBatch, dsgnReopenBatch, dsgnWithdrawBatch,
  DSGN_MAX_ANSWERS, PAST, dsgnSaveBatch,
} from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const REQ = `${P}/design/requirements`;
const INT = `${P}/design/internal`;
const VER = (n) => `${P}/designVersions/r${n}`;
const ap = (aid) => `${P}/approvals/${aid}`;
const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
/** 案件 p1 に design の要約を置く（Rules を通さない） */
const addDesign = (summary = designSummary({ state: 'approved' })) => raw((db) => updateDoc(doc(db, P), { design: summary }));
const upd = (uid, data) => updateDoc(doc(dbAs(env, uid), P), { ...data, ...stamp(uid) });
const ALL = ['admin1', 'devA', 'devB', 'client1'];

// ================= 段 0（U1-0） =================

describe('段 0（LIVE_DESIGN_IMPL_PLAN U1-0）', () => {
  test('stage0 design key keeps basic edit/archive/assign', async () => {
    // 基本情報の変更・アーカイブ／解除（開発者・admin）、アサインの変更（admin）
    for (const uid of ['devA', 'admin1']) {
      await seed(env);
      await addDesign();
      await assertSucceeds(upd(uid, { siteName: '新しいサイト名' }));
      await assertSucceeds(upd(uid, { archived: true }));
      await assertSucceeds(upd(uid, { archived: false }));
    }
    await seed(env);
    await addDesign();
    await assertSucceeds(upd('admin1', { memberUids: ['devA', 'devC'] }));
    // お客様の相談（consult）
    await seed(env);
    await addDesign();
    const db = dbAs(env, 'client1');
    const b = writeBatch(db);
    b.set(doc(db, 'projects/p1/messages/000001'), { schemaVersion: 1, seq: 1, text: '確認しました', side: 'client', authorUid: 'client1', authorName: USERS.client1.name, at: serverTimestamp() });
    b.update(doc(db, P), { consult: { count: 1, lastAt: serverTimestamp(), lastSide: 'client', lastName: USERS.client1.name } });
    await assertSucceeds(b.commit());
    // 要件定義書の確認依頼・差し戻し・お客様の承認・admin の代理承認
    for (const uid of ['devA', 'admin1']) {
      await seed(env);
      await addDesign(designSummary({ state: 'draft' }));
      await assertSucceeds(submitBatch(dbAs(env, uid), { uid }));
      await assertSucceeds(withdrawBatch(dbAs(env, uid), { uid }));
    }
    await seed(env, { reqState: 'analyzed' });
    await addDesign(designSummary({ state: 'draft' }));
    await assertSucceeds(approveBatch(dbAs(env, 'client1')));
    await seed(env, { reqState: 'analyzed' });
    await addDesign(designSummary({ state: 'draft' }));
    await assertSucceeds(proxyApproveBatch(dbAs(env, 'admin1')));
  });

  test('stage0 create with design denied', async () => {
    await seed(env);
    await assertFails(createProjectBatch(dbAs(env, 'devA'), { mutate: { project: { design: { status: 'approved', revision: 1 } } } }));
    await assertFails(createProjectBatch(dbAs(env, 'admin1'), { uid: 'admin1', pid: 'p8', key: 'admin-site.example.jp', mutate: { project: { memberUids: [], design: { status: 'draft', revision: 0 } } } }));
    await assertFails(createProjectBatch(dbAs(env, 'devA'), { mutate: { project: { design: 'draft' } } }));
    await assertSucceeds(createProjectBatch(dbAs(env, 'devA')));
  });

  test('stage0 basic branch cannot write design', async () => {
    // 既存の分岐（基本情報・アーカイブ・アサイン）と一緒に design を変える → 拒否
    await seed(env);
    await addDesign(designSummary({ state: 'requested' }));
    await assertFails(upd('devA', { siteName: '新しいサイト名', 'design.status': 'approved' }));
    await assertFails(upd('admin1', { siteName: '新しいサイト名', 'design.selected': 'premium' }));
    await assertFails(upd('admin1', { archived: true, 'design.status': 'draft' }));
    await assertFails(upd('admin1', { memberUids: ['devA'], 'design.status': 'draft' }));
    // 要約だけを好きな値で書く（none → approved）→ 全員拒否
    await seed(env, { reqState: 'approved' });
    for (const uid of ALL) await assertFails(upd(uid, { design: { status: 'approved', revision: 5, approvedRevision: 5, selected: 'minimal' } }));
    // design を map 以外へ置き換える（既存の分岐に乗せて）→ 拒否
    await seed(env);
    await raw((db) => updateDoc(doc(db, P), { design: designSummary({ state: 'draft' }) }));
    await assertFails(upd('devA', { siteName: '新しいサイト名', design: 'approved' }));
    // サイトマップの分岐（siteProjOk）に design を混ぜる → 拒否
    await designSeed(env, { state: 'requested', site: 'requested' });
    {
      const db = dbAs(env, 'devA');
      const b = writeBatch(db);
      b.update(doc(db, P), { 'sitemap.status': 'draft', 'design.status': 'draft', ...stamp('devA') });
      b.set(doc(db, ap('sitemap-r1-withdraw')), { ...approvalDoc('devA', 'withdraw', 1), kind: 'sitemap', note: 'サ'.repeat(200) });
      await assertFails(b.commit());
    }
  });

  test('stage0 design subcollections denied', async () => {
    await designSeed(env, { state: 'requested' });
    // 段 1（U1-1）で読み取りは DS-1 の式に開いた: admin・担当は design/*・版文書の get と版文書の list、お客様は依頼中の版の get だけ
    for (const uid of ['admin1', 'devA', 'devB']) {
      const db = dbAs(env, uid);
      await assertSucceeds(getDoc(doc(db, REQ)));
      await assertSucceeds(getDoc(doc(db, INT)));
      await assertSucceeds(getDoc(doc(db, VER(1))));
      await assertSucceeds(getDocs(collection(db, `${P}/designVersions`)));
    }
    await assertFails(getDoc(doc(dbAs(env, 'client1'), REQ)));
    await assertFails(getDoc(doc(dbAs(env, 'client1'), INT)));
    await assertSucceeds(getDoc(doc(dbAs(env, 'client1'), VER(1))));
    await assertFails(getDocs(collection(dbAs(env, 'client1'), `${P}/designVersions`)));
    // 書き込みは段 1 でも拒否（requirements の保存は requested 中なので不可・internal・版文書・任意の ID は全員不可）
    for (const uid of ALL) {
      const db = dbAs(env, uid);
      await assertFails(getDocs(collection(db, `${P}/design`)));                    // design/* の list はだれも不可
      // 書き込み（create・update・delete）
      await assertFails(setDoc(doc(db, `${P}/design/x`), designReqDoc()));
      await assertFails(setDoc(doc(db, VER(2)), designVersionDoc(2)));
      await assertFails(updateDoc(doc(db, REQ), { editSeq: 4, ...stamp(uid) }));
      await assertFails(updateDoc(doc(db, INT), { updatedBy: uid }));
      await assertFails(updateDoc(doc(db, VER(1)), { contentHash: 'f'.repeat(64) }));
      await assertFails(deleteDoc(doc(db, REQ)));
      await assertFails(deleteDoc(doc(db, INT)));
      await assertFails(deleteDoc(doc(db, VER(1))));
    }
    // 文書が無い案件で create（初回の作成のふり）→ 拒否
    await designSeed(env, { state: 'none' });
    for (const uid of ALL) {
      const db = dbAs(env, uid);
      await assertFails(setDoc(doc(db, REQ), designReqDoc({ editSeq: 0, updatedBy: uid })));
      await assertFails(setDoc(doc(db, INT), designInternalDoc()));
      await assertFails(setDoc(doc(db, VER(1)), designVersionDoc(1)));
    }
  });

  test('stage0 kind design approvals denied', async () => {
    // 段 1（U1-1）で正しい形の取り下げ・本人承認・代理承認・やり直しは開いた（下の「段 1」）。以下は段 1 でも拒否のまま
    // 記録だけ（案件の要約を変えない）でも拒否
    await designSeed(env, { state: 'requested' });
    for (const uid of ALL) await assertFails(setDoc(doc(dbAs(env, uid), ap('design-r1-withdraw')), designLogDoc(uid, 'withdraw', 1, { note: 'デ'.repeat(200) })));
    // submit の記録（クライアントは submit を書けない）→ 拒否
    await designSeed(env, { state: 'draft' });
    for (const uid of ['admin1', 'devA']) {
      const db = dbAs(env, uid);
      const b = writeBatch(db);
      b.update(doc(db, P), { 'design.status': 'requested', 'design.revision': 1, 'design.requestedAt': serverTimestamp(), 'design.contentHash': dsgnHash(1), ...stamp(uid) });
      b.set(doc(db, ap('design-r1-submit')), designLogDoc(uid, 'submit', 1, { contentHash: dsgnHash(1) }));
      await assertFails(b.commit());
    }
    // kind 'design' で他の記録の ID（requirements-r1-submit・schedule-r1-submit・sitemap-r1-withdraw）→ 拒否
    await seed(env);
    await assertFails(submitBatch(dbAs(env, 'devA'), { mutate: { log: { ...approvalDoc('devA', 'submit', 1, { answers: ANSWERS, proposal: PROPOSAL }), kind: 'design' } } }));
    await scheduleSeed(env, { state: 'draft' });
    await assertFails(setDoc(doc(dbAs(env, 'devA'), ap('schedule-r1-submit')), designLogDoc('devA', 'submit', 1)));
    await sitemapSeed(env, { state: 'requested' });
    await assertFails(setDoc(doc(dbAs(env, 'devA'), ap('sitemap-r1-withdraw')), designLogDoc('devA', 'withdraw', 1, { note: 'デ'.repeat(200) })));
  });

  test('stage0 schedule+sitemap flows unchanged', async () => {
    // スケジュールの全操作（design を持つ案件でも通る）
    const withDesign = async (state, extra = {}) => { await scheduleSeed(env, { state, ...extra }); await addDesign(designSummary({ state: 'draft' })); };
    await withDesign('none'); await assertSucceeds(schedInitBatch(dbAs(env, 'devA')));
    await withDesign('approved', { done: false }); await assertSucceeds(schedSaveBatch(dbAs(env, 'devA')));
    await withDesign('draft'); await assertSucceeds(schedSubmitBatch(dbAs(env, 'devA')));
    await withDesign('requested'); await assertSucceeds(schedWithdrawBatch(dbAs(env, 'devA')));
    await withDesign('requested'); await assertSucceeds(schedApproveBatch(dbAs(env, 'client1')));
    await withDesign('requested'); await assertSucceeds(schedProxyBatch(dbAs(env, 'admin1')));
    await withDesign('approved'); await assertSucceeds(schedReopenBatch(dbAs(env, 'devA')));
    // サイトマップのクライアントが書く 4 操作（design を持つ案件でも通る）
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteWithdrawBatch(dbAs(env, 'devA')));
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteWithdrawBatch(dbAs(env, 'admin1'), { uid: 'admin1' }));
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteApproveBatch(dbAs(env, 'client1')));
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteProxyBatch(dbAs(env, 'admin1')));
    await designSeed(env, { state: 'requested', site: 'approved' }); await assertSucceeds(siteReopenBatch(dbAs(env, 'devA')));
  });
});

// ================= 段 1（U1-1。網羅は U1-2） =================

describe('段 1（LIVE_DESIGN_IMPL_PLAN U1-1）', () => {
  test('stage1 save answers create/update, 4 transitions and client version reads (E-5)', async () => {
    for (const uid of ['devA', 'admin1']) {
      await designSeed(env, { state: 'none' });
      await assertSucceeds(dsgnSaveBatch(dbAs(env, uid), { uid, before: null }));
      await designSeed(env, { state: 'draft' });
      await assertSucceeds(dsgnSaveBatch(dbAs(env, uid), { uid }));
    }
    await designSeed(env, { state: 'requested' }); await assertSucceeds(dsgnWithdrawBatch(dbAs(env, 'devA')));
    await assertFails(getDoc(doc(dbAs(env, 'client1'), VER(1))));                  // 取り下げた版は読めない（E-5）
    await designSeed(env, { state: 'requested' }); await assertSucceeds(dsgnApproveBatch(dbAs(env, 'client1'), { variant: 'creative' }));
    await designSeed(env, { state: 'requested' }); await assertSucceeds(dsgnProxyBatch(dbAs(env, 'admin1'), { variant: 'premium' }));
    await designSeed(env, { state: 'approved' }); await assertSucceeds(dsgnReopenBatch(dbAs(env, 'devA')));
    await assertSucceeds(getDoc(doc(dbAs(env, 'client1'), VER(1))));               // 前回承認した版は読める
    await assertFails(getDoc(doc(dbAs(env, 'client2'), VER(1))));
    await designSeed(env, { state: 'none' });
    await assertFails(getDoc(doc(dbAs(env, 'client1'), VER(1))));                  // design が無い案件
  });

  test('dsgnReqOk rejects 121/601 chars, C0, U+202E, unknown qid', async () => {
    const bad = {
      'text 121 字': { 'q-image': 'あ'.repeat(121) },
      'longtext 601 字': { 'q-design-sp': 'あ'.repeat(601) },
      'text に C0（U+0001）': { 'q-brand': '紺' + String.fromCharCode(1) + 'ベージュ' },
      'text に改行': { 'q-brand': '紺' + String.fromCharCode(10) + 'ベージュ' },
      'longtext に U+202E': { 'q-design-ref': '参考' + String.fromCharCode(0x202e) + 'です' },
      'longtext に TAB': { 'q-design-dislike': '派手' + String.fromCharCode(9) + 'な色' },
      '未知の質問 ID': { 'q-other': 'その他' },
      '空文字': { 'q-image': '' },
      '文字列でない': { 'q-image': 120 },
    };
    for (const [name, a] of Object.entries(bad)) {
      await designSeed(env, { state: 'draft' });
      await assertFails(dsgnSaveBatch(dbAs(env, 'devA'), { answers: { ...DSGN_MAX_ANSWERS, ...a } }), name);
    }
    // 境界: text 120・longtext 600（前後の空白は数えない）・longtext の改行は可
    await designSeed(env, { state: 'draft' });
    await assertSucceeds(dsgnSaveBatch(dbAs(env, 'devA'), { answers: { ...DSGN_MAX_ANSWERS, 'q-image': ' ' + 'あ'.repeat(120) + ' ', 'q-design-sp': '一行目' + String.fromCharCode(10) + '二行目' } }));
  });

  test('dsgnReqOk answerMeta byUid/at forged rejected; savedByName forged rejected', async () => {
    const now = () => serverTimestamp();
    const cases = {
      '変えた質問の byUid が他人': { meta: { 'q-image': { at: now(), byUid: 'devB' } } },
      '変えた質問の at が過去': { meta: { 'q-image': { at: PAST, byUid: 'devA' } } },
      '変えていない質問の answerMeta を書き換え': { meta: { 'q-brand': { at: now(), byUid: 'devA' } } },
      'answerMeta に回答の無いキー': { answers: { 'q-image': '像' }, meta: { 'q-brand': { at: now(), byUid: 'devA' } } },
      'savedByName が他人': { over: { savedByName: USERS.devB.name } },
      'editSeq を飛ばす': { over: { editSeq: 5 } },
      '未知の項目': { over: { note: 'x' } },
    };
    for (const [name, c] of Object.entries(cases)) {
      await designSeed(env, { state: 'draft' });
      await assertFails(dsgnSaveBatch(dbAs(env, 'devA'), { answers: { ...designReqDoc().answers, 'q-image': '新しい像' }, ...c }), name);
    }
    // 対照: 同じ変更を正しい answerMeta で → 許可
    await designSeed(env, { state: 'draft' });
    await assertSucceeds(dsgnSaveBatch(dbAs(env, 'devA'), { answers: { ...designReqDoc().answers, 'q-image': '新しい像' } }));
  });

  test('dsgnReqOk status/archived gate and roles', async () => {
    for (const state of ['requested', 'approved']) {
      await designSeed(env, { state });
      await assertFails(dsgnSaveBatch(dbAs(env, 'devA')));
    }
    await designSeed(env, { state: 'draft' });
    await raw((db) => updateDoc(doc(db, P), { archived: true }));
    await assertFails(dsgnSaveBatch(dbAs(env, 'devA')));
    for (const uid of ['client1', 'devC', 'devOff']) {
      await designSeed(env, { state: 'draft' });
      await assertFails(dsgnSaveBatch(dbAs(env, uid), { uid }));
    }
    await designSeed(env, { state: 'draft' });
    await assertFails(setDoc(doc(dbAs(env, 'admin1'), INT), designInternalDoc()));
  });

  test('stage1 approve requires E-6, offered variant and matching selected', async () => {
    await designSeed(env, { state: 'requested', site: 'requested' });                 // サイトマップが承認済みでない（E-6）
    await assertFails(dsgnApproveBatch(dbAs(env, 'client1')));
    await assertFails(dsgnProxyBatch(dbAs(env, 'admin1')));
    await assertSucceeds(dsgnWithdrawBatch(dbAs(env, 'devA')));                    // 取り下げには E-6 を掛けない
    await designSeed(env, { state: 'requested' });
    await assertFails(dsgnApproveBatch(dbAs(env, 'client1'), { variant: 'bold' }));
    await assertFails(dsgnApproveBatch(dbAs(env, 'client1'), { hash: 'f'.repeat(64) }));
    {
      const db = dbAs(env, 'client1'); const b = writeBatch(db);                     // 要約の selected と記録の variant が違う
      b.update(doc(db, P), { 'design.status': 'approved', 'design.approvedRevision': 1, 'design.approvedAt': serverTimestamp(), 'design.approvedBy': 'client1', 'design.approvalId': 'design-r1-approve', 'design.selected': 'minimal', ...stamp('client1') });
      b.set(doc(db, ap('design-r1-approve')), designLogDoc('client1', 'approve', 1, { contentHash: dsgnHash(1), variant: 'premium' }));
      await assertFails(b.commit());
    }
    await assertFails(dsgnProxyBatch(dbAs(env, 'devA'), { uid: 'devA' }));              // 開発者の代理承認は無い
  });
});
