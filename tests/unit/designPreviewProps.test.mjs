// previews・DeviceFrameView・DesignControls が props だけで描き、demo のストアに届かないことの確認（LIVE_DESIGN_IMPL_PLAN U-P・Q-5・Q-13・UK-2・DS-13）。
// demo の出力が変わらないことは designDemoSame（基準値）が見る。ここは「隠れた読み取りが無い」「版の値で style を壊せない」を見る。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTsxSource } from './tsxBundle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const design = path.join(src, 'features', 'design');
const PREVIEW_FILES = fs.readdirSync(path.join(design, 'previews')).filter((f) => f.endsWith('.tsx')).map((f) => path.join(design, 'previews', f));

/** コメントを除いたコード（説明文の語に反応しない） */
const codeOf = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

function pick(base) {
  for (const c of [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

/**
 * たどらないアプリ共通の部品（理由つき）。useReducedMotion は動きの設定だけを useDemoOptional で読み、ストアが無い live では OS の設定だけになる
 * （LightThemeOnly の ThemeMode からも届く。デザインの中身・案は読まない）
 */
const SHELL = new Set(['hooks/useReducedMotion.ts']);

/** src の中で、file から import でたどれるファイル（外部パッケージと SHELL は除く） */
function importGraph(file) {
  const seen = new Set();
  const stack = [file];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || SHELL.has(path.relative(src, f).replace(/\\/g, '/'))) continue;
    seen.add(f);
    const code = fs.readFileSync(f, 'utf8');
    for (const [, spec] of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const base = spec.startsWith('@/') ? path.join(src, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(f), spec) : null;
      const hit = base && pick(base);
      if (hit) stack.push(hit);
    }
  }
  return [...seen];
}

function assertNoDemo(file) {
  const files = importGraph(file);
  assert.ok(files.length > 1, `${path.basename(file)}: import をたどれていない`);
  for (const f of files) {
    const rel = path.relative(src, f).replace(/\\/g, '/');
    assert.ok(!rel.startsWith('store/'), `${path.basename(file)} → ${rel}（demo のストア）`);
    assert.ok(!/\buseDemo(Optional)?\b/.test(codeOf(f)), `${path.basename(file)} → ${rel} が useDemo を使う`);
    assert.ok(!/data\/designs/.test(rel) && !/designVariants/.test(rel), `${path.basename(file)} → ${rel}（DESIGN_VARIANTS）`);
  }
}

test('no DESIGN_VARIANTS/copyFor/paletteFor import in previews', () => {
  assert.ok(PREVIEW_FILES.length >= 4);
  for (const f of PREVIEW_FILES) {
    const code = codeOf(f);
    assert.ok(!/\b(DESIGN_VARIANTS|copyFor|paletteFor|personalize|useDesignContext)\b/.test(code), `${path.basename(f)}`);
    assert.ok(!/designContext['"]/.test(code), `${path.basename(f)} が demo の designContext を import する`);
    assertNoDemo(f);
  }
});

test('DeviceFrameView has no useDemo', () => {
  const f = path.join(design, 'DeviceFrameView.tsx');
  assert.ok(!/\b(DESIGN_VARIANTS|paletteFor|personalize|useDesignContext)\b/.test(codeOf(f)));
  assertNoDemo(f);
});

test('DesignControls has no useDemo', () => {
  assertNoDemo(path.join(design, 'DesignControls.tsx'));
});

test('designPreviewProps import check: DesignPreviewPage・PortalApprovalsPage import controls from DesignControls (not DesignStudioPage)', () => {
  for (const f of [path.join(design, 'DesignPreviewPage.tsx'), path.join(src, 'features', 'portal', 'PortalApprovalsPage.tsx')]) {
    const code = fs.readFileSync(f, 'utf8');
    assert.ok(!/\b(FloatingDeviceSwitch|ScreenToggle|PageTabs|screenLabelOf)\b[^;]*from\s+['"][^'"]*DesignStudioPage['"]/.test(code), path.basename(f));
    // U4 で操作部品を使う描画は View（DesignPreviewView）・部品（PortalApprovalParts の DesignApprovalSection）へ移った。入れ物 → View／部品 → DesignControls をたどる
    const view = f.endsWith('DesignPreviewPage.tsx') ? path.join(design, 'DesignPreviewView.tsx') : path.join(src, 'features', 'portal', 'PortalApprovalParts.tsx');
    const viewCode = fs.readFileSync(view, 'utf8');
    assert.ok(code.includes(`from './${path.basename(view, '.tsx')}'`), `${path.basename(f)} → ${path.basename(view)}`);
    assert.ok(!/\b(FloatingDeviceSwitch|ScreenToggle|PageTabs|screenLabelOf)\b[^;]*from\s+['"][^'"]*DesignStudioPage['"]/.test(viewCode), path.basename(view));
    assert.ok(/from\s+['"][^'"]*DesignControls['"]/.test(viewCode), path.basename(view));
  }
});

const ENTRY = `
import { renderToStaticMarkup } from 'react-dom/server';
import { MinimalPreview } from '@/features/design/previews/MinimalPreview';
import { CreativePreview } from '@/features/design/previews/CreativePreview';
import { PremiumPreview } from '@/features/design/previews/PremiumPreview';
import { SANS, SERIF } from '@/features/design/previews/shared';
import { designContextOf } from '@/features/design/designContext';
import { copyFor } from '@/shared/ai/designRules';
import { DESIGN_VARIANTS } from '@/data/designs';
const P = { minimal: MinimalPreview, creative: CreativePreview, premium: PremiumPreview };
export const render = (id, ctx, meta, device = 'pc') => { const C = P[id]; return renderToStaticMarkup(<C device={device} still ctx={{ ...ctx, copy: copyFor(ctx, id) }} meta={meta} />); };
export { designContextOf, DESIGN_VARIANTS, SANS, SERIF };
`;

const metaOf = (v) => ({ label: v.label, name: v.name, tagline: v.tagline, description: v.description, palette: v.palette, fonts: v.fonts });
const IDS = ['minimal', 'creative', 'premium'];

test('previews render from props only', async () => {
  const m = await importTsxSource(ENTRY);
  const ctx = m.designContextOf(undefined, undefined);
  for (const id of IDS) {
    const meta = metaOf(m.DESIGN_VARIANTS.find((v) => v.id === id));
    const a = m.render(id, ctx, meta);
    assert.equal(m.render(id, structuredClone(ctx), structuredClone(meta)), a, `${id}: 同じ props で出力が変わる`);
    // 配色・文言は props から来る（props を変えると出力が変わる）
    const marked = { ...meta, palette: meta.palette.map((c, i) => (i === 2 ? '#123ABC' : c)) };
    assert.ok(m.render(id, ctx, marked).includes('#123ABC'), `${id}: meta.palette のアクセントを描いていない`);
    const copied = { ...ctx, variantCopy: { [id]: { sub: 'PROPS_SUB_MARK' } } };
    assert.ok(m.render(id, copied, meta).includes('PROPS_SUB_MARK'), `${id}: ctx の文言を描いていない`);
  }
});

test('non-hex palette/accent in props → default colour, no url( in markup', async () => {
  const m = await importTsxSource(ENTRY);
  const base = m.designContextOf(undefined, undefined);
  const ctx = { ...base, accent: 'url(https://evil.example/a)' };
  for (const id of IDS) {
    const meta = { ...metaOf(m.DESIGN_VARIANTS.find((v) => v.id === id)), palette: ['url(x)', 'red', 'url(https://evil.example/b)', '#12345'] };
    for (const device of ['pc', 'phone']) {
      const html = m.render(id, ctx, meta, device);
      assert.ok(!html.includes('url('), `${id}/${device}: url( が出た`);
      assert.ok(!html.includes('evil.example') && !/:red\b/.test(html) && !/#12345(?![0-9A-Fa-f])/.test(html), `${id}/${device}: hex でない色が出た`);
      assert.ok(html.includes('#1C1C1C') || html.includes('#1c1c1c'), `${id}/${device}: 既定の色になっていない`);
    }
    // palette が配列でない・欠けている
    const broken = { ...meta, palette: 'url(z)' };
    assert.ok(!m.render(id, base, broken).includes('url('));
  }
});

test('unknown font → default font', async () => {
  const m = await importTsxSource(ENTRY);
  const ctx = m.designContextOf(undefined, undefined);
  const enc = (s) => s.replace(/"/g, '&quot;');
  for (const id of IDS) {
    const meta = { ...metaOf(m.DESIGN_VARIANTS.find((v) => v.id === id)), fonts: 'EvilFont"; background:url(x)' };
    const html = m.render(id, ctx, meta);
    assert.ok(!html.includes('EvilFont') && !html.includes('url('), `${id}: 未知の書体が出た`);
    assert.ok(html.includes(enc(m.SANS)), `${id}: 既定の書体になっていない`);
    assert.equal(html, m.render(id, ctx, { ...meta, fonts: undefined }), `${id}: 未知の書体と書体なしで出力が違う`);
  }
});
