// デザインスタジオ・デザイン要件定義の View（DesignStudioView・DesignRequirementsView）が props だけで描き、demo のストアに届かないことの確認（LIVE_DESIGN U3a）。
// demo の出力が分ける前と 1 文字も変わらないことは designDemoSame（基準値）が見る。ここは「View から隠れた読み取りが無い」を見る。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const design = path.join(src, 'features', 'design');
const VIEWS = ['DesignStudioView.tsx', 'DesignRequirementsView.tsx'].map((f) => path.join(design, f));

/** コメントを除いたコード（説明文の語に反応しない） */
const codeOf = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const relOf = (f) => path.relative(src, f).replace(/\\/g, '/');

function pick(base) {
  for (const c of [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return undefined;
}

/**
 * たどらないファイル（理由つき）。
 * - hooks/useReducedMotion.ts: 動きの設定だけを useDemoOptional で読む（designPreviewProps と同じ）
 * - repositories/demo.ts: DATA_MODE で live では使わない demo の repository 実装（SaveAnswersButton → repositories から届く。liveNoDemoStore と同じ例外）
 */
const STOP = new Set(['hooks/useReducedMotion.ts', 'repositories/demo.ts']);

function importGraph(file) {
  const seen = new Set();
  const unresolved = [];
  const stack = [file];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || STOP.has(relOf(f))) continue;
    seen.add(f);
    const code = fs.readFileSync(f, 'utf8');
    for (const [, spec] of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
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

/** View が直接 import してはいけない demo 側のモジュール（入れ物が値を作って props で渡す） */
const DEMO_DIRECT = [/store\//, /\/DeviceFrame['"]/, /designContext['"]/, /data\/designs['"]/, /BuildFlowNav['"]/, /RequestApprovalButton['"]/, /useQualityDevBy['"]/, /projectRoutes['"]/, /useToast['"]/];

for (const view of VIEWS) {
  const name = path.basename(view);

  test(`${name}: no direct import of store / demo containers`, () => {
    const imports = [...codeOf(view).matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => `'${m[1]}'`);
    assert.ok(imports.length > 3, `${name}: import を読めていない`);
    for (const spec of imports) {
      for (const re of DEMO_DIRECT) assert.ok(!re.test(spec), `${name} が ${spec} を import する`);
    }
    assert.ok(!/\buseDemo(Optional)?\b/.test(codeOf(view)), `${name} が useDemo を使う`);
  });

  test(`${name}: import graph has no store / useDemo`, () => {
    const { files, unresolved } = importGraph(view);
    assert.deepEqual(unresolved, [], '解決できないローカル import がある（たどれていない）');
    assert.ok(files.length > 5, `${name}: import をたどれていない（${files.length} 件）`);
    for (const f of files) {
      const rel = relOf(f);
      assert.ok(!rel.startsWith('store/'), `${name} → ${rel}（demo のストア）`);
      assert.ok(!/\buseDemo(Optional)?\b/.test(codeOf(f)), `${name} → ${rel} が useDemo を使う`);
    }
  });
}

test('demo containers render through the Views; DeviceToggle re-exported from DesignStudioPage', () => {
  const studio = codeOf(path.join(design, 'DesignStudioPage.tsx'));
  const req = codeOf(path.join(design, 'DesignRequirementsPage.tsx'));
  // NC-SO-7（仕様変更 2026-12-13）: demo のスタジオは旧 3 案比較（DesignStudioView）を描かず、本番と同じ AI 区画・承認の区画の部品で描く。
  // DeviceToggle の再 export（PetitResult が使う）だけ View に残る
  assert.match(studio, /<StudioAiSectionView\b/);
  assert.match(studio, /<StudioApprovalArea\b/);
  assert.ok(!/<DesignStudioView\b/.test(studio));
  assert.match(studio, /export\s*\{\s*DeviceToggle\s*\}\s*from\s*['"]\.\/DesignStudioView['"]/);
  assert.match(req, /<DesignRequirementsView\b/);
  // 画面の本体を入れ物に残していない（二重に持たない）
  assert.ok(!/function\s+(VariantCard|ScoreBar|DeviceToggle)\b/.test(studio));
  assert.ok(!/DESIGN_QUESTIONS/.test(req));
  const petit = codeOf(path.join(src, 'features', 'present', 'petit', 'PetitResult.tsx'));
  assert.match(petit, /import\s*\{\s*DeviceToggle\s*\}\s*from\s*['"]@\/features\/design\/DesignStudioPage['"]/);
});
