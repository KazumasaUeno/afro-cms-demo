// 制作フローの段階ナビ（2026-11-30 ユーザー指示「サイトマップ → デザイン要件定義 → デザイン構築」。要件定義・スケジュールは出さない）。
// demo（BuildFlowNav＝DemoStore の入れ物）と live（BuildFlowNavView を直接使う）の両方で、並び・行き先・印を確かめる。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importTsxSource } from './tsxBundle.mjs';

const ENTRY = `
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DemoStoreProvider } from '@/store/DemoStore';
import { ThemeModeProvider } from '@/theme/ThemeMode';
import { BuildFlowNav } from '@/components/layout/BuildFlowNav';
import { BuildFlowNavView } from '@/components/layout/BuildFlowNavView';
export { buildFlowSteps } from '@/components/layout/BuildFlowNavView';
export { designReqDone } from '@/features/design/designReq';
export { DESIGN_QUESTIONS } from '@/data/designRequirements';
export { createSeedState } from '@/store/seed';
export { STORAGE_KEY } from '@/services/storage';
export const demo = (url) => renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><DemoStoreProvider><ThemeModeProvider><BuildFlowNav /></ThemeModeProvider></DemoStoreProvider></MemoryRouter>);
export const live = (url, done) => renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><ThemeModeProvider><BuildFlowNavView done={done} designAvailable /></ThemeModeProvider></MemoryRouter>);
`;

const ORDER = ['サイトマップ', 'デザイン要件定義', 'デザイン構築'];

/** nav の中のリンクを並び順で（href・表示名・aria-current・印の読み上げ） */
function linksOf(html) {
  const out = [];
  for (const m of html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)) {
    const attrs = m[1];
    const inner = m[2];
    const href = /href="([^"]*)"/.exec(attrs)?.[1];
    const current = /aria-current="page"/.test(attrs);
    const label = ORDER.find((l) => inner.includes(`>${l}<`)) ?? null;
    const mark = /aria-label="([^"]*)"/.exec(inner)?.[1];
    out.push({ href, label, current, mark });
  }
  return out;
}

