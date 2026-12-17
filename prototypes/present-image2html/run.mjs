#!/usr/bin/env node
// 試作: お客様の入力 → (1) Gemini 画像モデルでデザインカンプ → (2) Gemini Hydrogen で HTML 化 → 写真の切り出し → 比較ページ。
// 使い方は README.md。本番の functions / DB / 設定には触れない。
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gemini, partsOf, finishOf, costJpy, ledger, fileToInline, extractHtml, imageSize, esc } from './lib.mjs';
import * as P0 from './prompts.mjs';
import * as PP from './prompts-prod.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']] : acc), []),
);
// --prompt prod: 本番 I2H-2.0.0 の新設の枝の写し（prompts-prod.mjs）。--no-fact で FACT_RULE を外す（2026-12-17 検証）
const PROD = args.prompt === 'prod';
const NO_FACT = args['no-fact'] === 'true';
const FIX = args.fix === 'true';
const SLIDE = args.slide === 'true';
const ILLUST = args.illust === 'true';
const REGEN_CUTOUT_PROMPT = '添付は、Web デザインから切り出したイラスト（1 つの絵・図版）です。同じ絵柄・作風（線・色・塗り）・形のまま、イラスト本体だけを残し、**背景をすべて完全に均一な純緑（#00FF00）に置き換えてください**（模様・紙の質感・影・地面・重なった文字やボタンもすべて消して純緑にする）。イラストの中に純緑は使わない。実写にしない。新しい文字や記号は入れない。';
const REGEN_ILLUST_PROMPT = '添付は、Web デザインから切り出したイラスト・模様・図版です。同じ絵柄・作風（線・色・塗り・質感）・構図のまま、重なっている文字・ボタン・ロゴだけを消してください。消した部分は周りの模様・絵柄で自然に補完する。実写にしない。新しい文字や記号は一切入れない。';
const DESIGN_FROM = args['design-from']; // 例: prodrun-C → out/prodrun-C-{n}/design-{n}.jpg を使い、画像の段を省く
// --prompt-file-dir: 本番のビルダーで書いた指示文（prod-prompts.mjs の出力: prompt-image-{n}.txt・prompt-html-{n}.txt・slots.json・version.txt）をそのまま使う（2026-12-17 I2H-2.1.0 回帰）
const PROMPT_DIR = args['prompt-file-dir'] ? path.resolve(args['prompt-file-dir']) : null;
const { REGEN_PROMPT } = P0;
const VARIANTS = PROD || PROMPT_DIR ? PP.VARIANTS : P0.VARIANTS;
const PROMPT_VERSION = PROMPT_DIR
  ? `${readFileSync(path.join(PROMPT_DIR, 'version.txt'), 'utf8').trim()} (prod builder)`
  : PROD ? `${PP.PROMPT_VERSION}${NO_FACT ? ' no-fact' : ''}${FIX ? ' fix' : ''}${SLIDE ? ' slide' : ''}${ILLUST ? ' illust' : ''}` : P0.PROMPT_VERSION;
