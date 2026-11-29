// お客様ポータルのトップデザインの区画・全画面プレビュー・承認の履歴（LIVE_DESIGN_IMPL_PLAN U4。src/live/portalDesign.ts・DesignApprovalSection・DesignPreviewView）。
// 純関数は直接 import（React・Firebase を読まない）。区画とプレビューの描画は rolldown で束ねて renderToStaticMarkup（DS-13・DT-20: 文字列が要素にならない）。
// 束ねるときだけ DeviceFrameView の採寸の初期値を 1280 にする（designDemoSame と同じ。SSR では ResizeObserver が動かず previews が描かれないため）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import {
  clientDesignSelected, clientDesignShown, clientDesignStep, clientDesignVariants, designApproveCheck, designGateSitemap, designVersionText,
  DESIGN_ADJUSTING_TEXT, livePreviewModel, livePreviewTexts, previewProjectToRead, PREVIEW_NOT_FOUND,
} from '../../src/live/portalDesign.ts';
import { clientDesignView, designApproveInput, designVersionDoc, liveDesignProjectState, DESIGN_CONFLICT_TEXT, DESIGN_SITEMAP_ADJUSTING_TEXT } from '../../src/live/design.ts';
import { approvalLogsFrom } from '../../src/live/model.ts';
import { liveProjectView } from '../../src/live/projectView.ts';
import { sitemapGateSchedule } from '../../src/live/portalSitemap.ts';
import { approvalSteps } from '../../src/features/portal/portalSteps.ts';
import { approvalCsvRows } from '../../src/features/projects/approvalCsv.ts';
import { toCsv } from '../../src/services/csv.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const XSS = '<img src=x onerror=alert(1)>';

const vctx = (over = {}) => ({
  siteName: `山の上${XSS}`, logo: 'YM', domain: 'yama.example.jp', nav: ['メニュー', `店舗${XSS}`], ctaLabel: 'ご予約', ctaShort: 'Book',
  eyebrow: 'CAFE', headline: [`見出し${XSS}`, '二行目'], sub: `説明${XSS}`, display: ['A', 'B', 'C'], strip: 'strip',
  highlights: [{ no: '01', title: `特長${XSS}`, en: 'X', text: 't' }], listTitle: '一覧', items: [{ name: `品${XSS}`, note: 'n', meta: 'm' }],
  coffee: false, footer: 'f', pages: [{ key: 'menu', label: `メニュー${XSS}`, path: '/menu', lead: 'lead', blocks: [{ title: 'b', text: 't' }], cta: true }],
  ...over,
});
const vmeta = (label, name) => ({ label, name: `${name}${XSS}`, tagline: `tag${XSS}`, description: 'd', palette: ['#111111', '#222222', '#333333', '#FFFFFF'], fonts: 'Noto Sans JP' });
const version = (over = {}) => designVersionDoc({
  revision: 3, templateVersion: 'dsg-tpl@1', offered: ['minimal', 'creative', 'premium'], copySource: 'rule', contentHash: 'h3', basis: { sitemapRevision: 2 },
  variants: {
    minimal: { meta: vmeta('Design A', 'ミニマル'), ctx: vctx() },
    creative: { meta: vmeta('Design B', 'クリエイティブ'), ctx: vctx() },
    premium: { meta: vmeta('Design C', 'プレミアム'), ctx: vctx() },
  },
  ...over,
});
const summary = (over = {}) => ({ status: 'requested', revision: 3, requestedAt: '2026-12-05T01:00:00.000Z', contentHash: 'h3', sitemapRevision: 2, ...over });
const smOk = { status: 'approved', revision: 2, approvedRevision: 2, approvedAt: '2026-12-04T00:00:00.000Z' };
const smReopened = { status: 'draft', revision: 3, approvedRevision: 2, approvedAt: '2026-12-04T00:00:00.000Z' };
const schedApproved = { status: 'approved', revision: 1, approvedRevision: 1, approvedAt: '2026-11-30T00:00:00.000Z' };
const project = { id: 'p1', siteName: 'S', clientName: 'C', stage: 'design', projectId: 'p1' };
const req = { projectId: 'p1', status: 'approved', answers: {}, approvedAt: '2026-11-29T00:00:00.000Z', analyzedAt: '2026-11-28T00:00:00.000Z' };
const work = () => ({ sitemap: { before: { nodes: [], edges: [] }, after: { nodes: [], edges: [] } }, design: { selected: null }, qualityChecks: {}, pages: [], diagnoses: [], signage: [] });

