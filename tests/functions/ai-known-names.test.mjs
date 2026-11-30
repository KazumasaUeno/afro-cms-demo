// 既知名マスクのサーバー側（U-2。docs/design/AI_SEND_REDACTION_POLICY.md §5 U-2・§6.1 NM-6・§6.2 KN-1〜KN-4）。
// - NM-6: payload 3 経路（サイトマップ・デザイン・要件定義書）の組み立て関数に nameMatcher を渡すと登録名が無い
// - KN-1/KN-2: collectKnownNames(db, projectId, project, approval) の 5 出所・同じ案件だけ（テナント越境しない）
// - KN-3: worker のログに名前が出ない・件数（knownNames）は出る
// - KN-4: worker（サイトマップ・デザイン・要件定義書）が Anthropic へ送る値（Stub のクライアントが受け取った params）に登録名が無い。
//   裸のドメインはサイトマップ（U-1）とデザイン（DS-16）で確かめる。要件定義書の経路のドメイン（U-3）は今回の範囲外なので見ない
// npm run test:functions（emulators:exec）からだけ動く。Admin SDK（Firestore エミュレータ）で直接呼ぶ。外部 API は呼ばない（クライアントは Stub）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, freq, fullAnswers, get, makeLog, reset, seed as seedDesign, T } from './design-fixture.mjs';

const lib = (p) => freq(`./lib/ai/${p}.js`);
const { collectKnownNames } = lib('knownNames');
const { buildNameMatchers, maskKnownNames } = lib('shared/nameMask');
const { buildSitemapPayload, beforeTreeFromNav } = lib('sitemapPayload');
const { buildDesignPayload } = lib('designPayload');
const { buildPayload, DEFAULT_AI_CONFIG } = lib('generateDraft');
const { handleRequestSitemap } = lib('sitemapRequest');
const { handleSitemapTask } = lib('sitemapTask');
const { createSitemapGenerator } = lib('generateSitemap');
const { handleRequestDesignCopy } = lib('designRequest');
const { handleDesignTask } = lib('designTask');
const { createDesignCopyGenerator, designConfigKey } = lib('generateDesignCopy');
const { handleRequestDraft } = lib('request');
const { handleTask } = lib('task');
const { createGenerator } = lib('generatePort');
const { configHash } = lib('shared/answersHash');

/** 架空の名前（実在の個人の情報を使わない）。5 出所に 1 件ずつ＋別案件のお客様 */
const N = {
  contact: '山田 架空子', // projects/p1.client.contactName
  owner: '佐藤 架空男', // accounts/own.name（ownerUid）
  member: '鈴木 架空美', // accounts/devA.name（memberUids）
  client: '高橋 架空次', // accounts/cli.name（projectId == p1・role client）
  actor: '田中 架空代', // approvals の actorName
};
const OTHER = '伊藤 越境子'; // accounts/cli2（projectId == p2）。集めない
const REGISTERED = Object.values(N);
const DOMAIN = 'partner-sample.example.co.jp';
const ZEN_DOMAIN = 'ＳＨＯＰ．ＥＸＡＭＰＬＥ．ＪＰ';
const RID = '7c3e1a2b-4d5f-4a6b-8c9d-0e1f2a3b4c5d';
const ON = { mode: 'on', allowlist: [] };
const KEY = 'stub' + '-key-canary-names-0000';

/** 名前の表記（フルネームの 3 形と、2 文字以上の部分）が文字列に無い */
function assertNoNames(s, names, where) {
  const folded = s.normalize('NFKC');
  for (const n of names) {
    const parts = n.split(' ');
    for (const form of [n, parts.join(''), parts.join('　'), ...parts.filter((p) => p.length >= 2)]) {
      assert.ok(!folded.includes(form.normalize('NFKC')), `${where}: 「${form}」が残っている`);
    }
  }
}
function assertNoDomains(s, where) {
  const folded = s.normalize('NFKC').toLowerCase();
  for (const d of [DOMAIN, ZEN_DOMAIN, 'kocoro-client.jp']) assert.ok(!folded.includes(d.normalize('NFKC').toLowerCase()), `${where}: ${d} が残っている`);
}
const namesOf = (r) => (Array.isArray(r) ? r : Array.isArray(r?.names) ? r.names : []).map((x) => String(x).normalize('NFKC').trim());