const fromDir = (kind) => (_input, v) => readFileSync(path.join(PROMPT_DIR, `prompt-${kind}-${v.no}.txt`), 'utf8');
const { buildImagePrompt, buildHtmlPrompt } = PROMPT_DIR ? { buildImagePrompt: fromDir('image'), buildHtmlPrompt: fromDir('html') } : PROD ? PP.makeBuilders({ noFact: NO_FACT, fix: FIX, slide: SLIDE, illust: ILLUST }) : P0;
const SLOTS = PROMPT_DIR ? JSON.parse(readFileSync(path.join(PROMPT_DIR, 'slots.json'), 'utf8')) : null; // 試作の photos の順 → data-i2h-photo の slot（s1〜）
const INPUT = path.resolve(args.input ?? path.join(HERE, 'sample', 'input.json'));
const IMAGE_MODEL = args['image-model'] ?? 'gemini-3-pro-image';
const HTML_MODEL = args['html-model'] ?? 'gemini-4-hydrogen';
const ASPECT = args.aspect ?? '9:16';
const IMAGE_SIZE = args['image-size'] ?? '2K';
const THINK = args.think; // 例: low（Hydrogen の thinkingLevel。省略時はモデル既定）
const ONLY = args.variants ? args.variants.split(',').map(Number) : [1, 2, 3];
const REGEN = args.regen !== 'off'; // 写真の作り直し（文字なし）
const REGEN_MAX = Number(args['regen-max'] ?? 6);
const REGEN_MODEL = 'gemini-3.1-flash-image';
const OUT_ROOT = path.join(HERE, 'out');
const OUT = path.join(OUT_ROOT, args.label ?? new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
const WORST = { image: 45, html: 60, regen: 20 }; // 1 回の最悪の円（送る前の上限確認に使う）

// sharp は本番の functions/node_modules にあれば借りる（試作に依存を足さない）。無ければブラウザの object-view-box で切り出す
function loadSharp() {
  const candidates = [args['sharp-from'], process.env.SHARP_FROM, path.join(HERE, '..', '..', 'functions', 'package.json')].filter(Boolean);
  for (const c of candidates) {
    try {
      const pkg = c.endsWith('package.json') ? c : path.join(c, 'package.json');
      return createRequire(pkg)('sharp');
    } catch {}
  }
  return null;
}

async function main() {
  const input = JSON.parse(await readFile(INPUT, 'utf8'));
  const inputDir = path.dirname(INPUT);
  const photos = (input.photos ?? []).map((p, i) => ({ ...p, ...(SLOTS ? { slot: SLOTS[i] } : {}), abs: path.resolve(inputDir, p.file) }));
  for (const p of photos) if (!existsSync(p.abs)) throw new Error(`写真が見つかりません: ${p.file}`);
  await mkdir(OUT, { recursive: true });
  const photoFiles = [];
  for (const [i, p] of photos.entries()) {
    const name = `photo-${i + 1}${path.extname(p.abs).toLowerCase()}`;
    await copyFile(p.abs, path.join(OUT, name));
    photoFiles.push(name);
  }
  const photoInline = await Promise.all(photos.map((p) => fileToInline(p.abs)));
  const book = await ledger(OUT_ROOT);
  const sharp = loadSharp();
  console.log(`出力: ${OUT}\n画像: ${IMAGE_MODEL} ${ASPECT} ${IMAGE_SIZE} ／ HTML: ${HTML_MODEL}${THINK ? ` think=${THINK}` : ''} ／ 切り出し: ${sharp ? 'sharp' : 'object-view-box（Chrome/Edge のみ）'} ／ 累計 ¥${book.data.totalJpy}`);
  // 3 案分の最悪値を先に確認（途中で上限に当たって半端に終わらないように）
  book.assertRoom(ONLY.length * ((DESIGN_FROM ? 0 : WORST.image) + WORST.html + (REGEN ? REGEN_MAX * WORST.regen : 0)));

  const started = Date.now();
  const results = await Promise.all(VARIANTS.filter((v) => ONLY.includes(v.no)).map((v) => runVariant(v, { input, photos, photoFiles, photoInline, book, sharp })));
  const totalMs = Date.now() - started;
  const summary = { promptVersion: PROMPT_VERSION, imageModel: IMAGE_MODEL, htmlModel: HTML_MODEL, aspect: ASPECT, imageSize: IMAGE_SIZE, think: THINK ?? null, totalMs, results, ledgerTotalJpy: book.data.totalJpy };
  await writeFile(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  await writeFile(path.join(OUT, 'index.html'), viewer(summary, input));
  console.log(`\n全体 ${(totalMs / 1000).toFixed(0)} 秒 ／ 今回 ¥${results.reduce((s, r) => s + (r.jpy ?? 0), 0).toFixed(1)} ／ 累計 ¥${book.data.totalJpy}`);
  console.log(`比較ページ: ${path.join(OUT, 'index.html')}`);
}

async function runVariant(v, { input, photos, photoFiles, photoInline, book, sharp }) {
  const r = { no: v.no, name: v.name, ok: false, imageMs: null, htmlMs: null, jpy: 0, crops: 0, cropsFailed: 0, clientPhotosUsed: 0 };
  const t0 = Date.now();
  try {
    // ---- 1. デザインカンプ ----
    const imagePrompt = buildImagePrompt(input, v);
    await writeFile(path.join(OUT, `prompt-image-${v.no}.txt`), imagePrompt);
    let img;
    if (DESIGN_FROM) {
      // 既存のデザイン画像を使い、画像の段を省く（HTML の段だけ比べる）
      const buf = await readFile(path.join(OUT_ROOT, `${DESIGN_FROM}-${v.no}`, `design-${v.no}.jpg`));
      img = { ms: 0, usage: {}, json: { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: buf.toString('base64') } }] } }] } };
    } else {
      book.assertRoom(WORST.image);
      img = await gemini(IMAGE_MODEL, {
        contents: [{ role: 'user', parts: [{ text: imagePrompt }, ...photoInline] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: ASPECT, imageSize: IMAGE_SIZE } },
      }, { timeoutMs: 240_000 });
    }
    r.imageMs = img.ms;
    const jImg = DESIGN_FROM ? 0 : costJpy(IMAGE_MODEL, img.usage);
    r.jpy += jImg;
    if (!DESIGN_FROM) await book.add({ step: `image-${v.no}`, model: IMAGE_MODEL, ms: img.ms, jpy: jImg, usage: img.usage });
    const imgPart = partsOf(img.json).find((p) => p.inlineData?.data);
    if (!imgPart) throw new Error(`画像が返らなかった（finish=${finishOf(img.json)}）`);
    const designBuf = Buffer.from(imgPart.inlineData.data, 'base64');
    const ext = imgPart.inlineData.mimeType === 'image/jpeg' ? '.jpg' : '.png';
    r.design = `design-${v.no}${ext}`;
    r.designSize = imageSize(designBuf);
    await writeFile(path.join(OUT, r.design), designBuf);
    console.log(`  案${v.no} 画像 ${(img.ms / 1000).toFixed(0)} 秒 ${r.designSize ? `${r.designSize.w}x${r.designSize.h}` : ''} ¥${jImg}`);

    // ---- 2. HTML 化 ----
    const htmlPrompt = buildHtmlPrompt(input, v, { photoFiles });
    await writeFile(path.join(OUT, `prompt-html-${v.no}.txt`), htmlPrompt);
    book.assertRoom(WORST.html);
    const gen = { maxOutputTokens: 48_000, ...(THINK ? { thinkingConfig: { thinkingLevel: THINK } } : {}) };
    const html = await gemini(HTML_MODEL, {
      contents: [{ role: 'user', parts: [{ text: htmlPrompt }, { inlineData: { mimeType: imgPart.inlineData.mimeType, data: imgPart.inlineData.data } }, ...photoInline] }],
      generationConfig: gen,
    }, { timeoutMs: 300_000 });
    r.htmlMs = html.ms;
    const jHtml = costJpy(HTML_MODEL, html.usage);
    r.jpy += jHtml;
    r.finish = finishOf(html.json);
    r.outputTokens = (html.usage.candidatesTokenCount ?? 0) + (html.usage.thoughtsTokenCount ?? 0);
    await book.add({ step: `html-${v.no}`, model: HTML_MODEL, ms: html.ms, jpy: jHtml, usage: html.usage });
    const text = partsOf(html.json).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
    let page = extractHtml(text);
    if (!page) throw new Error(`HTML が取れなかった（finish=${r.finish}）`);

    // ---- 3. 写真: お客様の写真の数・AI の写真の切り出し ----
    if (PROD || PROMPT_DIR) page = page.replace(/<img\b([^>]*?)\bdata-i2h-photo\s*=\s*["']([^"']+)["']([^>]*)>/gi, (m, pre, slot, post) => { const i = photos.findIndex((p) => String(p.slot) === slot); return i < 0 ? m : `<img${pre.replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')}src="${photoFiles[i]}" data-i2h-photo="${slot}"${post.replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')}>`; });
    r.clientPhotosUsed = photoFiles.filter((f) => page.includes(f)).length;
    const tR = Date.now();
    page = await applyCrops(page, v, r, designBuf, sharp, book);
    r.regenMs = Date.now() - tR;
    r.html = `variant-${v.no}.html`;
    r.htmlBytes = Buffer.byteLength(page);
    await writeFile(path.join(OUT, r.html), page);
    r.ok = true;
    console.log(`  案${v.no} HTML ${(html.ms / 1000).toFixed(0)} 秒 ${(r.htmlBytes / 1024).toFixed(0)}KB finish=${r.finish} 切り出し ${r.crops}（失敗 ${r.cropsFailed}）作り直し ${r.regenOk ?? 0}/${r.regenTried ?? 0}（${((r.regenMs ?? 0) / 1000).toFixed(0)} 秒）お客様写真 ${r.clientPhotosUsed}/${photoFiles.length} ¥${jHtml}`);
  } catch (e) {
    r.error = String(e.message ?? e).slice(0, 300);
    console.log(`  案${v.no} 失敗: ${r.error}`);
  }
  r.totalMs = Date.now() - t0;
  return r;
}

