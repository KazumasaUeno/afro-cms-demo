// デザインの規則の共用化（LIVE_DESIGN_IMPL_PLAN U-S1・Q-3・Q-14・AC-18・AC-19・DS-9・sec M-2）。
// 共用の designContextFrom・choosePages・designAMissing が demo の designContextOf・designBlockers と同じ結果で、
// live の入口（src/shared/ai/designRules.ts）が demo の見本・既定値・store を通らないことの確認。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importTsxSource } from './tsxBundle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const m = await importTsxSource(`
export { designContextOf } from '@/features/design/designContext';
export { designBlockers } from '@/features/design/designReq';
export * as demoValidation from '@/features/requirements/validation';
export * as sharedValidation from '@/shared/ai/answerValidation';
export { designContextFrom, choosePages, designAMissing, personalize, paletteFor } from '@/shared/ai/designRules';
export { DESIGN_VARIANTS } from '@/shared/ai/designVariants';
export { seedProjects } from '@/data/projects';
export { seedWorkFor } from '@/store/projectWork';
export { sitemapCreated, sitemapFor } from '@/data/sitemap';
`);

const smOf = (p, work) => (m.sitemapCreated(work.sitemap) ? work.sitemap : m.sitemapFor(p.id));
const liveInput = (p, work, over = {}) => ({
  project: { id: p.id, siteName: p.siteName, clientName: p.clientName, siteUrl: p.siteUrl, industry: p.industry, accent: p.accent, ...over },
  hearing: work.requirements.answers,
  designAnswers: work.design.answers,
  sitemapAfter: smOf(p, work).after,
});
const projects = m.seedProjects().filter((p) => p.id !== 'p1');
const text = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.join('・') : '');

test('designContextFrom equals demo designContextOf for all demo projects', () => {
  assert.ok(projects.length >= 5, `demo の案件が少ない（${projects.length}）`);
  for (const p of projects) {
    const work = m.seedWorkFor(p.id, p.stage);
    assert.deepEqual(m.designContextFrom(liveInput(p, work)), m.designContextOf(p, work), p.id);
  }
});

test('choosePages same as demo (AC-18)', () => {
  for (const p of projects) {
    const work = m.seedWorkFor(p.id, p.stage);
    const ctx = m.designContextOf(p, work);
    assert.deepEqual(m.choosePages(smOf(p, work), ctx.ctaLabel, text(work.requirements.answers['q-strength'])), ctx.pages, p.id);
    assert.ok(ctx.pages.length <= 1);
  }
});

test('designAMissing equals demo designBlockers (isAnswered の空白・配列を含む)', () => {
  const cases = [
    undefined, {},
    { 'q-design-dislike': '写真が暗い', 'q-image': '誠実', 'q-design-ref': 'https://example.jp', 'q-design-sp': '電話ボタン' },
    { 'q-design-dislike': '   ', 'q-image': '　', 'q-design-ref': '﻿', 'q-design-sp': '\v' },
    { 'q-design-dislike': ['a', 'b'], 'q-image': [], 'q-design-ref': 'abc', 'q-design-sp': 'abcd' },
    { 'q-image': 'x'.repeat(121), 'q-design-sp': 'y'.repeat(601) },
    { 'q-brand': '緑', 'q-design-media': '写真' },
  ];
  for (const a of cases) {
    assert.deepEqual(m.designAMissing(a), m.designBlockers(a).map((q) => q.id), JSON.stringify(a));
  }
  assert.deepEqual(m.designAMissing({}), ['q-design-dislike', 'q-image', 'q-design-ref', 'q-design-sp']);
});

test('designAMissing counts code points like save validation (CR-6): 絵文字を含む上限ちょうどの回答は保存でき、未回答と数えない', async () => {
  const { validateDesignAnswers } = await import('../../src/shared/ai/designAnswers.ts');
  const answers = { 'q-design-dislike': '😀'.repeat(600), 'q-image': '😀'.repeat(120), 'q-design-ref': '😀😀😀😀', 'q-design-sp': '電話ボタン' };
  assert.equal(validateDesignAnswers(answers).ok, true, '保存できる');
  assert.deepEqual(m.designAMissing(answers), []);
  // longtext の 1〜3 文字は保存できるが A の回答とは数えない（demo の designBlockers と同じ 4 文字）
  const short = { ...answers, 'q-design-sp': '😀😀😀' };
  assert.equal(validateDesignAnswers(short).ok, true);
  assert.deepEqual(m.designAMissing(short), ['q-design-sp']);
  // 保存できない長さ（コードポイントで上限超え）は未回答
  assert.deepEqual(m.designAMissing({ ...answers, 'q-image': '😀'.repeat(121) }), ['q-image']);
});

const rulesSrc = fs.readFileSync(path.join(root, 'src/shared/ai/designRules.ts'), 'utf8');
const code = rulesSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

test('live entry never uses sitemapFor/P1_PRESET', () => {
  for (const w of ['sitemapFor', 'P1_PRESET', 'sitemapCreated', 'DemoStore', 'useDemo', 'workOf', '@/']) assert.ok(!code.includes(w), w);
  for (const line of rulesSrc.split(/\r?\n/).filter((l) => /^import /.test(l))) assert.match(line, /from '(\.\/[A-Za-z]+|\.\.\/\.\.\/types\/(index|aiDraft))';$/, line);
});

test('live entry has no demo literals (MINAMO / minamo-coffee / p1 preset)', () => {
  for (const w of ['MINAMO', 'minamo', "'p1'", 'ETHIOPIA', 'coffee: true']) assert.ok(!code.includes(w), w);
});

test('clientName fallback same as demo', () => {
  const p = projects[0];
  const work = m.seedWorkFor(p.id, 'requirements');
  const empty = { ...work, requirements: { ...work.requirements, answers: {} } };
  const demo = m.designContextOf({ ...p, clientName: undefined }, empty);
  const live = m.designContextFrom(liveInput(p, empty, { clientName: p.siteName }));
  assert.deepEqual(live.headline, demo.headline);
  assert.equal(live.sub, demo.sub);
  assert.equal(live.headline[0], `${p.siteName}の`);
});

test('siteUrl null → empty domain', () => {
  const p = projects[0];
  const work = m.seedWorkFor(p.id, p.stage);
  assert.equal(m.designContextFrom(liveInput(p, work, { siteUrl: null })).domain, '');
  assert.equal(m.designContextFrom(liveInput(p, work, { siteUrl: 'http://a.example.jp/x' })).domain, 'a.example.jp/x');
});

test('accent invalid falls back (AC-19)', () => {
  const p = projects[0];
  const work = m.seedWorkFor(p.id, p.stage);
  for (const bad of ['red', '#12345', '#GGGGGG', '#1234567', '', null, undefined, 'url(x)']) {
    const ctx = m.designContextFrom(liveInput(p, work, { accent: bad }));
    assert.equal(ctx.accent, undefined, String(bad));
    for (const v of m.DESIGN_VARIANTS) assert.deepEqual(m.personalize(v, ctx), { ...v, palette: v.palette });
  }
  assert.equal(m.designContextFrom(liveInput(p, work, { accent: '#0d9488' })).accent, '#0d9488');
});

test('gen-rules-questions output unchanged', () => {
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/gen-rules-questions.mjs', '--check'], { cwd: root, encoding: 'utf8' });
  assert.match(out, /OK/);
});

test('answerValidation re-export same results as before', () => {
  const d = m.demoValidation;
  const s = m.sharedValidation;
  for (const k of ['MAX_URL', 'MAX_TEXT', 'MAX_LONGTEXT', 'validateUrl', 'validateAnswer', 'isAnswered', 'answerText']) assert.equal(d[k], s[k], k);
  assert.deepEqual([d.MAX_URL, d.MAX_TEXT, d.MAX_LONGTEXT, d.MAX_COMPETITORS], [200, 120, 600, 3]);
  const q = (kind) => ({ id: 'x', categoryId: 'c', priority: 'A', kind, text: 't', owner: 'client' });
  assert.equal(d.validateAnswer(q('text'), ' '), '入力してください');
  assert.equal(d.validateAnswer(q('text'), 'a'.repeat(121)), '120文字以内で入力してください');
  assert.equal(d.validateAnswer(q('longtext'), 'abc'), '4文字以上で入力してください');
  assert.equal(d.validateAnswer(q('url'), 'ftp://a.jp'), 'https:// または http:// から入力してください');
  assert.equal(d.validateAnswer(q('multi'), []), '1つ以上選んでください');
  assert.equal(d.isAnswered(['a']), true);
  assert.equal(d.isAnswered('　'), false);
  assert.equal(d.answerText(['a', 'b']), 'a、b');
  assert.equal(d.answerText(undefined), '');
});
