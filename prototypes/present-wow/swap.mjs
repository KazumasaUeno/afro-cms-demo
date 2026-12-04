// 画面側の半分（本物の経路）: afterSrcDoc（Before の画像を ID で差し替え）→ frameSrcDoc('after')（CSP meta）。
// さらに、本番と同じ条件（iframe sandbox="" ＋ srcdoc）の単体の HTML と、3 案を並べた index.html を作る。
// 使い方（リポジトリの直下で）: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs prototypes/present-wow/swap.mjs <wt> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [wt, outDir] = process.argv.slice(2);
const { afterSrcDoc } = await import(pathToFileURL(path.join(wt, 'src/features/present/live/afterImages.ts')).href);
const { frameSrcDoc, frameAttrs } = await import(pathToFileURL(path.join(wt, 'src/features/present/live/presentLiveModel.ts')).href);
const before = fs.readFileSync(path.join(outDir, 'before.annotated.html'), 'utf8');
const imgs = JSON.parse(fs.readFileSync(path.join(outDir, 'beforeImages.json'), 'utf8'));
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const sandbox = frameAttrs('after', '<p></p>', 't').sandbox;
const LABEL = { v1: '案1 上品・面影', v2: '案2 ポップ・親しみ', 'v3-dynamic': '案3 dynamic', 'v3-storybook': '案3 storybook（絵本）', 'v3-natural': '案3 natural' };

const finals = {};
for (const f of fs.readdirSync(outDir).filter((x) => x.endsWith('.after.html'))) {
  const name = f.replace('.after.html', '');
  const v = afterSrcDoc(fs.readFileSync(path.join(outDir, f), 'utf8'), before, imgs);
  console.log(name, v ? `swapped ${v.swapped}/${v.slots} bytes ${v.html.length}` : 'null (fallback = screenshot)');
  if (!v) continue;
  const srcdoc = frameSrcDoc(v.html, 'after');
  finals[name] = srcdoc;
  fs.writeFileSync(path.join(outDir, `${name}.final.html`), srcdoc);
  // 単体: 本番の LiveFrame と同じ sandbox と srcdoc
  fs.writeFileSync(
    path.join(outDir, `${name}.html`),
    `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${name}</title><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style></head>` +
      `<body><iframe sandbox="${sandbox}" referrerpolicy="no-referrer" title="${name}" srcdoc="${escAttr(srcdoc)}"></iframe></body></html>`,
  );
}

// 3 案を横に並べる（上: wow、下: 本番 0.59.0 の base）
const cell = (name) =>
  finals[name]
    ? `<figure><figcaption>${name.startsWith('wow') ? LABEL[name.slice(4)] : `0.59.0 ${name.slice(5)}`}</figcaption><div class="vp"><iframe sandbox="${sandbox}" title="${name}" srcdoc="${escAttr(finals[name])}"></iframe></div></figure>`
    : `<figure><figcaption>${name}: 作れない</figcaption></figure>`;
fs.writeFileSync(
  path.join(outDir, 'index.html'),
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>present-wow</title><style>` +
    'body{margin:0;font-family:system-ui,sans-serif;background:#111;color:#eee}h2{margin:12px 16px;font-size:15px}' +
    '.row{display:grid;grid-template-columns:repeat(3,620px);gap:12px;padding:0 12px 16px}figure{margin:0}figcaption{font-size:13px;margin:0 0 6px}' +
    '.vp{position:relative;width:620px;height:417px;overflow:hidden;border-radius:8px;background:#fff}' +
    '.vp iframe{position:absolute;top:0;left:0;width:1280px;height:860px;border:0;transform-origin:0 0;transform:scale(.484375)}' +
    '</style></head><body><h2>演出パック（wow）</h2><div class="row">' +
    ['wow-v1', 'wow-v2', 'wow-v3-storybook'].map(cell).join('') +
    '</div><h2>案3 の性格の比較（同じ Stitch の HTML）</h2><div class="row">' +
    ['wow-v3-storybook', 'wow-v3-natural', 'wow-v3-dynamic'].map(cell).join('') +
    '</div><h2>比較: 本番 0.59.0（同じ Stitch の HTML）</h2><div class="row">' +
    ['base-v1', 'base-v2', 'base-v3'].map(cell).join('') +
    '</div></body></html>',
);
console.log('index.html written');
