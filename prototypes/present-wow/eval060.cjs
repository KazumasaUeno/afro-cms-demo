'use strict';
/**
 * 0.60.0 評価ハーネス（PLAN_0.60.0_WOW §11.3）。本番のコード（functions/lib の buildAfterHtml＋opts.pack、src の afterSrcDoc・frameSrcDoc）を呼ぶだけ。
 * - 入力: Before の HTML・Stitch の r0-v{0,1,2}.html のディレクトリ（顧客のデータ。リポジトリの外に置く）
 * - 出力: <outDir>（リポジトリの外だけ。顧客のデータを含む）に HTML・build-report.json・shots/*.png・eval-report.json
 * - 撮影: 1280（iframe 全幅）・After の枠（約 580px。LiveFrame と同じく 1280 で描いて縮小）・FullView 相当（1200px の枠）× 1.5 s / scroll1、390 幅、reduced-motion
 * - 検査: 2.0 s で見えない中身 0／マスコットの幅・写真との重なり・390 で非表示／hero の h1 の 1〜2 文字の行／iframe の load までの時間（n=5）
 * Playwright はリポジトリの依存に入れない（PLAYWRIGHT_DIR に既存の playwright の場所を渡す）。外部へは送らない（127.0.0.1 だけ）。
 *
 * 使い方（リポジトリの直下で。src の .ts を読むため strip-types）:
 *   PLAYWRIGHT_DIR=<…/node_modules/playwright> node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs \
 *     prototypes/present-wow/eval060.cjs <worktree> <before.html> <Stitch の入力ディレクトリ> <outDir>
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');

const [wt, beforePath, stitchDir, outDirArg] = process.argv.slice(2);
if (!outDirArg) throw new Error('usage: eval060.cjs <wt> <before.html> <stitchDir> <outDir>');
const outDir = path.resolve(outDirArg);
if (outDir.startsWith(path.resolve(wt))) throw new Error('outDir must be outside the repository');
const lib = (m) => require(path.join(wt, 'functions/lib', m));
const { annotateBeforeImages } = lib('present/imageInventory.js');
const { parseTailwindConfig, buildAfterHtml, afterCss, unsafeAfterHtml } = lib('present/afterHtml.js');
const { afterPackCss } = lib('present/afterPacks.js');
const { sanitizeStitchHtml } = lib('present/stitchHtml.js');
const { presentMotionLevel, choosePresentPersona, presentAfterPackKey, presentMascotPick } = lib('ai/shared/presentContract.js');

/** 合成の S1 brief（あたたかい・保育の求人。T-U0-4 と同じ語） */
const S1_BRIEF = { impressions: ['信頼', 'あたたかい'], audience: '保育士を目指す人', goal: '求人への応募を増やす', summary: '保育園の求人ページ' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

// ---------- 枠の中で評価する関数（sandbox="" の frame） ----------
function hiddenCheck() {
  const out = [];
  const lowContrast = [];
  const all = document.body.querySelectorAll('*');
  for (const el of all) {
    const cs = getComputedStyle(el);
    if (el.getClientRects().length === 0) continue;
    const hasContent = el.tagName === 'IMG' || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '');
    if (!hasContent) continue;
    let op = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    const clip = cs.clipPath !== 'none' ? cs.clipPath : '';
    if (op < 0.05 || cs.visibility === 'hidden' || clip) out.push({ tag: el.tagName, cls: String(el.className).slice(0, 50), op: Number(op.toFixed(2)), vis: cs.visibility, clip });
    // 0.60.0 review（Codex P2）: 文字の色と、いちばん近い不透明な地の色がほぼ同じ（白地に白い文字）。背景画像のある地は見ない
    if (el.tagName !== 'IMG') {
      const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
      const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      let bg = null;
      for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
        const ecs = getComputedStyle(e);
        if (ecs.backgroundImage !== 'none') break;
        const c = rgb(ecs.backgroundColor);
        if (c.length >= 3 && (c[3] === undefined || c[3] > 0.9)) { bg = c; break; }
      }
      if (bg) {
        const [a, b] = [lum(rgb(cs.color)), lum(bg)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        if (ratio < 1.5) lowContrast.push({ tag: el.tagName, cls: String(el.className).slice(0, 50), color: cs.color, ratio: Number(ratio.toFixed(2)) });
      }
    }
  }
  return { checked: all.length, problems: out, lowContrast };
}
function mascotCheck() {
  const box = (e) => {
    const r = e.getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
  };
  const ms = [...document.querySelectorAll('img.pw-mascot:not(.pw-deco)')];
  // hero 全面の背景の写真（inset-0）は除く（台は文字の列の上＝背景の上。顔・中央の写真に重ならないかを見る）
  const photos = [...document.querySelectorAll('img[data-pimg]:not(.pw-mascot),[data-pbg]')].filter((e) => e.getClientRects().length > 0 && !e.closest('header') && !/(?:^|\s)inset-0(?:\s|$)/.test(String(e.className))).map(box);
  let overlap = 0;
  const mascots = ms.map((m) => {
    const row = m.closest('.pw-mrow');
    const shown = m.getClientRects().length > 0 && (!row || getComputedStyle(row).display !== 'none');
    const plate = box(m.closest('.pw-plate') || m);
    if (shown) {
      for (const p of photos) {
        const ox = Math.max(0, Math.min(plate.x + plate.w, p.x + p.w) - Math.max(plate.x, p.x));
        const oy = Math.max(0, Math.min(plate.y + plate.h, p.y + p.h) - Math.max(plate.y, p.y));
        overlap += ox * oy;
      }
    }
    return { shown, hero: m.classList.contains('pw-m-hero'), top: Math.round(m.getBoundingClientRect().top + scrollY), w: Math.round(m.getBoundingClientRect().width), h: Math.round(m.getBoundingClientRect().height), loaded: m.naturalWidth > 0 };
  });
  return { mascots, overlap: Math.round(overlap) };
}
function orphanLines() {
  const h1 = document.querySelector('.pw-hero h1') || document.querySelector('h1');
  if (!h1) return null;
  const tops = new Map();
  const tw = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    for (let i = 0; i < n.length; i++) {
      if (/\s/.test(n.data[i])) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      const rc = r.getClientRects()[0];
      if (!rc) continue;
      const k = Math.round(rc.top / 8);
      tops.set(k, (tops.get(k) || 0) + 1);
    }
  }
  const counts = [...tops.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  return { lines: counts.length, short: counts.filter((c) => c <= 2).length, counts };
}