let m;
const store = new Map();
async function load() {
  if (m) return m;
  m = await importTsxSource(ENTRY);
  globalThis.window = { addEventListener() {}, removeEventListener() {}, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
  return m;
}
function quiet(fn) {
  const orig = console.error;
  console.error = () => {};
  try { return fn(); } finally { console.error = orig; }
}

test('buildFlowSteps: サイトマップ → デザイン要件定義 → デザイン構築（要件定義・スケジュールは無い）', async () => {
  const { buildFlowSteps } = await load();
  const steps = buildFlowSteps({ sitemap: '/site', designRequirements: '/ai-studio/design/requirements', design: '/ai-studio/design' });
  assert.deepEqual(steps.map((s) => s.label), ORDER);
  assert.deepEqual(steps.map((s) => s.key), ['sitemap', 'designRequirements', 'design']);
  assert.deepEqual(steps.map((s) => s.to), ['/site', '/ai-studio/design/requirements', '/ai-studio/design']);
});

test('demo: 管理者・開発者の画面で 3 段の並びと行き先。選択中は開いている段だけ', async () => {
  const mod = await load();
  const seed = mod.createSeedState();
  const s = structuredClone(seed);
  s.currentProjectId = 'p3';
  store.clear();
  store.set(mod.STORAGE_KEY, JSON.stringify(s));
  const cases = [
    ['/site', ['/site', '/ai-studio/design/requirements', '/ai-studio/design'], 0],
    ['/ai-studio/design/requirements', ['/site', '/ai-studio/design/requirements', '/ai-studio/design'], 1],
    ['/ai-studio/design', ['/site', '/ai-studio/design/requirements', '/ai-studio/design'], 2],
    ['/dev/sitemap', ['/dev/sitemap', '/dev/design/requirements', '/dev/design'], 0],
    ['/dev/design/requirements', ['/dev/sitemap', '/dev/design/requirements', '/dev/design'], 1],
    ['/dev/design', ['/dev/sitemap', '/dev/design/requirements', '/dev/design'], 2],
  ];
  for (const [url, hrefs, active] of cases) {
    const html = quiet(() => mod.demo(url));
    assert.ok(html.includes('aria-label="制作フロー"'), url);
    assert.ok(!html.includes('AI要件定義') && !html.includes('スケジュール'), `${url}: 要件定義・スケジュールの段が残っている`);
    const links = linksOf(html);
    assert.deepEqual(links.map((l) => l.label), ORDER, url);
    assert.deepEqual(links.map((l) => l.href), hrefs, url);
    assert.deepEqual(links.map((l) => l.current), [0, 1, 2].map((i) => i === active), `${url}: 選択中`);
  }
});

test('demo: デザイン要件定義の印は designReady（必須がそろう、または採用済み）', async () => {
  const mod = await load();
  const seed = mod.createSeedState();
  const p3 = structuredClone(seed);
  p3.currentProjectId = 'p3';
  store.clear();
  store.set(mod.STORAGE_KEY, JSON.stringify(p3));
  // p3 はサイトマップ承認済み・デザイン要件定義の必須は回答済み・デザインは未採用の見本（真ん中の印はデザインの承認と別に付く）
  const done = linksOf(quiet(() => mod.demo('/site'))).map((l) => l.mark);
  assert.deepEqual(done, ['承認済み', '必須の回答済み', '未承認']);
  // 初期の案件（p1）はサイトマップ未作成・デザイン要件定義も未入力
  store.clear();
  store.set(mod.STORAGE_KEY, JSON.stringify(seed));
  const todo = linksOf(quiet(() => mod.demo('/site'))).map((l) => l.mark);
  assert.deepEqual(todo, ['未承認', '必須の回答が未入力', '未承認']);
});

test('live: BuildFlowNavView に同じ 3 段（demo と同じ並び・行き先）', async () => {
  const mod = await load();
  const html = quiet(() => mod.live('/ai-studio/design/requirements', { sitemap: true, designRequirements: false, design: false }));
  const links = linksOf(html);
  assert.deepEqual(links.map((l) => l.label), ORDER);
  assert.deepEqual(links.map((l) => l.href), ['/site', '/ai-studio/design/requirements', '/ai-studio/design']);
  assert.deepEqual(links.map((l) => l.current), [false, true, false]);
  assert.deepEqual(links.map((l) => l.mark), ['承認済み', '必須の回答が未入力', '未承認']);
  const dev = linksOf(quiet(() => mod.live('/dev/design', { sitemap: true, designRequirements: true, design: true })));
  assert.deepEqual(dev.map((l) => l.href), ['/dev/sitemap', '/dev/design/requirements', '/dev/design']);
  assert.deepEqual(dev.map((l) => l.current), [false, false, true]);
});

test('live: 3 画面とも新しい done（sitemap・designRequirements・design）を渡し、要件定義・スケジュールを渡さない', () => {
  for (const f of ['LiveSitemapPage', 'LiveDesignRequirementsPage', 'LiveDesignStudioPage']) {
    const src = fs.readFileSync(new URL(`../../src/live/pages/${f}.tsx`, import.meta.url), 'utf8');
    const navs = [...src.matchAll(/<BuildFlowNavView done=\{\{([^}]*(?:\}[^}]*)*?)\}\}/g)].map((x) => x[1]);
    assert.equal(navs.length, 1, f);
    assert.match(navs[0], /sitemap:.*designRequirements: designReqDone\(.*design:/s, f);
    assert.ok(!/requirements: reqApproved|schedule:/.test(navs[0]), f);
  }
});

test('designReqDone: 採用済み・必須（A）がそろった・読んでいない画面は版の有無', async () => {
  const { designReqDone, DESIGN_QUESTIONS } = await load();
  assert.equal(designReqDone({ designStatus: 'approved', answers: {}, loaded: true }), true);
  assert.equal(designReqDone({ designStatus: null, answers: {}, loaded: true }), false);
  assert.equal(designReqDone({ designStatus: 'draft', answers: undefined, loaded: true }), false);
  // 読んでいない画面（サイトマップ）: 版がある＝提出時に必須がそろっていた
  assert.equal(designReqDone({ designStatus: undefined, loaded: false }), false);
  assert.equal(designReqDone({ designStatus: 'draft', loaded: false }), true);
  assert.equal(designReqDone({ designStatus: 'requested', loaded: false }), true);
  assert.ok(DESIGN_QUESTIONS.some((q) => q.priority === 'A'));
});
