/**
 * 人の判定（human-check.html の「結果を JSON でコピー」）を通りごとに数える（A-H1〜H3。§3.3）。費用 0・ネットワークなし。
 *   node prototypes/present-strategy-poc/tally.mjs out/human-a.json [out/human-b.json] [--json out/stepA.json]
 * 評価者が 2 名なら、どちらかが付けなかったチェックは「付いていない」＝不合格側に数える。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tallyHuman } from './humanTally.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const ji = argv.indexOf('--json');
const jsonPath = ji >= 0 ? argv[ji + 1] : path.join(here, 'out', 'stepA.json');
const files = argv.filter((a, i) => a !== '--json' && i !== ji + 1);
if (!files.length) {
  console.error('usage: node tally.mjs <human-a.json> [human-b.json] [--json out/stepA.json]');
  process.exit(2);
}
const stepA = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const answers = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const r = tallyHuman(stepA.wireKey, answers);
for (const [mode, t] of Object.entries(r)) {
  console.log(`${mode}: A-H1 ${t.h1}/${t.n} (pass 5/5: ${t.h1 === 5 ? 'PASS' : 'FAIL'}) · A-H2 ${t.h2}/${t.n * 3} (pass 15/15: ${t.h2 === 15 ? 'PASS' : 'FAIL'}) · A-H3 ${t.h3}/${t.n} (pass >= 4: ${t.h3 >= 4 ? 'PASS' : 'FAIL'})`);
}
