// live の画面から DemoStore の useDemo() を呼ばないことの静的テスト（0.47.4。live のプロジェクト詳細が
// 「useDemo must be used inside DemoStoreProvider」で落ちた再発防止）。
// live の入口（src/live/main.tsx）から import（動的 import も）をたどり、届くモジュールに `useDemo(` の呼び出しが無いことを確かめる。
// 例外: demo の repository 実装（DATA_MODE で live では使わない）と DemoStore 自身（定義）。モードに関係なく使う部品は useDemoOptional を使う。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const rel = (f) => path.relative(root, f).split(path.sep).join('/');
const ALLOWED = new Set(['src/repositories/demo.ts', 'src/store/DemoStore.tsx']);

// 外部パッケージは null（たどらない）。ローカル（@/ と ./）で解決できないものは undefined（黙って飛ばさず、テストで失敗にする）
function resolve(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = path.join(src, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const c of [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return undefined;
}

function liveReachable() {
  const seen = new Map();
  const unresolved = [];
  // live の入口に加え、まだルートに載っていない live の画面（LIVE_SITEMAP_IMPL_PLAN U3-b。INT で LiveApp に載せる）も入口にする
  // デザインの live 画面（LIVE_DESIGN_IMPL_PLAN INT。LiveApp に載せたが、ルートの載せ忘れで検査が抜けないよう入口にも並べる）
  const queue = [
    [path.join(src, 'live/main.tsx'), null], [path.join(src, 'live/pages/LiveSitemapPage.tsx'), null],
    [path.join(src, 'live/pages/LiveDesignStudioPage.tsx'), null], [path.join(src, 'live/pages/LiveDesignRequirementsPage.tsx'), null],
    [path.join(src, 'live/pages/LiveDesignPreviewPage.tsx'), null],
  ];
  while (queue.length) {
    const [file, parent] = queue.shift();
    if (seen.has(file)) continue;
    seen.set(file, parent);
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1] || m[2] || m[3];
      const next = resolve(file, spec);
      if (next === undefined) unresolved.push(`${rel(file)}: ${spec}`);
      else if (next) queue.push([next, file]);
    }
  }
  return { seen, unresolved };
}

test('live から届くモジュールが useDemo() を呼ばない（useDemoOptional か repository を使う）', () => {
  const { seen: reach, unresolved } = liveReachable();
  // 解決できないローカル import があると、その先を調べないまま緑になる（偽の緑）。拡張子・解決規則が増えたら resolve() を直す
  assert.deepEqual(unresolved, [], `解決できないローカル import がある（resolve() の見直しが要る）`);
  assert.ok(reach.size > 50, `live の import をたどれていない（${reach.size} 件）`);
  assert.ok(reach.has(path.join(src, 'features/projects/ApprovalHistory.tsx')), 'ApprovalHistory が live から届く前提が崩れた（テストの見直しが要る）');
  assert.ok(reach.has(path.join(src, 'features/sitemap/SitemapView.tsx')), 'LiveSitemapPage から SitemapView をたどれていない（テストの見直しが要る）');
  // お客様ポータルの確認・承認（live）からサイトマップの区画（SitemapApprovalSection）へ届く（LIVE_SITEMAP_IMPL_PLAN U4・P-13）
  assert.ok(reach.has(path.join(src, 'live/pages/PortalApprovalPage.tsx')), 'PortalApprovalPage が live から届く前提が崩れた（テストの見直しが要る）');
  assert.ok(reach.has(path.join(src, 'features/portal/PortalApprovalParts.tsx')), 'PortalApprovalPage から PortalApprovalParts をたどれていない（テストの見直しが要る）');
  assert.ok(reach.has(path.join(src, 'features/sitemap/SitemapViewer.tsx')), 'PortalApprovalParts から SitemapViewer をたどれていない（テストの見直しが要る）');
  assert.ok(!reach.has(path.join(src, 'features/portal/PortalApprovalsPage.tsx')), 'live から demo の PortalApprovalsPage（useDemo）へ届いている');
  // デザイン（LIVE_DESIGN_IMPL_PLAN INT）: live の画面は View だけをたどり、demo の入れ物（useDemo）へ届かない
  for (const f of ['DesignRequirementsView.tsx', 'DesignPreviewView.tsx', 'DeviceFrameView.tsx']) {
    assert.ok(reach.has(path.join(src, 'features/design', f)), `live のデザイン画面から ${f} をたどれていない（テストの見直しが要る）`);
  }
  // STUDIO_AI_ONLY U8: スタジオは AI 版だけを出す。旧 DesignStudioView（デモの版・承認）は live から届かない。代わりに AI の承認区画へ届く
  assert.ok(!reach.has(path.join(src, 'features/design/DesignStudioView.tsx')), 'live のスタジオから旧 DesignStudioView へ届いている（STUDIO_AI_ONLY U8）');
  assert.ok(reach.has(path.join(src, 'features/studioAi/StudioApprovalArea.tsx')), 'live のデザイン画面から StudioApprovalArea をたどれていない（テストの見直しが要る）');
  for (const f of ['DesignStudioPage.tsx', 'DesignRequirementsPage.tsx', 'DesignPreviewPage.tsx']) {
    assert.ok(!reach.has(path.join(src, 'features/design', f)), `live から demo の ${f}（useDemo）へ届いている`);
  }
  // 営業プレゼンモード（2026-12-01）: live の /present から demo と同じ PresentPage へ届く（useDemoOptional と見本データで動き、useDemo を呼ばない）
  assert.ok(reach.has(path.join(src, 'features/present/PresentPage.tsx')), 'live から PresentPage へ届いていない（/present のルートが外れた）');
  const app = fs.readFileSync(path.join(src, 'live/LiveApp.tsx'), 'utf8');
  for (const p of ['LiveDesignStudioPage', 'LiveDesignRequirementsPage', 'LiveDesignPreviewPage']) {
    assert.ok(app.includes(`import('./pages/${p}')`) && app.includes(`<${p} />`), `LiveApp に ${p} のルートが無い`);
  }
  const bad = [...reach]
    .filter(([f]) => !ALLOWED.has(rel(f)) && /\buseDemo\(/.test(fs.readFileSync(f, 'utf8')))
    .map(([f, parent]) => `${rel(f)}（← ${parent ? rel(parent) : '入口'}）`);
  assert.deepEqual(bad, []);
});
