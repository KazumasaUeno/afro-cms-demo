// AI 下書きの生出力の期限削除（docs/design/AI_DRAFT_PURGE.md §10 T-P1・§12 P1）の純関数と配線の静的な確認。
// purge.ts は import type 以外を import しない（関門が lib/ai/purge.js を単体で require する。§12）ので、strip-types でそのまま読める。
// Firestore を使う runPurge の振る舞い（T-P2〜T-P6）は tests/functions/ai-draft-purge.test.mjs（エミュレータ）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as purge from '../../functions/src/ai/purge.ts';
import * as limits from '../../functions/src/ai/limits.ts';
import * as guard from '../../scripts/deploy-firebase.mjs';
import { RETENTION_AGREE_INPUTS, RETENTION_CASES } from './aiPurgeCases.mjs';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- 対象（§1-2・N-6） ----------
test('AI_DRAFT_PURGE_TARGETS は sitemap・design・diagnosis だけ（requirements は対象外。N-6。diagnosis は DIAG/DATA の新しい対象）', () => {
  assert.deepEqual([...purge.AI_DRAFT_PURGE_TARGETS], ['sitemap', 'design', 'diagnosis']);
});

// ---------- 保持日数（§3.1・§3.3。既定値なし） ----------
for (const [name, raw, expected] of RETENTION_CASES) {
  test(`parseRetentionDays（purge.ts）: ${name} → ${expected}`, () => {
    assert.equal(typeof purge.parseRetentionDays, 'function', 'purge.ts が parseRetentionDays を export していない');
    assert.equal(purge.parseRetentionDays(raw), expected);
  });
}

test('parseRetentionDays: 関門（deploy-firebase.mjs の JS の規則）と purge.ts が同じ表で一致する（G-3）', () => {
  assert.equal(typeof guard.parseRetentionDays, 'function', 'deploy-firebase.mjs が parseRetentionDays を export していない');
  for (const [name, raw, expected] of RETENTION_CASES) {
    assert.equal(guard.parseRetentionDays(raw), expected, `deploy-firebase.mjs: ${name}`);
  }
  for (const raw of RETENTION_AGREE_INPUTS) {
    assert.equal(guard.parseRetentionDays(raw), purge.parseRetentionDays(raw), `食い違い: ${JSON.stringify(raw)}`);
  }
});

// ---------- 期限の計算（§3.1: generatedAt ≤ now − days） ----------
test('purgeCutoffMs: now から days 日（24h × days）を引いたミリ秒。日付の境界（JST/UTC）で丸めない', () => {
  const now = Date.parse('2026-11-30T18:30:00Z'); // 2026-12-01 03:30 JST（定時）
  assert.equal(purge.purgeCutoffMs(now, 30), now - 30 * DAY_MS);
  assert.equal(new Date(purge.purgeCutoffMs(now, 30)).toISOString(), '2026-10-31T18:30:00.000Z');
  assert.equal(purge.purgeCutoffMs(now, 1), now - DAY_MS);
  assert.equal(purge.purgeCutoffMs(now, 400), now - 400 * DAY_MS);
  // 月末・閏年を跨いでも暦ではなく固定の日数
  const leap = Date.parse('2028-03-01T00:00:00Z');
  assert.equal(new Date(purge.purgeCutoffMs(leap, 1)).toISOString(), '2028-02-29T00:00:00.000Z');
  // JST の 0 時直後でも丸めない
  const jstMidnight = Date.parse('2026-11-30T15:00:01Z');
  assert.equal(purge.purgeCutoffMs(jstMidnight, 30), jstMidnight - 30 * DAY_MS);
});

// ---------- 対象のパス（§5「対象の確認」） ----------
const PATH_CASES = [
  ['projects/p1/aiDrafts/sitemap', true],
  ['projects/p1/aiDrafts/design', true],
  ['projects/f2HCWbvzbuZHLB0K5fW8/aiDrafts/sitemap', true],
  ['projects/p1/aiDrafts/requirements', false],
  ['projects/p1/aiDrafts/schedule', false],
  ['projects/p1/aiDrafts/sitemapX', false],
  ['projects/p1/aiDrafts/Sitemap', false],
  ['projects/p1/aiDrafts/design-copy', false],
  ['projects/p1/sub/s1/aiDrafts/sitemap', false],
  ['other/p1/aiDrafts/sitemap', false],
  ['accounts/u1/aiDrafts/design', false],
  ['projects/p1/aiDrafts/sitemap/x/y', false],
  ['/projects/p1/aiDrafts/sitemap', false],
  ['projects//aiDrafts/sitemap', false],
  ['projects/p1/aiDrafts', false],
  ['', false],
];
for (const [path, ok] of PATH_CASES) {
  test(`isPurgeTargetPath: ${JSON.stringify(path)} → ${ok}`, () => {
    assert.equal(purge.isPurgeTargetPath(path), ok);
  });
}

