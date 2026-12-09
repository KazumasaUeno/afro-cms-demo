// P0-C: CMS エディタ周辺と PublishApprovalsPage を props だけで描く View に分ける（LIVE stages 5-8 phase0）。
// View は '@/store' を import せず useDemo* を呼ばない。demo の入れ物（既存の Page / Dialog）が View を使い、挙動と見た目は変えない。
// HTML を差し込む箇所（dangerouslySetInnerHTML）は sanitizeHtml を通す。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const feat = path.join(root, 'src', 'features');

/** [View ファイル, 入れ物ファイル（View を使う側）, 入れ物の export 名] */
const UNITS = [
  ['cms/CmsEditorView.tsx', 'cms/CmsEditorPage.tsx', 'default'],
  ['cms/InspectorView.tsx', 'cms/Inspector.tsx', 'Inspector'],
  ['cms/ImagePickerDialogView.tsx', 'cms/ImagePickerDialog.tsx', 'ImagePickerDialog'],
  ['cms/PreviewDialogView.tsx', 'cms/PreviewDialog.tsx', 'PreviewDialog'],
  ['cms/SitePreviewView.tsx', 'cms/SitePreview.tsx', 'SitePreview'],
  ['portal/PublishApprovalsView.tsx', 'portal/PublishApprovalsPage.tsx', 'default'],
];

const codeOf = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const specsOf = (code) => [...code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);

for (const [view, container, exp] of UNITS) {
  const vf = path.join(feat, view);
  const cf = path.join(feat, container);
  const name = view;

  test(`${name}: View file exists`, () => {
    assert.ok(fs.existsSync(vf), `missing ${path.relative(root, vf)}`);
  });

  test(`${name}: no '@/store' import and no useDemo* / useDevUser`, () => {
    assert.ok(fs.existsSync(vf), `missing ${path.relative(root, vf)}`);
    const code = codeOf(vf);
    const bad = specsOf(code).filter((s) => /@\/store|\/store\//.test(s) || /useDevUser/.test(s));
    assert.deepEqual(bad, [], `View imports demo-side modules: ${bad.join(', ')}`);
    assert.doesNotMatch(code, /\buseDemo\w*\s*\(/, 'View calls useDemo*');
    assert.doesNotMatch(code, /\bcurrentProject\b/, 'View reads currentProject (store helper)');
  });

  test(`${name}: View does not import its demo container`, () => {
    assert.ok(fs.existsSync(vf), `missing ${path.relative(root, vf)}`);
    const base = path.basename(container).replace(/\.tsx$/, '');
    const bad = specsOf(codeOf(vf)).filter((s) => path.basename(s) === base);
    assert.deepEqual(bad, [], `View imports container ${base}`);
  });

  test(`${name}: demo container renders the View (and keeps its export ${exp})`, () => {
    assert.ok(fs.existsSync(cf), `missing container ${path.relative(root, cf)}`);
    const code = codeOf(cf);
    const viewBase = path.basename(view).replace(/\.tsx$/, '');
    assert.ok(specsOf(code).some((s) => path.basename(s) === viewBase), `container does not import ${viewBase}`);
    const re = exp === 'default' ? /export\s+default\s+function|export\s+default\s/ : new RegExp(String.raw`export\s+(?:function|const)\s+${exp}\b`);
    assert.match(code, re, `container lost export ${exp}`);
  });

  test(`${name}: every HTML sink goes through sanitizeHtml`, () => {
    assert.ok(fs.existsSync(vf), `missing ${path.relative(root, vf)}`);
    const code = codeOf(vf);
    const sinks = [...code.matchAll(/dangerouslySetInnerHTML\s*=\s*\{\{\s*__html:\s*([^}]+)\}\}/g)].map((m) => m[1].trim());
    for (const s of sinks) assert.match(s, /sanitizeHtml\s*\(/, `unsanitized sink: ${s}`);
  });
}

test('SitePreviewView: still renders HTML through sanitizeHtml (sink exists and is sanitized)', () => {
  const vf = path.join(feat, 'cms/SitePreviewView.tsx');
  assert.ok(fs.existsSync(vf), 'missing cms/SitePreviewView.tsx');
  const code = codeOf(vf);
  assert.match(code, /sanitizeHtml/, 'sanitizeHtml not used');
  assert.match(code, /dangerouslySetInnerHTML/, 'HTML sink removed (look changed)');
});

test('App routes still point at the demo containers (CmsEditorPage / PublishApprovalsPage default exports)', () => {
  for (const f of ['cms/CmsEditorPage.tsx', 'portal/PublishApprovalsPage.tsx']) {
    assert.match(codeOf(path.join(feat, f)), /export\s+default\b/, `${f} lost default export`);
  }
});
