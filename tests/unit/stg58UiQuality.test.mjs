// W2-Q（段階 5・6 の live 画面。AC-Q02/Q05/Q07/Q09/Q11/Q15/X02）。ファイルの存在と中身（静的）で、配線・文言・出さないものを固定する。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/stg58UiQuality*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIVE_NAV, LIVE_DEMO_ITEMS } from '@/live/liveNav';
import { isActive } from '@/components/layout/nav';
import { LIVE_BOTTOM_MAX } from '@/live/liveNav';
import { approvalSteps, RELEASE_SKIPPED_TEXT } from '@/features/portal/portalSteps';
import { liveProjectView } from '@/live/projectView';
import { qualityClientProgress } from '@/live/quality';
import { LATER_STEP_ENTRIES } from '@/live/laterSteps';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));
const livePages = () => fs.readdirSync(path.join(root, 'src/live/pages'));
const pageSrc = (re) => livePages().filter((f) => re.test(f)).map((f) => read(`src/live/pages/${f}`)).join('\n');

test('LiveApp: 品質・CMS・分析・公開承認・レポートの全ルートを登録している（admin・開発者・お客様）', () => {
  const app = read('src/live/LiveApp.tsx');
  for (const p of ["'quality'", "'dev/quality'", "'portal/quality'", "'portal/publish'", "'portal/reports'", "'dev/cms'", "'dev/insights'", "'insights'"]) {
    assert.ok(app.includes(`path: ${p}`), `LiveApp に path: ${p} が無い`);
  }
  assert.match(app, /path: '[^']*cms'/, 'admin の CMS ルートが無い');
});

test('LiveApp（INT）: CMS・分析は実画面 LiveCmsPage / LiveInsightsPage / LivePortalReportsPage を lazy で参照（W2 の仮の入り口は撤去済み）', () => {
  const app = read('src/live/LiveApp.tsx');
  for (const f of ['LiveCmsPage', 'LiveInsightsPage', 'LivePortalReportsPage', 'LivePublishApprovalsPage']) {
    assert.ok(app.includes(`import('./pages/${f}')`), `${f} を参照していない`);
    assert.ok(exists(`src/live/pages/${f}.tsx`), `${f}.tsx が無い`);
  }
  assert.doesNotMatch(app, /LiveCmsRoute|LiveInsightsRoute/);
});

test('画面ファイル: 制作の完了（Build）・品質（開発者側 / お客様側）の live ページがある', () => {
  assert.ok(livePages().some((f) => /^LiveBuild.*\.tsx$/.test(f)), 'LiveBuild*.tsx が無い');
  assert.ok(livePages().some((f) => /^LiveQuality.*\.tsx$/.test(f)), 'LiveQuality*.tsx が無い');
  assert.ok(livePages().some((f) => /^LivePortalQuality.*\.tsx$/.test(f)), 'LivePortalQuality*.tsx が無い');
});

