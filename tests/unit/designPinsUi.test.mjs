// ピンの画面（PLAN_DESIGN_PINS §6 Unit designPinsUi。THREAT U-01・U-02・U-04 の画面部分）。U3 が入るまで赤。
// ピンの既定の案は creative（案を選んでいないスタジオの初期フォーカスが creative＝DesignStudioView の focus。一覧は今の案・端末・ページのピンだけを出す＝UX §6）
// 窓口は契約で凍結済みのもの（types.ts の DesignPinBinding と DesignStudioView の `pins?` / StudioFrameProps.overlay）だけを使い、部品の内部 API に依らない。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/designPinsUi.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importTsxSource } from './tsxBundle.mjs';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

const ENTRY = `
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ThemeModeProvider } from '@/theme/ThemeMode';
import { ToastProvider } from '@/hooks/useToast';
import { DeviceFrameView } from '@/features/design/DeviceFrameView';
import { DesignStudioView } from '@/features/design/DesignStudioView';
import { designVersionFrames } from '@/features/design/liveDesignUi';
const wrap = (el) => renderToStaticMarkup(<MemoryRouter initialEntries={['/ai-studio/design']}><ThemeModeProvider><ToastProvider>{el}</ToastProvider></ThemeModeProvider></MemoryRouter>);
export const framesOf = designVersionFrames;
export const studio = (frames, pins, overlay) => wrap(<DesignStudioView
  nav={null} ctx={frames.ctx} variants={frames.variants} selected={null} sitemapOk sitemapApproved reqOk missing={0} aiBadge={false}
  description="説明" build={null} onOpenRequirements={() => {}} onOpenSitemap={() => {}} pins={pins}
  frame={(p) => { const f = frames.frames[p.design]; return f ? <DeviceFrameView variant={p.design} ctx={f.ctx} meta={f.meta} device={p.device} reducedMotion screen={p.screen} thumbnail={p.thumbnail} viewportHeight={p.viewportHeight} overlay={overlay ?? p.overlay} /> : null; }}
/>);
export const frameHtml = (frames, id, extra) => wrap(<DeviceFrameView variant={id} ctx={frames.frames[id].ctx} meta={frames.frames[id].meta} device="pc" reducedMotion screen={0} {...extra} />);
`;

const IDS = ['minimal', 'creative', 'premium'];
function goodVersion() {
  const ctx = {
    siteName: 'TEST SHOP', logo: 'T', domain: 'test.example', nav: ['トップ', 'ショップ'], ctaLabel: '予約', ctaShort: '予約', eyebrow: 'E', headline: ['見出し', '二行目'], sub: '副題',
    display: ['a', 'b', 'c'], strip: '帯', highlights: [{ no: '01', title: 'T', en: 'E', text: 'X' }], listTitle: 'L', items: [{ name: 'N', note: 'n', meta: 'm' }], coffee: false, footer: 'F',
    pages: [{ key: 'a-shop', label: 'ショップ', path: '/shop', lead: 'l', blocks: [{ title: 't', text: 'x' }], cta: false }],
  };
  const meta = { label: 'Design A', name: 'ミニマル', tagline: 't', description: 'd', palette: ['#1C1C1C', '#444444', '#888888', '#F5F5F5'], fonts: 'sans' };
  return { revision: 2, contentHash: 'h', offered: IDS, variants: Object.fromEntries(IDS.map((id) => [id, { ctx, meta }])), copySource: 'rule', templateVersion: 'dsg-tpl@1' };
}
const stamp = { toMillis: () => 1000 };
const pin = (o) => ({
  id: `p${o.pinNo}`, schemaVersion: 1, revision: 2, variant: 'creative', pageKey: 'top', screen: 0, pageLabel: '', device: 'pc', x: 100, y: 200, text: '本文', resolved: false,
  side: 'client', editSeq: 1, textSide: 'client', createdAt: stamp, updatedAt: stamp, textAt: stamp, ...o,
});
const ok = async () => ({ ok: true });
const binding = (o = {}) => ({
  pins: [], previous: null, revStats: null, revision: 2, status: 'requested', canWrite: true, side: 'afro', loading: false, error: null,
  onCreate: ok, onEdit: ok, onResolve: ok, onDelete: ok, onLoadPrevious: () => {}, ...o,
});

let mod;
async function setup() {
  mod ??= await importTsxSource(ENTRY);
  globalThis.window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const frames = mod.framesOf('p9', goodVersion());
  assert.ok(frames, '版の見本が組めていない');
  return { m: mod, frames };
}
const quiet = async (fn) => { const o = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = o; } };

