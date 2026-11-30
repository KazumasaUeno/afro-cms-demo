// デザイン案の表示が版・回答の値を HTML・CSS として解釈しないことの確認（LIVE_DESIGN_IMPL_PLAN U3・DS-13・sec M-3・DT-20・DT-21）。
// 1) 静的: 対象のファイルを列挙し、dangerouslySetInnerHTML・innerHTML・srcDoc・url(・版の値で組んだ href/src が 0 件（検査したファイル数 > 0）
// 2) 描画: 版の ctx に HTML、meta に hex でない色・url( を入れても、3 案×2 画面×端末で生のタグ・url( が出ず、色は既定の色になる
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTsxSource } from './tsxBundle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const ls = (dir, re) => fs.readdirSync(path.join(src, dir)).filter((f) => re.test(f)).map((f) => path.join(src, dir, f));

/**
 * 検査の対象（DT-21 の列挙）: デザインの部品（features/design 直下・previews）・共用の純関数（shared/ai/design*）・live のデザイン画面・
 * live の版と全画面プレビューの組み立て（live/design.ts・portalDesign.ts）・お客様の確認・承認の区画（PortalApprovalParts）と live の入れ物
 */
const TARGETS = [
  ...ls('features/design', /\.(tsx?)$/),
  ...ls('features/design/previews', /\.tsx$/),
  ...ls('shared/ai', /^design.*\.ts$/),
  ...ls('live/pages', /^LiveDesign.*\.tsx$/),
  path.join(src, 'live/design.ts'),
  path.join(src, 'live/portalDesign.ts'),
  path.join(src, 'features/portal/PortalApprovalParts.tsx'),
  path.join(src, 'live/pages/PortalApprovalPage.tsx'),
];

/** 必ず入っていること（列挙の取りこぼしで緑にならないように） */
const MUST = [
  'features/design/DeviceFrameView.tsx', 'features/design/DesignControls.tsx', 'features/design/DesignStudioView.tsx',
  'features/design/DesignRequirementsView.tsx', 'features/design/DesignPreviewView.tsx', 'features/design/previews/MinimalPreview.tsx',
  'features/design/previews/CreativePreview.tsx', 'features/design/previews/PremiumPreview.tsx', 'features/design/previews/shared.tsx',
  'live/pages/LiveDesignStudioPage.tsx', 'live/pages/LiveDesignRequirementsPage.tsx', 'live/pages/LiveDesignPreviewPage.tsx',
  'shared/ai/designVersion.ts', 'shared/ai/designCopyFold.ts', 'features/portal/PortalApprovalParts.tsx',
];

/** コメントを除いたコード（説明文の「url(」に反応しない） */
const codeOf = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

/** href・src に渡してよい式（URLSearchParams で組んだ値の変数だけ。PortalApprovalPage:375・PortalApprovalsPage:53） */
const SAFE_LINK = new Set(['previewHref']);

