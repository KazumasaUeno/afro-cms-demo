// P0-I: insights 5 部品と PortalReportsPage を props だけで描く View に分けた確認（store 非依存）。
// demo の入れ物（元のファイル名）は View を import して値を props で渡す（挙動・見た目は変えない）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');

const UNITS = [
  ['features/insights/InsightsPage', 'features/insights/InsightsView'],
  ['features/insights/DiagnosisDialog', 'features/insights/DiagnosisDialogView'],
  ['features/insights/FollowUpDialog', 'features/insights/FollowUpDialogView'],
  ['features/insights/ReportSendPanel', 'features/insights/ReportSendPanelView'],
  ['features/insights/DiagnosisReport', 'features/insights/DiagnosisReportView'],
  ['features/portal/PortalReportsPage', 'features/portal/PortalReportsView'],
];

const codeOf = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

for (const [container, view] of UNITS) {
  const vf = path.join(src, `${view}.tsx`);
  const cf = path.join(src, `${container}.tsx`);
  const vname = path.basename(view);

  test(`${vname}: View file exists`, () => {
    assert.ok(fs.existsSync(vf), `missing ${view}.tsx`);
  });

  test(`${vname}: no '@/store' import and no useDemo*`, () => {
    assert.ok(fs.existsSync(vf), `missing ${view}.tsx`);
    const code = codeOf(vf);
    assert.doesNotMatch(code, /from\s*['"]@\/store/, `${vname} imports @/store`);
    assert.doesNotMatch(code, /from\s*['"][^'"]*\/store\//, `${vname} imports a store module`);
    assert.doesNotMatch(code, /useDemo\w*\s*\(/, `${vname} calls useDemo*`);
  });

  test(`${path.basename(container)}: demo container imports ${vname} and still exists`, () => {
    assert.ok(fs.existsSync(cf), `missing ${container}.tsx`);
    const code = codeOf(cf);
    assert.match(code, new RegExp(String.raw`from\s*['"][^'"]*${vname}['"]`), `${container} does not import ${vname}`);
  });
}