/** 失敗させるクライアント（送った params を記録して upstream で落とす。外部 API は呼ばない） */
const capturingClient = (seen) => () => ({
  create: async (params) => { seen.push(params); throw Object.assign(new Error('stub stop'), { status: 500 }); },
});

let log;
let clock;
let enqueued;
beforeEach(async () => {
  log = makeLog(); clock = T; enqueued = [];
  await reset();
});

/* ---------- 5 出所の種（サイトマップ・KN-1〜KN-3） ---------- */

async function seedNames({ withOther = true } = {}) {
  const acct = (uid, role, name, o = {}) => db.doc(`accounts/${uid}`).set({ schemaVersion: 1, status: 'active', email: `${uid}@x.example`, role, name, ...o });
  await Promise.all([
    acct('adm', 'admin', '管理者'),
    acct('own', 'developer', N.owner),
    acct('devA', 'developer', N.member),
    acct('cli', 'client', N.client, { projectId: 'p1' }),
    ...(withOther ? [acct('cli2', 'client', OTHER, { projectId: 'p2' })] : []),
  ]);
  await db.doc('projects/p1').set({
    schemaVersion: 1, name: '案件 架空', ownerUid: 'own', memberUids: ['devA'], archived: false,
    client: { contactName: N.contact },
    requirements: { status: 'approved', revision: 2, approvalId: 'requirements-r2-approve' },
  });
  await db.doc('projects/p1/approvals/requirements-r2-approve').set({
    schemaVersion: 1, kind: 'requirements', action: 'approve', revision: 2, side: 'client', actorName: N.actor,
    answers: {
      'q-url': 'https://www.kocoro-client.jp/',
      'q-purpose': `担当は${N.contact.replace(' ', '')}様。${N.owner}さんと${N.member}さんが作る`,
      'q-issue': `${N.client}様の確認待ち。承認は${N.actor}さん。参考 ${DOMAIN}`,
      'q-improve': `${ZEN_DOMAIN} と同じ導線。${OTHER}さんの案件とは別`,
    },
    proposal: {
      version: 2, summary: `${N.contact}様の要望 ${DOMAIN}`, points: [{ title: `${N.member}さんの論点` }],
      draft: { goal: '問い合わせ', target: `${N.client}様の顧客`, contents: '', features: '' },
    },
  });
}

test('KN-1: collectKnownNames は client.contactName・owner・member・お客様アカウント・承認の actorName の 5 出所を集める', async () => {
  await seedNames();
  const project = await get('projects/p1');
  const approval = await get('projects/p1/approvals/requirements-r2-approve');
  const names = namesOf(await collectKnownNames(db, 'p1', project, approval));
  for (const [src, n] of Object.entries(N)) assert.ok(names.includes(n), `${src}: ${n} が無い（${names.length} 件）`);
});

test('KN-2: 別の案件のお客様アカウントの名前は集めない（テナント越境しない）', async () => {
  await seedNames();
  const project = await get('projects/p1');
  const approval = await get('projects/p1/approvals/requirements-r2-approve');
  const names = namesOf(await collectKnownNames(db, 'p1', project, approval));
  assert.ok(!names.includes(OTHER), '別案件（p2）のお客様の名前を集めた');
  assert.ok(!names.includes('管理者'), '担当外の admin の名前は出所に無い');
});

/* ---------- NM-6: payload 3 経路 ---------- */