// ---------- 書き込みの形（§2.1: generated・generatedAt の削除と purgedAt だけ） ----------
test('purgePatch: generated と generatedAt を消し、purgedAt だけを足す（state・job・quota・usage・lastError・inputHash・updatedAt/By に触れない）', () => {
  const DEL = Symbol('delete');
  const TS = Symbol('serverTimestamp');
  let dels = 0;
  let tss = 0;
  const p = purge.purgePatch({ deleteField: () => { dels++; return DEL; }, serverTimestamp: () => { tss++; return TS; } });
  assert.deepEqual(Object.keys(p).sort(), ['generated', 'generatedAt', 'purgedAt']);
  assert.equal(p.generated, DEL);
  assert.equal(p.generatedAt, DEL);
  assert.equal(p.purgedAt, TS);
  assert.equal(dels, 2);
  assert.equal(tss, 1);
  for (const k of ['state', 'job', 'quota', 'usage', 'lastError', 'inputHash', 'configHash', 'updatedAt', 'updatedBy']) assert.equal(k in p, false, k);
});

// ---------- 単体で読めるモジュール（§12 P1・deploy-firebase.mjs readBuiltPurgeTargets） ----------
test('purge.ts は import type 以外を import しない（require・動的 import も無い）。コードに保持日数の既定値を置かない', () => {
  const body = guard.stripJsComments(read('functions/src/ai/purge.ts'));
  const imports = [...body.matchAll(/^\s*import\b[^\n]*/gm)].map((m) => m[0].trim());
  for (const line of imports) assert.match(line, /^import\s+type\b/, `値の import: ${line}`);
  assert.doesNotMatch(body, /\brequire\s*\(/);
  assert.doesNotMatch(body, /\bimport\s*\(/);
  assert.doesNotMatch(body, /\bexport\s+(?!type\b)[^\n]*\bfrom\s+['"]/, '値の re-export も import と同じ');
  // 環境変数名は対象ごと（§3.3）。|| 30 / ?? 30 のような既定値を書かない
  assert.match(body, /AI_SITEMAP_RETENTION_DAYS/);
  assert.match(body, /AI_DESIGN_RETENTION_DAYS/);
  assert.doesNotMatch(body, /RETENTION_DAYS[^;\n]*(?:\?\?|\|\|)\s*['"`]?\d/, '保持日数の既定値（env.AI_SITEMAP_RETENTION_DAYS ?? 30 など）を置かない');
});

// ---------- 定数（§6。limits.ts の AI_PURGE） ----------
test('limits.ts の AI_PURGE: 毎日 03:30 JST・ページ 100 × 10・同時 10・256MiB・300 秒・インスタンス 1', () => {
  const a = limits.AI_PURGE;
  assert.ok(a && typeof a === 'object', 'limits.ts が AI_PURGE を export していない');
  assert.equal(a.schedule, '30 3 * * *');
  assert.equal(a.timeZone, 'Asia/Tokyo');
  assert.equal(a.pageSize, 100);
  assert.equal(a.maxPages, 10);
  assert.equal(a.concurrency, 10);
  assert.equal(a.memory, '256MiB');
  assert.equal(a.timeoutSeconds, 300);
  assert.equal(a.maxInstances, 1);
});

// ---------- 本物の配線（関門と同じ検出で src を見る。§12 P1） ----------
test('配線（src）: purge.ts の AI_DRAFT_PURGE_TARGETS に sitemap と design・src/index.ts が purgeAiDraftOutputs を export・ai/index.ts に onSchedule の makePurgeFunctions', () => {
  const purgeSrc = read('functions/src/ai/purge.ts');
  assert.equal(guard.sourceHasPurgeTarget(purgeSrc, 'sitemap'), true, "purge.ts に 'sitemap'");
  assert.equal(guard.sourceHasPurgeTarget(purgeSrc, 'design'), true, "purge.ts に 'design'");
  assert.equal(guard.sourceExportsPurge(read('functions/src/index.ts')), true, 'src/index.ts が purgeAiDraftOutputs を export');
  const aiIndex = guard.stripJsComments(read('functions/src/ai/index.ts'));
  assert.match(aiIndex, /\bexport\s+function\s+makePurgeFunctions\b/);
  assert.match(aiIndex, /import\s*\{[^}]*\bonSchedule\b[^}]*\}\s*from\s*['"]firebase-functions\/scheduler['"]/);
  assert.match(aiIndex, /\bAI_PURGE\b/, 'スケジュール・上限は limits.ts の AI_PURGE から');
});

test('ログに本文・ページ名・案件名を出さない: purge.ts の log 呼び出しの項目に generated・label・name・summary を渡さない（§7）', () => {
  const body = guard.stripJsComments(read('functions/src/ai/purge.ts'));
  const calls = [...body.matchAll(/\blog\.(?:info|warn|error)\s*\(([^;]*?)\)\s*;/gs)].map((m) => m[1]);
  assert.ok(calls.length >= 3, `log の呼び出しが ${calls.length} 件（done・raced・config-invalid は必ず出す）`);
  for (const c of calls) assert.doesNotMatch(c, /\b(?:generated|label|labels|name|summary|openQuestions|notes|after|before)\s*[:,}]/, c);
});

// ---------- 走査の続き（F8・F5: 先頭のページが消さない文書で埋まっても、後ろの期限切れに届く） ----------
// runPurge が使う Firestore の形だけを持つ偽物（collectionGroup・where・orderBy・startAfter・limit・get・doc・update）。
// 本物の振る舞い（Index・前提条件）は tests/functions/ai-draft-purge.test.mjs（エミュレータ）
function fakeDb(initial) {
  const DEL = Symbol('del');
  const docs = new Map(Object.entries(initial).map(([p, d]) => [p, { data: { ...d }, ver: 1 }]));
  const ts = (ms) => ({ toMillis: () => ms });
  const snapOf = (path) => {
    const e = docs.get(path);
    const data = e ? { ...e.data } : undefined;
    return {
      exists: !!e, updateTime: e?.ver,
      get: (k) => data?.[k],
      ref: {
        path,
        update: async (patch, pre) => {
          const cur = docs.get(path);
          if (pre && pre.lastUpdateTime !== cur.ver) throw Object.assign(new Error('pre'), { code: 9 });
          for (const [k, v] of Object.entries(patch)) { if (v === DEL) delete cur.data[k]; else cur.data[k] = v; }
          cur.ver++;
        },
      },
    };
  };
  const query = (cg, filters = [], after = null, lim = Infinity) => ({
    where: (f, op, v) => query(cg, [...filters, [f, op, v.getTime()]], after, lim),
    orderBy: () => query(cg, filters, after, lim),
    startAfter: (s) => query(cg, filters, s, lim),
    limit: (n) => query(cg, filters, after, n),
    get: async () => {
      const ok = (ms) => filters.every(([, op, v]) => (op === '<=' ? ms <= v : op === '<' ? ms < v : op === '>=' ? ms >= v : false));
      let rows = [...docs.entries()]
        .filter(([p, e]) => p.split('/').at(-2) === cg && e.data.generatedAt && ok(e.data.generatedAt.toMillis()))
        .map(([p, e]) => [p, e.data.generatedAt.toMillis()])
        .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
      if (after) {
        const am = after.get('generatedAt').toMillis();
        rows = rows.filter(([p, ms]) => ms > am || (ms === am && p > after.ref.path));
      }
      const out = rows.slice(0, lim).map(([p]) => snapOf(p));
      return { size: out.length, docs: out };
    },
  });
  const db = {
    collectionGroup: (cg) => query(cg),
    doc: (path) => ({
      get: async () => snapOf(path),
      set: async (d) => { docs.set(path, { data: { ...d }, ver: 1 }); },
      delete: async () => { docs.delete(path); },
    }),
  };
  return { db, docs, ts, DEL };
}

test('runPurge: 先頭の 1,000 件超が対象外（requirements）と若い design で埋まっても、続きの位置から読んで後ろの期限切れの sitemap を消す（F8・F5）。一巡が 2 日を超えたら overdue', async () => {
  const now = Date.parse('2026-12-01T18:30:00Z');
  const init = {};
  const f = fakeDb({});
  // 先頭: generatedAt の古い対象外の文書 30 件と、design（90 日）では若い 40〜60 日前の design 30 件。後ろ: 35 日前の sitemap（30 日）5 件
  for (let i = 0; i < 30; i++) init[`projects/r${i}/aiDrafts/requirements`] = { generatedAt: f.ts(now - (200 - i) * DAY_MS) };
  for (let i = 0; i < 30; i++) init[`projects/d${i}/aiDrafts/design`] = { generatedAt: f.ts(now - (60 - i * 0.5) * DAY_MS), generated: { x: 1 } };
  for (let i = 0; i < 5; i++) init[`projects/s${i}/aiDrafts/sitemap`] = { generatedAt: f.ts(now - (35 - i * 0.1) * DAY_MS), generated: { x: 1 } };
  const { db, docs, DEL } = fakeDb(init);
  const logs = [];
  const log = { info: (e, d) => logs.push(['info', e, d]), warn: (e, d) => logs.push(['warn', e, d]), error: (e, d) => logs.push(['error', e, d]) };
  let clock = now;
  const deps = {
    db, now: () => clock, log, env: { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '90' },
    deleteField: () => DEL, serverTimestamp: () => 'TS', limits: { pageSize: 10, maxPages: 2, concurrency: 5 },
  };
  const sitemapsLeft = () => [...docs.keys()].filter((p) => p.endsWith('/sitemap') && docs.get(p).data.generated).length;

  // 1 回目: 20 件（対象外だけ）で上限。sitemap には届かない → 続きの位置を残す
  const r1 = await purge.runPurge(deps);
  assert.equal(r1.hitPageLimit, true);
  assert.equal(r1.purged.sitemap, 0);
  assert.equal(sitemapsLeft(), 5);
  assert.ok(docs.has(purge.AI_PURGE_CURSOR_PATH), '続きの位置を保存する');

  // 2 回目（翌日）: 続きから読む。同じ先頭の 20 件で止まらない
  clock = now + DAY_MS;
  const r2 = await purge.runPurge(deps);
  assert.equal(r2.skippedNotTarget, 11, '残りの対象外 10 件＋境目の 1 件を読み直す（>=。冪等）');
  assert.ok(r2.skippedYoung > 0, '先頭へ戻らず、対象外の後ろ（若い design）まで進む');
  // 3 回目: まだ若い design の途中で上限。一巡を始めてから 2 日を超えた → overdue（先頭のページだけを見る検知では届かない）
  clock = now + 2.5 * DAY_MS;
  logs.length = 0;
  await purge.runPurge(deps);
  assert.equal(sitemapsLeft(), 5);
  assert.ok(logs.some(([l, e, d]) => l === 'warn' && e === 'ai.purge.overdue' && d?.status === 'slow-cycle'), `一巡が 2 日を超えたら overdue（${JSON.stringify(logs)}）`);
  // 4 回目: 若い design を越えて後ろの sitemap に届く
  clock = now + 3.5 * DAY_MS;
  await purge.runPurge(deps);
  assert.equal(sitemapsLeft(), 0, '後ろの期限切れの sitemap に届いて消す');
  // 若い design・対象外は消さない
  assert.equal([...docs.keys()].filter((p) => p.endsWith('/design') && docs.get(p).data.generated).length, 30);
  assert.equal([...docs.keys()].filter((p) => p.endsWith('/requirements') && docs.get(p).data.generatedAt).length, 30);

  // 末尾まで読み切ったら先頭へ戻る（一巡）。全件（65）が 1 回の上限（20）より多いので続きの位置は残り、先頭へ戻った実行で一巡の開始時刻が新しくなる
  let prev = docs.get(purge.AI_PURGE_CURSOR_PATH)?.data;
  let wrapped = false;
  for (let i = 0; i < 6 && !wrapped; i++) {
    clock += DAY_MS;
    await purge.runPurge(deps);
    const cur = docs.get(purge.AI_PURGE_CURSOR_PATH)?.data;
    assert.ok(cur, '上限に届く実行は続きの位置を残す');
    if (cur.afterMs < prev.afterMs) {
      wrapped = true;
      assert.equal(cur.cycleStartedMs, clock, '先頭へ戻ったら新しい一巡');
    }
    prev = cur;
  }
  assert.ok(wrapped, '末尾まで読んだら先頭へ戻る');
  // 続きの位置は時刻だけ（本文・パス・案件名を持たない）
  const c = docs.get(purge.AI_PURGE_CURSOR_PATH)?.data;
  assert.ok(c, '続きの位置がある');
  assert.deepEqual(Object.keys(c).sort(), ['afterMs', 'cycleStartedMs', 'updatedAt']);
  assert.equal(typeof c.afterMs, 'number');
  assert.equal(typeof c.cycleStartedMs, 'number');
});

test('runPurge: 続きの区間の末尾にちょうど上限で届いたら、カーソルを消さず次の実行で先頭の区間を読む（一巡を終えたことにしない）', async () => {
  const now = Date.parse('2026-12-01T18:30:00Z');
  const f = fakeDb({});
  // 先頭: 期限切れの sitemap 5 件（古い）。後ろ: 対象外 15 件（新しい）。pageSize 10・maxPages 2
  const init = {};
  for (let i = 0; i < 5; i++) init[`projects/s${i}/aiDrafts/sitemap`] = { generatedAt: f.ts(now - (300 - i) * DAY_MS), generated: { x: 1 } };
  for (let i = 0; i < 15; i++) init[`projects/r${i}/aiDrafts/requirements`] = { generatedAt: f.ts(now - (100 - i) * DAY_MS) };
  const { db, docs, DEL } = fakeDb(init);
  // 続きの位置: 対象外の先頭（100 日前）から。続きの区間は 15 件 = 1 ページ目 10 件・2 ページ目 5 件で末尾（ちょうど上限の 2 ページ目）
  const cycleStartedMs = now - 3 * DAY_MS;
  docs.set(purge.AI_PURGE_CURSOR_PATH, { data: { afterMs: now - 100 * DAY_MS, cycleStartedMs }, ver: 1 });
  const logs = [];
  const log = { info: (e, d) => logs.push(['info', e, d]), warn: (e, d) => logs.push(['warn', e, d]), error: (e, d) => logs.push(['error', e, d]) };
  let clock = now;
  const deps = {
    db, now: () => clock, log, env: { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '30' },
    deleteField: () => DEL, serverTimestamp: () => 'TS', limits: { pageSize: 10, maxPages: 2, concurrency: 5 },
  };
  const sitemapsLeft = () => [...docs.keys()].filter((p) => p.endsWith('/sitemap') && docs.get(p).data.generated).length;

  const r1 = await purge.runPurge(deps);
  assert.equal(r1.pages, 2);
  assert.equal(r1.skippedNotTarget, 15);
  assert.equal(r1.hitPageLimit, true, '先頭の区間が残っている＝上限に届いた');
  assert.equal(sitemapsLeft(), 5, '先頭はこの実行では読めていない');
  const c = docs.get(purge.AI_PURGE_CURSOR_PATH)?.data;
  assert.ok(c, '一巡を終えたことにせず、続きの位置を残す');
  assert.equal(c.afterMs, 0, '次の実行は先頭から');
  assert.equal(c.cycleStartedMs, now, '先頭から読むのは新しい一巡');

  // 2 回目: 先頭の期限切れの sitemap に届いて消す
  clock = now + DAY_MS;
  const r2 = await purge.runPurge(deps);
  assert.equal(sitemapsLeft(), 0, '先頭の区間の期限切れを消す');
  assert.equal(r2.purged.sitemap, 5);
});

test('runPurge: 続きと先頭の両方を上限の内で読み切ったら続きの位置を消す（一巡）', async () => {
  const now = Date.parse('2026-12-01T18:30:00Z');
  const f = fakeDb({});
  const { db, docs, DEL } = fakeDb({
    'projects/a/aiDrafts/sitemap': { generatedAt: f.ts(now - 300 * DAY_MS), generated: { x: 1 } },
    'projects/b/aiDrafts/requirements': { generatedAt: f.ts(now - 100 * DAY_MS) },
  });
  docs.set(purge.AI_PURGE_CURSOR_PATH, { data: { afterMs: now - 100 * DAY_MS, cycleStartedMs: now - DAY_MS }, ver: 1 });
  const r = await purge.runPurge({
    db, now: () => now, log: { info() {}, warn() {}, error() {} }, env: { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '30' },
    deleteField: () => DEL, serverTimestamp: () => 'TS', limits: { pageSize: 10, maxPages: 2, concurrency: 5 },
  });
  assert.equal(r.purged.sitemap, 1, '先頭の区間も読む');
  assert.equal(r.hitPageLimit, false);
  assert.equal(docs.has(purge.AI_PURGE_CURSOR_PATH), false);
});

test('runPurge: 上限に届かない実行は続きの位置を書かない（T-P2「他の文書は一切書かない」と同じ）', async () => {
  const now = Date.parse('2026-12-01T18:30:00Z');
  const f = fakeDb({});
  const { db, docs, DEL } = fakeDb({ 'projects/p1/aiDrafts/sitemap': { generatedAt: f.ts(now - 40 * DAY_MS), generated: { x: 1 } } });
  const log = { info() {}, warn() {}, error() {} };
  const r = await purge.runPurge({
    db, now: () => now, log, env: { AI_SITEMAP_RETENTION_DAYS: '30', AI_DESIGN_RETENTION_DAYS: '30' },
    deleteField: () => DEL, serverTimestamp: () => 'TS', limits: { pageSize: 10, maxPages: 2, concurrency: 5 },
  });
  assert.equal(r.purged.sitemap, 1);
  assert.equal(r.hitPageLimit, false);
  assert.equal(docs.has(purge.AI_PURGE_CURSOR_PATH), false);
});