/** 画面と同じ組み立て（PortalApprovalPage の DesignApproval） */
function stepOf(sum, ver, sitemap = smOk) {
  const cv = clientDesignView(sum, ver);
  const w = work();
  const view = liveProjectView(project, req, [], w, sitemapGateSchedule(schedApproved), designGateSitemap(sitemap), liveDesignProjectState(cv.kind === 'shown' ? sum : null, w.design));
  const base = approvalSteps(view).find((s) => s.key === 'design');
  return { cv, ...clientDesignStep(base, cv) };
}

/* ---------- 束ね（DeviceFrameView の採寸だけ書き換える） ---------- */

function pick(base) {
  for (const c of [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}
const hits = { avail: 0 };
const CSS_STUB = '\0unit-css-stub';
const plugin = {
  name: 'unit-tsx-live-portal-design',
  resolveId(spec, importer) {
    if (spec.endsWith('.css')) return CSS_STUB;
    if (spec.startsWith('@/')) return pick(path.join(src, spec.slice(2)));
    if (path.isAbsolute(spec)) return pick(spec);
    if (spec.startsWith('.') && importer) return pick(path.resolve(path.dirname(importer), spec));
    if (/^(react|react-dom)(\/|$)/.test(spec)) return { id: spec, external: true };
    return null;
  },
  load: (id) => (id === CSS_STUB ? 'export {};' : null),
  transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('/src/features/design/DeviceFrameView.tsx')) return null;
    const next = code.replace(/(const \[avail, setAvail\] = useState)\(0\)/, (_, head) => { hits.avail++; return `${head}(1280)`; });
    return next === code ? null : { code: next };
  },
};
async function importEntry(code) {
  const out = path.join(root, 'node_modules', '.cache', 'unit-tsx');
  fs.mkdirSync(out, { recursive: true });
  const tag = `lpd-${process.pid}-${Date.now()}`;
  const entry = path.join(out, `entry-${tag}.tsx`);
  fs.writeFileSync(entry, code);
  const bundle = await rolldown({ input: entry, plugins: [plugin], platform: 'node', logLevel: 'silent', transform: { define: { 'import.meta.env': '{}' }, jsx: { runtime: 'automatic' } } });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(out, `bundle-${tag}.mjs`);
  fs.writeFileSync(file, output[0].code);
  try {
    return await import(pathToFileURL(file).href);
  } finally {
    fs.rmSync(entry, { force: true });
    fs.rmSync(file, { force: true });
  }
}
const ENTRY = `
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ThemeModeProvider } from '@/theme/ThemeMode';
import { DesignApprovalSection } from '@/features/portal/PortalApprovalParts';
import { DesignPreviewView } from '@/features/design/DesignPreviewView';
import { DeviceFrameView } from '@/features/design/DeviceFrameView';
import { EmptyState } from '@/live/pages/shared';
const wrap = (el) => renderToStaticMarkup(<MemoryRouter><ThemeModeProvider>{el}</ThemeModeProvider></MemoryRouter>);
export const section = (p) => wrap(<DesignApprovalSection {...p}
  variants={p.variants.map((v) => ({ id: v.id, label: v.meta.label, name: v.meta.name, tagline: v.meta.tagline,
    frame: <DeviceFrameView variant={v.id} ctx={v.ctx} meta={v.meta} reducedMotion device="pc" screen={p.screen} thumbnail viewportHeight={720} /> }))}
  onScreen={() => {}} onSelect={() => {}} action={<button>承認する</button>} />);
export const preview = (m, t) => wrap(<DesignPreviewView variant={m.variant} ctx={m.ctx} meta={m.meta} reducedMotion screen={m.screen} device={m.device} {...t} onScreen={() => {}} onDevice={() => {}} />);
export const empty = (t) => wrap(<EmptyState title={t.title} body={t.body} />);
`;
let mod;
async function render() {
  if (mod) return mod;
  const store = new Map();
  globalThis.window = { innerHeight: 900, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
  mod = await importEntry(ENTRY);
  assert.ok(hits.avail >= 1, 'DeviceFrameView の採寸の初期値が見つからない（previews を描けない）');
  return mod;
}
const quiet = async (fn) => {
  const orig = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = orig; }
};
const sectionProps = (sum, ver, picked = null, sitemap = smOk) => {
  const r = stepOf(sum, ver, sitemap);
  const variants = r.cv.kind === 'shown' ? clientDesignVariants(r.cv.version, 'p1') : [];
  const selected = clientDesignSelected(r.cv, picked);
  const full = variants.find((v) => v.id === selected) ?? variants[0];
  return {
    r, selected, variants,
    props: {
      step: r.step, approvedLabel: r.approvedLabel, ...(r.keepWhenLocked ? { keepWhenLocked: true } : {}), pagesCtx: variants[0].ctx, screen: 0, variants, selected,
      locked: r.cv.kind === 'shown' && r.cv.status !== 'requested', fullscreen: { label: full.meta.label, name: full.meta.name }, previewHref: '/design-preview?project=p1',
    },
  };
};