test('NM-6: nameMatcher を渡したサイトマップ・デザイン・要件定義書の payload に登録名が無い（[氏名] になる）', () => {
  const matcher = buildNameMatchers(REGISTERED, ['株式会社テスト', 'TEST SHOP']);
  assert.equal(maskKnownNames(`${N.contact}様`, matcher), '[氏名]様');
  const text = `担当 ${N.contact}・${N.owner}さん・${N.member}・${N.client}様・${N.actor}`;

  const before = beforeTreeFromNav([{ text: `${N.member.replace(' ', '')}の部屋`, path: '/room' }, { text: '会社概要', path: '/about' }]);
  const smap = buildSitemapPayload({
    proposal: { version: 2, summary: text, points: [{ title: text }], draft: { goal: text, target: '', contents: '', features: '' } },
    answers: { 'q-purpose': text, 'q-target': [text], 'q-issue': text },
    before,
    nameMatcher: matcher,
  });
  const smapJson = JSON.stringify(smap);
  assertNoNames(smapJson, REGISTERED, 'sitemap payload');
  assert.match(smapJson, /\[氏名\]/);

  const node = (id, label, path, kind, reason) => ({ id, position: { x: 0, y: 0 }, data: { label, path, kind, ...(reason ? { reason } : {}) } });
  const { payload: dsgn } = buildDesignPayload({
    projectId: 'p1',
    project: { clientName: '株式会社テスト', siteName: 'TEST SHOP', siteUrl: 'https://test.example', industry: '飲食', accent: '#2F6FDE' },
    proposal: { version: 2, summary: text, draft: { goal: text, target: text, contents: text } },
    hearing: { 'q-purpose': text, 'q-target': text, 'q-strength': text },
    designAnswers: { ...fullAnswers(), 'q-image': text, 'q-design-dislike': text },
    sitemapAfter: { nodes: [node('a-home', 'トップ', '/', 'home'), node('a-shop', 'ショップ', '/shop', 'section', text)], edges: [{ id: 'e1', source: 'a-home', target: 'a-shop' }] },
    nameMatcher: matcher,
  });
  const dsgnJson = JSON.stringify(dsgn);
  assertNoNames(dsgnJson, REGISTERED, 'design payload');
  assert.match(dsgnJson, /\[氏名\]/);

  const req = buildPayload({
    answers: { 'q-purpose': [text], 'q-issue': text, 'q-improve': [text] },
    siteFacts: null, siteText: `本文 ${text}`, competitorHosts: [], config: DEFAULT_AI_CONFIG,
    nameMatcher: matcher,
  });
  const reqJson = JSON.stringify(req);
  assertNoNames(reqJson, REGISTERED, 'requirements payload');
  assert.match(reqJson, /\[氏名\]/);
});

/* ---------- KN-3・KN-4: サイトマップの worker ---------- */

async function runSitemapWorker() {
  await seedNames();
  const out = await handleRequestSitemap(
    { auth: auth('devA'), data: { projectId: 'p1', requestId: RID } },
    { db, now: () => clock, flags: () => ON, enqueue: async (t) => { enqueued.push(t); }, log: log.logger },
  );
  assert.equal(out.state, 'queued');
  clock += 1_000;
  const seen = [];
  await handleSitemapTask(enqueued.at(-1), {
    db, now: () => clock, flags: () => ON, apiKey: () => KEY, log: log.logger,
    createGenerator: (key) => createSitemapGenerator(key, { now: () => clock, makeClient: capturingClient(seen) }),
    siteNav: async () => ({
      navItems: [{ text: `${N.owner.replace(' ', '')}のブログ`, path: '/blog' }, { text: DOMAIN, path: '/partner' }, { text: '会社概要', path: '/about' }],
      siteFetch: 'ok',
    }),
  });
  assert.equal(seen.length, 1, 'Stub のクライアントが 1 回呼ばれる');
  return seen[0];
}

test('KN-4（サイトマップ）: worker が送る params に登録名・裸のドメイン・お客様のホスト名が無い', async () => {
  const params = await runSitemapWorker();
  const sent = JSON.stringify(params.messages);
  assertNoNames(sent, REGISTERED, 'sitemap worker');
  assertNoDomains(sent, 'sitemap worker');
  assert.match(sent, /\[氏名\]/, '名前は [氏名] に置き換えて送る');
  assert.match(sent, /\[URL\]/);
});

test('KN-3: worker のログに名前の文字列が出ない・件数（knownNames）は出る', async () => {
  await runSitemapWorker();
  const json = JSON.stringify(log.logs);
  assertNoNames(json, [...REGISTERED, OTHER], 'logs');
  const counts = log.logs.map((l) => l[2]?.knownNames).filter((v) => v !== undefined);
  assert.ok(counts.length >= 1, 'knownNames の件数がログに無い');
  for (const c of counts) assert.ok(Number.isInteger(c) && c > 0, `knownNames は件数（${c}）`);
});

/* ---------- KN-4: デザインの worker ---------- */

