'use strict';
/**
 * 127.0.0.1 で出力ディレクトリを配り、Playwright（リポジトリの依存には入れない。PLAYWRIGHT_DIR に既存の playwright の場所を渡す）で撮る。
 * - 1280x800: 0.3 s / 1.5 s / スクロール後（2 回）、390 幅: 1.5 s、prefers-reduced-motion: reduce: 0.3 s
 * - 2.0 s の時点で「見えない中身」が無いかを数える（実効の不透明度 < 0.98・visibility hidden・clip-path / mask が残っている要素）
 * 使い方: PLAYWRIGHT_DIR=<…/node_modules/playwright> node shoot.cjs <outDir> [name …]
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_DIR);

const outDir = path.resolve(process.argv[2]);
const names = process.argv.slice(3).length ? process.argv.slice(3) : ['wow-v1', 'wow-v2', 'wow-v3', 'base-v1', 'base-v2', 'base-v3'];
const shots = path.join(outDir, 'shots');
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** frame の中で実行（sandbox="" の frame で評価できないときは同じ HTML を top-level で開いて確かめる） */
function hiddenCheck() {
  const out = [];
  const all = document.body.querySelectorAll('*');
  for (const el of all) {
    const cs = getComputedStyle(el);
    if (el.getClientRects().length === 0) continue; // display:none（Tailwind の hidden 等）
    const hasContent = el.tagName === 'IMG' || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '');
    if (!hasContent) continue;
    let op = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    const clip = cs.clipPath !== 'none' ? cs.clipPath : '';
    const mask = cs.maskImage && cs.maskImage !== 'none' ? 'mask' : '';
    if (op < 0.98 || cs.visibility === 'hidden' || clip || mask) {
      out.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), op: Number(op.toFixed(2)), vis: cs.visibility, clip, mask, text: (el.textContent || '').trim().slice(0, 20) });
    }
  }
  return { checked: all.length, problems: out };
}

(async () => {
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
  console.log('serving', base);
  const browser = await chromium.launch();
  const result = {};
  for (const name of names) {
    const r = (result[name] = {});
    // 1280x800
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto(`${base}/${name}.html`, { waitUntil: 'commit' });
    // 遷移の開始から 0.3 s（srcdoc の解析中。発表で実際に最初に見える絵）
    await sleep(300);
    await page.screenshot({ path: path.join(shots, `${name}-nav0.3s.png`) });
    await page.waitForSelector('iframe');
    const frameEl = await page.$('iframe');
    const frame = await frameEl.contentFrame();
    await frame.waitForLoadState('load');
    const tLoad = Date.now();
    // 「0.3 s」は iframe の load からの時間（大きな srcdoc の解析時間を除く）
    await sleep(Math.max(0, 300 - (Date.now() - tLoad)));
    await page.screenshot({ path: path.join(shots, `${name}-0.3s.png`) });
    await sleep(Math.max(0, 1500 - (Date.now() - tLoad)));
    await page.screenshot({ path: path.join(shots, `${name}-1.5s.png`) });
    await sleep(Math.max(0, 2000 - (Date.now() - tLoad)));
    try {
      r.hidden = await frame.evaluate(hiddenCheck);
      r.hiddenWhere = 'sandboxed frame';
    } catch (e) {
      r.hiddenErr = String(e.message).slice(0, 120);
    }
    r.loadMs = tLoad - t0;
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 900);
    await sleep(1200);
    await page.screenshot({ path: path.join(shots, `${name}-scroll1.png`) });
    await page.mouse.wheel(0, 1100);
    await sleep(1200);
    await page.screenshot({ path: path.join(shots, `${name}-scroll2.png`) });
    await ctx.close();
    // 見えない中身の検査（frame で評価できなかったとき: 同じ srcdoc を top-level で。CSP は bypass）
    if (!r.hidden) {
      const c2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, bypassCSP: true });
      const p2 = await c2.newPage();
      await p2.goto(`${base}/${name}.final.html`, { waitUntil: 'load' });
      await sleep(2000);
      r.hidden = await p2.evaluate(hiddenCheck);
      r.hiddenWhere = 'top-level (same srcdoc)';
      await c2.close();
    }
    // 390 幅
    const c3 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p3 = await c3.newPage();
    await p3.goto(`${base}/${name}.html`, { waitUntil: 'load' });
    await sleep(1500);
    await p3.screenshot({ path: path.join(shots, `${name}-390-1.5s.png`) });
    await c3.close();
    // 動きを減らす設定
    const c4 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const p4 = await c4.newPage();
    await p4.goto(`${base}/${name}.html`, { waitUntil: 'load' });
    await sleep(300);
    await p4.screenshot({ path: path.join(shots, `${name}-reduced-0.3s.png`) });
    await c4.close();
    console.log(name, JSON.stringify({ loadMs: r.loadMs, where: r.hiddenWhere, checked: r.hidden?.checked, problems: r.hidden?.problems.length, err: r.hiddenErr }));
    for (const p of (r.hidden?.problems ?? []).slice(0, 8)) console.log('  ', JSON.stringify(p));
  }
  // 3 案を並べたもの
  const c5 = await browser.newContext({ viewport: { width: 1920, height: 1000 } });
  const p5 = await c5.newPage();
  await p5.goto(`${base}/index.html`, { waitUntil: 'load' });
  await sleep(2500);
  await p5.screenshot({ path: path.join(shots, 'index.png'), fullPage: true });
  await c5.close();
  fs.writeFileSync(path.join(shots, 'shoot-report.json'), JSON.stringify(result, null, 1));
  await browser.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