/* ---------- 区画 ---------- */

test('AC-10: radiogroup で 1 案を選んでから承認（表示した revision・contentHash・選んだ案で送る）', async () => {
  const cv = clientDesignView(summary(), version());
  assert.equal(clientDesignSelected(cv, null), null);
  assert.equal(clientDesignSelected(cv, { revision: 3, id: 'creative' }), 'creative');
  // 前の版で選んだ案は引き継がない・版に無い案は選べない（DS-5）
  assert.equal(clientDesignSelected(cv, { revision: 2, id: 'creative' }), null);
  assert.equal(clientDesignSelected(clientDesignView(summary(), version({ offered: ['minimal', 'premium'] })), { revision: 3, id: 'creative' }), null);
  const shown = clientDesignShown(cv, 'creative', false);
  assert.deepEqual(shown, { revision: 3, contentHash: 'h3', variant: 'creative' });
  assert.deepEqual(designApproveInput('p1', shown, null), { projectId: 'p1', action: 'approve', revision: 3, contentHash: 'h3', variant: 'creative' });
  assert.equal(clientDesignShown(cv, 'creative', true), null, 'アーカイブ中は押せない');
  assert.equal(clientDesignShown(clientDesignView(summary({ status: 'approved', approvedRevision: 3, selected: 'minimal' }), version()), 'minimal', false), null);
  const { props } = sectionProps(summary(), version(), { revision: 3, id: 'creative' });
  const html = await quiet(async () => (await render()).section(props));
  assert.match(html, /role="radiogroup" aria-label="採用するデザイン"/);
  assert.equal((html.match(/role="radio"/g) ?? []).length, 3);
  assert.equal((html.match(/aria-checked="true"/g) ?? []).length, 1);
  assert.ok(html.includes('選んだ案・ページを開きます。'));
  assert.ok(!html.includes('案を 1 つ選ぶと承認できます。'));
  assert.equal(stepOf(summary(), version()).step.status, 'waiting');
});

test('案を選ばないと承認できない（「案を 1 つ選ぶと承認できます」）', async () => {
  const cv = clientDesignView(summary(), version());
  assert.equal(clientDesignShown(cv, null, false), null);
  const { props } = sectionProps(summary(), version());
  const html = await quiet(async () => (await render()).section(props));
  assert.ok(html.includes('案を 1 つ選ぶと承認できます。'));
  assert.ok(html.includes('案を選ぶと、その案を開きます。'));
  assert.ok(!html.includes('aria-checked="true"'));
});

