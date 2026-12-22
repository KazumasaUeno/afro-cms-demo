// U8 2026-12-09: ライブ提案 → スライド「④ 制作 — サイト構成」への戻り（キーで指す）と、作成待ちの紹介動画の出し入れ。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { SLIDE_KEYS, slideIndexForKey, initialSlideIndex, slidePath, liveReturnPath } from '../../src/features/present/slideLink.ts';
import { introVideoPhase, introVideoReplay, introVideoAutoplay, introVideoReadyLabel, introVideoShouldOpen, introVideoError, INTRO_VIDEO_FILE, INTRO_VIDEO_POSTER, INTRO_VIDEO_MAX_PLAYS } from '../../src/features/present/live/presentLiveModel.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const page = read('src/features/present/PresentPage.tsx');

test('slide キー: TITLES・描画の順と同じ数・順で、sitemap は「サイト構成・SEO」', () => {
  const titles = page.match(/const TITLES = \[([^\]]*)\]/)[1].split(',').map((t) => t.trim().replace(/'/g, ''));
  assert.equal(SLIDE_KEYS.length, titles.length);
  assert.equal(titles[slideIndexForKey('sitemap')], 'サイト構成・SEO');
  const slides = page.match(/const slides = \[([^]*?)\];/)[1];
  const order = [...slides.matchAll(/<(\w+)Slide /g)].map((m) => m[1].toLowerCase());
  assert.equal(order[slideIndexForKey('sitemap')], 'sitemapseo');
  assert.equal(order[slideIndexForKey('closing')], 'closing');
  assert.ok(page.includes('initialSlideIndex(search)'), 'PresentPage が ?slide= を読む');
});

test('slide: キーの解釈（不正・空は先頭）と戻り先', () => {
  assert.equal(slideIndexForKey('sitemap'), 5);
  assert.equal(slideIndexForKey('nope'), null);
  assert.equal(slideIndexForKey(null), null);
  assert.equal(initialSlideIndex('?slide=sitemap'), 5);
  assert.equal(initialSlideIndex('?x=1&slide=closing'), 9);
  assert.equal(initialSlideIndex('?slide=5'), 0, '番号では指せない');
  assert.equal(initialSlideIndex(''), 0);
  assert.equal(slidePath('sitemap'), '/present?slide=sitemap');
  assert.equal(liveReturnPath('beforeAfter'), '/present?slide=sitemap');
  assert.equal(liveReturnPath('closing'), '/present?slide=sitemap');
  for (const s of ['intro', 'url', 'hearing', 'generating']) assert.equal(liveReturnPath(s), '/present');
});

test('紹介動画: 開く・閉じる・できた・エラーの判定', () => {
  const p = (open, runState, error = false) => introVideoPhase({ open, runState, error });
  assert.equal(p(false, 'generating'), 'closed');
  assert.equal(p(true, null), 'playing');
  assert.equal(p(true, 'hearing'), 'playing');
  assert.equal(p(true, 'generating'), 'playing');
  assert.equal(p(true, 'ready'), 'ready');
  assert.equal(p(false, 'ready'), 'closed', '閉じたら、できても開き直さない');
  assert.equal(p(true, 'failed'), 'closed');
  assert.equal(p(true, 'deleting'), 'closed');
  assert.equal(p(true, 'generating', true), 'closed', '画面のエラーが出たら閉じる');
  assert.equal(p(true, 'ready', true), 'closed');
});

test('紹介動画: 2 回で止める・動きを減らすときは自動再生しない・文言', () => {
  assert.equal(INTRO_VIDEO_MAX_PLAYS, 2);
  assert.equal(introVideoReplay(1), true);
  assert.equal(introVideoReplay(2), false);
  assert.equal(introVideoAutoplay(true), false);
  assert.equal(introVideoAutoplay(false), true);
  assert.equal(introVideoReadyLabel(3), '3案ができました');
  assert.equal(introVideoReadyLabel(2), '2案ができました');
  assert.equal(introVideoReadyLabel(0), 'できました');
});

test('紹介動画: ファイルがあり 50MB 未満・配線（ヒアリング送信で開く／エラーで閉じる／ビフォーアフターに戻るボタン）', () => {
  for (const f of [INTRO_VIDEO_FILE, INTRO_VIDEO_POSTER]) assert.ok(statSync(new URL(`../../public/${f}`, import.meta.url)).size > 1000, f);
  assert.ok(statSync(new URL(`../../public/${INTRO_VIDEO_FILE}`, import.meta.url)).size < 50 * 1024 * 1024);
  const live = read('src/features/present/live/LivePresentPage.tsx');
  assert.ok(live.includes('introVideoPhase(') && live.includes('introVideoError('));
  assert.ok(live.includes('<IntroVideoModal'));
  assert.ok(live.includes('onSlides={back}') && live.includes('liveReturnPath(s.step)'));
  assert.ok(read('src/features/present/live/LiveSteps.tsx').includes('onClick={onSlides}'));
  // 2026-12-17 ユーザー: 題名（表記は 2026-12-22 に「アフロ AI CMS」へ統一）・案ができても動画は止めない（最後まで流れるか手で止めるまで）
  const modal = read('src/features/present/live/IntroVideoModal.tsx');
  assert.ok(modal.includes('>アフロ AI CMSサービス紹介<') && !modal.includes('アフロCMS') && !modal.includes('アフロAiCMS'));
  assert.ok(!modal.includes('.pause()'), 'ready で pause しない');
  assert.ok(modal.includes("introVideoReplay(plays.current) && phase === 'playing'"), 'ready 後は最後まで流して繰り返さない');
});

test('紹介動画: 作成前の run でだけ開く・止まり／案の失敗でも閉じる・閉じたらエラーが消えても開き直さない', () => {
  assert.equal(introVideoShouldOpen('hearing'), true);
  assert.equal(introVideoShouldOpen('fetched'), true);
  for (const s of ['generating', 'ready', 'failed', undefined, null]) assert.equal(introVideoShouldOpen(s), false);
  const e = (o) => introVideoError({ error: false, runError: false, stalled: false, failures: 0, ...o });
  assert.equal(e({}), false);
  for (const o of [{ error: true }, { runError: true }, { stalled: true }, { failures: 1 }]) assert.equal(e(o), true);
  // 流れ: 開く → 止まり（error）→ 画面が閉じる（open=false）→ 止まりが消えても closed のまま
  let open = introVideoShouldOpen('hearing');
  assert.equal(introVideoPhase({ open, runState: 'generating', error: e({}) }), 'playing');
  assert.equal(introVideoPhase({ open, runState: 'generating', error: e({ stalled: true }) }), 'closed');
  open = false;
  assert.equal(introVideoPhase({ open, runState: 'generating', error: e({}) }), 'closed');
});
