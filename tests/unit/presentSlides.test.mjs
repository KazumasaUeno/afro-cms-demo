// 0.57.1: 営業プレゼン（/present）のスライド構成（2026-12-02 ユーザーの修正指示 CMSプレゼンページ.pptx）と、
// ライブ提案の「今のページの気づき」は 2026-12-08 に画面から外した（既定の AiBadge も使わない）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIVE_TEXT } from '../../src/features/present/live/presentLiveModel.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const page = read('src/features/present/PresentPage.tsx');

test('スライドは pptx の順で 10 枚・見出しと描画の数が一致する', () => {
  const titles = page.match(/const TITLES = \[([^\]]*)\]/)[1].split(',').map((t) => t.trim().replace(/'/g, ''));
  assert.deepEqual(titles, ['はじめに', 'スピードとコスト', 'AI要件定義', 'デザインヒアリング', 'デザイン案', 'サイト構成・SEO', '開発体制', 'AI改善診断', 'AI運用', 'おわりに']);
  const slides = page.match(/const slides = \[([^]*?)\];/)[1];
  const order = [...slides.matchAll(/<(\w+Slide) /g)].map((m) => m[1]);
  assert.deepEqual(order, ['TitleSlide', 'SpeedSlide', 'AnalysisSlide', 'BrandSlide', 'DesignSlide', 'SitemapSeoSlide', 'FlowSlide', 'ImproveSlide', 'AiOpsSlide', 'ClosingSlide']);
});

test('pptx の文言（見出し）が入っている', () => {
  for (const t of [
    'AI×プロ品質。', 'WEBサイト制作から運用まで', 'AIのスピードと人の手によるプロ技術をぎゅっと融合。',
    'の秘密を<br />ご体験ください', '現状の課題とあるべき姿に対しAIが解決策を分析', '貴社ブランドのデザインを整理',
    'サイトマップの最適化、SEOやLLMO/GEOに対する標準対策も完備', 'AI×プロエンジニアによる開発体制で、オールユースのサイト構築を実現。',
    'お知らせの追加や新規ページの作成もAIが全て対応します。', 'なサイト運用能力とセキュリティを兼ね備えた', '新次元CMSでWEBコミュニケーションをサポート',
    'ローコストとハイスピードを実現', '人の手による品質の担保', '堅牢なセキュリティ',
  ]) assert.ok(page.includes(t), t);
  assert.ok(!page.includes('あっ倒的'), '原稿の誤字は直す');
});

test('開発体制: 各段階に ヒト / ヒト×AI / AI', () => {
  const m = page.match(/const STAGE_WHO[^=]*= \{([^}]*)\}/)[1];
  const who = Object.fromEntries([...m.matchAll(/(\w+): '(\w+)'/g)].map((x) => [x[1], x[2]]));
  assert.deepEqual(who, { hearing: 'human', requirements: 'both', schedule: 'human', build: 'ai', quality: 'both', release: 'human', operation: 'ai', improvement: 'ai' });
});

test('料金プランは後日: 押せないボタン「料金プラン（近日公開）」を demo・live の両方で出す', () => {
  assert.match(page, /<Button variant="outlined" size="large" disabled aria-label="料金プラン（近日公開）">料金プラン（近日公開）<\/Button>/);
  const closing = page.slice(page.indexOf('function ClosingSlide('), page.indexOf('let liveSeed'));
  assert.ok(closing.indexOf('料金プラン（近日公開）') < closing.indexOf('{!live && <>'), '料金プランは live の条件の外');
});

test('ライブ提案（2026-12-08）: 「今のページの気づき」は画面に出さない（ヒアリングは分析の結果によらず答えられる）・既定の AiBadge も使わない', () => {
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.ok(!/<AiBadge \/>/.test(steps), 'LiveSteps に既定の AiBadge が残っている');
  assert.doesNotMatch(steps, /今のページの気づき|insightsStatus|insightsBadge|onRetryAnalyze/);
  assert.match(steps, /lead="ページを読み込みます（20秒ほど）。"/);
  assert.equal('insightsBadge' in LIVE_TEXT, false);
  assert.doesNotMatch(read('src/features/present/live/LivePresentPage.tsx'), /onRetryAnalyze/);
});

