// W2-I: live のインサイト（LiveInsightsPage）とお客様ポータルのレポート（LivePortalReportsPage）の配線・安全性の確認（AC I01 I07 I08 I09 I10 X02）。
// 画面の実体は src/live/pages/ に置く（LiveApp.tsx・liveNav.ts・src/live/diagnosis.ts は変えない）。ソースを読んで確かめる（React・Firebase を読み込まない）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const INS = path.join(root, 'src/live/pages/LiveInsightsPage.tsx');
const REP = path.join(root, 'src/live/pages/LivePortalReportsPage.tsx');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const code = (f) => {
  assert.ok(fs.existsSync(f), `missing ${path.relative(root, f)}`);
  return strip(fs.readFileSync(f, 'utf8'));
};

test('I01: 両ページがあり、default export のコンポーネント', () => {
  for (const f of [INS, REP]) assert.match(code(f), /export\s+default\s+(async\s+)?function\s+\w+|export\s+default\s+\w+\s*;?/, `${path.basename(f)} has no default export`);
});

test('I01: インサイトは診断の通信口（src/live/diagnosis.ts）から購読・依頼・公開・追加開発の下書きをつなぐ', () => {
  const c = code(INS);
  assert.match(c, /from\s*['"](\.\.\/diagnosis|@\/live\/diagnosis)['"]/, 'does not import live/diagnosis');
  for (const fn of ['subscribeDiagnoses', 'requestDiagnosis', 'shareDiagnosis', 'createFollowUp']) assert.match(c, new RegExp(String.raw`\b${fn}\b`), `${fn} not used`);
});

test('I07: 実行は押下ごとの requestId（UUID）で依頼し、基本診断と AI 診断を選べる', () => {
  const c = code(INS);
  assert.match(c, /randomUUID\s*\(/, 'requestId is not a per-click UUID');
  assert.match(c, /基本/, 'no basic diagnosis label');
  assert.match(c, /AI/, 'no AI diagnosis label');
});

test('I08: 「お客様に公開」ボタンがあり shareDiagnosis を呼ぶ', () => {
  const c = code(INS);
  assert.match(c, /お客様に公開/);
  assert.match(c, /shareDiagnosis\s*\(/);
});

test('I09: 追加開発の下書き（createFollowUp）で新しい案件は作らない', () => {
  const c = code(INS);
  assert.match(c, /createFollowUp\s*\(/);
  assert.doesNotMatch(c, /createProject|createNewProject/);
});

test('I10: ポータルのレポートは共有された報告（subscribeReports）だけ。社内の診断を読まない', () => {
  const c = code(REP);
  assert.match(c, /from\s*['"](\.\.\/diagnosis|@\/live\/diagnosis)['"]/);
  assert.match(c, /\bsubscribeReports\b/);
  assert.doesNotMatch(c, /subscribeDiagnoses|costMicroUsd|\bmodel\b\s*[:.]|promptVersion/, 'portal page must not touch internal diagnosis data');
});

test('X02: demo の store を読まず、phase-0 の View（props だけ）で描く', () => {
  for (const [f, views] of [[INS, ['InsightsView']], [REP, ['PortalReportsView']]]) {
    const c = code(f);
    assert.doesNotMatch(c, /from\s*['"]@\/store/, `${path.basename(f)} imports @/store`);
    assert.doesNotMatch(c, /useDemo\w*\s*\(/, `${path.basename(f)} calls useDemo*`);
    for (const v of views) assert.match(c, new RegExp(String.raw`from\s*['"][^'"]*${v}['"]`), `${path.basename(f)} does not import ${v}`);
  }
});

test('ST-17: AI の出力は文字としてだけ描く（HTML として差し込まない）', () => {
  for (const f of [INS, REP]) {
    const c = code(f);
    assert.doesNotMatch(c, /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write/, `${path.basename(f)} injects HTML`);
  }
});

test('未接続の指標は「未接続」と出し、見本の数値は「デモ表示」と明示した sampleMetrics だけで出す（2026-12-21 ユーザー「一旦デモを表示」）', () => {
  const c = code(INS);
  assert.match(c, /未接続/);
  // 見本の数値は metricsOf だけを取り込み、sampleMetrics として渡す（他の projectContent の値は live に入れない）
  assert.match(c, /import\s*\{\s*metricsOf\s*\}\s*from\s*['"]@\/data\/projectContent['"]/);
  // デモ表示のオン・オフ（2026-12-21）: オンのときだけ見本を渡す。既定はオン（'off' と保存したときだけオフ）。切替は画面のスイッチ
  assert.match(c, /sampleMetrics=\{sampleOn \? metricsOf\('p1'\) : undefined\}/);
  assert.match(c, /sampleToggle=\{\{ on: sampleOn, onChange: changeSample \}\}/);
  assert.match(c, /getItem\(SAMPLE_KEY\) !== 'off'/);
  assert.match(fs.readFileSync(path.join(root, 'src/features/insights/InsightsView.tsx'), 'utf8'), /label="デモ表示"/);
  assert.match(fs.readFileSync(path.join(root, 'src/features/insights/InsightsView.tsx'), 'utf8'), /デモ表示です（計測はまだ接続していません/);
  const r = code(REP);
  assert.doesNotMatch(r, /from\s*['"]@\/data\/projectContent['"]/);
});

test('変えてはいけないファイルは変えていない（src/live/diagnosis.ts は通信口のまま）', () => {
  const d = fs.readFileSync(path.join(root, 'src/live/diagnosis.ts'), 'utf8');
  for (const fn of ['requestDiagnosis', 'shareDiagnosis', 'createFollowUp', 'subscribeReports', 'subscribeDiagnoses']) assert.match(d, new RegExp(String.raw`export (async )?function ${fn}\b`));
});
