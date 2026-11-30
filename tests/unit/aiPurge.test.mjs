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
test('AI_DRAFT_PURGE_TARGETS は sitemap と design だけ（requirements は対象外。N-6）', () => {
  assert.deepEqual([...purge.AI_DRAFT_PURGE_TARGETS], ['sitemap', 'design']);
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
