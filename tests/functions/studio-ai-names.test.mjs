// スタジオ AI の既知名マスク（IMPL_PLAN U2・SO-TEST-05・SO-SEC-12/13/14）。npm run test:functions からだけ動く。AI・Stitch・サイト取得は Stub
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, freq, get, makeLog, reset, seed, T } from './design-fixture.mjs';

const h = freq('./lib/studioAi/handlers.js');
const { handleStudioTask, STUDIO_MASK_VERSION } = freq('./lib/studioAi/worker.js');
const { studioRedactUsesKnownNames, redactForAi } = freq('./lib/studioAi/page.js');
const { buildNameMatchers } = freq('./lib/ai/shared/nameMask.js');
const { mockPricing } = freq('./lib/present/task.js');

const PAGE = 'projects/p1/studioAiPages/a-shop';
// 登録名のカナリア（項目ごとに別の名前）。屋号 TEST SHOP は残る
const CANARY = ['蒼井担当', '紅林顧客', '黄瀬承認', '碧海開発', '橙山社内'];
const BRIEF = {
  summary: '要約', goal: '目的', audience: '対象', mustKeep: ['ロゴ'], impressions: ['誠実'], colorPolicy: 'change', brandColor: '#2F6FDE',
  imagery: 'photo', density: 'glance', device: 'both', sections: ['ヒーロー', '特長'], directions: ['a', 'b', 'c'],
};
const HTML_OK = '<!DOCTYPE html><html><head><title>t</title></head><body><main><h1>見出し</h1></main></body></html>';
const SITE = `<html><body><h1>今のページ</h1><p>担当 ${CANARY[0]} 連絡 ${CANARY[1]} 屋号 TEST SHOP 電話 03-9999-0000 mail@site.example https://site.example/a bare-site.example.co.jp</p></body></html>`;
const rid = (n) => `req-${String(n).padStart(16, '0')}`;
let w;

