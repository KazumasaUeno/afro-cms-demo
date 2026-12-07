// node --test prototypes/present-art-eval/quality.test.mjs   （functions/lib をビルドしてから。ネットワークなし・鍵なし・費用 0）
// PLAYWRIGHT_DIR があるときだけ、ページの中の測り（はみ出し・見出しの行）も試す
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lib, stcInput, outlineTextOf, createUnitCap, siteStyleOf } from './common.mjs';
import { BRIEFS } from './briefs.mjs';
import { QUALITY_PLAN, QUALITY_CAP, qualityEstimate, knownTextOf, textChecks, judge, probeOverflow, probeHeadings } from './quality-checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const run = (args = [], env = {}) =>
  spawnSync(process.execPath, [path.join(here, 'quality.mjs'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, PRESENT_ART_EVAL_PAID: '', PRESENT_ART_EVAL_USER_OK: '', STITCH_API_KEY: '', PLAYWRIGHT_DIR: '', ...env },
  });
const P = lib('present/prompts.js');

test('guard: refuses without both flags, with another OK date, and without a key (exit 2, nothing called)', () => {
  const a = run();
  assert.equal(a.status, 2);
  assert.match(a.stderr, /user OK/);
  const b = run([], { PRESENT_ART_EVAL_PAID: '1', PRESENT_ART_EVAL_USER_OK: '2026-12-05' });
  assert.equal(b.status, 2, 'an older OK date (stage 1/2) must not open this run');
  assert.match(b.stderr, /PRESENT_ART_EVAL_USER_OK=2026-12-07/);
  const c = run([], { PRESENT_ART_EVAL_PAID: '', PRESENT_ART_EVAL_USER_OK: '2026-12-07' });
  assert.equal(c.status, 2);
  const d = run([], { PRESENT_ART_EVAL_PAID: '1', PRESENT_ART_EVAL_USER_OK: '2026-12-07' });
  assert.equal(d.status, 2);
  assert.match(d.stderr, /STITCH_API_KEY is not set/);
});

test('cap and estimate: 3 screens × 2 units × ¥50 = ¥300 ≤ ¥350; 7 units total, 3 per screen; a higher unit price refuses', async () => {
  assert.deepEqual(QUALITY_PLAN.map((j) => `${j.subject}-${j.index}`), ['S2-2', 'S2-1', 'S3-2']);
  assert.deepEqual(qualityEstimate(50), { expectedJpy: 300, maxUnits: 7, ok: true });
  assert.equal(qualityEstimate(60).ok, false, '¥360 > ¥350');
  const cap = createUnitCap(QUALITY_CAP, 50);
  assert.equal(cap.maxUnits, 7);
  cap.startVariant();
  for (let i = 0; i < 3; i++) assert.equal((await cap.reserveUnit()).ok, true);
  assert.equal((await cap.reserveUnit()).ok, false, 'per-screen cap 3');
  let n = 3;
  for (let v = 0; v < 5; v++) {
    cap.startVariant();
    while ((await cap.reserveUnit()).ok) n++;
  }
  assert.equal(n, 7);
});

test('prompt = production builder output with art null (task.ts runVariant input shape), STC 1.5.0, no Art direction section', () => {
  assert.equal(P.PRESENT_PROMPT_VERSIONS.stitch, 'PRM-PRES-STC-001@1.5.0');
  for (const j of QUALITY_PLAN) {
    const b = BRIEFS.find((x) => x.id === j.subject);
    // task.ts runVariant と同じ鍵の並び・art は artEnabled=false で null
    const prodShape = { index: j.index, brief: b.brief, outlineText: outlineTextOf(b), images: b.site.images ?? undefined, siteStyle: siteStyleOf(b.site), currentSections: b.site.headings, art: null };
    const harness = P.buildStitchPrompt(stcInput(b, j.index, null, outlineTextOf(b)));
    assert.equal(harness, P.buildStitchPrompt(prodShape));
    assert.ok(!harness.includes(P.STC_ART_HEADER));
    for (const l of P.STC_FACT_LINES) assert.ok(harness.includes(l));
  }
});

test('text checks (production validateCheck rule layer): hours/weekday table and non-contact [ ] are caught; contact marks are not', () => {
  const b = BRIEFS.find((x) => x.id === 'S2');
  const known = knownTextOf(outlineTextOf(b), b.brief);
  const bad = textChecks('診療時間 9:00-12:30 月 火 水 木 金 ○ 本文は[医院名]がお届けします [電話]', known);
  assert.ok(bad.schedule.includes('時刻 9:00') && bad.schedule.includes('曜日の表'), bad.schedule.join());
  assert.deepEqual(bad.placeholders, ['置き場所 [医院名]']);
  assert.deepEqual(bad.contactMarks, ['[電話]']);
  const good = textChecks('初診の流れを分かりやすくご案内します。ご予約は [電話] まで。', known);
  assert.deepEqual([good.schedule, good.placeholders], [[], []]);
  assert.equal(judge(good, null).status, 'UNVERIFIED', 'no screenshots → visual items UNVERIFIED, never PASS');
  assert.equal(judge(bad, null).status, 'FAIL');
});

