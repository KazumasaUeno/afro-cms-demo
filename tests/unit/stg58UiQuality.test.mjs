// W2-Q（段階 5・6 の live 画面。AC-Q02/Q05/Q07/Q09/Q11/Q15/X02）。ファイルの存在と中身（静的）で、配線・文言・出さないものを固定する。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/stg58UiQuality*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIVE_NAV, LIVE_DEMO_ITEMS } from '@/live/liveNav';
import { isActive } from '@/components/layout/nav';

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

test('LiveApp: CMS・分析は固定名の薄いモジュール LiveCmsRoute / LiveInsightsRoute を lazy で参照（他ユニットはこの 2 ファイルを編集しない）', () => {
  const app = read('src/live/LiveApp.tsx');
  assert.match(app, /lazy\(\(\) => import\('\.\/pages\/LiveCmsRoute'\)\)/);
  assert.match(app, /lazy\(\(\) => import\('\.\/pages\/LiveInsightsRoute'\)\)/);
  for (const f of ['LiveCmsRoute', 'LiveInsightsRoute']) {
    assert.ok(exists(`src/live/pages/${f}.tsx`), `${f}.tsx が無い`);
    assert.match(read(`src/live/pages/${f}.tsx`), /export default/, `${f} に default export が無い`);
  }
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

test('AC-Q15: 節目 ⑥ は done/total、⑦ は隠さず「この案件では公開の承認はありません」。リリース段（6）は表示から飛ばす', () => {
  const all = read('src/features/portal/portalSteps.ts') + pageSrc(/^LivePortal.*\.tsx$/) + pageSrc(/^LiveProjectDetail.*\.tsx$/);
  assert.match(all, /この案件では公開の承認はありません/);
  assert.match(read('src/live/pages/LiveProjectDetailPage.tsx') + read('src/features/portal/portalSteps.ts'), /(skipRelease|release.*skip|skip.*release|releaseSkipped)/i, 'ステッパー・進捗でリリース段を飛ばす処理が無い');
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