test('版番号・調整中（前回承認版）・「サイトマップを調整中です」・「内容が変わりました」・代理の表記', async () => {
  assert.equal(designVersionText(clientDesignView(summary(), version())), '第3版のデザイン案です');
  assert.equal(designVersionText({ kind: 'none' }), null);
  // 調整中: 承認の後に下書きへ戻った → locked のまま前回承認の版（採用した案は固定）
  const adjSum = summary({ status: 'draft', revision: 4, approvedRevision: 3, approvedAt: '2026-12-06T00:00:00.000Z', selected: 'premium' });
  const adj = stepOf(adjSum, version());
  assert.equal(adj.cv.kind, 'shown');
  assert.equal(adj.step.status, 'locked');
  assert.equal(adj.keepWhenLocked, true);
  assert.equal(adj.step.lockedReason, DESIGN_ADJUSTING_TEXT);
  assert.equal(clientDesignSelected(adj.cv, { revision: 3, id: 'minimal' }), 'premium');
  const { props } = sectionProps(adjSum, version());
  const adjHtml = await quiet(async () => (await render()).section(props));
  assert.ok(adjHtml.includes(DESIGN_ADJUSTING_TEXT));
  assert.ok(adjHtml.includes('準備中'));
  assert.ok(adjHtml.includes('role="radiogroup"'));
  // 依頼中にサイトマップが再計画（AC-15）
  const shown = { revision: 3, contentHash: 'h3', variant: 'minimal' };
  assert.equal(designApproveCheck(shown, summary(), version(), smReopened), DESIGN_SITEMAP_ADJUSTING_TEXT);
  assert.equal(stepOf(summary(), version(), smReopened).step.status, 'waiting', '再計画中も区画は承認待ちのまま（承認だけ止める）');
  assert.ok(DESIGN_SITEMAP_ADJUSTING_TEXT.startsWith('サイトマップを調整中です'));
  // 確認の間に版が変わった（AC-09）
  assert.equal(designApproveCheck(shown, summary(), version(), smOk), null);
  assert.equal(designApproveCheck(shown, summary({ revision: 4 }), version(), smOk), DESIGN_CONFLICT_TEXT.approve);
  assert.equal(designApproveCheck(shown, summary({ contentHash: 'h4' }), version(), smOk), DESIGN_CONFLICT_TEXT.approve);
  assert.equal(designApproveCheck({ ...shown, variant: 'creative' }, summary(), version({ offered: ['minimal'] }), smOk), DESIGN_CONFLICT_TEXT.approve);
  assert.equal(DESIGN_CONFLICT_TEXT.approve, '内容が変わりました。最新を読み込みました');
  // 承認済み（代理）
  const ap = stepOf(summary({ status: 'approved', approvedRevision: 3, approvedAt: '2026-12-06T00:00:00.000Z', approvedVia: 'proxy', selected: 'creative' }), version());
  assert.equal(ap.step.status, 'approved');
  assert.equal(ap.approvedLabel, '代理で承認済み');
  assert.equal(stepOf(summary({ status: 'approved', approvedRevision: 3, approvedAt: '2026-12-06T00:00:00.000Z' }), version()).approvedLabel, '承認済み');
  // 下書き（承認歴なし）・版が読めない: 準備中
  assert.equal(stepOf(summary({ status: 'draft' }), null).step.status, 'locked');
  assert.equal(stepOf(summary({ revision: 4 }), version()).cv.kind, 'none');
});

