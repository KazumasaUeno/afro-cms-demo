// Spike runner: node render.mjs <before.html> <stitchDir> <sample...>   (writes out/<sample>/*.html + report.json; screenshots by shoot.sh)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { beforeImages, swapImages, stripScripts, dropConfig, parseTailwindConfig } from './swap.mjs';

const [beforePath, stitchDir, ...samples] = process.argv.slice(2);
const before = beforeImages(readFileSync(beforePath, 'utf8'));
console.log('before images:', before.map((i) => `${i.order}:${i.role}:${i.w}x${i.h}`).join(' '));

/** Static CSS from the Stitch classes + parsed config (no script at render time). */
async function staticCss(html, cfg) {
  const t = Date.now();
  const r = await postcss([tailwindcss({ content: [{ raw: html, extension: 'html' }], darkMode: cfg?.darkMode ?? 'media', theme: cfg?.theme ?? {} })])
    .process('@tailwind base;@tailwind components;@tailwind utilities;', { from: undefined });
  return { css: r.css, ms: Date.now() - t };
}

const summary = [];
for (const s of samples) {
  const src = readFileSync(join(stitchDir, s), 'utf8');
  const tag = s.replace(/[\/]/g, '_').replace(/\.html$/, '');
  const dir = join('out', tag); mkdirSync(dir, { recursive: true });
  const { html, report, counts } = swapImages(src, before);
  const cfg = parseTailwindConfig(src);
  const { css, ms } = await staticCss(src, cfg);
  const staticHtml = stripScripts(html).replace(/<\/head>/i, `<style id="tw-static">${css}</style></head>`);
  const files = {
    'A-orig': src, 'B-swap-cdn': html, 'C-swap-noscript': stripScripts(html), 'D-swap-cdn-noconfig': dropConfig(html), 'E-swap-static': staticHtml,
  };
  for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, `${k}.html`), v);
  summary.push({ sample: s, counts, slots: report, configParsed: !!cfg, staticCssBytes: css.length, staticCssMs: ms, sizes: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.length])) });
}
writeFileSync('out/report.json', JSON.stringify(summary, null, 1));
for (const x of summary) console.log(x.sample, JSON.stringify(x.counts), 'slots', x.slots.map((r) => `${r.slot}->${r.to}`).join(', '), 'cfg', x.configParsed, 'css', x.staticCssBytes, x.staticCssMs + 'ms');
