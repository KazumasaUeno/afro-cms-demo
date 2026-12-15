// 2026-12-15 UI の抜け 5 件: live の行き先の表（toLiveRoutes）・live のリリース画面の判定（liveReleaseView）・AI SEO は運用だけ。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STAGE_LINKS } from '@/features/projects/projectHelpers';
import { toLiveRoutes } from '@/features/projects/liveRoutes';
import { LIVE_RELEASE_NOTE, liveReleaseView } from '@/live/release';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const admin = { dev: false, cms: '/portal/pages', news: '/portal/news', stageLinks: STAGE_LINKS };
const dev = {
  dev: true, cms: '/dev/cms', news: '/dev/news',
  stageLinks: { ...STAGE_LINKS, build: [{ label: '素材ドライブ', to: '/dev/assets' }, { label: 'サイトマップ', to: '/dev/sitemap' }], release: [{ label: 'リリース画面', to: '/dev/release' }], operation: [{ label: 'ページを編集', to: '/dev/cms' }, { label: 'AI SEO', to: '/dev/seo' }] },
};

test('live の管理者: 運用のボタンは /cms・/cms/news（/portal/* はお客様だけ）。リリースは /release。素材ドライブは外す', () => {
  const r = toLiveRoutes(admin);
  assert.deepEqual(r.stageLinks.operation.map((l) => l.to), ['/cms', '/cms/news', '/seo']);
  assert.equal(r.cms, '/cms');
  assert.equal(r.news, '/cms/news');
  assert.deepEqual(r.stageLinks.release.map((l) => l.to), ['/release']);
  assert.ok(!r.stageLinks.build.some((l) => l.to === '/assets'));
});

test('live の開発者: /dev/cms・/dev/release はそのまま。素材ドライブだけ外す', () => {
  const r = toLiveRoutes(dev);
  assert.deepEqual(r.stageLinks.build.map((l) => l.to), ['/dev/sitemap']);
  assert.deepEqual(r.stageLinks.operation.map((l) => l.to), ['/dev/cms', '/dev/seo']);
  assert.deepEqual(r.stageLinks.release.map((l) => l.to), ['/dev/release']);
});

test('demo の表は変えない（toLiveRoutes は元を書き換えない）', () => {
  toLiveRoutes(admin);
  assert.deepEqual(STAGE_LINKS.operation.map((l) => l.to), ['/portal/pages', '/portal/news', '/seo']);
  assert.ok(STAGE_LINKS.build.some((l) => l.to === '/assets'));
});

test('AI SEO は運用だけ（改善の段階のボタンに無い。admin・開発者とも）', () => {
  assert.deepEqual(STAGE_LINKS.improvement.map((l) => l.to), ['/insights']);
  assert.ok(!/improvement:[^\n]*seo/.test(read('src/features/projects/projectRoutes.ts')));
  assert.ok(STAGE_LINKS.operation.some((l) => l.to === '/seo'));
});

test('liveReleaseView: 運用中は公開済み。公開前は条件の進み具合。注記は公開の承認なし', () => {
  const base = { stage: 'quality', buildStatus: 'approved', qualityStatus: 'requested' };
  assert.equal(liveReleaseView(base).status.text, '公開の準備中');
  assert.equal(liveReleaseView(base).conditions.filter((c) => c.done).length, 1);
  assert.equal(liveReleaseView({ ...base, qualityStatus: 'completed' }).status.text, '運用へ進めます');
  const op = liveReleaseView({ stage: 'operation', buildStatus: null, qualityStatus: null, stagingUrl: 'https://x.example' });
  assert.equal(op.status.text, '公開済み（運用中）');
  assert.ok(op.launched && op.conditions.every((c) => c.done));
  assert.equal(op.stagingUrl, 'https://x.example');
  assert.equal(liveReleaseView({ stage: 'build', buildStatus: null, qualityStatus: null }).stagingUrl, null);
  assert.match(LIVE_RELEASE_NOTE, /公開の承認はありません/);
});

test('戻る導線: AI SEO と インサイトの「まだ無い」状態にも「プロジェクト詳細」がある', () => {
  assert.match(read('src/features/seo/AiSeoView.tsx'), /to=\{detailTo\}/);
  const ins = read('src/features/insights/InsightsView.tsx');
  assert.ok(ins.indexOf('to={p.detailTo}') > 0 && ins.indexOf('to={p.detailTo}') < ins.indexOf('!p.improvement || !metrics'));
});

test('live のリリース画面は demo の store と書き込みを使わない', () => {
  for (const f of ['src/live/pages/LiveReleasePage.tsx', 'src/features/release/ReleaseView.tsx', 'src/live/release.ts']) {
    assert.ok(!/useDemo|DemoStore|RequestApprovalButton|dispatch\(/.test(read(f)), f);
  }
});

test('12-15 CR Minor: リリース画面は demo と live が同じ部品（ReleaseView）。複製を持たない・段階前の説明文も同じ', () => {
  const demo = read('src/features/release/ReleasePage.tsx');
  const live = read('src/live/pages/LiveReleasePage.tsx');
  assert.match(demo, /<ReleaseView/);
  assert.match(live, /<ReleaseView/);
  assert.ok(!/<Surface|<PageHeader/.test(demo) && !/<Surface|<PageHeader/.test(live), '見た目は ReleaseView だけが持つ');
  assert.match(live, /deliveryDate=\{dates\?\.deliveryDate \?\? null\}/, '納品予定日の行も demo と同じ');
  const v = liveReleaseView({ stage: 'design', buildStatus: null, qualityStatus: null });
  assert.equal(v.notYet, true);
  assert.equal(v.status.text, 'リリースの段階の前');
  assert.match(live, /notYetText=\{LIVE_RELEASE_NOT_YET_TEXT\}/, 'live は運用へ進む文（公開の準備には進まない）');
  assert.equal(liveReleaseView({ stage: 'build', buildStatus: null, qualityStatus: null }).notYet, false);
  assert.equal(liveReleaseView({ stage: 'operation', buildStatus: null, qualityStatus: null }).notYet, false);
});