test('AC-30: 依頼の後にポータルの段 4 が承認待ち（designAvailable true）。依頼前は準備中', () => {
  const asked = stepOf(summary(), version());
  assert.equal(asked.step.status, 'waiting');
  assert.equal(asked.step.requestedAt, '2026-12-05T01:00:00.000Z');
  assert.equal(asked.step.no, 4);
  assert.equal(stepOf(null, null).step.status, 'locked');
  assert.equal(stepOf(summary(), version(), null).step.status, 'locked', 'サイトマップ未承認なら locked');
  const page = fs.readFileSync(path.join(src, 'live/pages/PortalApprovalPage.tsx'), 'utf8');
  assert.doesNotMatch(page, /designAvailable: false/);
  assert.match(page, /<DesignApproval doc=\{project\} req=\{req\} \/>/);
});

test('DT-20・DS-13: 区画とプレビューの静的 HTML で版の文字列が要素にならない（3 案×2 画面）', async () => {
  const m = await render();
  for (const screen of [0, 1]) {
    const { props } = sectionProps(summary(), version(), { revision: 3, id: 'minimal' });
    const html = await quiet(async () => m.section({ ...props, screen }));
    assert.ok(!/<img/i.test(html), `区画 screen=${screen} に img 要素`);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    for (const design of ['minimal', 'creative', 'premium']) {
      const pm = livePreviewModel({ projectId: 'p1', params: { design, screen: String(screen), device: 'pc' }, cv: clientDesignView(summary(), version()), loading: false, error: null });
      assert.equal(pm.kind, 'show');
      const ph = await quiet(async () => m.preview(pm, livePreviewTexts(pm)));
      assert.ok(!/<img/i.test(ph), `プレビュー ${design} screen=${screen} に img 要素`);
      assert.ok(ph.includes('見本の表示だけです。承認は元の画面で行ってください。'));
      assert.ok(ph.includes('&lt;img'), 'previews の中身が描かれていない');
    }
  }
});

/* ---------- 全画面プレビュー（P-4・DS-9・AC-04） ---------- */

test('DT-04: 他案件・不正な ID・権限なし・版なしは同じ「見つからない」（案件名を出さない）', async () => {
  // お客様は自分の案件だけ購読する（他案件の ID は読まない）
  assert.equal(previewProjectToRead('client', 'p1', 'p1'), 'p1');
  assert.equal(previewProjectToRead('client', 'p1', 'p2'), null);
  assert.equal(previewProjectToRead('client', undefined, 'p1'), null);
  assert.equal(previewProjectToRead('admin', undefined, 'p2'), 'p2');
  for (const bad of [null, '', 'a/b', '../x', 'p 1', 'x'.repeat(129)]) assert.equal(previewProjectToRead('developer', undefined, bad), null);
  const params = { design: 'minimal', screen: '0', device: 'pc' };
  const ok = clientDesignView(summary(), version());
  const denied = Object.assign(new Error('denied'), { code: 'permission-denied' });
  const cases = [
    livePreviewModel({ projectId: null, params, cv: ok, loading: false, error: null }),
    livePreviewModel({ projectId: 'p2', params, cv: { kind: 'none' }, loading: false, error: denied }),
    livePreviewModel({ projectId: 'zz', params, cv: { kind: 'none' }, loading: false, error: null }),
    livePreviewModel({ projectId: 'p1', params, cv: clientDesignView(summary({ status: 'draft' }), null), loading: false, error: null }),
  ];
  for (const c of cases) assert.deepEqual(c, { kind: 'notFound' });
  assert.deepEqual(livePreviewModel({ projectId: 'p1', params, cv: ok, loading: false, error: Object.assign(new Error('x'), { code: 'unavailable' }) }), { kind: 'error' });
  const html = await quiet(async () => (await render()).empty(PREVIEW_NOT_FOUND));
  assert.ok(html.includes(PREVIEW_NOT_FOUND.title));
  assert.ok(!html.includes('山の上'));
  // お客様は依頼中・承認済み（調整中は前回承認）の版だけ
  assert.equal(livePreviewModel({ projectId: 'p1', params, cv: ok, loading: false, error: null }).kind, 'show');
});