const EVIL = '<img src=x onerror=alert(1)>';
const EVIL_TEXTS = [EVIL, 'javascript:alert(2)', '[リンク](http://evil.example/x)', '<script>alert(3)</script>', '"><svg onload=alert(4)>', 'http://evil.example/auto', '**太字** # 見出し'];

test('U-01: 本文（<img onerror>・javascript:・Markdown・自動リンク）は文字として出る。<a>・<img> を作らない（MUST-X1・X3）', async () => quiet(async () => {
  const { m, frames } = await setup();
  const base = m.studio(frames, binding());
  const pins = EVIL_TEXTS.map((text, i) => pin({ pinNo: i + 1, text }));
  const html = m.studio(frames, binding({ pins }));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), '本文が一覧に文字として出ていない（描かれていない）');
  assert.ok(html.includes('javascript:alert(2)') && html.includes('[リンク](http://evil.example/x)') && html.includes('**太字** # 見出し'), 'Markdown・javascript: が文字のまま');
  assert.ok(!/<script[\s>]/i.test(html) && !/<img[^>]*onerror/i.test(html) && !/<svg[^>]*onload/i.test(html));
  for (const [, v] of html.matchAll(/\s(?:href|src|action)="([^"]*)"/g)) assert.ok(!v.includes('evil.example') && !/^\s*javascript:/i.test(v), `リンクに本文: ${v}`);
  const count = (h, re) => (h.match(re) ?? []).length;
  assert.equal(count(html, /<a[\s>]/g), count(base, /<a[\s>]/g), '<a> が増えない（自動リンクにしない）');
  assert.equal(count(html, /<img[\s>]/g), count(base, /<img[\s>]/g), '<img> が増えない');
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g), ...html.matchAll(/\sstyle="([^"]*)"/g)].map((x) => x[1]).join(' ');
  assert.ok(!css.includes('evil.example') && !css.includes('onerror'), '本文が CSS に入らない');
  assert.ok(!/\sid="[^"]*(evil|onerror|alert)/i.test(html), '本文を id に入れない（MUST-X3）');
}));

test('U-02: 型ガードに合わない文書（x が文字列・範囲外・device が列挙外・pageKey が不正）は描かず、例外で落ちない', async () => quiet(async () => {
  const { m, frames } = await setup();
  const SENT = 'SENTINEL-BROKEN-PIN';
  const broken = [
    pin({ pinNo: 11, x: '10', text: `${SENT}-x-string` }), pin({ pinNo: 12, x: 99999, text: `${SENT}-x-range` }), pin({ pinNo: 13, y: -1, text: `${SENT}-y` }),
    pin({ pinNo: 14, device: 'watch', text: `${SENT}-device` }), pin({ pinNo: 15, variant: 'x', text: `${SENT}-variant` }), pin({ pinNo: 16, pageKey: 'a;b{}', text: `${SENT}-pagekey` }),
    pin({ pinNo: 17, x: '10px; background:url(//evil.example)', text: `${SENT}-css` }), pin({ pinNo: 18, schemaVersion: 2, text: `${SENT}-schema` }),
  ];
  const good = pin({ pinNo: 1, text: 'GOOD-PIN-TEXT' });
  const html = m.studio(frames, binding({ pins: [...broken, good] }));
  assert.ok(html.includes('GOOD-PIN-TEXT'), '正しいピンは描く');
  assert.ok(!html.includes(SENT), '型ガードに合わない文書は描かない');
  assert.ok(!html.includes('evil.example'));
}));

test('U-04（View 部分）: canWrite=false の画面に「ピンを置く」が出ない・true で出る・pins を渡さなければピンの画面が一切出ない', async () => quiet(async () => {
  const { m, frames } = await setup();
  const has = (h) => h.includes('ピンを置く');
  assert.ok(has(m.studio(frames, binding({ canWrite: true }))), 'canWrite で出る');
  for (const [name, o] of [['担当外', { canWrite: false, readOnlyReason: 'not-assigned' }], ['archived', { canWrite: false, readOnlyReason: 'archived' }], ['adjusting', { canWrite: false, readOnlyReason: 'adjusting' }], ['draft', { canWrite: false, readOnlyReason: 'draft', status: 'draft' }]]) {
    assert.ok(!has(m.studio(frames, binding(o))), name);
  }
  const without = m.studio(frames, undefined);
  assert.ok(!has(without) && !without.includes('削除されたピン') && !without.includes('前の版のピン'), 'pins なしはピンの区画なし');
}));

