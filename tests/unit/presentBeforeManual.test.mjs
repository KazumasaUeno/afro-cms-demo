// ライブ提案の Before の手動の補い（0.57.4。2026-12-03 ユーザー判断）:
// F1「ページを開く」（この画面で入力した http(s) の URL だけ・新しいタブ・noopener noreferrer。0.59.0 で文言を変更）
// F2 担当者のスクリーンショット（PDF の Before）は 2026-12-08 に PDF が After だけになりなくした。
// 0.59.0（2026-12-04 ユーザー指示）: 画面の Before のスクリーンショット（選ぶ・Ctrl+V・HTML表示に戻す）はなくした
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  openPageUrl, typedUrlFor,
} from '../../src/features/present/live/presentLiveModel.ts';
import { importTsxSource } from './tsxBundle.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

test('openPageUrl: http(s) だけ。javascript: / data: / 空 / 不正は null', () => {
  assert.equal(openPageUrl('https://ex.example/recruit?a=1'), 'https://ex.example/recruit?a=1');
  assert.equal(openPageUrl('  http://ex.example  '), 'http://ex.example/');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://ex.example/', '', null, undefined, 'not a url']) {
    assert.equal(openPageUrl(bad), null, String(bad));
  }
});

test('typedUrlFor: 入力した run のときだけ URL（開き直した run・別の run では出さない）', () => {
  const typed = { runId: 'run00001', url: 'https://ex.example/a' };
  assert.equal(typedUrlFor(typed, 'run00001'), 'https://ex.example/a');
  assert.equal(typedUrlFor(typed, 'run00002'), null);
  assert.equal(typedUrlFor(null, 'run00001'), null);
  assert.equal(typedUrlFor(typed, null), null);
  assert.equal(typedUrlFor({ runId: 'run00001', url: 'javascript:alert(1)' }, 'run00001'), null);
});

test('描画（0.59.0）: Before はいつも今のページの HTML・スクリーンショットの操作なし・「ページを開く」は新しいタブ', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep, HearingStep } = await importTsxSource('export { BeforeAfterStep, HearingStep } from "@/features/present/live/LiveSteps";');
  const noop = () => undefined;
  const run = { targetHost: 'ex.example', outline: null, insightsStatus: 'ok', insights: [] };
  const common = { run, beforeHtml: '<p>今</p>', variants: [], shots: {}, chosen: null, ready: [], onChoose: noop, onBack: noop };
  const withUrl = renderToStaticMarkup(createElement(BeforeAfterStep, { ...common, pageUrl: 'https://ex.example/a' }));
  assert.equal((withUrl.match(/<iframe/g) ?? []).length, 1, 'Before は HTML の iframe');
  assert.match(withUrl, /<a[^>]*href="https:\/\/ex.example\/a"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>[\s\S]*?ページを開く<\/a>/);
  assert.doesNotMatch(withUrl, /本物のページを開く/, '0.59.0: 文言は「ページを開く」');
  assert.match(withUrl, /aria-label="ページを開く（新しいタブ）"/, '0.59.0 a11y: aria-label は見える文言「ページを開く」を含む（WCAG 2.5.3）');
  assert.doesNotMatch(withUrl, /スクリーンショットを使う|HTML表示に戻す|Ctrl\+V|type="file"/, '0.59.0: Before のスクリーンショットの操作はない');
  const noUrl = renderToStaticMarkup(createElement(BeforeAfterStep, common));
  assert.doesNotMatch(noUrl, /ページを開く/, 'URL が無い（開き直した run）ときは出さない');
  const h = renderToStaticMarkup(createElement(HearingStep, {
    run, beforeHtml: null, pageUrl: 'https://ex.example/a', answers: {}, onChange: noop, canSubmit: false, busy: false, onSubmit: noop, error: null,
  }));
  assert.match(h, /<a[^>]*href="https:\/\/ex.example\/a"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
});

test('配線: 入力した URL を run に結ぶ・スクリーンショットを選ぶ欄はない（2026-12-08）・Ctrl+V なし・全画面にも開くボタン', () => {
  const page = read('src/features/present/live/LivePresentPage.tsx');
  assert.match(page, /setTypedUrl\(\{ runId: r\.runId, url \}\)/);
  assert.match(page, /const pageUrl = typedUrlFor\(typedUrl, s\.runId\)/);
  assert.doesNotMatch(page, /acceptBeforeImage|beforeImage|pickImage/, '2026-12-08: PDF は After だけ。Before のスクリーンショットは選ばない');
  assert.doesNotMatch(page, /beforeShot|imageBlob\(beforeImage/, '0.59.0: Before のスクリーンショットを画面に出さない');
  assert.match(page, /run=\{run\} beforeHtml=\{beforeHtml\} pageUrl=\{pageUrl\}/);
  assert.doesNotMatch(page, /fetch\(|httpsCallable/, 'スクリーンショットをサーバーへ送らない');
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.doesNotMatch(steps, /addEventListener\('paste'/, '0.59.0: Ctrl+V の貼り付けはなし');
  assert.doesNotMatch(steps, /type="file"|onPickImage/, '2026-12-08: PDF の段に画像を選ぶ欄はない');
  // 0.63.0: 新設の Before（参考サイトの一覧）は一覧の中に「ページを開く」があるので、見出しには出さない
  // 0.59.0: After の全画面に「今のサイトの画像 ⇔ 元のデザイン」の切り替えは出さない。0.66.0: 出すのは PC／スマホの切り替えだけ（both のときだけ deviceToggle が null でない）
  assert.match(steps, /actions=\{full === 'before' \? \(!isNew \? <OpenPageButton url=\{pageUrl\} \/> : null\) : deviceToggle\}/, '0.59.0: After の全画面に切り替えは出さない（0.66.0 は PC／スマホだけ）');
  assert.match(read('src/features/present/live/FullView.tsx'), /\{actions\}/);
  assert.match(read('vite.config.ts'), /img-src 'self' data: blob:/, 'blob: の画像は live の CSP で許可済み');
});