test('dry run end to end (fake Stitch, no network): prompt sent = builder output, injected facts FAIL, cap kept; --from-saved re-checks without calling', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-'));
  try {
    const r = run(['--dry-run', '--out', out]);
    assert.equal(r.status, 1, r.stdout + r.stderr); // 混ぜた事実で落ちる＋撮影なし
    const q = JSON.parse(fs.readFileSync(path.join(out, 'quality', 'quality.json'), 'utf8'));
    assert.equal(q.art, null);
    assert.equal(q.usage.generateCalls, 3);
    assert.ok(q.usage.units <= 7 && q.usage.jpy <= 350);
    for (const j of q.jobs) {
      assert.equal(j.ok, true);
      assert.equal(j.sentEqualsBuilder, true, `${j.subject}-${j.index}: sent prompt must equal buildStitchPrompt(art null)`);
      assert.deepEqual(j.promptChecks, { noArtHeader: true, sameAsNoArtKey: true, hasFactLines: true });
      assert.equal(j.visibleMatchesGenerator, true);
    }
    const by = (n) => q.jobs.find((j) => `${j.subject}-v${j.index + 1}` === n).verdict.items;
    const st = (n, id) => by(n).find((x) => x.id === id).status;
    assert.equal(st('S2-v3', 'T2'), 'FAIL');
    assert.equal(st('S2-v2', 'T1'), 'FAIL');
    assert.equal(st('S3-v3', 'T1'), 'PASS');
    assert.equal(st('S3-v3', 'T2'), 'PASS');
    assert.equal(st('S3-v3', 'V1-375'), 'UNVERIFIED');
    const md = fs.readFileSync(path.join(out, 'quality-report.md'), 'utf8');
    assert.match(md, /DRY RUN/);
    assert.ok(!/dry-run-not-a-key/.test(md + JSON.stringify(q)), 'no key-like value in outputs');

    const s = run(['--from-saved', '--out', out]);
    assert.equal(s.status, 1, s.stderr);
    const q2 = JSON.parse(fs.readFileSync(path.join(out, 'quality', 'quality.json'), 'utf8'));
    assert.ok(q2.recheckedAt);
    assert.equal(q2.usage.generateCalls, 3, 'from-saved does not call Stitch again');
    assert.equal(run(['--from-saved', '--out', path.join(out, 'none')]).status, 5);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

const pw = process.env.PLAYWRIGHT_DIR;
test('page probes (Playwright): overflow without clip FAILs, clip PASSes; particle-only heading line is caught', { skip: !pw && 'PLAYWRIGHT_DIR not set' }, async () => {
  const { chromium } = createRequire(import.meta.url)(path.resolve(pw));
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 375, height: 600 } })).newPage();
    const wide = '<div style="width:500px;height:10px;background:#eee"></div>';
    await page.setContent(`<html lang="ja"><body style="margin:0">${wide}<h1 style="font-size:20px">子どもたちの「できた！」<br>を、<br>あなたの笑顔が咲く場<br>所。</h1></body></html>`);
    const o1 = await page.evaluate(probeOverflow);
    assert.ok(o1.scrollWidth > o1.vw && o1.scrollToX > 0);
    const h = await page.evaluate(probeHeadings);
    assert.deepEqual(h[0].particleOnly, ['を、']);
    assert.deepEqual(h[0].singleChar, ['を、', '所。']);
    await page.setContent(`<html lang="ja" style="overflow-x:clip"><body style="margin:0;overflow-x:clip">${wide}<h1>見学のお申し込み</h1></body></html>`);
    const o2 = await page.evaluate(probeOverflow);
    assert.equal(o2.scrollWidth, o2.vw);
    assert.equal(o2.scrollToX, 0);
    const shots = { 375: { overflow: o2, wheelScrollX: 0, lowContrastTexts: 0, headings: await page.evaluate(probeHeadings), pngWidth: 500 }, 1280: { overflow: { ...o2, vw: 1280, scrollWidth: 1280 }, wheelScrollX: 0, lowContrastTexts: 0, headings: [], pngWidth: 1280 } };
    assert.equal(judge({ schedule: [], placeholders: [] }, shots).status, 'PASS');
    assert.equal(judge({ schedule: [], placeholders: [] }, { ...shots, 375: { ...shots[375], overflow: o1 } }).status, 'FAIL');
  } finally {
    await browser.close();
  }
});