test('KN-4（デザイン）: worker が送る params に登録名・裸のドメインが無い', async () => {
  await seedDesign();
  await Promise.all([
    db.doc('accounts/own').set({ schemaVersion: 1, status: 'active', email: 'own@x.example', role: 'developer', name: N.owner }),
    db.doc('accounts/devA').update({ name: N.member }),
    db.doc('accounts/cli').update({ name: N.client }),
    db.doc('accounts/cli2').update({ name: OTHER }),
    db.doc('projects/p1').update({ ownerUid: 'own', client: { contactName: N.contact } }),
    db.doc('projects/p1/approvals/requirements-r2-approve').update({
      actorName: N.actor,
      answers: { 'q-strength': `${N.contact}様の焙煎 ${DOMAIN}`, 'q-target': `${N.client}様の地域`, 'q-cv': '' },
    }),
  ]);
  await db.doc('projects/p1/design/requirements').set({
    schemaVersion: 1, editSeq: 3,
    answers: { ...fullAnswers(), 'q-image': `${N.owner}さんと${N.member}さんの好み`, 'q-design-dislike': `${N.actor}さんが嫌う ${ZEN_DOMAIN}` },
  });
  const out = await handleRequestDesignCopy(
    { auth: auth('devA'), data: { projectId: 'p1', requestId: RID } },
    { db, now: () => clock, flags: () => ON, configHash: () => configHash(designConfigKey()), enqueue: async (t) => { enqueued.push(t); }, log: log.logger },
  );
  assert.equal(out.state, 'queued');
  clock += 1_000;
  const seen = [];
  await handleDesignTask(enqueued.at(-1), {
    db, now: () => clock, flags: () => ON, apiKey: () => KEY, log: log.logger,
    createGenerator: (key) => createDesignCopyGenerator(key, { now: () => clock, makeClient: capturingClient(seen) }),
  });
  assert.equal(seen.length, 1);
  const sent = JSON.stringify(seen[0].messages);
  assertNoNames(sent, REGISTERED, 'design worker');
  assertNoDomains(sent, 'design worker');
  assert.match(sent, /\[氏名\]/);
  assertNoNames(JSON.stringify(log.logs), [...REGISTERED, OTHER], 'design logs');
});

/* ---------- KN-4: 要件定義書の worker ---------- */

test('KN-4（要件定義書）: worker が送る params に登録名が無い（ドメインは U-3 で範囲外）', async () => {
  const acct = (uid, role, name, o = {}) => db.doc(`accounts/${uid}`).set({ schemaVersion: 1, status: 'active', email: `${uid}@x.example`, role, name, ...o });
  await Promise.all([acct('adm', 'admin', '管理者'), acct('own', 'developer', N.owner), acct('devA', 'developer', N.member), acct('cli', 'client', N.client, { projectId: 'p1' }), acct('cli2', 'client', OTHER, { projectId: 'p2' })]);
  await db.doc('projects/p1').set({
    ownerUid: 'own', memberUids: ['devA'], archived: false, client: { contactName: N.contact },
    requirements: { status: 'draft', revision: 0 },
  });
  await db.doc('projects/p1/requirements/current').set({ answers: {
    'q-url': 'https://www.shop.example/', 'q-purpose': [`${N.contact}様の問い合わせを増やしたい`],
    'q-issue': `${N.owner}さんと${N.member}さんが見づらいと言う。${N.client}様も`, 'q-improve': ['スマホ表示'],
    'q-infra': '管理会社', 'q-competitor': ['https://rival.example/'],
  } });
  const out = await handleRequestDraft(
    { auth: auth('devA'), data: { projectId: 'p1', requestId: RID } },
    { db, now: () => clock, flags: () => ON, configHash: () => configHash({ model: 'stub-model', promptVersion: 'PRM-REQ-001@1.0.0', effort: 'low' }), enqueue: async (t) => { enqueued.push(t); }, log: log.logger },
  );
  assert.ok(out.state === 'running' || out.state === 'queued', `state ${out.state}`);
  clock += 1_000;
  const seen = [];
  await handleTask(enqueued.at(-1), {
    db, now: () => clock, flags: () => ON, apiKey: () => KEY, log: log.logger,
    createGenerator: (key) => createGenerator(key, { now: () => clock, makeClient: capturingClient(seen) }),
    siteCheck: async () => ({
      siteCheck: { status: 'ok', fetchedAt: 'x', passed: 1, total: 1, items: [] }, siteFacts: { https: true },
      siteText: `院長 ${N.contact.replace(' ', '')} のご挨拶`, code: null,
    }),
  });
  assert.equal(seen.length, 1);
  const sent = JSON.stringify(seen[0].messages);
  assertNoNames(sent, REGISTERED.filter((n) => n !== N.actor), 'requirements worker');
  assert.match(sent, /\[氏名\]/);
  assertNoNames(JSON.stringify(log.logs), [...REGISTERED, OTHER], 'requirements logs');
});
