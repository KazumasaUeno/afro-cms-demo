#!/usr/bin/env node
// 盲検の集計（LIVE_SITEMAP_AI.md §6 ⑦: 平均 ≥ 3.5 かつ汎用見本より高い）。API を呼ばない。
//   node prototypes/ai-sitemap-eval/score-blind.mjs out/<実行日時>
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const arg = process.argv[2];
if (!arg) { console.error('out/<実行日時> を指定'); process.exit(2); }
const runDir = existsSync(arg) ? arg : join(here, 'out', arg);
const dir = join(runDir, 'blind');
const key = JSON.parse(readFileSync(join(dir, 'key.json'), 'utf8'));
const read = (who) => new Map(readFileSync(join(dir, `scores-${who}.csv`), 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1)
  .map((l) => { const [id, score] = l.split(','); return [id, (score ?? '').trim()]; }));
const sheets = { scorer1: read('scorer1'), scorer2: read('scorer2') };

const by = {};
const blank = [];
for (const id of Object.keys(key)) {
  for (const [who, m] of Object.entries(sheets)) {
    const s = m.get(id);
    const n = Number(s);
    if (!s || !Number.isInteger(n) || n < 1 || n > 5) { blank.push(`${id}.${who}`); continue; }
    ((by[key[id].source] ??= { scorer1: [], scorer2: [] })[who]).push(n);
  }
}
for (const [who, m] of Object.entries(sheets)) for (const id of m.keys()) if (!key[id]) { console.error(`key に無い id（${who}）: ${id}`); process.exit(2); }
if (blank.length) { console.error(`未記入・範囲外 ${blank.length} 件（1〜5 の整数）: ${blank.slice(0, 20).join(' ')}${blank.length > 20 ? ' …' : ''}`); process.exit(1); }
if (!by.sample) { console.error('見本の採点が無い'); process.exit(2); }

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sampleMean = avg([...by.sample.scorer1, ...by.sample.scorer2]);
const rows = Object.entries(by).map(([source, s]) => {
  const all = [...s.scorer1, ...s.scorer2];
  const mean = avg(all);
  return { source, n: all.length, scorer1: +avg(s.scorer1).toFixed(2), scorer2: +avg(s.scorer2).toFixed(2), mean: +mean.toFixed(2),
    pass: source === 'sample' ? '-' : mean >= 3.5 && mean > sampleMean ? '合格' : '不合格' };
});
console.table(rows);
writeFileSync(join(dir, 'result.json'), JSON.stringify({ sampleMean: +sampleMean.toFixed(2), rows }, null, 2));
console.log('基準（§6 ⑦。緩めない）: 平均 ≥ 3.5 かつ汎用見本（sitemapFor）の平均より高い。判定はユーザーが確認する');
