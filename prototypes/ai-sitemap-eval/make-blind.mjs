#!/usr/bin/env node
// 盲検の採点表を作る（LIVE_SITEMAP_AI.md §6 ⑦: 開発者 2 名・モデルと版を伏せる・5 段階・sitemapFor の汎用見本と並べる）。API を呼ばない。
//   node --experimental-strip-types prototypes/ai-sitemap-eval/make-blind.mjs [out/<実行日時>] [--force]
// - 機械の基準（summary.json の machinePass）を満たしたときだけ作る（--force で上書き。判定には使わない）
// - 比べるのは「改善後」の図（AI と見本の共通の欄）。各案件の #1 の出力を使う（3 回の揺れは機械の基準で見ている）
// 出力（out/<実行日時>/blind/）: sheet.html（採点者に渡す）・scores-scorer1.csv / scores-scorer2.csv（各自が記入）・key.json（採点が終わるまで開かない）
import { rmSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { CASES, sitemapInputFor } from './cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const require = createRequire(import.meta.url);
const { beforeTreeFromNav, buildSitemapPayload } = require(join(root, 'functions', 'lib', 'ai', 'sitemapPayload.js'));
const { buildNameMatchers } = require(join(root, 'functions', 'lib', 'ai', 'shared', 'nameMask.js'));
const args = process.argv.slice(2);
const force = args.includes('--force');
const outArg = args.find((a) => !a.startsWith('--'));
const outRoot = join(here, 'out');
const runDir = outArg ? (existsSync(outArg) ? outArg : join(outRoot, outArg)) : join(outRoot, readdirSync(outRoot).filter((d) => existsSync(join(outRoot, d, 'summary.json'))).sort().at(-1) ?? '');
if (!existsSync(join(runDir, 'summary.json'))) { console.error(`summary.json が無い: ${runDir}（--go の実行結果を指定）`); process.exit(2); }
const summary = JSON.parse(readFileSync(join(runDir, 'summary.json'), 'utf8'));
console.log(`機械の基準: ${summary.machinePass ? '合格' : '不合格'}（n=${summary.n}）`);
if (!summary.machinePass && !force) { console.error('機械の基準を満たしていない。盲検は不要（プロンプトを 1 変数だけ直して同じセットを回し直す）'); process.exit(1); }

// 汎用見本（src/data/sitemap.ts の sitemapFor。seed に無い案件 ID は genericSitemap）を本物のまま動かす。@/ の別名だけ相対に直して一時フォルダで読む
const tmp = join(tmpdir(), `afro-smap-blind-${process.pid}`);
mkdirSync(tmp, { recursive: true });
copyFileSync(join(root, 'src/shared/ai/sitemapLayout.ts'), join(tmp, 'sitemapLayout.mts'));
writeFileSync(join(tmp, 'sitemap.mts'), readFileSync(join(root, 'src/data/sitemap.ts'), 'utf8').replace(`from '@/shared/ai/sitemapLayout'`, `from './sitemapLayout.mts'`));
const { sitemapFor } = await import(pathToFileURL(join(tmp, 'sitemap.mts')).href);
rmSync(tmp, { recursive: true, force: true });
const sample = sitemapFor('eval-not-a-seed-project').after;

// 決まった種で並べ替え（同じ結果から同じ表ができる）
let seed = 20261129;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const shuffle = (xs) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** 図 → 入れ子の一覧（トップ → 第 1 → 第 2） */
function treeHtml(d) {
  const kids = new Map();
  for (const e of d.edges) kids.set(e.source, [...(kids.get(e.source) ?? []), e.target]);
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const home = d.nodes.find((n) => n.data.kind === 'home') ?? d.nodes[0];
  const li = (id) => { const n = byId.get(id); if (!n) return ''; const c = kids.get(id) ?? [];
    return `<li><b>${esc(n.data.label)}</b> <code>${esc(n.data.path)}</code> <small>[${esc(n.data.kind)}]</small>${n.data.reason ? `<br><small>${esc(n.data.reason)}</small>` : ''}${c.length ? `<ul>${c.map(li).join('')}</ul>` : ''}</li>`; };
  return home ? `<ul>${li(home.id)}</ul>` : '<p>（ページなし）</p>';
}

const items = [];
const missing = [];
for (const c of CASES) {
  const { payload } = sitemapInputFor(c, { beforeTreeFromNav, buildSitemapPayload, buildNameMatchers });
  const cands = [{ source: 'sample', after: sample }];
  const f = join(runDir, `${c.id}.1.json`);
  const r = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).result : null;
  if (r) cands.push({ source: summary.model ?? 'ai', after: r.after }); else missing.push(c.id);
  for (const x of shuffle(cands)) items.push({ c, payload, ...x });
}
const order = shuffle(items).map((it, i) => ({ ...it, id: `S${String(i + 1).padStart(3, '0')}` }));

const dir = join(runDir, 'blind');
mkdirSync(dir, { recursive: true });
const card = (it) => `<section><h2>${it.id}</h2><details><summary>案件（AI に送ったデータ）</summary><pre>${esc(JSON.stringify({ requirements: it.payload.requirements, answers: it.payload.answers }, null, 1))}</pre>
<p>現在のサイト（${esc(it.payload.currentSite.beforeSource)}）: ${it.payload.currentSite.pages.map((p) => `${esc(p.label)} <code>${esc(p.path)}</code>`).join('・')}</p></details>
<h3>改善後のサイトマップ案</h3>${treeHtml(it.after)}</section>`;
writeFileSync(join(dir, 'sheet.html'), `<!doctype html><meta charset="utf-8"><title>サイトマップ 盲検 採点表</title>
<style>body{font:15px/1.7 system-ui,sans-serif;max-width:860px;margin:2em auto;padding:0 16px}section{border-top:2px solid #888;margin-top:2em}pre{white-space:pre-wrap;font-size:12px;background:#f5f5f5;padding:8px}small{color:#555}</style>
<h1>改善後サイトマップの盲検 採点表（${order.length} 件）</h1>
<p>各件の「改善後のサイトマップ案」を、案件のデータに対して 1〜5 で採点し、自分の scores-scorerN.csv の score 列に書いてください（もう 1 人のファイルは見ない）。<b>出し手は伏せてあります。key.json は採点が終わるまで開かないでください。</b></p>
<p>5 = そのままお客様に出せる ／ 4 = 少し直せば出せる ／ 3 = 使える部分が半分ほど ／ 2 = ほぼ書き直し ／ 1 = 使えない・誤り・不適切</p>
<p>見る点: 要件・回答に合っているか・業種に合うページか・問い合わせ（予約）への導線・階層の深さ・理由が具体的で根拠のない数字や断定（医療の効果など）が無いか</p>
${order.map(card).join('\n')}`);
// 採点者ごとに別ファイル（お互いの点を見ない）。先頭は BOM（Excel で文字化けさせない）
for (const who of ['scorer1', 'scorer2']) writeFileSync(join(dir, `scores-${who}.csv`), '﻿id,score,comment\n' + order.map((it) => `${it.id},,`).join('\n') + '\n');
writeFileSync(join(dir, 'key.json'), JSON.stringify(Object.fromEntries(order.map((it) => [it.id, { source: it.source, case: it.c.id }])), null, 2));
console.log(`採点表: ${dir}（${order.length} 件 = ${CASES.length} 件 × [sample, AI]）`);
if (missing.length) console.log(`AI の出力が無く見本だけのもの ${missing.length} 件: ${missing.join(' ')}`);
