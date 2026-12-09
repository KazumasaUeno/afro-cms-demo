// AI 下書きの生出力の期限削除 runPurge（functions/src/ai/purge.ts）と配線 makePurgeFunctions（functions/src/ai/index.ts）。
// 設計: docs/design/AI_DRAFT_PURGE.md §2・§3・§5・§6・§7・§10 T-P2〜T-P6。
// npm run test:functions（emulators:exec）からだけ動く。Admin SDK（Firestore エミュレータ）で直接呼ぶ。時刻は now の注入で進める（実時間を待たない）。
// 注入する依存: db・now（ミリ秒）・log・env（保持日数。コードに既定値なし）・deleteField・serverTimestamp・limits（pageSize・maxPages・concurrency）・beforeWrite（試験用のフック。クエリの後・書き込みの前に文書のパスで呼ぶ）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertDemoProject, emulatorHostFromEnv } from '../rules/guard.mjs';

const PROJECT = assertDemoProject(process.env.GCLOUD_PROJECT);
const fsHost = emulatorHostFromEnv('FIRESTORE_EMULATOR_HOST');
const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp, getApps } = freq('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = freq('firebase-admin/firestore');
const lib = (p) => freq(`./lib/ai/${p}.js`);
const { runPurge, AI_DRAFT_PURGE_TARGETS } = lib('purge');
const { AI_PURGE } = lib('limits');
const { makePurgeFunctions, AI_WORKER_SERVICE_ACCOUNT } = lib('index');

if (getApps().length === 0) initializeApp({ projectId: PROJECT });
const db = getFirestore();
const DAY_MS = 24 * 60 * 60 * 1000;
// 2026-12-01 03:30 JST（定時）
const T = Date.parse('2026-11-30T18:30:00Z');
const ago = (days, ms = 0) => Timestamp.fromMillis(T - days * DAY_MS + ms);
const CANARY_LABEL = 'CANARY-PURGE-PAGE-7a3e';
const CANARY_SUMMARY = 'CANARY-PURGE-SUMMARY-91bd';
const CANARY_PROJECT = 'CANARY-PURGE-PROJECT-NAME-4c20';
const CANARY_COPY = 'CANARY-PURGE-COPY-e5f1';
const ENV30 = { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '30', AI_DIAGNOSIS_RETENTION_DAYS: '30' };
const LIMITS = { pageSize: AI_PURGE.pageSize, maxPages: AI_PURGE.maxPages, concurrency: AI_PURGE.concurrency };

let logs;
const logger = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
const get = async (path) => (await db.doc(path).get()).data();
const snapOf = async (path) => db.doc(path).get();
const deps = (o = {}) => ({
  db,
  now: () => T,
  log: logger,
  env: ENV30,
  deleteField: () => FieldValue.delete(),
  serverTimestamp: () => FieldValue.serverTimestamp(),
  limits: LIMITS,
  ...o,
});
const logsOf = (level, msg) => logs.filter(([l, m]) => l === level && m === msg).map(([, , f]) => f);
const doneLog = () => {
  const done = logsOf('info', 'ai.purge').filter((f) => f?.status === 'done');
  assert.equal(done.length, 1, `ai.purge status:'done' は 1 回に 1 行（${JSON.stringify(logs)}）`);
  return done[0];
};

async function reset() {
  const r = await fetch(`http://${fsHost.host}:${fsHost.port}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  assert.equal(r.status, 200);
}

/** aiDrafts の文書（worker が成功時に書く形。sitemapTask.ts:306-323・designTask.ts:261-276） */
const draft = (kind, generatedAt) => ({
  state: 'ready',
  job: { state: 'idle', requestId: null, leaseUntil: null },
  quota: { day: '2026-10-30', dayCount: 2, month: '202610', monthCount: 3 },
  usage: { inputTokens: 1000, outputTokens: 500, costMicroUsd: 1234 },
  lastError: { code: 'old-failure', at: ago(60) },
  inputHash: `ih-${kind}`,
  configHash: `ch-${kind}`,
  updatedAt: ago(45),
  updatedBy: 'server',
  generated: kind === 'design'
    ? { schemaVersion: 1, copy: { hero: CANARY_COPY }, origin: { kind: 'ai' }, applied: true }
    : { schemaVersion: 1, before: [{ key: 'home', label: CANARY_LABEL }], after: [{ key: 'home', label: CANARY_LABEL }], summary: CANARY_SUMMARY, openQuestions: [CANARY_SUMMARY], notes: [], flags: [], origin: { kind: 'ai' }, applied: true },
  generatedAt,
});

/**
 * 基本の配置:
 * - p1: sitemap 31 日前（期限切れ）・design ちょうど 30 日前（境界。≤ なので期限切れ）・diagnosis 31 日前（期限切れ。診断の生出力）・requirements 40 日前（generatedAt を持たせても対象外）
 * - p2: sitemap 29 日前（期限前）・design 30 日前 + 1ms（期限前）・diagnosis 29 日前（期限前）
 * - 別の階層の aiDrafts（other/x・projects/p1/sub/s1）は 40 日前でも対象外
 * - 残すもの: sitemap/internal・design/internal（aiCopy）・版・承認・aiUsage・案件の要約
 */
const UNTOUCHED = [
  'projects/p1',
  'projects/p1/sitemap/internal',
  'projects/p1/design/internal',
  'projects/p1/sitemapVersions/r1',
  'projects/p1/designVersions/r1',
  'projects/p1/approvals/a1',
  'aiUsage/202610',
  'projects/p1/aiDrafts/requirements',
  'other/x/aiDrafts/sitemap',
  'projects/p1/sub/s1/aiDrafts/sitemap',
  'projects/p2/aiDrafts/sitemap',
  'projects/p2/aiDrafts/design',
  'projects/p2/aiDrafts/diagnosis',
  'projects/p1/diagnosis/internal',
];
async function seedBase() {
  const b = db.batch();
  b.set(db.doc('projects/p1'), { name: CANARY_PROJECT, sitemap: { status: 'approved', approvedAt: ago(40) } });
  b.set(db.doc('projects/p2'), { name: CANARY_PROJECT });
  b.set(db.doc('projects/p1/aiDrafts/sitemap'), draft('sitemap', ago(31)));
  b.set(db.doc('projects/p1/aiDrafts/design'), draft('design', ago(30)));
  b.set(db.doc('projects/p1/aiDrafts/diagnosis'), draft('diagnosis', ago(31)));
  b.set(db.doc('projects/p2/aiDrafts/diagnosis'), draft('diagnosis', ago(29)));
  b.set(db.doc('projects/p1/diagnosis/internal'), { report: { summary: CANARY_SUMMARY }, editSeq: 1 });
  b.set(db.doc('projects/p1/aiDrafts/requirements'), { state: 'ready', generated: { body: CANARY_SUMMARY }, generatedAt: ago(40) });
  b.set(db.doc('projects/p2/aiDrafts/sitemap'), draft('sitemap', ago(29)));
  b.set(db.doc('projects/p2/aiDrafts/design'), draft('design', ago(30, 1)));
  b.set(db.doc('other/x/aiDrafts/sitemap'), draft('sitemap', ago(40)));
  b.set(db.doc('projects/p1/sub/s1/aiDrafts/sitemap'), draft('sitemap', ago(40)));
  b.set(db.doc('projects/p1/sitemap/internal'), { before: [{ key: 'home', label: CANARY_LABEL }], after: [], origin: 'ai', editSeq: 3 });
  b.set(db.doc('projects/p1/design/internal'), { aiCopy: { hero: CANARY_COPY }, editSeq: 1 });
  b.set(db.doc('projects/p1/sitemapVersions/r1'), { origin: 'ai', after: [{ key: 'home', label: CANARY_LABEL }] });
  b.set(db.doc('projects/p1/designVersions/r1'), { copySource: 'ai' });
  b.set(db.doc('projects/p1/approvals/a1'), { kind: 'sitemap', at: ago(40) });
  b.set(db.doc('aiUsage/202610'), { count: 5, costMicroUsd: 999, byUid: { 'sitemap:2026-10-30:devA': 1 } });
  await b.commit();
}

/** 文書の中身と更新時刻（updateTime が同じ＝一度も書かれていない） */
async function capture(paths) {
  const out = {};
  for (const p of paths) {
    const s = await snapOf(p);
    assert.ok(s.exists, `${p} がある`);
    out[p] = { data: s.data(), updateTime: s.updateTime.toMillis() + ':' + s.updateTime.nanoseconds };
  }
  return out;
}
const withoutPurged = (d) => {
  const { generated, generatedAt, purgedAt, ...rest } = d;
  return rest;
};

beforeEach(async () => {
  logs = [];
  await reset();
});

// ---------- 配線（§6・§12 P1） ----------
test('対象は sitemap・design・diagnosis だけ（lib。requirements は対象外）', () => {
  assert.deepEqual([...AI_DRAFT_PURGE_TARGETS], ['sitemap', 'design', 'diagnosis']);
  assert.equal(AI_DRAFT_PURGE_TARGETS.includes('requirements'), false);
});

test('関数定義: purgeAiDraftOutputs は毎日 03:30 JST の onSchedule・asia-northeast1・インスタンス 1・300 秒・256MiB・Secret を結ばない・AI worker の SA を使わない', () => {
  const fns = makePurgeFunctions({ region: 'asia-northeast1' });
  assert.deepEqual(Object.keys(fns), ['purgeAiDraftOutputs']);
  const e = fns.purgeAiDraftOutputs.__endpoint;
  assert.ok(e.scheduleTrigger, 'scheduleTrigger');
  assert.equal(e.scheduleTrigger.schedule, '30 3 * * *');
  assert.equal(e.scheduleTrigger.timeZone, 'Asia/Tokyo');
  assert.deepEqual(e.region, ['asia-northeast1']);
  assert.equal(e.maxInstances, 1);
  assert.equal(e.timeoutSeconds, 300);
  assert.equal(e.availableMemoryMb, 256);
  assert.equal((e.secretEnvironmentVariables ?? []).length, 0, 'Secret を結ばない');
  assert.notEqual(e.serviceAccountEmail, AI_WORKER_SERVICE_ACCOUNT, 'AI worker の SA を使わない（全体既定 afro-cms-functions@）');
});

// ---------- T-P2: 期限を過ぎた sitemap・design・diagnosis だけ消す ----------
test('T-P2: 期限切れの sitemap・design・diagnosis だけ generated・generatedAt を消し purgedAt を足す。他の項目・他の文書は一切書かない', async () => {
  await seedBase();
  const before = await capture([...UNTOUCHED, 'projects/p1/aiDrafts/sitemap', 'projects/p1/aiDrafts/design', 'projects/p1/aiDrafts/diagnosis']);
  await runPurge(deps());

  for (const p of ['projects/p1/aiDrafts/sitemap', 'projects/p1/aiDrafts/design', 'projects/p1/aiDrafts/diagnosis']) {
    const d = await get(p);
    assert.equal('generated' in d, false, `${p}.generated を消す`);
    assert.equal('generatedAt' in d, false, `${p}.generatedAt を消す`);
    assert.ok(d.purgedAt instanceof Timestamp, `${p}.purgedAt はサーバー時刻`);
    // state・job・quota・usage・lastError・inputHash・configHash・updatedAt/By はそのまま
    assert.deepEqual(withoutPurged(d), withoutPurged(before[p].data), `${p} の残りの項目`);
    assert.equal(d.state, 'ready', 'state を変えない（失敗表示にしない）');
  }
  const after = await capture(UNTOUCHED);
  for (const p of UNTOUCHED) {
    assert.deepEqual(after[p].data, before[p].data, `${p} の中身が同じ`);
    assert.equal(after[p].updateTime, before[p].updateTime, `${p} に書き込んでいない`);
  }

  const done = doneLog();
  assert.deepEqual(done.purged, { sitemap: 1, design: 1, diagnosis: 1 });
  assert.equal(done.raced, 0);
  assert.equal(done.hitPageLimit, false);
  assert.equal(done.skippedNotTarget, 3, 'requirements・other/x・projects/p1/sub/s1');
  assert.deepEqual([...done.targets], ['sitemap', 'design', 'diagnosis']);
  assert.equal(done.cutoff.sitemap, new Date(T - 30 * DAY_MS).toISOString());
  assert.equal(done.cutoff.design, new Date(T - 30 * DAY_MS).toISOString());
  assert.equal(done.cutoff.diagnosis, new Date(T - 30 * DAY_MS).toISOString());
  assert.equal(typeof done.scanned, 'number');
  assert.equal(typeof done.pages, 'number');
  assert.equal(typeof done.durationMs, 'number');
  // 削除の監査（1 件 1 行。projectId・target・generatedAt だけ）
  const docs = logsOf('info', 'ai.purge.doc').map((f) => `${f.projectId}/${f.target}`).sort();
  assert.deepEqual(docs, ['p1/design', 'p1/diagnosis', 'p1/sitemap']);
  assert.equal(logs.filter(([l]) => l === 'error').length, 0, JSON.stringify(logs));
});

test('T-P2: 保持日数が対象ごとに違う（sitemap 30・design 60）→ 40 日前の design は消さず skippedYoung、40 日前の sitemap は消す', async () => {
  const b = db.batch();
  b.set(db.doc('projects/p1/aiDrafts/sitemap'), draft('sitemap', ago(40)));
  b.set(db.doc('projects/p1/aiDrafts/design'), draft('design', ago(40)));
  b.set(db.doc('projects/p2/aiDrafts/design'), draft('design', ago(61)));
  await b.commit();
  await runPurge(deps({ env: { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '60', AI_DIAGNOSIS_RETENTION_DAYS: '30' } }));
  assert.equal('generated' in (await get('projects/p1/aiDrafts/sitemap')), false);
  const young = await get('projects/p1/aiDrafts/design');
  assert.equal(young.generated.copy.hero, CANARY_COPY, '期限前の design は残す');
  assert.ok(young.generatedAt instanceof Timestamp);
  assert.equal('purgedAt' in young, false);
  assert.equal('generated' in (await get('projects/p2/aiDrafts/design')), false, '61 日前の design は消す');
  const done = doneLog();
  assert.deepEqual(done.purged, { sitemap: 1, design: 1, diagnosis: 0 });
  assert.equal(done.skippedYoung, 1);
  assert.equal(done.cutoff.design, new Date(T - 60 * DAY_MS).toISOString());
});

test('T-P2: 承認を条件にしない（未承認の案件の期限切れも消す。N-7）・generatedAt が無い文書は読まない', async () => {
  const b = db.batch();
  b.set(db.doc('projects/p3'), { name: CANARY_PROJECT, sitemap: { status: 'draft' } });
  b.set(db.doc('projects/p3/aiDrafts/sitemap'), draft('sitemap', ago(31)));
  const { generated, generatedAt, ...noGen } = draft('sitemap', null);
  b.set(db.doc('projects/p4/aiDrafts/sitemap'), noGen);
  await b.commit();
  const p4 = await capture(['projects/p4/aiDrafts/sitemap']);
  await runPurge(deps());
  assert.equal('generated' in (await get('projects/p3/aiDrafts/sitemap')), false, '未承認でも期限で消す');
  const after = await capture(['projects/p4/aiDrafts/sitemap']);
  assert.equal(after['projects/p4/aiDrafts/sitemap'].updateTime, p4['projects/p4/aiDrafts/sitemap'].updateTime, 'generated の無い文書に書かない');
  assert.deepEqual(doneLog().purged, { sitemap: 1, design: 0, diagnosis: 0 });
});

test('T-P2: 名前・本文をログに出さない（ページ名・要約・文言・案件名の canary がログに無い）', async () => {
  await seedBase();
  await runPurge(deps());
  const text = JSON.stringify(logs);
  for (const c of [CANARY_LABEL, CANARY_SUMMARY, CANARY_PROJECT, CANARY_COPY]) assert.equal(text.includes(c), false, `${c} がログに出ている`);
});

// ---------- T-P3: 冪等 ----------
test('T-P3: 2 回目の実行は 0 件（削除済みの文書に書かない）。時刻を進めても消えた文書は対象にならない', async () => {
  await seedBase();
  await runPurge(deps());
  const first = await capture(['projects/p1/aiDrafts/sitemap', 'projects/p1/aiDrafts/design', 'projects/p1/aiDrafts/diagnosis']);
  logs = [];
  await runPurge(deps());
  assert.deepEqual(doneLog().purged, { sitemap: 0, design: 0, diagnosis: 0 });
  assert.equal(logsOf('info', 'ai.purge.doc').length, 0);
  const second = await capture(['projects/p1/aiDrafts/sitemap', 'projects/p1/aiDrafts/design', 'projects/p1/aiDrafts/diagnosis']);
  for (const p of Object.keys(first)) assert.equal(second[p].updateTime, first[p].updateTime, `${p} に 2 回目は書かない`);
  // 2 日進めると p2 の 3 件（29 日前・30 日前+1ms・29 日前）が期限を過ぎる。p1 は消えたまま
  logs = [];
  await runPurge(deps({ now: () => T + 2 * DAY_MS }));
  assert.deepEqual(doneLog().purged, { sitemap: 1, design: 1, diagnosis: 1 });
  assert.deepEqual(logsOf('info', 'ai.purge.doc').map((f) => `${f.projectId}/${f.target}`).sort(), ['p2/design', 'p2/diagnosis', 'p2/sitemap']);
});

test('T-P3: 再生成（新しい generatedAt）は、また N 日後に消える', async () => {
  await db.doc('projects/p1/aiDrafts/sitemap').set(draft('sitemap', ago(31)));
  await runPurge(deps());
  await db.doc('projects/p1/aiDrafts/sitemap').update({ generated: { summary: 'regen' }, generatedAt: Timestamp.fromMillis(T + DAY_MS) });
  logs = [];
  await runPurge(deps({ now: () => T + 2 * DAY_MS }));
  assert.equal((await get('projects/p1/aiDrafts/sitemap')).generated.summary, 'regen', '新しい生成は期限前なので残す');
  logs = [];
  await runPurge(deps({ now: () => T + 31 * DAY_MS }));
  assert.equal('generated' in (await get('projects/p1/aiDrafts/sitemap')), false, '新しい生成も 30 日後に消す');
});

// ---------- T-P4: 競合 ----------
test('T-P4: クエリの後・書き込みの前に worker が新しい generated を書いた → 消さずに raced・WARN（無音にしない）。他の文書は続ける', async () => {
  await seedBase();
  const seen = [];
  await runPurge(deps({
    beforeWrite: async (path) => {
      seen.push(path);
      if (path === 'projects/p1/aiDrafts/sitemap') {
        await db.doc(path).update({ generated: { summary: 'fresh' }, generatedAt: Timestamp.fromMillis(T) });
      }
    },
  }));
  assert.ok(seen.includes('projects/p1/aiDrafts/sitemap'), `beforeWrite が呼ばれていない: ${JSON.stringify(seen)}`);
  const d = await get('projects/p1/aiDrafts/sitemap');
  assert.equal(d.generated.summary, 'fresh', '新しい generated は残す');
  assert.equal(d.generatedAt.toMillis(), T);
  assert.equal('purgedAt' in d, false);
  assert.equal('generated' in (await get('projects/p1/aiDrafts/design')), false, '競合の無い文書は消す');
  assert.equal('generated' in (await get('projects/p1/aiDrafts/diagnosis')), false, '競合の無い diagnosis も消す');
  const raced = logsOf('warn', 'ai.purge.raced');
  assert.deepEqual(raced.map((f) => ({ projectId: f.projectId, target: f.target })), [{ projectId: 'p1', target: 'sitemap' }]);
  const done = doneLog();
  assert.equal(done.raced, 1);
  assert.deepEqual(done.purged, { sitemap: 0, design: 1, diagnosis: 1 });
});

// ---------- T-P5: 件数の上限 ----------
test('T-P5: 250 件・ページ 100・上限 2 ページ → 200 件消して hitPageLimit・WARN（backlog・overdue）。次の実行で残り 50', async () => {
  for (let start = 0; start < 250; start += 125) {
    const b = db.batch();
    for (let i = start; i < start + 125; i++) b.set(db.doc(`projects/q${String(i).padStart(3, '0')}/aiDrafts/sitemap`), draft('sitemap', ago(40, i)));
    await b.commit();
  }
  const small = { ...LIMITS, pageSize: 100, maxPages: 2 };
  await runPurge(deps({ limits: small }));
  const done = doneLog();
  assert.equal(done.purged.sitemap, 200);
  assert.equal(done.pages, 2);
  assert.equal(done.hitPageLimit, true);
  assert.ok(logsOf('warn', 'ai.purge').some((f) => f?.status === 'backlog' && f.hitPageLimit === true), `backlog の WARN（${JSON.stringify(logs)}）`);
  assert.ok(logsOf('warn', 'ai.purge.overdue').length >= 1, 'cutoff − 2 日より古い対象が残っている → overdue の WARN');
  const left = await db.collectionGroup('aiDrafts').where('generatedAt', '<=', Timestamp.fromMillis(T)).get();
  assert.equal(left.size, 50);
  // 古い順に消す（orderBy generatedAt）: 残るのは新しい 50 件
  assert.deepEqual(left.docs.map((d) => d.ref.parent.parent.id).sort()[0], 'q200');

  logs = [];
  await runPurge(deps({ limits: small }));
  const done2 = doneLog();
  assert.equal(done2.purged.sitemap, 50);
  assert.equal(done2.hitPageLimit, false);
  assert.equal(logsOf('warn', 'ai.purge').filter((f) => f?.status === 'backlog').length, 0);
  assert.equal((await db.collectionGroup('aiDrafts').where('generatedAt', '<=', Timestamp.fromMillis(T)).get()).size, 0);
});

// ---------- T-P6: 日数が不正 ----------
for (const [name, env] of [
  ['sitemap が 0', { AI_SITEMAP_RETENTION_DAYS: '0', AI_DESIGN_RETENTION_DAYS: '30', AI_DIAGNOSIS_RETENTION_DAYS: '30' }],
  ['sitemap が未設定（既定値なし）', { AI_DESIGN_RETENTION_DAYS: '30', AI_DIAGNOSIS_RETENTION_DAYS: '30' }],
  ['sitemap が小数', { AI_SITEMAP_RETENTION_DAYS: '1.5', AI_DESIGN_RETENTION_DAYS: '30', AI_DIAGNOSIS_RETENTION_DAYS: '30' }],
  ['sitemap が 401', { AI_SITEMAP_RETENTION_DAYS: '401', AI_DESIGN_RETENTION_DAYS: '30', AI_DIAGNOSIS_RETENTION_DAYS: '30' }],
]) {
  test(`T-P6: ${name} → sitemap は消さず ERROR config-invalid、design は続けて消す`, async () => {
    await seedBase();
    const before = await capture(['projects/p1/aiDrafts/sitemap']);
    await runPurge(deps({ env }));
    const s = await capture(['projects/p1/aiDrafts/sitemap']);
    assert.equal(s['projects/p1/aiDrafts/sitemap'].updateTime, before['projects/p1/aiDrafts/sitemap'].updateTime, 'sitemap に書かない');
    assert.equal((await get('projects/p1/aiDrafts/sitemap')).generated.summary, CANARY_SUMMARY);
    assert.equal('generated' in (await get('projects/p1/aiDrafts/design')), false, 'design は消す');
    const errs = logsOf('error', 'ai.purge').filter((f) => f?.status === 'config-invalid');
    assert.deepEqual(errs.map((f) => f.target), ['sitemap']);
    assert.equal('generated' in (await get('projects/p1/aiDrafts/diagnosis')), false, 'diagnosis は消す');
    assert.equal(doneLog().purged.design, 1);
    assert.equal(doneLog().purged.diagnosis, 1);
    assert.equal(doneLog().purged.sitemap ?? 0, 0);
  });
}

test('T-P6: 全部未設定 → 何も消さず ERROR を 3 件（target ごと）', async () => {
  await seedBase();
  const before = await capture(['projects/p1/aiDrafts/sitemap', 'projects/p1/aiDrafts/design', 'projects/p1/aiDrafts/diagnosis']);
  await runPurge(deps({ env: {} }));
  const after = await capture(['projects/p1/aiDrafts/sitemap', 'projects/p1/aiDrafts/design', 'projects/p1/aiDrafts/diagnosis']);
  for (const p of Object.keys(before)) assert.equal(after[p].updateTime, before[p].updateTime, `${p} に書かない`);
  const errs = logsOf('error', 'ai.purge').filter((f) => f?.status === 'config-invalid').map((f) => f.target).sort();
  assert.deepEqual(errs, ['design', 'diagnosis', 'sitemap']);
  assert.equal(logsOf('info', 'ai.purge.doc').length, 0);
});

// ---------- diagnosis 固有（診断の生出力。段階 5〜8） ----------
test('T-P6: diagnosis の日数だけ未設定 → diagnosis は消さず ERROR config-invalid（target=diagnosis）、sitemap・design は消す', async () => {
  await seedBase();
  const before = await capture(['projects/p1/aiDrafts/diagnosis']);
  await runPurge(deps({ env: { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '30' } }));
  const after = await capture(['projects/p1/aiDrafts/diagnosis']);
  assert.equal(after['projects/p1/aiDrafts/diagnosis'].updateTime, before['projects/p1/aiDrafts/diagnosis'].updateTime, 'diagnosis に書かない');
  assert.equal((await get('projects/p1/aiDrafts/diagnosis')).generated.summary, CANARY_SUMMARY);
  assert.equal('generated' in (await get('projects/p1/aiDrafts/sitemap')), false);
  assert.equal('generated' in (await get('projects/p1/aiDrafts/design')), false);
  const errs = logsOf('error', 'ai.purge').filter((f) => f?.status === 'config-invalid');
  assert.deepEqual(errs.map((f) => ({ target: f.target, envKey: f.envKey })), [{ target: 'diagnosis', envKey: 'AI_DIAGNOSIS_RETENTION_DAYS' }]);
  assert.deepEqual(doneLog().purged, { sitemap: 1, design: 1, diagnosis: 0 });
});

test('T-P2: diagnosis の保持日数は別（sitemap 30・diagnosis 60）→ 40 日前の diagnosis は残し、61 日前は消す。診断レポート（diagnosis/internal）は触らない', async () => {
  const b = db.batch();
  b.set(db.doc('projects/p1/aiDrafts/diagnosis'), draft('diagnosis', ago(40)));
  b.set(db.doc('projects/p2/aiDrafts/diagnosis'), draft('diagnosis', ago(61)));
  b.set(db.doc('projects/p1/diagnosis/internal'), { report: { summary: CANARY_SUMMARY }, editSeq: 1 });
  await b.commit();
  const internal = await capture(['projects/p1/diagnosis/internal']);
  await runPurge(deps({ env: { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '30', AI_DIAGNOSIS_RETENTION_DAYS: '60' } }));
  assert.equal((await get('projects/p1/aiDrafts/diagnosis')).generated.summary, CANARY_SUMMARY, '期限前の diagnosis は残す');
  assert.equal('generated' in (await get('projects/p2/aiDrafts/diagnosis')), false);
  assert.ok((await get('projects/p2/aiDrafts/diagnosis')).purgedAt instanceof Timestamp);
  const after = await capture(['projects/p1/diagnosis/internal']);
  assert.equal(after['projects/p1/diagnosis/internal'].updateTime, internal['projects/p1/diagnosis/internal'].updateTime);
  const done = doneLog();
  assert.deepEqual(done.purged, { sitemap: 0, design: 0, diagnosis: 1 });
  assert.equal(done.skippedYoung, 1);
  assert.equal(done.cutoff.diagnosis, new Date(T - 60 * DAY_MS).toISOString());
});

test('ログに診断の本文を出さない（canary）', async () => {
  await seedBase();
  await runPurge(deps());
  assert.equal(JSON.stringify(logs).includes(CANARY_SUMMARY), false);
});
