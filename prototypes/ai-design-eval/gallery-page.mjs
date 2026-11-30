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

export function writePageGallery(runDir, { caseId, siteName, pages, currentDir, manifest = null }) {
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
  const sections = pages.map((p) => {
    const models = [...new Set(files.filter((f) => f.page === p.id).map((f) => f.model))].sort();
    return `<h2>${esc(p.label)}</h2>${tile('Before（今のページ）', `before__${p.id}.html`)}${models.map((m) => `<h3>${esc(m)}</h3>${['A', 'B', 'C'].map((L, i) => { const f = files.find((x) => x.page === p.id && x.model === m && x.letter === L); const v = raw(m, p.id)?.[i]; return f ? `${tile(`案 ${L}${v ? `：${v.name}` : ''}（${used[f.file]}）`, f.file)}${v ? `<details><summary>変えたこと</summary><pre>${esc(v.changes)}</pre></details>` : ''}` : ''; }).join('')}`).join('')}`;
  }).join('\n');
  writeFileSync(join(g, 'index.html'), `<!doctype html><html lang="ja"><meta charset="utf-8"><title>今のページ → 改善版 一覧</title><style>${GALLERY_CSS}</style><h1>${esc(siteName)}：今のページ → 改善版（モデルごと）</h1><p>左 = 幅 375px、右 = 幅 1280px を縮小。Before は公開ページの写し（スクリプトなしで表示するので、動きのある部分は実物と違う）。案のロゴ（data-slot="logo"）と素材（asset:ID）は一覧でだけ素材フォルダの画像に差し替え。</p>${sections}</html>`);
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
