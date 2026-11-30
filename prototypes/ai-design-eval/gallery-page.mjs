// PRM-DES-002 の一覧（Before | 案 A/B/C を幅 375・1280 で、モデルごと）と盲検の採点表（モデルを伏せ、今のページを参考に並べる）と集計。API を呼ばない。
//   node prototypes/ai-design-eval/gallery-page.mjs score out/page-<実行日時>   … 2 名の採点が終わってから
// iframe は sandbox=""（スクリプト・フォーム・同一オリジンを禁止）。ロゴの差し込み（data-slot="logo"）と素材（asset:<id> → 素材フォルダの data URI）は一覧用の写しにだけ掛ける（検査は出力そのもの）
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, GALLERY_CSS } from './gallery.mjs';
import { assetDataUris } from './assets.mjs';
import { assetRefs, replaceAssets } from './prompt-page.mjs';

export const PAGE_ASPECTS = [['req', '要望の反映'], ['tone', '今のサイトらしさ（トンマナ維持）'], ['sp', 'スマホの使いやすさ'], ['fact', '情報の正しさ（入力に無い情報を作らない）'], ['ready', 'そのまま使えるか']];
/** 合否 [TARGET]（評価前に固定・緩めない）: 5 観点の平均 ≥ 3.5 かつ「情報の正しさ」が全案で 4 以上（作り話は致命的） */
export const PAGE_PASS = { mean: 3.5, factMin: 4 };