test('DT-21: デザインの表示のファイルに HTML の直書き・url(・版の値で組んだリンクが無い', () => {
  const rels = TARGETS.map((f) => path.relative(src, f).replace(/\\/g, '/'));
  for (const m of MUST) assert.ok(rels.includes(m), `検査の対象に ${m} が無い（列挙の見直しが要る）`);
  assert.ok(TARGETS.length >= MUST.length, `検査したファイルが少ない（${TARGETS.length} 件）`);
  const hits = [];
  for (const f of TARGETS) {
    const rel = path.relative(src, f).replace(/\\/g, '/');
    const code = codeOf(f);
    for (const re of [/dangerouslySetInnerHTML/, /\binnerHTML\b/, /\bouterHTML\b/, /\bsrcDoc\b/i, /\burl\(/, /insertAdjacentHTML/, /document\.write/]) {
      if (re.test(code)) hits.push(`${rel}: ${re}`);
    }
    for (const [, attr, expr] of code.matchAll(/\b(href|src)=\{([^}]*)\}/g)) {
      if (!SAFE_LINK.has(expr.trim())) hits.push(`${rel}: ${attr}={${expr}}`);
    }
    // 文字列の href・src に版の値を差し込まない（href="...${...}"）
    for (const [, attr] of code.matchAll(/\b(href|src)=\{?`[^`]*\$\{/g)) hits.push(`${rel}: ${attr}=\`…\${}\``);
  }
  assert.deepEqual(hits, []);
});

test('DT-21: 全画面プレビューのリンクは URLSearchParams で組む（版の値を生でつながない）', () => {
  const page = codeOf(path.join(src, 'live/pages/PortalApprovalPage.tsx'));
  assert.match(page, /previewHref=\{`\$\{previewBase\}\?\$\{new URLSearchParams\(\{/);
});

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
import { PREVIEWS } from '@/features/design/DeviceFrameView';
import { copyFor } from '@/shared/ai/designRules';
// DeviceFrameView は採寸（ResizeObserver）の後に案を描くので SSR では中身が出ない。DeviceFrameView と同じ ctx・page の解決で案の部品を直接描く
export const frame = (variant, f, device, screen) => {
  const P = PREVIEWS[variant];
  const ctx = { ...f.ctx, copy: copyFor(f.ctx, variant) };
  const page = screen > 0 ? ctx.pages[screen - 1] : undefined;
  return wrap(<P device={device} still ctx={ctx} meta={f.meta} page={page} />);
};
export const shell = (variant, f) => wrap(<DeviceFrameView variant={variant} ctx={f.ctx} meta={f.meta} device="pc" reducedMotion screen={1} />);
export const studio = (frames) => wrap(<DesignStudioView
  ctx={frames.ctx} variants={frames.variants} selected={null} sitemapOk sitemapApproved reqOk missing={0} aiBadge={false}
  description={frames.ctx.sub} build={null} onOpenRequirements={() => {}} onOpenSitemap={() => {}}
  frame={(p) => { const f = frames.frames[p.design]; return f ? <DeviceFrameView variant={p.design} ctx={f.ctx} meta={f.meta} device={p.device} reducedMotion screen={p.screen} thumbnail={p.thumbnail} viewportHeight={p.viewportHeight} /> : null; }}
/>);
`;

const EVIL = '<img src=x onerror=alert(1)><script>alert(2)</script>';
const EVIL2 = '"><svg onload=alert(3)>';

function assertInert(html, where) {
  assert.ok(!/<script[\s>]/i.test(html), `${where}: <script> がそのまま出ている`);
  assert.ok(!/<img[^>]*onerror/i.test(html), `${where}: <img onerror> がそのまま出ている`);
  assert.ok(!/<svg[^>]*onload/i.test(html), `${where}: <svg onload> がそのまま出ている`);
  // CSS（emotion の <style>・style 属性）と href・src に版の値が入らない（文字として表示されるのはよい。React がエスケープする）
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g), ...html.matchAll(/\sstyle="([^"]*)"/g)].map((x) => x[1]).join(' ');
  assert.ok(css.length > 0, `${where}: CSS を拾えていない`);
  assert.ok(!css.includes('url(') && !/expression\(/i.test(css), `${where}: CSS に url( が出ている`);
  assert.ok(!css.includes('evil.example') && !/Evil(&quot;|")/.test(css), `${where}: CSS に版の値が出ている`);
  for (const [, v] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) assert.ok(!v.includes('evil.example') && !/^\s*javascript:/i.test(v), `${where}: リンクに版の値`);
}

const IDS = ['minimal', 'creative', 'premium'];
/** Rules・toDesignVersion を通らない壊れた版（多層防御の確認。live の Rules では書けない値） */
function evilVersion() {
  const ctx = {
    siteName: EVIL, logo: EVIL2, domain: EVIL, nav: [EVIL, EVIL2], ctaLabel: EVIL, ctaShort: EVIL2, eyebrow: EVIL, headline: [EVIL, EVIL2], sub: EVIL,
    display: [EVIL, EVIL2, 'X'], strip: EVIL, accent: 'url(https://evil.example/a)',
    highlights: [{ no: '01', title: EVIL, en: EVIL2, text: EVIL }], listTitle: EVIL, items: [{ name: EVIL, note: EVIL2, meta: EVIL }],
    coffee: false, footer: EVIL,
    pages: [
      { key: 'a', label: EVIL, path: '/"><script>alert(4)</script>', lead: EVIL, blocks: [{ title: EVIL, text: EVIL2 }], cta: false },
      { key: 'b', label: EVIL2, path: '/b', lead: EVIL2, blocks: [{ title: EVIL2, text: EVIL }], cta: true },
    ],
  };
  const meta = {
    label: EVIL, name: EVIL2, tagline: EVIL, description: EVIL,
    palette: ['url(https://evil.example/b)', 'red', 'expression(alert(1))', '#12345'], fonts: 'Evil"; background:url(https://evil.example/c)',
  };
  const variants = Object.fromEntries(IDS.map((id) => [id, { ctx, meta }]));
  return { revision: 1, contentHash: 'h', offered: IDS, variants, copySource: 'ai', templateVersion: 'dsg-tpl@1' };
}

test('DT-20・DS-13: 版の値（文言の HTML・hex でない色・url(・未知の書体）を 3 案×2 画面×端末で解釈せず、色は既定の色', async () => {
  const m = await importTsxSource(ENTRY);
  globalThis.window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const origError = console.error;
  console.error = () => {};
  try {
    const frames = m.framesOf('p9', evilVersion());
    assert.ok(frames, '版の見本が組めていない');
    let rendered = 0;
    for (const id of IDS) {
      for (const screen of [0, 1]) {
        for (const device of ['pc', 'phone']) {
          const html = m.frame(id, frames.frames[id], device, screen);
          const where = `${id}/screen${screen}/${device}`;
          assertInert(html, where);
          assert.ok(html.includes('&lt;script&gt;alert(2)&lt;/script&gt;'), `${where}: 文言が文字として出ていない（描かれていない）`);
          assert.ok(!/expression\(|:red\b|#12345(?![0-9A-Fa-f])/i.test(html), `${where}: hex でない色が出た`);
          assert.ok(/#1C1C1C/i.test(html), `${where}: 既定の色になっていない`);
          assert.ok(!html.includes('Evil&quot;') && !html.includes('Evil"'), `${where}: 未知の書体が出た`);
          rendered += 1;
        }
      }
    }
    assert.equal(rendered, 12);
    for (const id of IDS) assertInert(m.shell(id, frames.frames[id]), `DeviceFrameView ${id}`);
    const html = m.studio(frames);
    assertInert(html, 'DesignStudioView');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'DesignStudioView: 案の名前・説明が文字として出ていない');
  } finally {
    console.error = origError;
  }
});