test('design=evil は既定へ（minimal、無ければ版の最初の案）・screen／device の不正値も既定・mode=site は live の対象外', async () => {
  const cv = clientDesignView(summary(), version());
  const m = livePreviewModel({ projectId: 'p1', params: { design: 'evil', screen: '99', device: 'tv' }, cv, loading: false, error: null });
  assert.equal(m.variant, 'minimal');
  assert.equal(m.screen, 1);
  assert.equal(m.device, 'pc');
  assert.equal(livePreviewModel({ projectId: 'p1', params: { design: null, screen: '-3', device: null }, cv, loading: false, error: null }).screen, 0);
  const noMin = clientDesignView(summary(), version({ offered: ['premium', 'creative'] }));
  assert.equal(livePreviewModel({ projectId: 'p1', params: { design: 'minimal', screen: null, device: null }, cv: noMin, loading: false, error: null }).variant, 'premium');
  // 版の中身（projectId は呼び出し側）。demo の既定値・見本へ落ちない
  assert.equal(m.ctx.projectId, 'p1');
  assert.equal(m.ctx.siteName, `山の上${XSS}`);
  const t = livePreviewTexts(m);
  assert.equal(t.note, '見本の表示だけです。承認は元の画面で行ってください。');
  const html = await quiet(async () => (await render()).preview(m, t));
  assert.ok(!html.includes('制作中のサイト') && !html.includes('公開中のサイト'));
  const page = fs.readFileSync(path.join(src, 'live/pages/LiveDesignPreviewPage.tsx'), 'utf8');
  assert.doesNotMatch(page, /params\.get\('mode'\)|params\.get\('check'\)/);
});

