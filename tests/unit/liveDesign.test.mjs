// live のトップデザインのデータ層（docs/design/LIVE_DESIGN_IMPL_PLAN.md §3・§4 U2）。
// DS-1（お客様は版文書だけ）・r3（書き込みはすべて callable）・AC-09・AC-15・AC-16・回帰 10・回帰 11・穴 5・穴 7。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clientDesignView, createDesignAnswersSaver, designAnswersForSave, designBackPlan, designApproveBlock, designApproveInput, designCallableError, DesignConflictError, designConflict,
  designCopyRequestInput, designProxyNote, designReasonNote, designRequirementsDoc, designSitemapChanged, designSitemapOk, designSubmitBlock, designSummaryOf,
  designTransitionResult, designVersionDoc, designVersionToRead, DESIGN_CONFLICT_TEXT, DESIGN_SAVE_FAILED_BEFORE_SUBMIT, DESIGN_SITEMAP_ADJUSTING_TEXT,
  liveDesignProjectState, normalizeDesignAnswer, normalizeDesignAnswers,
} from '../../src/live/design.ts';
import { createSaverRegistry } from '../../src/live/sitemap.ts';
import { toProject } from '../../src/live/model.ts';
import { liveProjectView } from '../../src/live/projectView.ts';
import { cleanProxyNote } from '../../src/live/proxyApproval.ts';
import { approvalSteps } from '../../src/features/portal/portalSteps.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const H = 'a'.repeat(64);
const H2 = 'b'.repeat(64);

/** repositories.tsx のデザインの区間（印から印まで） */
function designSection() {
  const s = read('src/live/repositories.tsx');
  const a = s.indexOf('/* ---------- デザイン（');
  const b = s.indexOf('/* ---------- デザイン ここまで ---------- */');
  assert.ok(a > 0 && b > a, 'デザインの区間の印がある');
  return s.slice(a, b);
}