test('0.57.2: ライブ提案に「URLなしで進める」は無い（URL は必須）・URL のエラー文も案内しない／0.63.0: URL なしで始めるのは新設（url: null ＋ newSite）だけ', async () => {
  const { liveErrorMessage } = await import('../../src/features/present/live/presentLiveModel.ts');
  const steps = read('src/features/present/live/LiveSteps.tsx');
  const pageLive = read('src/features/present/live/LivePresentPage.tsx');
  for (const [name, code] of [['LiveSteps', steps], ['LivePresentPage', pageLive]]) {
    assert.ok(!code.includes('URLなしで進める'), name);
    assert.ok(!/onNoUrl|start\(null\)/.test(code), name);
  }
  assert.equal(LIVE_TEXT.noUrl, undefined);
  // 改行は CRLF の作業ツリー（Windows の core.autocrlf）でも通るように \r?\n
  assert.match(pageLive, /const start = \(input: string\) => \{\r?\n[^]*?checkUrlInput\(input\)/, 'URL は必ず検査する');
  // 0.63.0: url: null で start を呼ぶのは新設の 1 か所だけ（newSite を必ず添える・送る前に契約の validateNewSiteInput＝checkNewSiteForm で検査）
  const nullStarts = pageLive.match(/port\.start\(\{[^}]*url: null[^}]*\}\)/g) ?? [];
  assert.equal(nullStarts.length, 1, 'URL なしの開始は 1 か所だけ');
  assert.match(nullStarts[0], /newSite/, 'URL なしの開始には newSite が要る');
  assert.match(pageLive, /const startNew = \(form: NewSiteForm\) => \{\r?\n[^]*?checkNewSiteForm\(form\)/, '新設の入力は必ず検査する');
  assert.match(steps, /disabled=\{disabled \|\| !url\.trim\(\)\}/, '空の URL では読み込めない');
  for (const c of ['url-invalid', 'url-blocked', 'url-unreachable', 'url-timeout', 'url-not-html', 'url-too-large', 'url-too-many-redirects']) {
    assert.ok(!liveErrorMessage(c).includes('URLなし'), c);
  }
  assert.match(steps, /\{message \?\? liveErrorMessage\(code\)\}/);
});

test('0.57.3: 全画面の前後（cycleIndex）と配線', async () => {
  const { cycleIndex } = await import('../../src/features/present/live/presentLiveModel.ts');
  assert.equal(cycleIndex([0, 1, 2], 0, 1), 1);
  assert.equal(cycleIndex([0, 1, 2], 2, 1), 0, '端は先頭へ回る');
  assert.equal(cycleIndex([0, 1, 2], 0, -1), 2);
  assert.equal(cycleIndex([0, 2], 2, -1), 0, '出せない案は飛ばす');
  assert.equal(cycleIndex([], 0, 1), null);
  assert.equal(cycleIndex([1, 2], null, 1), 1);
  const full = read('src/features/present/live/FullView.tsx');
  assert.match(full, /<Dialog open=\{open\} onClose=\{onClose\} fullScreen/);
  assert.match(full, /aria-label="全画面を閉じる" autoFocus/);
  assert.match(full, /ArrowLeft' && onPrev/);
  assert.match(full, /ArrowRight' && onNext/);
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.ok(!/maxWidth="lg" aria-labelledby="live-shot-title"/.test(steps), '小さいダイアログは使わない');
  assert.equal((steps.match(/<FullView /g) ?? []).length, 1, 'Before/After の 1 か所（0.60.0 で 3 案の一覧はなし）');
  assert.match(steps, /aria-label=\{label\}>全画面<\/Button>/);
  assert.match(steps, /'今のページを全画面で見る'/);
  assert.match(steps, /'新しいデザインを全画面で見る'/);
});