(async () => {
  fs.mkdirSync(path.join(outDir, 'shots'), { recursive: true });
  // ---------- 1. サーバー側（本番の buildAfterHtml＋pack） ----------
  const before = fs.readFileSync(beforePath, 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '');
  const a = annotateBeforeImages(before);
  fs.writeFileSync(path.join(outDir, 'before.annotated.html'), a.html);
  const choice = choosePresentPersona(S1_BRIEF);
  const pick = presentMascotPick(a.images);
  const jobs = [[0, choice.persona], [1, choice.persona], [2, 'storybook'], [2, 'natural'], [2, 'dynamic']];
  const report = { persona: choice, mascotPick: pick, images: a.images.filter((i) => i.role !== 'skip').map((i) => `${i.id}:${i.role}:${i.w}x${i.h}`), builds: [] };
  const afters = {};
  for (let i = 0; i < 3; i++) {
    const raw = fs.readFileSync(path.join(stitchDir, `r0-v${i}.html`), 'utf8');
    const base = await buildAfterHtml(sanitizeStitchHtml(raw), parseTailwindConfig(raw), a.images, { motion: presentMotionLevel(i) });
    afters[`base-v${i + 1}`] = base.html;
  }
  for (const [index, persona] of jobs) {
    const raw = fs.readFileSync(path.join(stitchDir, `r0-v${index}.html`), 'utf8');
    const cfg = parseTailwindConfig(raw);
    const key = presentAfterPackKey(index, persona);
    const r = await buildAfterHtml(sanitizeStitchHtml(raw), cfg, a.images, { pack: { index, persona } });
    const css = afterPackCss(key, cfg);
    const ids = {};
    for (const m of (r.html ?? '').matchAll(/data-p(?:img|bg)="(\d*)"/g)) ids[m[1]] = (ids[m[1]] ?? 0) + 1;
    const mascotInPhoto = pick.mascotId === null ? 0 : [...(r.html ?? '').matchAll(new RegExp(`<img\\b[^>]*data-pimg="${pick.mascotId}"[^>]*>`, 'g'))].filter((m) => !/pw-mascot/.test(m[0])).length;
    const name = `wow-${key}`;
    afters[name] = r.html;
    report.builds.push({ name, status: r.status, bytes: r.bytes, afterCssIdentical: afterCss(css) === css, unsafe: r.html ? unsafeAfterHtml(r.html) : null, pack: r.pack, slots: r.slots, pimgUses: ids, mascotInPhoto });
  }
  // ---------- 2. 画面側（本番の afterSrcDoc・frameSrcDoc） ----------
  const { afterSrcDoc } = await import(pathToFileURL(path.join(wt, 'src/features/present/live/afterImages.ts')).href);
  const { frameSrcDoc, frameAttrs } = await import(pathToFileURL(path.join(wt, 'src/features/present/live/presentLiveModel.ts')).href);
  const sandbox = frameAttrs('after', '<p></p>', 't').sandbox;
  const names = [];
  for (const [name, html] of Object.entries(afters)) {
    const v = html ? afterSrcDoc(html, a.html, a.images) : null;
    const b = report.builds.find((x) => x.name === name);
    if (b) b.swap = v ? `${v.swapped}/${v.slots}` : 'null';
    if (!v) continue;
    const srcdoc = escAttr(frameSrcDoc(v.html, 'after'));
    const frame = (w, h, scale) => `<iframe sandbox="${sandbox}" referrerpolicy="no-referrer" title="${name}" srcdoc="${srcdoc}" style="border:0;display:block;width:${w}px;height:${h}px;transform:scale(${scale});transform-origin:0 0"></iframe>`;
    const page = (body, extra = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${name}</title><style>html,body{margin:0;height:100%;background:#eef0f3}${extra}</style></head><body>${body}</body></html>`;
    // 1280 全幅
    fs.writeFileSync(path.join(outDir, `${name}.html`), page(`<iframe sandbox="${sandbox}" referrerpolicy="no-referrer" title="${name}" srcdoc="${srcdoc}" style="border:0;display:block;width:100%;height:100%"></iframe>`));
    // After の枠（580×520。LiveFrame: width = max(1280, 枠) で描いて縮小）
    const ps = 580 / 1280;
    fs.writeFileSync(path.join(outDir, `${name}.pane.html`), page(`<div style="position:absolute;left:40px;top:60px;width:580px;height:520px;overflow:hidden;border-radius:12px;background:#fff">${frame(1280, Math.round(520 / ps), ps)}</div>`));
    // FullView 相当（1280×800 の窓で 1200×680 の枠）
    const fs2 = 1200 / 1280;
    fs.writeFileSync(path.join(outDir, `${name}.full.html`), page(`<div style="position:absolute;left:40px;top:80px;width:1200px;height:680px;overflow:hidden;border-radius:12px;background:#fff">${frame(1280, Math.round(680 / fs2), fs2)}</div>`, 'body{background:#222}'));
    names.push(name);
  }
  fs.writeFileSync(path.join(outDir, 'build-report.json'), JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ persona: choice.persona, source: choice.source, mascotPick: pick, builds: report.builds.map((b) => ({ n: b.name, s: b.status, id: b.afterCssIdentical, u: b.unsafe, m: b.pack?.mascotSlots, inPhoto: b.mascotInPhoto, swap: b.swap, uses: b.pimgUses })) }));

  // ---------- 3. 撮影と検査 ----------
  const server = http.createServer((req, res) => {
    const f = path.join(outDir, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
    if (!f.startsWith(outDir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { chromium } = require(process.env.PLAYWRIGHT_DIR);
  const browser = await chromium.launch();
  const shots = path.join(outDir, 'shots');
  const results = {};
  /** 開いて frame の load を待つ。戻り値: frame と load までの ms */
  const open = async (ctx, file) => {
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto(`${base}/${file}`, { waitUntil: 'commit' });
    await page.waitForSelector('iframe');
    const frame = await (await page.$('iframe')).contentFrame();
    await frame.waitForLoadState('load');
    return { page, frame, loadMs: Date.now() - t0, tLoad: Date.now() };
  };
  const until = (tLoad, ms) => sleep(Math.max(0, ms - (Date.now() - tLoad)));
  for (const name of names) {
    const r = (results[name] = {});
    const isBase = name.startsWith('base');
    for (const [mode, file, vp] of [['1280', `${name}.html`, { width: 1280, height: 800 }], ['pane', `${name}.pane.html`, { width: 700, height: 640 }], ['full', `${name}.full.html`, { width: 1280, height: 800 }]]) {
      if (isBase && mode !== '1280') continue;
      const ctx = await browser.newContext({ viewport: vp });
      const o = await open(ctx, file);
      await until(o.tLoad, 1500);
      await o.page.screenshot({ path: path.join(shots, `${name}-${mode}-1.5s.png`) });
      await until(o.tLoad, 2000);
      if (mode === '1280') {
        r.loadMs = o.loadMs;
        r.hidden2s = await o.frame.evaluate(hiddenCheck);
        await sleep(300);
        r.mascot1280 = await o.frame.evaluate(mascotCheck);
        r.h1Lines1280 = await o.frame.evaluate(orphanLines);
      }
      if (!isBase) {
        await o.page.mouse.move(mode === 'pane' ? 300 : 640, mode === 'pane' ? 300 : 400);
        await o.page.mouse.wheel(0, 900);
        await sleep(1200);
        await o.page.screenshot({ path: path.join(shots, `${name}-${mode}-scroll1.png`) });
      }
      await ctx.close();
    }
    if (isBase) continue;
    // 390 幅（マスコットは非表示・h1 の行）
    const c3 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const o3 = await open(c3, `${name}.html`);
    await until(o3.tLoad, 2000);
    await o3.page.screenshot({ path: path.join(shots, `${name}-390-2s.png`) });
    r.hidden2s390 = await o3.frame.evaluate(hiddenCheck);
    r.mascot390 = await o3.frame.evaluate(mascotCheck);
    r.h1Lines390 = await o3.frame.evaluate(orphanLines);
    await c3.close();
    // 動きを減らす設定: 0.3 s で見えない中身 0
    const c4 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const o4 = await open(c4, `${name}.html`);
    await until(o4.tLoad, 300);
    r.hiddenReduced = await o4.frame.evaluate(hiddenCheck);
    await c4.close();
    console.log(name, JSON.stringify({ loadMs: r.loadMs, hidden2s: r.hidden2s.problems.length, lowContrast2s: r.hidden2s.lowContrast.length, hidden390: r.hidden2s390.problems.length, hiddenReduced: r.hiddenReduced.problems.length, m1280: r.mascot1280, m390: r.mascot390.mascots.map((m) => m.shown), h1: r.h1Lines1280, h1_390: r.h1Lines390 }));
    for (const p of r.hidden2s.problems.slice(0, 5)) console.log('   hidden', JSON.stringify(p));
    for (const p of r.hidden2s.lowContrast.slice(0, 5)) console.log('   lowContrast', JSON.stringify(p));
  }
  // iframe を開いてから load までの時間 [n=5]（最初の案の 1280）
  const loads = [];
  for (let i = 0; i < 5; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    loads.push((await open(ctx, `${names.find((n) => n.startsWith('wow'))}.html`)).loadMs);
    await ctx.close();
  }
  const sorted = [...loads].sort((x, y) => x - y);
  results.loadTimes = { ms: loads, median: sorted[2] };
  console.log('loadTimes', JSON.stringify(results.loadTimes));
  fs.writeFileSync(path.join(outDir, 'eval-report.json'), JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