async function world(o = {}) {
  await reset(); await seed();
  const log = makeLog();
  w = { o, log, flags: { mode: 'internal', allowlist: ['p1'] }, q: [], claude: [], stitch: [], n: 0, tok: 0 };
  // 5 つの出所に登録名を置く: ① contactName ② ownerUid ③ memberUids ④ お客様アカウント ⑤ 承認の actorName
  await db.doc('projects/p1').update({ client: { contactName: CANARY[0] }, ownerUid: 'own', memberUids: ['devA', 'off'], siteName: 'TEST SHOP' });
  await db.doc('accounts/own').set({ schemaVersion: 1, status: 'active', email: 'own@x.example', role: 'admin', name: CANARY[4] });
  await db.doc('accounts/devA').update({ name: CANARY[3] });
  await db.doc('accounts/cli').update({ name: CANARY[1] });
  await db.doc('projects/p1/approvals/requirements-r2-approve').update({
    actorName: CANARY[2],
    answers: { 'q-strength': `担当は${CANARY[0]}、承認は${CANARY[2]}。TEST SHOP の強み`, 'q-contact': `電話 03-1234-5678 taro@corp.example https://corp.example/x corp-bare.co.jp ${CANARY[3]}` },
  });
  await db.doc('projects/p1/design/requirements').set({ editSeq: 3, answers: { 'q-image': `誠実 ${CANARY[4]} さんの好み`, 'q-design-ref': `${CANARY[1]} が選んだ` } });
  const nd = (id, label, path, kind) => ({ id, position: { x: 0, y: 0 }, data: { label, path, kind } });
  await db.doc('projects/p1/sitemapVersions/r1').update({ before: { nodes: [nd('b-shop', 'ショップ', '/shop', 'section')], edges: [] } });
  const tasks = { enqueue: async (p) => { w.q.push(p); return 'enqueued'; } };
  const claude = {
    brief: async (i) => { w.claude.push(['brief', i]); return { ok: true, value: o.brief ?? BRIEF, usage: { inputTokens: 1, outputTokens: 1 }, costMicroUsd: 1000, durationMs: 1 }; },
    check: async (i) => { w.claude.push(['check', i]); return { ok: true, value: { reflects: 'ok', concerns: [], unknownFacts: [] }, usage: { inputTokens: 1, outputTokens: 1 }, costMicroUsd: 1000, durationMs: 1 }; },
    worstCase: () => ({ inputTokens: 1, outputTokens: 1, model: 'm' }),
  };
  const stitch = {
    worstJpyPerCall: () => 50,
    generate: async (input, hooks) => {
      w.stitch.push(input);
      const r = await hooks.reserveUnit(1);
      if (!r.ok) return { ok: false, code: r.code, sent: false, httpStatus: null, units: 0, durationMs: 1 };
      if (w.o.stitchFail?.includes(input.index)) return { ok: false, code: 'stitch-failed', sent: true, httpStatus: 500, units: 1, durationMs: 1 };
      return { ok: true, units: 1, durationMs: 1, screen: { html: HTML_OK, screenshot: null, visibleText: `見える文字 ${CANARY[0]} 連絡 03-0000-0000`, tailwindConfig: null } };
    },
  };
  // db: getAll を失敗させられる（既知名の出所の ③ を読めなくする）
  const failGetAll = { n: 0, from: Infinity };
  w.failGetAll = failGetAll;
  const dbx = new Proxy(db, { get: (t, k) => (k === 'getAll' ? (...a) => { failGetAll.n += 1; if (failGetAll.n >= failGetAll.from) throw new Error('unreadable'); return t.getAll(...a); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  w.deps = {
    db: dbx, now: () => T, newToken: () => `tok-${(w.tok += 1)}`, log: log.logger, flags: () => w.flags, tasks,
    runtime: async () => ({ claude, stitch, pricing: mockPricing({ claudeJpy: 10, stitchJpy: 50, stitchUnits: 1 }), compileAfterCss: async () => '' }),
    fetchPage: async () => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from(SITE) }),
  };
  const startDeps = { db, now: () => T, log: log.logger, flags: () => w.flags, cost: () => ({ ok: true, params: { jpyPerUsd: 160, stitchJpyPerScreen: 50 } }), tasks };
  w.start = async (scope = 'all') => {
    const style = (await db.doc('projects/p1/studioAi/style').get()).data();
    const out = await h.handleStartRun({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-shop', requestId: rid(w.n += 1), scope, expect: { sitemapRevision: 1, styleVersion: style?.version ?? null } } }, startDeps);
    w.runId = out.runId; return out.runId;
  };
  w.drain = async () => { while (w.q.length) await handleStudioTask(w.q.shift(), w.deps); };
  return w;
}
const run = async () => (await db.doc(`projects/p1/studioAiRuns/${w.runId}`).get()).data();
/** 外へ出た文字（Claude の入力と Stitch の入力の全部）。名前の漏れはここで数える */
const sent = () => JSON.stringify([w.claude, w.stitch]);
const sentOf = (kind) => JSON.stringify(w.claude.filter((c) => c[0] === kind));
const noCanary = (text, label) => { for (const c of CANARY) assert.ok(!text.includes(c), `${label}: ${c} が外へ出た`); };
beforeEach(() => { w = undefined; });

test('SO-TEST-05: 送信の全部（Claude brief・check・Stitch）で登録名のカナリア 0・屋号は残る・メール/電話/URL/裸ドメイン/clientName/siteUrl 0', async () => {
  await world(); await w.start(); await w.drain();
  assert.equal((await run()).state, 'ready');
  assert.ok(w.claude.some((c) => c[0] === 'brief') && w.claude.some((c) => c[0] === 'check') && w.stitch.length === 3, '3 つとも実際に呼んだ');
  noCanary(sent(), '送信の全部');
  assert.ok(sentOf('brief').includes('[氏名]'), '名前は [氏名]');
  assert.ok(sentOf('brief').includes('TEST SHOP'), '屋号は残る');
  for (const bad of ['03-1234-5678', '03-9999-0000', 'taro@corp.example', 'mail@site.example', 'https://corp.example', 'https://site.example', 'corp-bare.co.jp', 'bare-site.example.co.jp', '株式会社テスト', 'test.example']) {
    assert.ok(!JSON.stringify(w.claude.filter((c) => c[0] === 'brief')).includes(bad), `brief 入力に ${bad}`);
    assert.ok(!sent().includes(bad), `送信の全部に ${bad}`);
  }
});

test('SO-TEST-05 使い回し: マスク前に作った brief・本文・見出しを保存してから scope=failed → 外へ出る文字にカナリア 0（Stitch・check とも）', async () => {
  await world({ stitchFail: [2] }); await w.start(); await w.drain();
  assert.equal((await run()).state, 'partial');
  await db.doc(`${PAGE}/studioAiParts/brief`).update({
    'brief.summary': `要約 ${CANARY[0]}`, 'brief.mustKeep': [`ロゴ ${CANARY[1]}`], 'brief.sections': [`特長 ${CANARY[2]}`], siteText: `本文 ${CANARY[3]} mail@site.example`, kids: [`見出し ${CANARY[4]}`],
  });
  w.claude.length = 0; w.stitch.length = 0; w.o.stitchFail = [];
  await w.start('failed'); await w.drain();
  assert.equal((await run()).state, 'ready'); assert.equal(w.claude.filter((c) => c[0] === 'brief').length, 0, 'brief は呼び直していない（使い回した）');
  assert.equal(w.stitch.length, 1);
  noCanary(sent(), '使い回しの送信');
  assert.ok(!sent().includes('mail@site.example'));
  noCanary(JSON.stringify((await get(`${PAGE}/studioAiParts/brief`))), '保存し直した brief');
});

test('maskVersion: マスク前の brief（maskVersion 無し）は使い回さず、失敗分だけの作り直しは外へ送る前に閉じる（AI 0 回）', async () => {
  await world({ stitchFail: [2] }); await w.start(); await w.drain();
  assert.equal((await get(`${PAGE}/studioAiParts/brief`)).basis.maskVersion, STUDIO_MASK_VERSION);
  await db.doc(`${PAGE}/studioAiParts/brief`).update({ 'basis.maskVersion': require_undefined() });
  w.claude.length = 0; w.stitch.length = 0; w.o.stitchFail = [];
  await w.start('failed'); await w.drain();
  const r = await run(); assert.equal(r.state, 'failed'); assert.equal(r.errorCode, 'basis-changed');
  assert.equal(w.claude.length, 0); assert.equal(w.stitch.length, 0);
});
function require_undefined() { return freq('firebase-admin/firestore').FieldValue.delete(); }

test('fail-closed（brief 段）: 既知名の出所を 1 つ読めない → AI 0 回・Stitch 0 回・予約 0・run は ai-names-unavailable', async () => {
  await world(); w.failGetAll.from = 1;
  await w.start(); await w.drain();
  const r = await run();
  assert.equal(r.state, 'failed'); assert.equal(r.errorCode, 'ai-names-unavailable');
  assert.equal(w.claude.length, 0, 'Claude 0 回'); assert.equal(w.stitch.length, 0, 'Stitch 0 回');
  assert.equal(r.spentJpy, 0); assert.equal(r.reservedJpy, 0);
  assert.ok(w.log.logs.some((l) => l[1] === 'studio.names' && l[2].errorCode === 'ai-names-unavailable'));
  noCanary(JSON.stringify(w.log.logs), 'ログ');
});

test('fail-closed（variant 段）: brief 後に出所を読めなくなる → Stitch・check 0 回・案は ai-names-unavailable・予約は返金（reserved 0・spent は brief の 10 だけ）', async () => {
  await world(); w.failGetAll.from = 2;
  await w.start(); await w.drain();
  const r = await run();
  assert.equal(w.claude.filter((c) => c[0] === 'brief').length, 1);
  assert.equal(w.claude.filter((c) => c[0] === 'check').length, 0); assert.equal(w.stitch.length, 0);
  assert.equal(r.state, 'failed'); assert.equal(r.errorCode, 'ai-names-unavailable');
  assert.equal(r.reservedJpy, 0); assert.equal(r.spentJpy, 10);
});

test('fail-closed: 案件の文書が無い → AI を呼ばない', async () => {
  await world(); await w.start(); await db.doc('projects/p1').delete();
  await w.drain();
  assert.equal(w.claude.length, 0); assert.equal(w.stitch.length, 0);
});

test('配線確認 studioRedactUsesKnownNames()・redactForAi は 登録名を伏せ、電話・メール・裸ドメインも伏せる（順序: redact → ドメイン → 名前 → 上限）', () => {
  assert.equal(studioRedactUsesKnownNames(), true);
  const m = buildNameMatchers(['山田 太郎'], []);
  const out = redactForAi('山田 太郎 03-1111-2222 a@b.example c.example.jp', 100, m);
  assert.ok(!/山田|太郎|03-1111|a@b|c\.example/.test(out), out);
  assert.equal(redactForAi('山田太郎山田太郎', 5, m).length <= 5, true);
  assert.equal(redactForAi(5, 10, m), '');
});
