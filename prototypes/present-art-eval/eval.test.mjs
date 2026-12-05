// node --test prototypes/present-art-eval/eval.test.mjs   （functions/lib をビルドしてから。ネットワークなし・鍵なし・費用 0）
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGE1_CAP, STAGE2_CAP, STAGE2_PLAN, createUnitCap, stage1Allows, percentile } from './common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const node = (script, args = [], env = {}) =>
  spawnSync(process.execPath, [path.join(here, script), ...args], {
    encoding: 'utf8',
    env: { ...process.env, PRESENT_ART_EVAL_PAID: '', PRESENT_ART_EVAL_USER_OK: '', ANTHROPIC_API_KEY: '', STITCH_API_KEY: '', PLAYWRIGHT_DIR: '', ...env },
  });

test('stage 1 cap: 15 calls and ¥165 at the worst ¥11; stops before exceeding', () => {
  const s = { calls: 0, jpy: 0 };
  let n = 0;
  while (stage1Allows(s, 11)) (s.calls++, (s.jpy += 11), n++);
  assert.equal(n, 15);
  assert.equal(s.jpy, 165);
  const t = { calls: 0, jpy: 0 };
  let m = 0;
  while (stage1Allows(t, 12)) (t.calls++, (t.jpy += 12), m++);
  assert.equal(m, 13); // 13 × 12 = 156; 14th would be 168 > 165
  assert.deepEqual(STAGE1_CAP, { calls: 15, jpy: 165 });
});

test('stage 2 cap: 36 units total (= ¥1,800 / ¥50) and 6 per variant', async () => {
  const cap = createUnitCap(STAGE2_CAP, 50);
  assert.equal(cap.maxUnits, 36);
  cap.startVariant();
  for (let i = 0; i < 6; i++) assert.equal((await cap.reserveUnit()).ok, true);
  assert.equal((await cap.reserveUnit()).ok, false, 'per-variant cap');
  let ok = 6;
  for (let v = 0; v < 10; v++) {
    cap.startVariant();
    while ((await cap.reserveUnit()).ok) ok++;
  }
  assert.equal(ok, 36);
  assert.equal(cap.state.units, 36);
  assert.equal(createUnitCap(STAGE2_CAP, 100).maxUnits, 18, 'yen cap wins when the unit price is higher');
});

test('stage 2 plan: 3 subjects × 2 variants; each role appears twice', () => {
  const roles = STAGE2_PLAN.flatMap((p) => p.variants);
  assert.equal(roles.length * 2, STAGE2_CAP.screens);
  for (const r of [0, 1, 2]) assert.equal(roles.filter((x) => x === r).length, 2);
});

test('percentile is nearest-rank', () => {
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 95), 15);
  assert.equal(percentile([5, 1, 3], 50), 3);
});

test('paid stages refuse without both flags, and without a key even with flags (no network)', () => {
  for (const s of ['stage1.mjs', 'stage2.mjs']) {
    const r = node(s);
    assert.equal(r.status, 2, s);
    assert.match(r.stderr, /user OK/);
    const k = node(s, [], { PRESENT_ART_EVAL_PAID: '1', PRESENT_ART_EVAL_USER_OK: '2026-12-05' });
    assert.equal(k.status, 2, s);
    assert.match(k.stderr, /_API_KEY is not set/);
  }
});

test('dry run end to end: stage 1 (15 mock calls) → stage 2 (12 fake Stitch screens, 6 blind pairs)', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'art-eval-'));
  try {
    const r1 = node('stage1.mjs', ['--dry-run', '--out', out]);
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);
    const s1 = JSON.parse(fs.readFileSync(path.join(out, 'stage1.json'), 'utf8'));
    assert.equal(s1.runs.length, 15);
    assert.equal(s1.mechanicalPass, true);
    assert.ok(s1.totals.jpy <= 165);
    assert.ok(fs.existsSync(path.join(out, 'stage1-report.md')));

    const r2 = node('stage2.mjs', ['--dry-run', '--out', out]);
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    const s2 = JSON.parse(fs.readFileSync(path.join(out, 'stage2', 'stage2.json'), 'utf8'));
    assert.equal(s2.jobs.length, 12);
    assert.ok(s2.jobs.every((j) => j.ok));
    assert.ok(s2.usage.units <= 36);
    assert.ok(s2.jobs.filter((j) => j.arm === '0.60.0').every((j) => j.identicalTo130 && !j.hasArtHeader));
    assert.ok(s2.jobs.filter((j) => j.arm === '0.61.0').every((j) => j.hasArtHeader));
    const blind = fs.readFileSync(path.join(out, 'stage2', 'blind.html'), 'utf8');
    assert.equal((blind.match(/data-pair="/g) ?? []).length, 6);
    assert.doesNotMatch(blind, /0\.6[01]\.0|identicalTo130|hasArtHeader/, 'blind page must not reveal the arm');
    const key = JSON.parse(fs.readFileSync(path.join(out, 'stage2', 'blind-key.json'), 'utf8'));
    assert.equal(key.pairs.length, 6);
    for (const p of key.pairs) assert.deepEqual([p.A, p.B].sort(), ['0.60.0', '0.61.0']);
    for (const f of fs.readdirSync(path.join(out, 'stage2', 'blind'))) assert.match(f, /^p\d-[AB]-(1280|375)\.\w+$/);
    assert.ok(fs.existsSync(path.join(out, 'stage2-report.md')));

    // stage 1 が不合格なら stage 2 は拒否（--ignore-stage1 で外せる）
    fs.writeFileSync(path.join(out, 'stage1.json'), JSON.stringify({ ...s1, mechanicalPass: false }));
    const r3 = node('stage2.mjs', ['--dry-run', '--out', out]);
    assert.equal(r3.status, 5);
    const r4 = node('stage2.mjs', ['--dry-run', '--out', out, '--ignore-stage1']);
    assert.equal(r4.status, 0, r4.stderr);
    assert.match(fs.readFileSync(path.join(out, 'stage2-report.md'), 'utf8'), /--ignore-stage1/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