test('削除件数・前の版・側の文字: 「削除されたピン n 件」「前の版のピン（読むだけ）」「アフロ／お客様」を文字で出す（色だけにしない。MUST-L3・AC-PIN-27）', async () => quiet(async () => {
  const { m, frames } = await setup();
  const html = m.studio(frames, binding({ pins: [pin({ pinNo: 1, side: 'client' }), pin({ pinNo: 2, side: 'afro', textSide: 'afro' })], revStats: { deletedCount: 3, deletedBy: { afro: 1, client: 2 } } }));
  assert.match(html, /削除されたピン 3 件/);
  assert.match(html, /前の版のピン（読むだけ）/);
  assert.ok(html.includes('アフロ') && html.includes('お客様'));
}));

test('DeviceFrameView: overlay を渡さない出力は 1 文字も変わらない・thumbnail では overlay を描かない（サムネイル・PDF・プレゼン・LiveFrame に出さない）', async () => quiet(async () => {
  const { m, frames } = await setup();
  const SENT = 'OVERLAY-SENTINEL';
  const overlay = () => `<i data-x="${SENT}"/>`;
  const plain = m.frameHtml(frames, 'minimal', {});
  assert.equal(m.frameHtml(frames, 'minimal', { overlay: undefined }), plain, 'overlay 未指定＝不変');
  assert.ok(!m.frameHtml(frames, 'minimal', { thumbnail: true, overlay }).includes(SENT), 'thumbnail は描かない');
  assert.equal(m.frameHtml(frames, 'minimal', { thumbnail: true, overlay }), m.frameHtml(frames, 'minimal', { thumbnail: true }), 'thumbnail の出力は overlay の有無で変わらない');
  // 静的: overlay は拡大縮小する箱の中・thumbnail と無関係に描かない分岐
  const src = read('src/features/design/DeviceFrameView.tsx');
  assert.match(src, /overlay/);
  assert.match(src, /!thumbnail\s*&&[^\n]*overlay|overlay[^\n]*!thumbnail|thumbnail\s*\?[^\n]*:[^\n]*overlay/, 'thumbnail のとき overlay を描かない分岐');
  // 「memo」の語は DeviceFrameView に置けない（designMemo.test が 0 件を確かめる）ので、包むのは pins/keepPreview.ts。DeviceFrameView は 3 案すべてをそれで包んで使う
  assert.match(read('src/features/design/pins/keepPreview.ts'), /\bmemo\(/, 'Preview は React.memo（ピンの状態の変化で見本を描き直さない）');
  assert.match(src, /keepPreview\(MinimalPreview\)/); assert.match(src, /keepPreview\(CreativePreview\)/); assert.match(src, /keepPreview\(PremiumPreview\)/);
  assert.doesNotMatch(src, /\bmemos?\b/i, 'DeviceFrameView に memo の語を置かない（designMemo.test と同じ）');
}));

test('overlay を渡す場所は 3 か所だけ（大きいプレビュー・拡大 Dialog・/design-preview）。サムネイル・PDF・プレゼン・LiveFrame は渡さない（REQ-PIN-14）', () => {
  const dir = new URL('../../src/features/present/', import.meta.url);
  for (const f of fs.readdirSync(dir)) if (/\.(ts|tsx)$/.test(f)) assert.ok(!/\boverlay\b|designPin/i.test(fs.readFileSync(new URL(f, dir), 'utf8')), `present/${f}`);
});

test('caption の 1 文（OP-2）: PortalApprovalParts が pinSummary を受ける', () => {
  assert.match(read('src/features/portal/PortalApprovalParts.tsx'), /pinSummary/);
});

test('pins/ の純粋性: store・useDemo・designVariants・@/data/designs を import しない（designViewSplit・designPreviewProps と同じ。types.ts は型だけ）', () => {
  const dir = new URL('../../src/features/design/pins/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f));
  assert.ok(files.includes('types.ts'));
  for (const f of files) {
    const code = fs.readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
    assert.ok(!/from ['"]@\/store|useDemo|designVariants|from ['"]@\/data\/designs|dangerouslySetInnerHTML/.test(code), `pins/${f}`);
  }
  assert.ok(files.length > 1, 'U3 の部品（pinModel.ts・pinText.ts・PinLayer.tsx ほか）が入っている');
});