/** 手で進めるタイマー（createSaveQueue の timer） */
function fakeTimer() {
  const q = [];
  return {
    timer: { set: (fn) => { q.push(fn); return fn; }, clear: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); } },
    fire: async () => { const fn = q.shift(); fn?.(); await new Promise((r) => setTimeout(r, 0)); },
    pending: () => q.length,
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('client subscribes versions only (DS-1): requirements・internal・aiDrafts・サイトマップの版はアフロ側だけ購読', () => {
  const s = designSection();
  const body = s.slice(s.indexOf('export function useLiveDesign('), s.indexOf('const designSavers'));
  assert.match(body, /const afro = !!projectId && !client;/);
  for (const key of ['dsr:', 'dsi:', 'dsa:']) assert.match(body, new RegExp(`afro \\? \`${key}`), `${key} は afro のときだけ`);
  assert.match(body, /smRev = afro && /);
  // 版文書はお客様も読む（designVersionToRead の版だけ）
  assert.match(body, /rev !== null \? `dsv:/);
  assert.equal(designVersionToRead(null), null);
  assert.equal(designVersionToRead({ status: 'draft', revision: 2 }), null);
  assert.equal(designVersionToRead({ status: 'draft', revision: 3, approvedRevision: 2 }), 2);
  assert.equal(designVersionToRead({ status: 'requested', revision: 3, approvedRevision: 2 }), 3);
  assert.equal(designVersionToRead({ status: 'approved', revision: 3, approvedRevision: 3 }), 3);
});

test('all design writes go through callables: デザインの区間・design.ts に Firestore の書き込みが 0 件', () => {
  const s = designSection();
  for (const w of ['setDoc(', 'updateDoc(', 'runTransaction(', 'writeBatch(', 'deleteField(', 'addDoc(', 'deleteDoc(', 'tx.set(', 'tx.update(']) {
    assert.equal(s.includes(w), false, `区間に ${w} が無い`);
  }
  for (const name of ['saveDesignAnswers', 'submitDesign', 'transitionDesign', 'requestDesignCopy']) assert.ok(s.includes(`'${name}'`), `${name} を名前で呼ぶ`);
  const d = read('src/live/design.ts');
  assert.equal(/from 'firebase\/(firestore|functions)'/.test(d.replace(/import type [^;]+;/g, '')), false, 'design.ts は Firebase の実体を import しない');
  assert.equal(/from 'react'/.test(d), false);
  for (const w of ['setDoc', 'updateDoc', 'runTransaction', 'writeBatch']) assert.equal(d.includes(w), false);
  // demo の store を import しない（liveNoDemoStore）
  assert.equal(/@\/store\//.test(d), false);
});

test('conflict → DesignConflictError, duplicate → success（WARN を出す）', () => {
  const c = designCallableError({ code: 'functions/aborted', details: { conflict: true } }, 'approve');
  assert.ok(c instanceof DesignConflictError);
  assert.equal(c.message, DESIGN_CONFLICT_TEXT.approve);
  assert.equal(designCallableError({ code: 'aborted' }).message, DESIGN_CONFLICT_TEXT.save);
  assert.equal(designCallableError({ code: 'failed-precondition', details: 'ai-copy-stale' }).message.includes('AI の文言が古く'), true);
  assert.equal(designCallableError({ code: 'failed-precondition', details: { reason: 'sitemap-not-approved' } }).message, DESIGN_SITEMAP_ADJUSTING_TEXT);
  assert.equal(designCallableError({ code: 'invalid-argument', details: { field: 'answers', count: 2 } }).message, '内容を確認してください（2件）');
  assert.equal(designCallableError({ code: 'functions/internal', message: 'INTERNAL' }).message.includes('接続を確かめて'), true);
  const warns = [];
  const orig = console.warn;
  console.warn = (...a) => warns.push(a);
  try {
    const r = designTransitionResult({ status: 'approved', revision: 2, duplicate: true }, { projectId: 'p1', action: 'approve' });
    assert.deepEqual(r, { status: 'approved', revision: 2, duplicate: true });
    assert.equal(warns.length, 1);
    assert.deepEqual(designTransitionResult({ status: 'draft', revision: 2 }, { projectId: 'p1', action: 'withdraw' }), { status: 'draft', revision: 2, duplicate: false });
    assert.equal(warns.length, 1);
  } finally { console.warn = orig; }
});

test('approve sends shown revision/contentHash/variant (AC-09)', () => {
  const shown = { revision: 3, contentHash: H, variant: 'creative' };
  assert.deepEqual(designApproveInput('p1', shown, null), { projectId: 'p1', action: 'approve', revision: 3, contentHash: H, variant: 'creative' });
  assert.deepEqual(designApproveInput('p1', shown, '電話で確認'), { projectId: 'p1', action: 'proxyApprove', revision: 3, contentHash: H, variant: 'creative', note: '電話で確認' });
  // 承認の hooks は approveAs で designApproveInput を送る（クライアントが要約・記録を組まない）
  const s = designSection();
  assert.match(s, /designApproveInput\(pid, shown, proxyNote\)/);
});

test('stale shown → reload message（版・ハッシュ・案が違えば送らない）', () => {
  const sum = { status: 'requested', revision: 3, contentHash: H };
  const v = { offered: ['minimal', 'creative', 'premium'] };
  assert.equal(designConflict({ revision: 3, contentHash: H, variant: 'premium' }, sum, v), null);
  assert.equal(designConflict({ revision: 2, contentHash: H, variant: 'premium' }, sum, v), 'revision');
  assert.equal(designConflict({ revision: 3, contentHash: H2, variant: 'premium' }, sum, v), 'changed');
  assert.equal(designConflict({ revision: 3, contentHash: H, variant: 'other' }, sum, v), 'variant');
  assert.equal(designConflict({ revision: 3, contentHash: H, variant: 'premium' }, sum, { offered: ['minimal'] }), 'variant');
  assert.equal(designConflict({ revision: 3, contentHash: H, variant: 'premium' }, null), 'revision');
  // hooks は不一致を DesignConflictError（最新を読み込みました）にする
  assert.match(designSection(), /if \(designConflict\(shown, sum\)\) throw new DesignConflictError\(DESIGN_CONFLICT_TEXT\.approve\)/);
});

test('sitemap reopened blocks approve/submit (AC-15)', () => {
  const sm = { status: 'approved', revision: 2, approvedRevision: 2 };
  const req = { status: 'requested', revision: 1, contentHash: H, sitemapRevision: 2 };
  assert.equal(designApproveBlock(req, sm), null);
  assert.equal(designApproveBlock(req, { ...sm, status: 'draft' }), DESIGN_SITEMAP_ADJUSTING_TEXT);
  assert.equal(designApproveBlock(req, { status: 'approved', revision: 3, approvedRevision: 3 }), DESIGN_SITEMAP_ADJUSTING_TEXT);
  assert.equal(designApproveBlock({ ...req, status: 'draft' }, sm), 'いまは承認できる状態ではありません');
  assert.equal(designSitemapOk(null, sm), true);
  assert.equal(designSitemapOk(null, null), false);
  const base = { archived: false, reqApproved: true, sitemap: sm, status: null, aiRunning: false, missingA: 0 };
  assert.equal(designSubmitBlock(base), null);
  assert.match(designSubmitBlock({ ...base, sitemap: { ...sm, status: 'draft' } }), /サイトマップ/);
  assert.match(designSubmitBlock({ ...base, missingA: 2 }), /2件/);
  assert.notEqual(designSubmitBlock({ ...base, status: 'requested' }), null);
  assert.notEqual(designSubmitBlock({ ...base, aiRunning: true }), null);
  assert.notEqual(designSubmitBlock({ ...base, archived: true }), null);
});

test('approved then sitemap changed → note derived (AC-16)', () => {
  const d = { status: 'approved', revision: 1, sitemapRevision: 2, approvedRevision: 1 };
  assert.equal(designSitemapChanged(d, { status: 'approved', revision: 2, approvedRevision: 2 }), false);
  assert.equal(designSitemapChanged(d, { status: 'draft', revision: 2, approvedRevision: 2 }), true);
  assert.equal(designSitemapChanged(d, { status: 'approved', revision: 3, approvedRevision: 3 }), true);
  assert.equal(designSitemapChanged({ ...d, status: 'requested' }, { status: 'draft', revision: 2 }), false);
  assert.equal(designSitemapChanged(null, null), false);
});

test('clientStatus/approvalSteps design waiting→approved (回帰 10・穴 5)', () => {
  const work = { sitemap: { before: { nodes: [], edges: [] }, after: { nodes: [], edges: [] } }, design: { selected: null }, qualityChecks: {}, pages: [], diagnoses: [], signage: {} };
  const p = { id: 'p1', siteName: '架空', clientName: '架空', stage: 'build' };
  const req = { projectId: 'p1', answers: {}, competitors: [], status: 'approved', analyzedAt: '2026-11-20T00:00:00.000Z', approvedAt: '2026-11-21T00:00:00.000Z' };
  const sched = { schedule: { approvedAt: '2026-11-22T00:00:00.000Z' } };
  const site = { sitemap: { ...work.sitemap, approvedAt: '2026-11-23T00:00:00.000Z' } };
  const step = (design) => approvalSteps(liveProjectView(p, req, [], work, sched, site, design)).find((s) => s.key === 'design');
  // 既存の 6 引数の呼び出し（design なし）は従来どおり: サイトマップ承認後で依頼が無い → 準備中（locked）
  assert.equal(step(undefined).status, 'locked');
  const asked = liveDesignProjectState({ status: 'requested', revision: 1, requestedAt: '2026-11-24T00:00:00.000Z', contentHash: H }, work.design);
  assert.equal(step(asked).status, 'waiting');
  assert.equal(step(asked).requestedAt, '2026-11-24T00:00:00.000Z');
  const ok = liveDesignProjectState({ status: 'approved', revision: 1, approvedRevision: 1, approvedAt: '2026-11-25T00:00:00.000Z', selected: 'premium', contentHash: H }, work.design);
  assert.equal(step(ok).status, 'approved');
  assert.equal(ok.design.selected, 'premium');
  // やり直し（draft）は承認済みにも承認待ちにもしない
  const back = liveDesignProjectState({ status: 'draft', revision: 1, approvedRevision: 1, approvedAt: '2026-11-25T00:00:00.000Z', selected: 'premium' }, { selected: null, approvedAt: 'x' });
  assert.equal(back.design.approvedAt, undefined);
  assert.equal(back.design.selected, null);
  assert.equal(step(back).status, 'locked');
  assert.equal(liveDesignProjectState(null, work.design), null);
  // 案件の段階（toProject）
  const doc = {
    id: 'p1', clientName: '', siteName: '', siteUrl: '', industry: '', accent: '', ownerUid: 'o', memberUids: [], archived: false, updatedAt: '2026-11-28T00:00:00.000Z', consult: null,
    requirements: { status: 'approved', revision: 1 }, schedule: { status: 'approved', revision: 1, approvedRevision: 1 },
    sitemap: { status: 'approved', revision: 1, approvedRevision: 1 },
  };
  assert.deepEqual([toProject(doc).progress, toProject(doc).nextAction], [38, 'デザイン要件定義を入力する']);
  assert.equal(toProject({ ...doc, design: { status: 'requested', revision: 1 } }).pendingApprovals, 1);
  assert.equal(toProject({ ...doc, design: { status: 'requested', revision: 1 } }).nextAction, 'お客様のデザイン案の採用を待つ');
  assert.equal(toProject({ ...doc, design: { status: 'approved', revision: 1 } }).progress, 52);
  // サイトマップのやり直し中でデザインが無ければサイトマップの段階のまま
  assert.equal(toProject({ ...doc, sitemap: { status: 'draft', revision: 1, approvedRevision: 1 } }).nextAction, 'サイトマップの承認を依頼する');
});

test('logout flushes design answers (回帰 11・穴 7): saveNow は待ちを書き切り、失敗が残れば false。LiveShell が待つ', async () => {
  const t = fakeTimer();
  const writes = [];
  let fail = false;
  const reg = createSaverRegistry(() => createDesignAnswersSaver({
    delayMs: 1200, timer: t.timer,
    write: async (v, base) => { writes.push([v, base]); if (fail) throw { code: 'unavailable' }; return base + 1; },
  }));
  const s = reg.get('u1', 'p1');
  s.push({ 'q-image': '誠実' }, 4);
  assert.equal(writes.length, 0);
  assert.equal(await Promise.all(reg.all().map((x) => x.saveNow())).then((r) => r.every(Boolean)), true);
  assert.deepEqual(writes, [[{ 'q-image': '誠実' }, 4]]);
  fail = true;
  s.push({ 'q-image': '誠実で明るい' }, 4);
  assert.equal(await s.saveNow(), false);
  assert.deepEqual(writes[1], [{ 'q-image': '誠実で明るい' }, 5]);
  await assert.rejects(s.beforeSubmit(4), { message: DESIGN_SAVE_FAILED_BEFORE_SUBMIT });
  reg.clear();
  assert.equal(reg.size(), 0);
  await tick();
  const shell = read('src/live/LiveShell.tsx');
  assert.match(shell, /await flushDesignSaves\(\)/);
  const repo = read('src/live/repositories.tsx');
  assert.match(repo, /designSavers\.clear\(\)/);
});

test('保存のまとめ: 競合は DesignConflictError を出し基準を戻す。応答だけ失われた保存は届いた editSeq で書き直す', async () => {
  const t = fakeTimer();
  const bases = [];
  let mode = 'ok';
  let server = { editSeq: 5, answers: {} };
  const s = createDesignAnswersSaver({
    delayMs: 1200, timer: t.timer,
    write: async (v, base) => {
      bases.push(base);
      if (mode === 'lost') { mode = 'ok'; server = { editSeq: base + 1, answers: v }; throw { code: 'deadline-exceeded' }; }
      if (base !== server.editSeq) throw { code: 'aborted', details: { conflict: true } };
      server = { editSeq: base + 1, answers: v };
      return server.editSeq;
    },
    readServer: async () => server,
  });
  mode = 'lost';
  s.push({ 'q-image': 'A' }, 5);
  await t.fire();
  await tick();
  assert.equal(s.status().error?.message.includes('接続を確かめて'), true);
  s.push({ 'q-image': 'A' }, 5);
  await s.flush();
  // 5（失われた）→ 5（競合）→ 6（届いた editSeq で書き直し）
  assert.deepEqual(bases, [5, 5, 6]);
  assert.equal(server.editSeq, 7);
  // 本当の競合（ほかの人が 9 まで進めた）
  server = { editSeq: 9, answers: { 'q-image': 'B' } };
  s.push({ 'q-image': 'C' }, 7);
  await s.flush();
  await tick();
  assert.ok(s.status().error instanceof DesignConflictError);
  assert.equal(s.status().idle, true);
});

test('proxy note pre-check uses cleanProxyNote（表示用。正はサーバー）', () => {
  const raw = '電話で\r\n確認‮済み\t';
  const r = designProxyNote(raw);
  assert.deepEqual(r, { note: cleanProxyNote(raw) });
  assert.deepEqual(designProxyNote('  \u0000 '), { error: '代理で承認する理由を入力してください' });
  assert.ok('error' in designProxyNote('あ'.repeat(201)));
  assert.ok('error' in designReasonNote(''));
  assert.deepEqual(designReasonNote(' 色を直します '), { note: '色を直します' });
  assert.match(designSection(), /designProxyNote\(raw\)/);
});

test('回答の正規化: longtext は CRLF→LF・TAB→空白・ほかの C0／向き制御を除く。text は 1 行。空はキーを省く・不正は送らない', () => {
  assert.equal(normalizeDesignAnswer('longtext', 'a\r\nb\rc\td\u0001e‮f'), 'a\nb\nc def');
  assert.equal(normalizeDesignAnswer('text', 'a\r\nb\tc\u0007d⁦'), 'a b cd');
  assert.deepEqual(normalizeDesignAnswers({ 'q-image': '  ', 'q-brand': '緑', 'q-unknown': 'x', 'q-design-sp': 1 }), { 'q-brand': '緑' });
  assert.deepEqual(designAnswersForSave({ 'q-design-dislike': '暗い\r\n小さい' }), { ok: true, answers: { 'q-design-dislike': '暗い\n小さい' } });
  assert.deepEqual(designAnswersForSave({ 'q-image': 'あ'.repeat(121) }), { ok: false, count: 1 });
  assert.equal(designAnswersForSave({ 'q-design-sp': 'あ'.repeat(600) }).ok, true);
});

test('文書の読み取り: 要約・回答・版（色は #RRGGBB 以外を既定に。accent は不正なら落とす）', () => {
  assert.equal(designSummaryOf({ status: 'x', revision: 1 }), null);
  assert.deepEqual(designSummaryOf({ status: 'approved', revision: 2, approvedRevision: 2, selected: 'premium', approvedVia: 'proxy', sitemapRevision: 3, selectedX: 1 }),
    { status: 'approved', revision: 2, sitemapRevision: 3, approvedRevision: 2, approvedVia: 'proxy', selected: 'premium' });
  assert.equal(designSummaryOf({ status: 'approved', revision: 1, selected: 'bad' }).selected, undefined);
  assert.deepEqual(designRequirementsDoc(null), { answers: {}, answerMeta: {}, editSeq: 0, savedByName: '' });
  const r = designRequirementsDoc({ answers: { 'q-image': 'A', 'q-x': 'B' }, answerMeta: { 'q-image': { at: '2026-11-29T00:00:00.000Z', byUid: 'u1' }, 'q-x': {} }, editSeq: 3, savedByName: '架空' });
  assert.deepEqual(r.answers, { 'q-image': 'A' });
  assert.deepEqual(Object.keys(r.answerMeta), ['q-image']);
  assert.equal(r.editSeq, 3);
  const meta = { label: 'L', name: 'N', tagline: 'T', description: 'D', palette: ['#112233', 'url(x)', '#AABBCC', '#000000'], fonts: 'F' };
  const v = designVersionDoc({
    revision: 2, contentHash: H, templateVersion: 'dsg-tpl@1', offered: ['minimal', 'bogus', 'premium'], copySource: 'ai',
    variants: { minimal: { meta, ctx: { siteName: 'S', accent: 'red' } }, premium: { meta, ctx: { siteName: 'S', accent: '#123456' } } }, basis: { sitemapRevision: 1, answersSeq: 4 },
  });
  assert.deepEqual(v.offered, ['minimal', 'premium']);
  assert.equal(v.variants.minimal.ctx.accent, undefined);
  assert.equal('accent' in v.variants.minimal.ctx, false);
  assert.equal(v.variants.premium.ctx.accent, '#123456');
  assert.notEqual(v.variants.minimal.meta.palette[1], 'url(x)');
  assert.match(v.variants.minimal.meta.palette[1], /^#[0-9A-Fa-f]{6}$/);
  assert.equal(designVersionDoc({ revision: 0, contentHash: H }), null);
  const cv = clientDesignView({ status: 'approved', revision: 2, approvedRevision: 2, selected: 'premium', approvedVia: 'proxy' }, v);
  assert.equal(cv.kind, 'shown');
  assert.equal(cv.selected, 'premium');
  assert.equal(cv.approvedVia, 'proxy');
  assert.equal(clientDesignView({ status: 'requested', revision: 3 }, v).kind, 'none');
});

test('requestDesignCopy の入力: 真の印だけ送る', () => {
  assert.deepEqual(designCopyRequestInput('p1', 'r1', { regenerate: false, replaceCopy: true, confirmReplace: true }), { projectId: 'p1', requestId: 'r1', replaceCopy: true, confirmReplace: true });
  assert.deepEqual(designCopyRequestInput('p1', 'r1', {}), { projectId: 'p1', requestId: 'r1' });
});

/* ---------- 修正の束（2026-11-29 レビュー・QA の FE） ---------- */

test('CX-F2: 取り下げ・やり直しは表示した revision で送る。今の要約と違えば DesignConflictError、遷移後の同じ revision は再送', () => {
  assert.equal(designBackPlan('withdraw', { status: 'requested', revision: 3 }, 3), 'send');
  assert.equal(designBackPlan('reopen', { status: 'approved', revision: 3 }, 3), 'send');
  // ダイアログを開いている間に、ほかの人が取り下げ→再依頼（r3→r4）
  assert.throws(() => designBackPlan('withdraw', { status: 'requested', revision: 4 }, 3), (e) => e instanceof DesignConflictError && e.message === DESIGN_CONFLICT_TEXT.submit);
  assert.throws(() => designBackPlan('reopen', { status: 'approved', revision: 4 }, 3), DesignConflictError);
  // 応答だけ失われた後の押し直し（要約は遷移後・同じ revision）→ サーバーへ送り、duplicate で受ける
  assert.equal(designBackPlan('withdraw', { status: 'draft', revision: 3 }, 3), 'replay');
  assert.equal(designBackPlan('reopen', { status: 'draft', revision: 3 }, 3), 'replay');
  assert.throws(() => designBackPlan('withdraw', { status: 'approved', revision: 3 }, 3), /承認待ちの間だけ/);
  assert.throws(() => designBackPlan('reopen', { status: 'requested', revision: 3 }, 3), /承認の後だけ/);
  assert.throws(() => designBackPlan('withdraw', null, 3), /承認待ちの間だけ/);
  const sec = designSection();
  assert.match(sec, /designBackPlan\(action, /);
  assert.match(sec, /transition\(action, \{ revision: shownRevision, note: n\.note \}\)/);
  assert.doesNotMatch(sec, /revision: sum!\.revision/);
});

test('CX-F3: 検査で送らなかった入力はログアウト・依頼を止める。正しい値を預ける・手放すと外れる', async () => {
  const t = fakeTimer();
  const writes = [];
  const s = createDesignAnswersSaver({ delayMs: 1200, timer: t.timer, write: async (v, base) => { writes.push(v); return base + 1; } });
  s.reject('内容を確認してください（1件）');
  assert.equal(s.rejected(), '内容を確認してください（1件）');
  assert.equal(await s.saveNow(), false, '送っていない入力がある間はログアウトを止める');
  await assert.rejects(s.beforeSubmit(1), { message: DESIGN_SAVE_FAILED_BEFORE_SUBMIT });
  assert.equal(writes.length, 0);
  s.push({ 'q-image': '誠実' }, 1);
  assert.equal(s.rejected(), null);
  assert.equal(await s.saveNow(), true);
  s.reject('内容を確認してください（2件）');
  s.reject(null);
  assert.equal(await s.saveNow(), true);
  s.reject('x');
  s.reset();
  assert.equal(s.rejected(), null);
  await tick();
  const sec = designSection();
  assert.match(sec, /saver\.reject\(reason\)/);
  const page = read('src/live/pages/LiveDesignRequirementsPage.tsx');
  assert.match(page, /actionsRef\.current\.dropRejected\(\)/, '画面を離れたら手放す');
});

test('CR-1: 使われていない入力欄の待ちの登録を置かない', () => {
  const repo = read('src/live/repositories.tsx');
  assert.doesNotMatch(repo, /registerDesignEditorFlush|designEditorFlushers/);
});

test('CR-2: サーバーの理由（DesignReason・requestDesignCopy）を利用者向けの文言にする（state の汎用文に落とさない）', () => {
  const generic = designCallableError({ code: 'failed-precondition', details: { reason: 'state' } }).message;
  for (const reason of ['answers-missing', 'revision-limit', 'copy-exists', 'confirm-replace-required', 'design-req-incomplete', 'sitemap-version-mismatch', 'ai-disabled', 'job-running', 'archived', 'req-not-approved', 'ai-copy-stale', 'version-changed']) {
    const m = designCallableError({ code: 'failed-precondition', details: { reason } }).message;
    assert.notEqual(m, generic, reason);
    assert.doesNotMatch(m, /[a-z]+-[a-z]+/, `${reason}: コードをそのまま出さない`);
  }
});

test('CR-2b: ピンの resource-exhausted（pin-limit / pin-limit-key / rate）が AI の文言にならない（pinCallableError。designCallableError の resource-exhausted は AI のまま）', async () => {
  const ai = designCallableError({ code: 'resource-exhausted' }).message;
  assert.match(ai, /AI の利用回数/);
  const { pinCallableError } = await import('../../src/live/designPins.ts');
  for (const reason of ['pin-limit', 'pin-limit-key', 'rate']) {
    const m = pinCallableError({ code: 'resource-exhausted', details: { reason } }).message;
    assert.notEqual(m, ai, reason);
    assert.doesNotMatch(m, /AI/, reason);
  }
});