/** <img data-crop="x1,y1,x2,y2"> をデザインカンプからの切り出しに置き換える（座標は 0〜1000） */
async function applyCrops(page, v, r, designBuf, sharp, book) {
  const size = imageSize(designBuf);
  const tags = [...page.matchAll(/<img\b[^>]*\bdata-crop\s*=\s*["']([^"']+)["'][^>]*>/gi)];
  let out = page;
  const jobs = [];
  for (const [i, m] of tags.entries()) {
    const nums = m[1].split(/[,\s]+/).map(Number);
    const ok = nums.length === 4 && nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && nums[2] > nums[0] && nums[3] > nums[1];
    let replacement;
    const clean = m[0].replace(/\s(?:src|srcset)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    if (!ok) {
      r.cropsFailed++;
      replacement = clean.replace(/^<img\b/i, `<img src="${r.design}" data-crop-invalid`);
    } else if (sharp && size) {
      const [x1, y1, x2, y2] = nums;
      const left = Math.round((x1 / 1000) * size.w);
      const top = Math.round((y1 / 1000) * size.h);
      const width = Math.max(1, Math.min(size.w - left, Math.round(((x2 - x1) / 1000) * size.w)));
      const height = Math.max(1, Math.min(size.h - top, Math.round(((y2 - y1) / 1000) * size.h)));
      const kind = (m[0].match(/data-crop-kind\s*=\s*["'](\w+)/i) || [])[1] || 'photo';
      const name = `crop-${v.no}-${i + 1}.${kind === 'illust' ? 'png' : 'jpg'}`;
      try {
        const cropBuf = await sharp(designBuf).extract({ left, top, width, height }).jpeg({ quality: 92 }).toBuffer();
        await writeFile(path.join(OUT, name), kind === 'illust' ? await sharp(cropBuf).png().toBuffer() : cropBuf);
        jobs.push({ name, cropBuf, width, height, kind, illust: kind !== 'photo' });
        replacement = clean.replace(/^<img\b/i, `<img src="${name}"`);
        r.crops++;
      } catch {
        r.cropsFailed++;
        replacement = clean;
      }
    } else {
      const [x1, y1, x2, y2] = nums.map((n) => n / 10);
      replacement = clean.replace(/^<img\b/i, `<img src="${r.design}" style="object-view-box: inset(${y1}% ${100 - x2}% ${100 - y2}% ${x1}%);"`);
      r.crops++;
    }
    out = out.replace(m[0], replacement);
  }
  if (REGEN && jobs.length) await regenPhotos(jobs, v, r, book);
  return out;
}

const ASPECTS = [['1:1', 1], ['2:3', 2 / 3], ['3:2', 3 / 2], ['3:4', 3 / 4], ['4:3', 4 / 3], ['4:5', 4 / 5], ['5:4', 5 / 4], ['9:16', 9 / 16], ['16:9', 16 / 9], ['21:9', 21 / 9]];
const nearestAspect = (w, h) => ASPECTS.reduce((b, a) => (Math.abs(Math.log(a[1] / (w / h))) < Math.abs(Math.log(b[1] / (w / h))) ? a : b))[0];

/** 切り出した写真を、文字なしの写真として作り直す（大きい順に REGEN_MAX 枚・並行。失敗は切り出しのまま） */
async function regenPhotos(jobs, v, r, book) {
  // 優先: 単体のイラスト（透明背景にする）→ 写真 → 模様。同じ種類の中は面積の大きい順
  // 12-17 レビュー反映（本番 image2html.ts pickRegenTargets と同じ）: 小さい切り出し（幅・高さとも 96px 未満）は作り直さない・写真/模様の最大 1 つは必ず・イラストは 3 まで・2K は面積最大の 1 つ
  const pri = (j) => (j.kind === 'illust' ? 0 : j.kind === 'photo' ? 1 : 2);
  const ar = (j) => j.width * j.height;
  const ok = jobs.filter((j) => j.width >= 96 || j.height >= 96);
  const ill = ok.filter((j) => j.kind === 'illust').sort((a, b) => ar(b) - ar(a));
  const rest = ok.filter((j) => j.kind !== 'illust').sort((a, b) => pri(a) - pri(b) || ar(b) - ar(a));
  const picked = [];
  const big = [...rest].sort((a, b) => ar(b) - ar(a))[0];
  if (big) picked.push(big);
  for (const j of ill.slice(0, 3)) if (picked.length < REGEN_MAX) picked.push(j);
  for (const j of rest) if (picked.length < REGEN_MAX && !picked.includes(j)) picked.push(j);
  const top = [...picked].sort((a, b) => ar(b) - ar(a))[0];
  const todo = picked.sort((a, b) => pri(a) - pri(b) || ar(b) - ar(a));
  r.regenTried = todo.length;
  r.regenOk = 0;
  await Promise.all(todo.map(async (j, idx) => {
    try {
      book.assertRoom(WORST.regen);
      const sizeKey = j === top ? '2K' : '1K'; // 面積最大の 1 枚だけ 2K
      const res = await gemini(REGEN_MODEL, {
        contents: [{ role: 'user', parts: [{ text: j.kind === 'illust' ? REGEN_CUTOUT_PROMPT : j.illust ? REGEN_ILLUST_PROMPT : REGEN_PROMPT }, { inlineData: { mimeType: 'image/jpeg', data: j.cropBuf.toString('base64') } }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: nearestAspect(j.width, j.height), imageSize: sizeKey } },
      }, { timeoutMs: 180_000 });
      const jy = costJpy(REGEN_MODEL, res.usage);
      r.jpy += jy;
      await book.add({ step: `regen-${j.name}`, model: REGEN_MODEL, ms: res.ms, jpy: jy, usage: res.usage });
      const part = partsOf(res.json).find((p) => p.inlineData?.data);
      if (!part) throw new Error(`no image finish=${finishOf(res.json)}`);
      await writeFile(path.join(OUT, j.name.replace(/\.(jpg|png)$/, '-orig.jpg')), j.cropBuf); // 切り出しは常に JPEG（.png 名の illust も -orig.jpg に。12-17 修正: 以前は .png 名で上書きしていた）
      if (j.kind === 'illust') await chromaKey(part.inlineData.data, path.join(OUT, j.name));
      else await sharp_write(part.inlineData.data, path.join(OUT, j.name));
      r.regenOk++;
    } catch (e) {
      console.log(`    案${v.no} 作り直し失敗 ${j.name}: ${String(e.message ?? e).slice(0, 120)}`);
    }
  }));
}
/** 純緑 #00FF00 の背景を透明にする（緑からの距離で段階的に透明度を付け、縁の緑かぶりを抑える） */
async function chromaKey(b64, file) {
  const sharp = loadSharp();
  const { data, info } = await sharp(Buffer.from(b64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // 12-17 レビュー反映（本番 image2html.ts chromaKeyRaw と同じ）: 縁につながった緑（d < 170）だけを 4 近傍でたどって透明にする。絵の中の緑は残す
  const { width: w, height: h } = info; const n = w * h;
  const dist = (p) => Math.sqrt(data[p * 4] ** 2 + (255 - data[p * 4 + 1]) ** 2 + data[p * 4 + 2] ** 2);
  const seen = new Uint8Array(n); const q = new Int32Array(n); let qh = 0, qt = 0;
  const push = (p) => { if (!seen[p] && dist(p) < 170) { seen[p] = 1; q[qt++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (qh < qt) { const p = q[qh++]; const x = p % w; if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (p >= w) push(p - w); if (p < n - w) push(p + w); }
  for (let p = 0; p < n; p++) {
    if (!seen[p]) continue;
    const d = dist(p); const a = d < 90 ? 0 : d > 170 ? 255 : Math.round(((d - 90) / 80) * 255); const i = p * 4;
    data[i + 3] = Math.min(data[i + 3], a);
    if (a < 255) { const mx = Math.max(data[i], data[i + 2]); if (data[i + 1] > mx) data[i + 1] = mx + Math.round((data[i + 1] - mx) * (a / 255) * 0.3); }
  }
  await sharp(data, { raw: info }).png().toFile(file);
}
async function sharp_write(b64, file) {
  const sharp = loadSharp();
  const buf = Buffer.from(b64, 'base64');
  if (sharp) await sharp(buf).jpeg({ quality: 92 }).toFile(file);
  else await writeFile(file, buf);
}

function viewer(s, input) {
  const cards = s.results
    .map((r) => `<section><h2>案${r.no}: ${esc(r.name)}</h2>
<p class="meta">${r.ok ? '' : `<b class="ng">失敗: ${esc(r.error)}</b><br>`}画像 ${r.imageMs ? (r.imageMs / 1000).toFixed(0) : '-'} 秒 ／ HTML ${r.htmlMs ? (r.htmlMs / 1000).toFixed(0) : '-'} 秒 ／ 計 ${(r.totalMs / 1000).toFixed(0)} 秒 ／ ¥${r.jpy.toFixed(1)}<br>
写真の切り出し ${r.crops}（失敗 ${r.cropsFailed}）／ 作り直し ${r.regenOk ?? 0}/${r.regenTried ?? 0}（${((r.regenMs ?? 0) / 1000).toFixed(0)} 秒）／ お客様写真 ${r.clientPhotosUsed}/${(input.photos ?? []).length} ／ finish=${esc(r.finish ?? '-')}</p>
<div class="pair"><figure><figcaption>① デザイン画像</figcaption>${r.design ? `<a href="${r.design}" target="_blank"><img src="${r.design}"></a>` : '<div class="none">なし</div>'}</figure>
<figure><figcaption>② HTML（動きあり） ${r.html ? `<a href="${r.html}" target="_blank">別タブで開く</a>` : ''}</figcaption>${r.html ? `<iframe src="${r.html}" loading="lazy"></iframe>` : '<div class="none">なし</div>'}</figure></div></section>`)
    .join('\n');
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>画像→HTML 試作 ${esc(s.promptVersion)}</title>
<style>body{font-family:"Noto Sans JP",system-ui,sans-serif;margin:24px;color:#222;background:#f6f6f4}h1{font-size:20px}h2{font-size:16px;margin:0 0 4px}
section{background:#fff;border:1px solid #ddd;border-radius:8px;padding:16px;margin-bottom:24px}.meta{font-size:13px;color:#555}.ng{color:#b00}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0}figcaption{font-size:13px;margin-bottom:6px}
.pair img{width:100%;border:1px solid #ddd}iframe{width:100%;height:1200px;border:1px solid #ddd;background:#fff}.none{padding:40px;color:#999;border:1px dashed #ccc}</style></head>
<body><h1>画像 → HTML 試作（${esc(s.promptVersion)}）</h1>
<p class="meta">画像: ${esc(s.imageModel)}（${esc(s.aspect)} / ${esc(s.imageSize)}）／ HTML: ${esc(s.htmlModel)}${s.think ? ` think=${esc(s.think)}` : ''} ／ 3 案並行の全体 ${(s.totalMs / 1000).toFixed(0)} 秒 ／ 試作の累計 ¥${s.ledgerTotalJpy}</p>
${cards}</body></html>`;
}

main().catch((e) => {
  console.error(String(e.message ?? e));
  process.exit(1);
});