test('DS-9: live のプレビュー・区画は版文書だけ（sitemapFor・P1_PRESET・useDesignContext・demo の既定値を通らない）', () => {
  for (const f of ['live/portalDesign.ts', 'live/pages/LiveDesignPreviewPage.tsx', 'features/design/DesignPreviewView.tsx']) {
    // コメント（説明に名前を書く）は除いて、コードだけを見る
    const text = fs.readFileSync(path.join(src, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    for (const word of ['sitemapFor', 'P1_PRESET', 'useDesignContext', 'MINAMO', 'minamo-coffee', 'DESIGN_VARIANTS', 'personalize(']) {
      assert.ok(!text.includes(word), `${f} に ${word}`);
    }
  }
});

/* ---------- import の経路（code m-7） ---------- */

function resolveSpec(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = path.join(src, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  return pick(base) ?? undefined;
}
function reachable(entries) {
  const seen = new Map();
  const unresolved = [];
  const queue = entries.map((e) => [path.join(src, e), null]);
  while (queue.length) {
    const [file, parent] = queue.shift();
    if (seen.has(file)) continue;
    seen.set(file, parent);
    const text = fs.readFileSync(file, 'utf8');
    for (const mm of text.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g)) {
      const spec = mm[1] || mm[2] || mm[3];
      const next = resolveSpec(file, spec);
      if (next === undefined) unresolved.push(`${file}: ${spec}`);
      else if (next) queue.push([next, file]);
    }
  }
  return { seen, unresolved };
}

test('m-7: ポータル・プレビューの import の経路が useDemo( に届かない（demo の PortalApprovalsPage・DesignPreviewPage・DeviceFrame にも届かない）', () => {
  const ALLOWED = new Set(['src/repositories/demo.ts', 'src/store/DemoStore.tsx']);
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const { seen, unresolved } = reachable(['live/pages/LiveDesignPreviewPage.tsx', 'live/pages/PortalApprovalPage.tsx']);
  assert.deepEqual(unresolved, []);
  assert.ok(seen.size > 30, `import をたどれていない（${seen.size} 件）`);
  for (const f of ['features/design/DesignPreviewView.tsx', 'features/design/DeviceFrameView.tsx', 'features/portal/PortalApprovalParts.tsx', 'features/design/DesignControls.tsx', 'live/portalDesign.ts']) {
    assert.ok(seen.has(path.join(src, f)), `${f} に届く前提が崩れた`);
  }
  for (const f of ['features/portal/PortalApprovalsPage.tsx', 'features/design/DesignPreviewPage.tsx', 'features/design/DeviceFrame.tsx', 'features/design/designContext.ts']) {
    assert.ok(!seen.has(path.join(src, f)), `live から demo の ${f} へ届いている`);
  }
  const bad = [...seen].filter(([f]) => !ALLOWED.has(rel(f)) && /\buseDemo\(/.test(fs.readFileSync(f, 'utf8'))).map(([f, p]) => `${rel(f)}（← ${p ? rel(p) : '入口'}）`);
  assert.deepEqual(bad, []);
});

/* ---------- 承認の履歴（P-6） ---------- */

test('履歴: トップデザインの取り下げ・やり直しの理由（お客様にも見せる）を CSV でも csvCell を通して出す', () => {
  const at = '2026-12-05T01:00:00.000Z';
  const logs = approvalLogsFrom('p1', [
    { id: 'design-r3-submit', data: { kind: 'design', action: 'submit', revision: 3, side: 'afro', actorName: '黒田', actorUid: 'u-a', at } },
    { id: 'design-r3-withdraw', data: { kind: 'design', action: 'withdraw', revision: 3, side: 'afro', actorName: '黒田', actorUid: 'u-a', note: '色を直します, "再提出"', at } },
    { id: 'design-r4-reopen', data: { kind: 'design', action: 'reopen', revision: 4, side: 'afro', actorName: '=cmd', actorUid: 'u-a', note: `やり直し${XSS}`, at } },
  ]);
  assert.equal(logs[0].note, undefined, '依頼には理由を出さない');
  assert.equal(logs[1].action, 'トップデザインの承認の依頼を取り下げ');
  assert.equal(logs[1].target, 'トップデザイン（第3版）');
  assert.equal(logs[1].note, '色を直します, "再提出"');
  assert.equal(logs[2].action, 'トップデザインをやり直し');
  assert.equal(logs[2].note, `やり直し${XSS}`);
  const csv = toCsv(approvalCsvRows(logs));
  assert.ok(csv.includes('"トップデザインの承認の依頼を取り下げ（理由：色を直します, ""再提出""）"'));
  assert.ok(csv.includes(",'=cmd,"), '数式に見える値は先頭に \' を付ける');
  const ui = fs.readFileSync(path.join(src, 'features/projects/ApprovalHistory.tsx'), 'utf8');
  assert.match(ui, /理由：\{l\.note\}/);
  assert.doesNotMatch(ui, /dangerouslySetInnerHTML/);
});

test('L-2: 代理承認が依頼と同じ人なら「確認の依頼と同じ人が代理で承認」（デザインの版ごとに突き合わせる）', () => {
  const at = '2026-12-05T01:00:00.000Z';
  const logs = approvalLogsFrom('p1', [
    { id: 'design-r3-submit', data: { kind: 'design', action: 'submit', revision: 3, side: 'afro', actorName: '黒田', actorUid: 'u-a', at } },
    { id: 'design-r3-approve', data: { kind: 'design', action: 'approve', revision: 3, side: 'afro', proxy: true, actorName: '黒田', actorUid: 'u-a', note: '電話で了承', variant: 'creative', at } },
    { id: 'sitemap-r3-approve', data: { kind: 'sitemap', action: 'approve', revision: 3, side: 'afro', proxy: true, actorName: '黒田', actorUid: 'u-a', note: '電話', at } },
  ]);
  assert.deepEqual(logs[1].proxy, { note: '電話で了承', sameAsRequester: true });
  assert.equal(logs[1].side, 'afro');
  assert.equal(logs[2].proxy.sameAsRequester, false, '別の種類の依頼とは突き合わせない');
  const csv = toCsv(approvalCsvRows(logs));
  assert.ok(csv.includes('代理の理由：電話で了承・確認の依頼と同じ人が代理で承認'));
});
