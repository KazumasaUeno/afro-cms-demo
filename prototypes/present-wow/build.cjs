'use strict';
/**
 * サーバー側の半分（本物の経路）: annotateBeforeImages → sanitizeStitchHtml → 演出パックを <style> として入れる → buildAfterHtml（afterCss を通る）→ 飾り → unsafeAfterHtml。
 * 比較用に、本番 0.59.0 と同じ動き（presentMotionLevel）の base も作る。
 * 使い方: node build.cjs <worktree（functions/lib を build 済み）> <before.html> <Stitch の出力ディレクトリ（r0-v0..2.html）> <出力ディレクトリ（リポジトリの外）>
 * 顧客のデータを含む出力はリポジトリに置かない。
 */
const fs = require('fs');
const path = require('path');
const { wowPackCss, decorateAfterHtml } = require('./packs.cjs');

const [wt, beforePath, stitchDir, outDir] = process.argv.slice(2);
if (!outDir) throw new Error('usage: node build.cjs <wt> <before.html> <stitchDir> <outDir>');
if (path.resolve(outDir).startsWith(path.resolve(wt))) throw new Error('outDir must be outside the repository');
const lib = (m) => require(path.join(wt, 'functions/lib/present', m));
const { annotateBeforeImages } = lib('imageInventory.js');
const { parseTailwindConfig, buildAfterHtml, afterCss, unsafeAfterHtml } = lib('afterHtml.js');
const { sanitizeStitchHtml } = lib('stitchHtml.js');
const { presentMotionLevel } = require(path.join(wt, 'functions/lib/ai/shared/presentContract.js'));

const FORBIDDEN = [/url\(/i, /@import/i, /\\/];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const before = fs.readFileSync(beforePath, 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '');
  const a = annotateBeforeImages(before);
  fs.writeFileSync(path.join(outDir, 'before.annotated.html'), a.html);
  fs.writeFileSync(path.join(outDir, 'beforeImages.json'), JSON.stringify(a.images));
  console.log('beforeImages', a.images.filter((i) => i.role !== 'skip').map((i) => `${i.id}:${i.role}:${i.w}x${i.h}`).join(' '));
  const report = [];
  const PERSONA_RUN = (process.env.PERSONAS || 'dynamic,storybook,natural').split(',');
  const jobs = [[0, null], [1, null], ...PERSONA_RUN.map((p) => [2, p])];
  for (const [index, persona] of jobs) {
    const raw = fs.readFileSync(path.join(stitchDir, `r0-v${index}.html`), 'utf8');
    const cfg = parseTailwindConfig(raw);
    const clean = sanitizeStitchHtml(raw);
    // base（本番 0.59.0 と同じ）
    const base = await buildAfterHtml(clean, cfg, a.images, { motion: presentMotionLevel(index) });
    if (persona === null || persona === PERSONA_RUN[0]) fs.writeFileSync(path.join(outDir, `base-v${index + 1}.after.html`), base.html ?? '');
    // wow
    const pack = wowPackCss(index, cfg, persona ?? undefined);
    const forbidden = FORBIDDEN.filter((re) => re.test(pack)).map(String);
    const sanitized = afterCss(pack);
    const identical = sanitized === pack;
    const withPack = /<\/head>/i.test(clean) ? clean.replace(/<\/head>/i, `<style>${pack}</style></head>`) : `<style>${pack}</style>${clean}`;
    const r = await buildAfterHtml(withPack, cfg, a.images, { motion: 'none' });
    if (!r.html) {
      report.push({ index, status: r.status });
      continue;
    }
    const survived = r.html.includes(sanitized);
    const d = decorateAfterHtml(r.html, a.images, index, { persona });
    const unsafe = unsafeAfterHtml(d.html);
    const ids = {};
    for (const m of d.html.matchAll(/data-pimg="(\d*)"/g)) ids[m[1]] = (ids[m[1]] ?? 0) + 1;
    fs.writeFileSync(path.join(outDir, `wow-v${index + 1}${persona ? `-${persona}` : ''}.after.html`), d.html);
    report.push({ index, persona, status: r.status, packBytes: pack.length, forbidden, afterCssIdentical: identical, survivedBuild: survived, unsafe, slots: r.slots, deco: d.stats, pimgUses: ids, baseStatus: base.status });
  }
  console.log(JSON.stringify(report, null, 1));
  fs.writeFileSync(path.join(outDir, 'build-report.json'), JSON.stringify(report, null, 1));
})();
