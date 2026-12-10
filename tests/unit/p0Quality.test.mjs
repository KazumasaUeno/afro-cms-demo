// P0-Q: 品質画面（QualityPage・CategoryDetail・PortalQualityPage）を props だけで描く View に分け、
// View から '@/store' / useDemo に届かないことの確認（designViewSplit と同じ型）。demo の入れ物は View を呼ぶだけ。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/p0Quality*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const quality = path.join(src, 'features', 'quality');
const portal = path.join(src, 'features', 'portal');

const VIEWS = [
  { view: path.join(quality, 'QualityView.tsx'), container: path.join(quality, 'QualityPage.tsx'), tag: 'QualityView' },
  { view: path.join(quality, 'CategoryDetailView.tsx'), container: path.join(quality, 'CategoryDetail.tsx'), tag: 'CategoryDetailView' },
  { view: path.join(portal, 'PortalQualityView.tsx'), container: path.join(portal, 'PortalQualityPage.tsx'), tag: 'PortalQualityView' },
];

const codeOf = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const relOf = (f) => path.relative(src, f).replace(/\\/g, '/');

function pick(base) {
  for (const c of [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return undefined;
}

// 動きの設定だけを useDemoOptional で読む共有 hook（designViewSplit と同じ例外）
const STOP = new Set(['hooks/useReducedMotion.ts']);

function importGraph(file) {
  const seen = new Set();
  const unresolved = [];
  const stack = [file];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || STOP.has(relOf(f))) continue;
    seen.add(f);
    for (const [, spec] of fs.readFileSync(f, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      if (spec.endsWith('.css')) continue;
      const base = spec.startsWith('@/') ? path.join(src, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(f), spec) : null;
      if (!base) continue;
      const hit = pick(base);
      if (hit) stack.push(hit);
      else unresolved.push(`${relOf(f)}: ${spec}`);
    }
  }
  return { files: [...seen], unresolved };
}

// View が直接 import してはいけない demo 側（入れ物が値を作って props で渡す）
const DEMO_DIRECT = [/store\//, /repositories\/demo['"]/, /useQualityDevBy['"]/, /projectRoutes['"]/, /useToast['"]/, /RequestApprovalButton['"]/];

for (const { view, container, tag } of VIEWS) {
  const name = path.basename(view);

  test(`${name}: file exists`, () => {
    assert.ok(fs.existsSync(view), `${relOf(view)} が無い（View に分けていない）`);
  });

  test(`${name}: no direct import of store / demo containers, no useDemo`, () => {
    assert.ok(fs.existsSync(view), `${name} が無い`);
    const imports = [...codeOf(view).matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => `'${m[1]}'`);
    assert.ok(imports.length > 2, `${name}: import を読めていない`);
    for (const spec of imports) for (const re of DEMO_DIRECT) assert.ok(!re.test(spec), `${name} が ${spec} を import する`);
    assert.ok(!/@\/store/.test(codeOf(view)), `${name} が '@/store' に触れる`);
    assert.ok(!/\buseDemo(Optional)?\b/.test(codeOf(view)), `${name} が useDemo を使う`);
  });

  test(`${name}: import graph has no store / useDemo`, () => {
    assert.ok(fs.existsSync(view), `${name} が無い`);
    const { files, unresolved } = importGraph(view);
    assert.deepEqual(unresolved, [], '解決できないローカル import がある');
    for (const f of files) {
      assert.ok(!relOf(f).startsWith('store/'), `${name} → ${relOf(f)}（demo のストア）`);
      assert.ok(!/\buseDemo(Optional)?\b/.test(codeOf(f)), `${name} → ${relOf(f)} が useDemo を使う`);
    }
  });

  test(`${name}: demo container ${path.basename(container)} renders through the View and keeps useDemo`, () => {
    const c = codeOf(container);
    assert.match(c, new RegExp(String.raw`<${tag}\b`), `${path.basename(container)} が <${tag}> を描かない`);
    assert.match(c, /\buseDemo\b/, `${path.basename(container)} から demo の読み取りが消えた（挙動を変えない）`);
    assert.match(c, new RegExp(String.raw`from\s*['"]\./${tag}['"]`));
  });
}