test('X02: live の品質画面は phase-0 の props だけの View を使い、demo の container（QualityPage / PortalQualityPage）と DemoStore を使わない', () => {
  const q = pageSrc(/^LiveQuality.*\.tsx$/);
  const pq = pageSrc(/^LivePortalQuality.*\.tsx$/);
  assert.match(q, /QualityView/, 'QualityView を使っていない');
  assert.match(q, /CategoryDetailView/, 'CategoryDetailView を使っていない');
  assert.match(pq, /PortalQualityView/, 'PortalQualityView を使っていない');
  for (const s of [q, pq, pageSrc(/^LiveBuild.*\.tsx$/)]) {
    assert.ok(!/useDemo\(/.test(s), 'useDemo( を呼んでいる');
    assert.ok(!/features\/(quality\/QualityPage|portal\/PortalQualityPage|quality\/CategoryDetail')/.test(s), 'demo の container を import している');
  }
});

test('AC-Q02/Q09: 画面は build.ts / quality.ts の入力づくりを通して callable を呼ぶ（版・editSeq・checksHash を見ている値で送る）', () => {
  const b = pageSrc(/^LiveBuild.*\.tsx$/) + read('src/live/pages/LiveProjectDetailPage.tsx');
  assert.match(b, /@\/live\/build|\.\.\/build/, 'build.ts を使っていない');
  assert.match(b, /buildUrlInput/);
  assert.match(b, /buildReasonInput/, '取り下げの理由必須の入力が無い');
  assert.match(b, /buildApproveInput/);
  const q = pageSrc(/^LiveQuality.*\.tsx$/) + pageSrc(/^LivePortalQuality.*\.tsx$/);
  assert.match(q, /qualityCompleteInput/);
  assert.match(q, /qualityWithdrawInput/);
  assert.match(q, /checkQualityInputs/);
});

test('AC-Q05: demo の「代表 N 問を収録」は live に出さない', () => {
  const s = pageSrc(/^Live(Quality|PortalQuality|Build).*\.tsx$/);
  assert.ok(s.length > 0, 'live の品質画面が無い');
  assert.ok(!/代表\s*\{?\s*\d*\s*\}?\s*問を収録/.test(s));
});

test('AC-Q07/Q11: お客様は依頼前は「準備中」、完了後は鍵の表示（lockedStep・完了済みを View へ渡す）', () => {
  const pq = pageSrc(/^LivePortalQuality.*\.tsx$/);
  assert.match(pq, /lockedStep/, '依頼前の準備中（lockedStep）を渡していない');
  assert.match(pq, /approvedAt/, '完了済み（approvedAt）を渡していない');
  const q = pageSrc(/^LiveQuality.*\.tsx$/);
  assert.match(q, /clientCompleted|qualityApprovedAt/, '開発者側も完了済みを View へ渡していない');
});

test('AC-Q09: 完了ボタンは全項目が両側済みでないと押せず、拒否されたら最新を読み直す', () => {
  const pq = pageSrc(/^LivePortalQuality.*\.tsx$/);
  assert.match(pq, /onComplete/);
  assert.match(pq, /(refetch|reload|読み直|refresh|reread)/i, '拒否後に読み直す処理が無い');
});

test('AC-Q15: approvalSteps の出力（options あり）: ⑦ は隠さず「この案件では公開の承認はありません」・⑥ は done/total。options 無し（demo）は従来のまま', () => {
  const project = { id: 'p1', siteName: 'S', clientName: 'C', stage: 'quality', projectId: 'p1' };
  const req = { projectId: 'p1', status: 'approved', answers: {}, approvedAt: '2026-11-29T00:00:00.000Z', analyzedAt: '2026-11-28T00:00:00.000Z' };
  const view = liveProjectView(project, req, [], { sitemap: { before: { nodes: [], edges: [] }, after: { nodes: [], edges: [] } }, design: { selected: null }, qualityChecks: {}, pages: [], diagnoses: [], signage: [] }, null);
  const live = approvalSteps(view, { releaseSkipped: true, qualityProgress: { done: 3, total: 110 } });
  const release = live.find((s) => s.key === 'release');
  assert.equal(release.no, 7, '⑦ は隠さず番号を保つ');
  assert.equal(release.status, 'locked');
  assert.equal(release.lockedReason, RELEASE_SKIPPED_TEXT);
  assert.equal(RELEASE_SKIPPED_TEXT, 'この案件では公開の承認はありません');
  assert.deepEqual(live.find((s) => s.key === 'quality').progress, { done: 3, total: 110 });
  // options 無し（demo の呼び出し）は飛ばさず、件数は demo の数え方（お客様の確認の数 / 項目数）
  const demo = approvalSteps(view);
  assert.notEqual(demo.find((s) => s.key === 'release').lockedReason, RELEASE_SKIPPED_TEXT);
  assert.equal(demo.find((s) => s.key === 'quality').progress.done, 0);
});

test('AC-Q15: live の呼び出し元が options を渡している（0 件でない）', () => {
  const detail = read('src/live/pages/LiveProjectDetailPage.tsx');
  assert.match(detail, /releaseSkipped:\s*true/);
  assert.match(detail, /liveQualityProgress\(/); // 0/110 を出さない（finalFix58 M7）。中で qualityClientProgress を使う
  assert.equal((detail.match(/approvalOptions=\{approvalOptions\}/g) ?? []).length, 2, 'ProjectDetailView と ClientStatusPanel の両方へ渡す');
  assert.match(read('src/features/projects/ProjectDetailView.tsx'), /approvalSteps\(state, \{ designAvailable, \.\.\.approvalOptions \}\)/);
  assert.match(read('src/features/projects/clientStatus.ts'), /approvalSteps\(w, options\)/);
});

test('AC-Q15: qualityClientProgress は お客様のチェックが付いた項目 / 項目数', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(qualityClientProgress(undefined, ids), { done: 0, total: 3 });
  assert.deepEqual(qualityClientProgress({ a: { client: { at: 't' } }, b: { client: {} }, c: {}, z: { client: { at: 't' } } }, ids), { done: 1, total: 3 });
});

test('到達性: お客様の確認・承認から 制作の完了・品質チェック・公開の承認 へ開ける', () => {
  assert.deepEqual(LATER_STEP_ENTRIES.map((e) => e.to), ['/portal/build', '/portal/quality', '/portal/publish']);
  const page = read('src/live/pages/PortalApprovalPage.tsx');
  assert.match(page, /<LaterStepEntries \/>/, '確認・承認の画面に描いていない');
  assert.match(page, /component=\{RouterLink\} to=\{e\.to\}/);
  const app = read('src/live/LiveApp.tsx');
  for (const p of ['portal/build', 'portal/quality', 'portal/publish', 'portal/pages', 'portal/news']) assert.ok(app.includes(`path: '${p}'`), `${p} のルートが無い`);
});

test('到達性（ナビ）: お客様のメニューに サイトの更新（/portal/pages）・お知らせ（/portal/news）。下部タブは先頭 4 つだけ', () => {
  const byTo = Object.fromEntries(LIVE_NAV.client.map((i) => [i.to, i]));
  assert.equal(byTo['/portal/pages'].label, 'サイトの更新');
  assert.equal(byTo['/portal/news'].label, 'お知らせ');
  assert.ok(isActive(byTo['/portal/pages'], '/portal/pages'));
  assert.ok(isActive(byTo['/portal/news'], '/portal/news'));
  assert.ok(!isActive(byTo['/portal/approvals'], '/portal/pages'));
  assert.equal(LIVE_BOTTOM_MAX, 4);
  assert.match(read('src/live/LiveShell.tsx'), /items\.slice\(0, LIVE_BOTTOM_MAX\)/);
  for (const role of ['admin', 'developer']) assert.ok(LIVE_NAV[role].length <= LIVE_BOTTOM_MAX, `${role} の下部タブが切れる`);
});

test('MAJOR: 品質依頼ボタンは draft のときだけ。制作の完了のやり直しは品質の依頼後・完了後は出さない', () => {
  assert.match(read('src/live/pages/LiveQualityPage.tsx'), /quality\.status !== 'draft' \? null/);
  const panel = read('src/live/pages/LiveBuildPanel.tsx');
  assert.match(panel, /b\.status === 'approved' && !qualityStarted/);
  assert.match(panel, /qualityStarted = data\?\.quality\.status === 'requested' \|\| data\?\.quality\.status === 'completed'/);
});

test('MAJOR: サーバーの拒否理由（build/common.ts の StageReason）の主なものは、画面側に日本語の文がある', () => {
  const common = read('functions/src/build/common.ts');
  const reasons = [...common.slice(common.indexOf('type StageReason')).split(';')[0].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  for (const r of ['quality-started', 'design-not-approved', 'revision-limit', 'checklist-mismatch', 'checklist-missing']) assert.ok(reasons.includes(r), `${r} がサーバーに無い`);
  const data = read('src/live/pages/LiveQualityData.tsx');
  const table = data.slice(data.indexOf('const REASONS'), data.indexOf('};', data.indexOf('const REASONS')));
  for (const r of ['quality-started', 'design-not-approved', 'revision-limit', 'checklist-mismatch', 'checklist-missing']) {
    assert.match(table, new RegExp(`'${r}': '[^']*[ぁ-んァ-ン一-龯][^']*'`), `${r} の日本語の文が REASONS に無い`);
  }
  assert.match(table, /'checklist-missing': '品質チェック項目が未登録です'/);
});

test('MINOR: 一括メニューは変更できないとき出さない／戻り先は routes.list／完了済みは 1970 を出さない／準備中・読み直しの理由を出す', () => {
  const qv = read('src/features/quality/QualityView.tsx');
  assert.match(qv, /!clientCompleted && !locked && <BulkMenu/);
  assert.match(read('src/live/pages/LiveQualityPage.tsx'), /to: routes\.list/);
  const pq = read('src/live/pages/LivePortalQualityPage.tsx');
  assert.ok(!/new Date\(0\)/.test(pq), '1970 の既定値が残っている');
  assert.match(pq, /completed=\{status === 'completed'\}/);
  assert.match(pq, /toast\('まだ両側/);
  assert.match(read('src/live/pages/LiveBuildPanel.tsx'), /build-preparing/);
});

test('ナビ: お客様に レポート が追加され、品質・公開承認の行き先も選択中として扱われる（fallback は LIVE_DEMO_ITEMS に）', () => {
  const tos = LIVE_NAV.client.map((i) => i.to);
  assert.ok(tos.includes('/portal/reports'), 'お客様ナビに /portal/reports が無い');
  for (const p of ['/portal/quality', '/portal/publish']) {
    assert.ok(LIVE_NAV.client.some((i) => isActive(i, p)), `${p} を開いている間に選択中になる項目が無い`);
  }
  for (const i of LIVE_NAV.client) {
    assert.ok(LIVE_DEMO_ITEMS.some((d) => d.area === 'portal' && d.fallback.to === i.to), `${i.to} の fallback が LIVE_DEMO_ITEMS に無い`);
  }
  // 管理者・開発者は品質画面を開いている間「プロジェクト」が選択中
  assert.ok(LIVE_NAV.developer.some((i) => isActive(i, '/dev/quality')), '/dev/quality が選択中にならない');
  assert.ok(LIVE_NAV.admin.some((i) => isActive(i, '/quality')), '/quality が選択中にならない');
});

test('代理チェック: proxyClientInputs は、お客様側が未チェック・対象外でない項目だけに proxyClient:true で送る。200 件ごとに分ける。代理の印は「（アフロ代理）」表示', async () => {
  const { proxyClientInputs, proxyMarkLabel, CHECK_OPS_MAX } = await import('@/live/quality');
  const items = { a: { client: { at: '2026-12-14T00:00:00.000Z' } }, b: { na: { reason: 'x' } }, c: {} };
  const one = proxyClientInputs('p1', 1, ['a', 'b', 'c', 'd'], items);
  assert.deepEqual(one, [{ projectId: 'p1', checklistVersion: 1, ops: [{ itemId: 'c', checked: true }, { itemId: 'd', checked: true }], proxyClient: true }]);
  assert.deepEqual(proxyClientInputs('p1', 1, ['a', 'b'], items), []);
  const many = Array.from({ length: CHECK_OPS_MAX + 1 }, (_, i) => `i${i}`);
  const chunks = proxyClientInputs('p1', 1, many, undefined);
  assert.deepEqual(chunks.map((i) => i.ops.length), [CHECK_OPS_MAX, 1]);
  assert.ok(chunks.every((i) => i.proxyClient === true));
  assert.equal(proxyMarkLabel('藤井 慎'), '藤井 慎（アフロ代理）');
});
