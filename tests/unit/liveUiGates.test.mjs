// live の画面の出し分け（段階 5〜8 の本番確認 12-10 の指摘 F1〜F3）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { portalCopyOf } from '@/features/cms/kindCopy';
import { BUILD_DECLARE_NOT_YET, canDeclareBuild, canRunDiagnosisAt, hasAiAnalysis } from '@/live/stageGates';

test('F1: live の公開の説明にデモの文が入らない／デモは従来どおり', () => {
  for (const k of ['page', 'news']) {
    assert.ok(!portalCopyOf(k, true).includes('デモ'));
    assert.ok(!portalCopyOf(k, true).includes('実際のサーバー'));
    assert.ok(portalCopyOf(k, false).includes('公開はデモ上の状態変更のみで'));
  }
  assert.equal(portalCopyOf('page', true), 'サイトの固定ページを編集し、承認を経て公開します。');
});

test('F2: 診断は運用・改善の段階だけ実行できる', () => {
  for (const s of ['hearing', 'requirements', 'schedule', 'build', 'quality']) assert.equal(canRunDiagnosisAt(s), false, s);
  assert.equal(canRunDiagnosisAt(undefined), false);
  assert.equal(canRunDiagnosisAt('operation'), true);
  assert.equal(canRunDiagnosisAt('improvement'), true);
});

test('F2: AI のバッジは AI の分析がある結果があるときだけ', () => {
  assert.equal(hasAiAnalysis({ ai: undefined }), false);
  assert.equal(hasAiAnalysis(undefined), false);
  assert.equal(hasAiAnalysis({ ai: { findings: [] } }), true);
});

test('F3: 制作の完了の宣言はデザイン承認後だけ（サーバーの declare と同じ）', () => {
  assert.equal(canDeclareBuild('approved'), true);
  for (const s of [undefined, null, 'draft', 'requested', 'none']) assert.equal(canDeclareBuild(s), false, String(s));
  assert.match(BUILD_DECLARE_NOT_YET, /デザインの承認後/);
});

test('配線: live の画面が判定を使っている（ボタンの無効化・フォームの出し分け・文言）', () => {
  const ins = readFileSync('src/live/pages/LiveInsightsPage.tsx', 'utf8');
  assert.match(ins, /disabled=\{busy !== null \|\| !canRun\}/);
  assert.ok(!ins.includes('診断を実行（基本・AI）'));
  assert.match(ins, /records\.some\(hasAiAnalysis\)/);
  const bp = readFileSync('src/live/pages/LiveBuildPanel.tsx', 'utf8');
  assert.match(bp, /canDeclareBuild\(data\.designApproved/);
  const iv = readFileSync('src/features/insights/InsightsView.tsx', 'utf8');
  assert.match(iv, /p\.notConnected \? '[^']*4か月ごとの診断で/);
});

test('F1: live の CMS の運用前の見出し（LiveCmsPage）もデモの文を出さない（12-10 QA 5）', () => {
  const src = readFileSync(new URL('../../src/live/pages/LiveCmsPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /meta\.portal/);
  assert.match(src, /portalCopyOf\(kind, true\)/);
});