/** 今のロゴ（取ったページで src に logo を含む最初の img）を Before の同じ順番の img の data URI から取る */
export function logoDataUri(pageHtml, beforeHtml) {
  const imgs = [...pageHtml.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const i = imgs.findIndex((t) => /src\s*=\s*["'][^"']*logo/i.test(t));
  if (i < 0) return null;
  const src = [...beforeHtml.matchAll(/<img\b[^>]*\ssrc="(data:image\/[^"]+)"/gi)][i]?.[1];
  return src && !/^data:image\/gif;base64,R0lGODlhAQAB/.test(src) ? src : null;
}
export const withLogo = (html, uri) => (uri ? html.replace(/<span\b([^>]*)data-slot=["']logo["']([^>]*)>([\s\S]*?)<\/span>/gi, (_m, _a, _b, t) => `<img src="${uri}" alt="${esc(t.replace(/<[^>]+>/g, ''))}" style="height:40px;width:auto;vertical-align:middle">`) : html);

// Stitch の HTML は Tailwind をスクリプトで読み込むので、stitch-* の案だけ allow-scripts（allow-same-origin は付けない＝このページや他の案には触れない）。検査は出力そのもの（script・外部 URL は禁止として数える）
const frame = (src, w, scale, h, scripts = false) => `<div class="f" style="width:${Math.round(w * scale)}px;height:${Math.round(h * scale)}px"><iframe sandbox="${scripts ? 'allow-scripts' : ''}" loading="lazy" src="${esc(src)}" width="${w}" height="${h}" style="transform:scale(${scale})"></iframe></div>`;
const tile = (label, src, scripts = /(^|\/)stitch-/.test(src)) => `<div class="card"><b>${esc(label)}</b>　<a href="${esc(src)}" target="_blank" rel="noopener">別タブ</a><div class="row">${frame(src, 375, 0.55, 1500, scripts)}${frame(src, 1280, 0.3, 2400, scripts)}</div></div>`;

/** 一覧のページ（自前のページなのでスクリプト可。案の iframe は sandbox のまま。stitch-* だけ allow-scripts）。表示の切り替えは localStorage に覚える（失敗しても表示は既定値で動く） */
export function compareGalleryHtml(siteName, data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>デザイン AI 比較</title>
<style>
:root{--bg:#f3f3f1;--card:#fff;--line:#dcdcd8;--ink:#1d1d1b;--sub:#66665f;--ok:#1f7a3d;--ng:#b3261e;--acc:#1a5fb4}
*{box-sizing:border-box}body{margin:0;font:14px/1.6 system-ui,"Hiragino Sans","Yu Gothic UI","Yu Gothic",sans-serif;color:var(--ink);background:var(--bg)}
header{position:sticky;top:0;z-index:10;background:#fff;border-bottom:1px solid var(--line);padding:10px 20px;display:flex;flex-wrap:wrap;gap:10px 24px;align-items:center}
h1{font-size:16px;margin:0 8px 0 0}.seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.seg button{border:0;background:#fff;padding:6px 14px;font:inherit;cursor:pointer;color:var(--sub)}.seg button+button{border-left:1px solid var(--line)}
.seg button[aria-pressed=true]{background:var(--acc);color:#fff}.lbl{font-size:12px;color:var(--sub);margin-right:6px}
main{padding:16px 20px 60px}.note{color:var(--sub);font-size:12px;margin:0 0 12px}
.grid{display:grid;gap:12px;align-items:start;width:max-content}
.colhead{font-weight:600;font-size:13px;color:var(--sub);padding:0 4px}
.before{position:sticky;top:70px;align-self:start;border-color:#b9b9b3;background:#fafaf8}
.mlabel{grid-column:2/-1;font-weight:700;font-size:15px;margin-top:14px;padding:6px 10px;background:#e7e7e3;border-radius:6px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
.mlabel small{font-weight:400;color:var(--sub)}
.cell{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px}
.cell .t{display:flex;justify-content:space-between;gap:8px;font-size:12px;margin-bottom:6px}.cell .t b{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cell a{color:var(--acc);white-space:nowrap}
.f{overflow:hidden;border:1px solid var(--line);background:#fff;position:relative;border-radius:4px}
.f iframe{border:0;transform-origin:0 0;position:absolute;left:0;top:0}
.badges{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}.bd{font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid currentColor}
.bd.ok{color:var(--ok)}.bd.ng{color:var(--ng)}
details{margin-top:6px;font-size:12px}details pre{white-space:pre-wrap;margin:4px 0 0;font:inherit;color:var(--sub)}
.empty{color:var(--sub);font-size:12px;padding:20px;text-align:center}
</style></head><body>
<header><h1>${esc(siteName)}：今のページ → 改善版</h1>
<span><span class="lbl">ページ</span><span class="seg" id="pages"></span></span>
<span><span class="lbl">表示の幅</span><span class="seg" id="widths"><button data-w="sp">スマホ（375px）</button><button data-w="pc">パソコン（1280px）</button></span></span>
<span><span class="lbl">大きさ</span><span class="seg" id="zoom"><button data-z="s">小</button><button data-z="m">中</button><button data-z="l">大</button></span></span></header>
<main><p class="note">縦 = AI、横 = 案 A・B・C。左の「今のページ」はスクロールしても残ります。「別タブ」で実寸表示。案のロゴと素材（asset:ID）は一覧でだけ素材フォルダの画像に差し替え。今のページはスクリプトなしの写しなので、動く部分は実物と違います。</p><div id="view"></div></main>
<script>
const DATA = ${json};
// 幅は画面に 4 列が収まる倍率（fit）を基準に、小 0.75・中 1・大 1.35 倍。見える高さは実寸で sp 1300px / pc 1500px まで（全体は別タブ）
const SIZE = { sp: { w: 375, h: 1300 }, pc: { w: 1280, h: 1500 } };
const ZOOM = { s: .75, m: 1, l: 1.35 };
function scaleOf() { const z = SIZE[st.w]; const avail = Math.max(600, document.documentElement.clientWidth - 40 - 3 * 12 - 4 * 18); return Math.min(1, (avail / 4) / z.w * ZOOM[st.z]); }
const st = { page: DATA[0] && DATA[0].id, w: 'sp', z: 'm' };
try { Object.assign(st, JSON.parse(localStorage.getItem('dg-view') || '{}')); } catch (e) {}
if (!DATA.some(p => p.id === st.page)) st.page = DATA[0] && DATA[0].id;
if (!SIZE[st.w]) st.w = 'sp'; if (!ZOOM[st.z]) st.z = 'm';
const h = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [x, y] of Object.entries(a)) x === 'class' ? e.className = y : e.setAttribute(x, y); for (const c of k) if (c !== '' && c != null) e.append(c); return e; };
function frame(src, scripts) { const z = SIZE[st.w], sc = scaleOf(); const box = h('div', { class: 'f' }); box.style.width = Math.round(z.w * sc) + 'px'; box.style.height = Math.round(z.h * sc) + 'px'; const f = h('iframe', { sandbox: scripts ? 'allow-scripts' : '', loading: 'lazy', src, width: z.w, height: z.h, title: src }); f.style.transform = 'scale(' + sc + ')'; box.append(f); return box; }
function badges(c) { const b = h('div', { class: 'badges' }); if (!c) return b; const add = (ok, t) => b.append(h('span', { class: 'bd ' + (ok ? 'ok' : 'ng') }, t)); add(c.forbidden === 0, c.forbidden === 0 ? '外部読込なし' : '外部読込 ' + c.forbidden); add(c.keyOk, c.keyOk ? '要素そろう' : '要素欠け'); add(c.brand, c.brand ? 'ブランド色' : 'ブランド色なし'); if (c.contrast === true || c.contrast === false) add(c.contrast, c.contrast ? 'コントラスト OK' : 'コントラスト不足'); return b; }
function render() {
  try { localStorage.setItem('dg-view', JSON.stringify(st)); } catch (e) {}
  for (const b of document.querySelectorAll('#pages button')) b.setAttribute('aria-pressed', b.dataset.p === st.page);
  for (const b of document.querySelectorAll('#widths button')) b.setAttribute('aria-pressed', b.dataset.w === st.w);
  for (const b of document.querySelectorAll('#zoom button')) b.setAttribute('aria-pressed', b.dataset.z === st.z);
  const p = DATA.find(x => x.id === st.page), v = document.getElementById('view'); v.textContent = '';
  if (!p) return;
  const z = SIZE[st.w], colw = Math.round(z.w * scaleOf()) + 18;
  const g = h('div', { class: 'grid' }); g.style.gridTemplateColumns = 'repeat(4, ' + colw + 'px)';
  g.append(h('div', { class: 'colhead' }, '今のページ'), ...['A', 'B', 'C'].map(L => h('div', { class: 'colhead' }, '案 ' + L)));
  const before = h('div', { class: 'cell before' }, h('div', { class: 't' }, h('b', {}, '今のページ（参考）'), h('a', { href: p.before, target: '_blank', rel: 'noopener' }, '別タブ')), frame(p.before, false));
  before.style.gridColumn = '1'; before.style.gridRow = '2 / span ' + Math.max(1, p.models.length * 2); g.append(before);
  for (const m of p.models) {
    g.append(h('div', { class: 'mlabel' }, m.id, m.note ? h('small', {}, m.note) : ''));
    for (const x of m.variants) {
      if (!x) { g.append(h('div', { class: 'cell empty' }, 'なし')); continue; }
      const c = h('div', { class: 'cell' }, h('div', { class: 't' }, h('b', { title: x.name }, '案 ' + x.L + (x.name ? '：' + x.name : '')), h('a', { href: x.file, target: '_blank', rel: 'noopener' }, '別タブ')), frame(x.file, m.id.startsWith('stitch-')), badges(x.check));
      if (x.changes) c.append(h('details', {}, h('summary', {}, '変えたこと'), h('pre', {}, x.changes)));
      if (x.used) c.append(h('div', { class: 'note' }, x.used));
      g.append(c);
    }
  }
  v.append(g);
}
const pg = document.getElementById('pages'); for (const p of DATA) pg.append(h('button', { 'data-p': p.id }, p.label));
pg.onclick = e => { const b = e.target.closest('button'); if (b) { st.page = b.dataset.p; render(); } };
document.getElementById('widths').onclick = e => { const b = e.target.closest('button'); if (b) { st.w = b.dataset.w; render(); } };
document.getElementById('zoom').onclick = e => { const b = e.target.closest('button'); if (b) { st.z = b.dataset.z; render(); } };
let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 200); });
render();
</script></body></html>`;
}

export function writePageGallery(runDir, { caseId, siteName, pages, currentDir, manifest = null, notes = {} }) {
  const uris = assetDataUris(manifest);
  const ids = Object.keys(uris);
  const htmlDir = join(runDir, 'html');
  const files = existsSync(htmlDir) ? readdirSync(htmlDir).map((f) => f.match(/^(.+?)__(r\d\d-[\w-]+?)__([a-z][a-z0-9-]*)__([ABC])\.html$/)).filter(Boolean).map((m) => ({ file: m[0], model: m[1], caseId: m[2], page: m[3], letter: m[4] })) : [];
  const g = join(runDir, 'gallery');
  mkdirSync(g, { recursive: true });
  const logos = {};
  for (const p of pages) {
    const before = readFileSync(join(currentDir, p.id, 'before.html'), 'utf8');
    writeFileSync(join(g, `before__${p.id}.html`), before);
    logos[p.id] = logoDataUri(readFileSync(join(currentDir, p.id, 'page.html'), 'utf8'), before);
  }
  const used = {};
  for (const f of files) {
    const html = readFileSync(join(htmlDir, f.file), 'utf8');
    const r = assetRefs(html, ids);
    used[f.file] = `素材 ${r.used.length} 点${r.unknown.length ? `・不明ID ${r.unknown.length}` : ''}`;
    writeFileSync(join(g, f.file), replaceAssets(withLogo(html, logos[f.page]), ids, (id) => uris[id]));
  }
  const raw = (model, page) => { const p = join(runDir, 'raw', `${model}__${caseId}__${page}.json`); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')).variants : null; };
  // 一覧: ページごとに「AI × 案 A/B/C」の表。今のページは左の列に固定。幅（スマホ/PC）は切り替え（iframe は表示中の幅だけ作る）
  const rowsPath = join(runDir, 'rows.json');
  const rows = existsSync(rowsPath) ? JSON.parse(readFileSync(rowsPath, 'utf8')) : [];
  const checkOf = (m, page, L) => { for (const r of rows) if (r.model === m && r.page === page) for (const c of r.checks ?? []) if (c.variant === L) return c; return null; };
  const data = pages.map((p) => ({ id: p.id, label: p.label, before: `before__${p.id}.html`, models: [...new Set(files.filter((f) => f.page === p.id).map((f) => f.model))].sort().map((m) => ({ id: m, note: notes[m] ?? '', variants: ['A', 'B', 'C'].map((L, i) => { const f = files.find((x) => x.page === p.id && x.model === m && x.letter === L); const v = raw(m, p.id)?.[i]; const c = checkOf(m, p.id, L); return f ? { L, file: f.file, name: v?.name ?? '', changes: v?.changes ?? '', used: used[f.file], check: c ? { forbidden: c.forbidden, keyOk: c.keyOk, brand: c.brandPresent, contrast: c.contrastOk } : null } : null; }) })) }));
  writeFileSync(join(g, 'index.html'), compareGalleryHtml(siteName, data));
  // 盲検: 1 件 = 1 ページ × 1 モデルの 3 案（モデルと案の順を伏せる）。Before は参考として同じ件に並べる
  let seed = 20261130;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const shuffle = (xs) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const items = shuffle(pages.flatMap((p) => [...new Set(files.filter((f) => f.page === p.id).map((f) => f.model))].map((m) => ({ p, m })))).map((it, i) => ({ ...it, id: `P${String(i + 1).padStart(3, '0')}` }));
  const b = join(runDir, 'blind');
  mkdirSync(join(b, 'html'), { recursive: true });
  const key = {};
  const cards = items.map((it) => {
    copyFileSync(join(g, `before__${it.p.id}.html`), join(b, 'html', `${it.id}_before.html`));
    const order = shuffle(['A', 'B', 'C']);
    key[it.id] = { model: it.m, page: it.p.id, shownToOriginal: {} };
    const tiles = order.map((L, k) => { const f = files.find((x) => x.page === it.p.id && x.model === it.m && x.letter === L); if (!f) return ''; const shown = 'XYZ'[k]; key[it.id].shownToOriginal[shown] = L; const n = `${it.id}_${shown}.html`; copyFileSync(join(g, f.file), join(b, 'html', n)); return tile(`案 ${shown}`, `html/${n}`, it.m.startsWith('stitch-')); }).join('');
    return `<section><h2>${it.id}　${esc(it.p.label)}</h2>${tile('参考: 今のページ（採点しない）', `html/${it.id}_before.html`)}${tiles}</section>`;
  });
  writeFileSync(join(b, 'sheet.html'), `<!doctype html><html lang="ja"><meta charset="utf-8"><title>改善版 盲検 採点表</title><style>${GALLERY_CSS}</style><h1>改善版の盲検 採点表（${items.length} 件 × 3 案）</h1><p>出し手は伏せてあります。key.json は採点が終わるまで開かない。案 X/Y/Z ごとに 5 観点を 1〜5 で、自分の scores-scorerN.csv に書く（もう 1 人のファイルは見ない）。</p><p>観点: ${PAGE_ASPECTS.map(([, l]) => l).join('／')}。5 = そのまま出せる／3 = 半分ほど使える／1 = 使えない・誤り（入力に無い求人・数字・制度がある）</p>${cards.join('\n')}</html>`);
  const header = `id,variant,${PAGE_ASPECTS.map(([k]) => k).join(',')},comment`;
  for (const who of ['scorer1', 'scorer2']) writeFileSync(join(b, `scores-${who}.csv`), `﻿${header}\n${items.flatMap((it) => Object.keys(key[it.id].shownToOriginal).map((s) => `${it.id},${s},,,,,,`)).join('\n')}\n`);
  writeFileSync(join(b, 'key.json'), JSON.stringify(key, null, 2));
  return { gallery: join(g, 'index.html'), sheet: join(b, 'sheet.html') };
}

/** 集計: key と 2 名の CSV → モデルごとの平均・情報の正しさの最小・合否 */
export function scorePageBlind(key, csvs) {
  const by = {};
  const blank = [];
  for (const [who, text] of Object.entries(csvs)) {
    const lines = text.replace(/^﻿/, '').trim().split(/\r?\n/);
    const head = lines[0].split(',');
    for (const l of lines.slice(1)) {
      const cells = l.split(',');
      const get = (k) => (cells[head.indexOf(k)] ?? '').trim();
      const k = key[get('id')];
      if (!k) throw new Error(`key に無い id: ${get('id')}`);
      const nums = PAGE_ASPECTS.map(([a]) => Number(get(a)));
      if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 5)) { blank.push(`${get('id')}${get('variant')}.${who}`); continue; }
      (by[k.model] ??= []).push(nums);
    }
  }
  // 期待集合（key の全件 × 表示した案 × 採点者）と照合: 欠け・重複・知らない案は未記入として扱う
  for (const [who, text] of Object.entries(csvs)) {
    const seen = text.replace(/^\ufeff/, '').trim().split(/\r?\n/).slice(1).map((l) => l.split(',').slice(0, 2).join(''));
    for (const [id, k] of Object.entries(key)) for (const v of Object.keys(k.shownToOriginal)) { const n = seen.filter((x) => x === `${id}${v}`).length; if (n !== 1) blank.push(`${id}${v}.${who}(${n})`); }
    for (const x of seen) if (!Object.entries(key).some(([id, k]) => Object.keys(k.shownToOriginal).some((v) => `${id}${v}` === x))) blank.push(`${x}.${who}(unknown)`);
  }
  if (blank.length) return { ok: false, blank };
  const rows = Object.entries(by).map(([model, xs]) => {
    const mean = xs.flat().reduce((a, n) => a + n, 0) / (xs.length * PAGE_ASPECTS.length);
    const per = Object.fromEntries(PAGE_ASPECTS.map(([a], i) => [a, +(xs.reduce((s, x) => s + x[i], 0) / xs.length).toFixed(2)]));
    const factMin = Math.min(...xs.map((x) => x[3]));
    return { model, n: xs.length, mean: +mean.toFixed(2), ...per, factMin, pass: mean >= PAGE_PASS.mean && factMin >= PAGE_PASS.factMin ? '合格' : '不合格' };
  });
  return { ok: true, rows };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === 'score') {
  const dir = join(resolve(process.argv[3]), 'blind');
  const r = scorePageBlind(JSON.parse(readFileSync(join(dir, 'key.json'), 'utf8')), { scorer1: readFileSync(join(dir, 'scores-scorer1.csv'), 'utf8'), scorer2: readFileSync(join(dir, 'scores-scorer2.csv'), 'utf8') });
  if (!r.ok) { console.error(`未記入・範囲外 ${r.blank.length} 件: ${r.blank.slice(0, 20).join(' ')}`); process.exit(1); }
  console.table(r.rows);
  writeFileSync(join(dir, 'result.json'), JSON.stringify(r, null, 2));
  console.log(`基準 [TARGET・緩めない]: 平均 ≥ ${PAGE_PASS.mean} かつ 情報の正しさ 全案 ≥ ${PAGE_PASS.factMin}。合格の中から費用・時間で推す（確定はユーザー）`);
}
