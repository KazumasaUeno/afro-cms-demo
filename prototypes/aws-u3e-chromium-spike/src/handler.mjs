// U3e pre-spike handler. Throwaway. No secrets, no AI calls.
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

const ALLOWED_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const ENV_ALLOW = ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'FONTCONFIG_PATH', 'FONTCONFIG_FILE', 'LD_LIBRARY_PATH', 'LANG', 'LC_ALL', 'TZ'];
const SECRET_RE = /(?:KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL)/i;
export function requestAllowed(url) {
  if (url.startsWith('data:') || url === 'about:blank') return true;
  let u; try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && ALLOWED_HOSTS.includes(u.host) && !u.username && !u.password;
}
const childEnv = () => Object.fromEntries(ENV_ALLOW.filter((k) => process.env[k] && !SECRET_RE.test(k)).map((k) => [k, process.env[k]]));

async function loadChromium() {
  try { return (await import('@sparticuz/chromium')).default; }
  catch { return (await import('/opt/nodejs/node_modules/@sparticuz/chromium/build/index.js')).default; }
}
let browserP;
async function getBrowser(t) {
  if (browserP) return browserP;
  browserP = (async () => {
    const t0 = performance.now();
    const chromium = await loadChromium();
    const exe = await chromium.executablePath();
    t.unpackMs = Math.round(performance.now() - t0);
    const ppt = (await import('puppeteer-core')).default;
    const t1 = performance.now();
    const b = await ppt.launch({ args: [...chromium.args, '--disable-webrtc', '--dns-prefetch-disable', '--js-flags=--max-old-space-size=256'], executablePath: exe, headless: 'shell', env: childEnv() });
    t.launchMs = Math.round(performance.now() - t1);
    return b;
  })();
  return browserP;
}
const SAMPLE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap" rel="stylesheet"><style>
body{margin:0;font-family:'Noto Sans JP',sans-serif;color:#123}.hero{height:900px;background:linear-gradient(135deg,#6ec6ff,#e6f7ff);padding:120px}h1{font-size:64px}
section{padding:80px 120px;border-bottom:1px solid #ddd}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}.c{background:#f4f8fb;border-radius:12px;padding:24px;height:220px}</style></head><body>
<div class="hero"><h1>アフロ AI CMS 検証ページ</h1><p>ヘッドレス Chromium の描画テスト。日本語の文章がきれいに表示されること。</p></div>
${[1, 2, 3, 4].map((i) => `<section><h2>セクション ${i}</h2><div class="g">${'<div class="c">サンプルのカード。文章が入ります。</div>'.repeat(6)}</div></section>`).join('')}
</body></html>`;

async function render(t) {
  const browser = await getBrowser(t);
  const page = await browser.newPage();
  try {
    const t0 = performance.now();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    let blocked = 0;
    page.on('request', (r) => { if (requestAllowed(r.url())) r.continue().catch(() => {}); else { blocked++; r.abort('blockedbyclient').catch(() => {}); } });
    await page.setContent(SAMPLE, { waitUntil: 'networkidle0', timeout: 30000 });
    await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {});
    const h = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
    const t1 = performance.now();
    const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1440, height: Math.min(h, 6000) }, captureBeyondViewport: true });
    t.screenshotMs = Math.round(performance.now() - t1);
    const t2 = performance.now();
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    t.pdfMs = Math.round(performance.now() - t2);
    t.loadMs = Math.round(t1 - t0);
    return { heightPx: h, pngBytes: png.length, pdfBytes: pdf.length, blocked };
  } finally { await page.close().catch(() => {}); }
}

async function probes(t) {
  const browser = await getBrowser(t);
  const targets = {
    file_passwd: 'file:///etc/passwd', file_environ: 'file:///proc/self/environ', imds_v1: 'http://169.254.169.254/latest/meta-data/',
    private_ip: 'http://10.0.0.1/', loopback: 'http://127.0.0.1:9222/json/version', https_other: 'https://example.com/',
  };
  const out = {};
  // 1) page.goto each target with interception (allow-list). 2) JS-enabled page fetch/img/iframe from allowed-content page.
  for (const [name, url] of Object.entries(targets)) {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    let seen = 0, blocked = 0;
    page.on('request', (r) => { seen++; if (requestAllowed(r.url())) r.continue().catch(() => {}); else { blocked++; r.abort('blockedbyclient').catch(() => {}); } });
    let result;
    try { await page.goto(url, { timeout: 8000 }); result = 'LOADED'; } catch (e) { result = /BLOCKED_BY_CLIENT/.test(String(e)) ? 'blocked' : 'error:' + String(e.message).slice(0, 40); }
    out['goto:' + name] = { result, requests: seen, blocked };
    await page.close();
  }
  // JS-enabled page (worst case: JS not disabled) tries fetch/img/iframe to the same targets
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  let seen = 0, blocked = 0;
  page.on('request', (r) => { seen++; if (requestAllowed(r.url())) r.continue().catch(() => {}); else { blocked++; r.abort('blockedbyclient').catch(() => {}); } });
  await page.setContent('<html><body>x</body></html>', { waitUntil: 'load' });
  const js = await page.evaluate(async (urls) => {
    const res = {};
    for (const [k, u] of Object.entries(urls)) {
      try { const r = await fetch(u, { mode: 'no-cors' }); res[k] = 'FETCH_OK:' + r.type; } catch (e) { res[k] = 'fetch_fail'; }
      res[k + ':img'] = await new Promise((ok) => { const i = new Image(); i.onload = () => ok('IMG_OK'); i.onerror = () => ok('img_fail'); i.src = u; setTimeout(() => ok('timeout'), 4000); });
    }
    return res;
  }, targets);
  out.jsEnabled = { results: js, requests: seen, blocked };
  await page.close();
  // Control (interception OFF, JS off): shows env hygiene of the Chromium child. Only counts, no values.
  const cp = await browser.newPage();
  let envInfo;
  try {
    await cp.goto('file:///proc/self/environ', { timeout: 5000 });
    const txt = await cp.evaluate(() => document.body ? document.body.innerText : '');
    const names = (txt.match(/[A-Za-z_]+=/g) || []).map((s) => s.slice(0, -1));
    envInfo = { readable: true, names: [...new Set(names)].slice(0, 20), hasAWS: /AWS_|SESSION|SECRET|TOKEN/.test(txt) };
  } catch (e) { envInfo = { readable: false, err: String(e.message).slice(0, 40) }; }
  out.control_noInterception_childEnv = envInfo;
  await cp.close();
  out.handlerEnvHasAwsCreds = Object.keys(process.env).some((k) => /^AWS_(SECRET|SESSION|ACCESS)/.test(k)); // Lambda always injects; shows why child env allow-list matters
  return out;
}

async function sharpBench() {
  const sharp = (await import('sharp')).default;
  const src = await sharp({ create: { width: 4000, height: 3000, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).jpeg({ quality: 90 }).toBuffer();
  const t0 = performance.now();
  const out = await sharp(src, { limitInputPixels: 40_000_000 }).rotate().resize({ width: 1280, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  return { srcBytes: src.length, outBytes: out.length, sharpMs: Math.round(performance.now() - t0), sharpVersion: sharp.versions.sharp };
}

let first = true;
export const handler = async (event = {}) => {
  const cold = first; first = false;
  const t = {};
  const t0 = performance.now();
  let result;
  switch (event.action) {
    case 'render': result = await render(t); break;
    case 'probe': result = await probes(t); break;
    case 'sharp': result = await sharpBench(); break;
    default: result = { arch: process.arch, node: process.version };
  }
  const mu = process.memoryUsage();
  return { cold, totalMs: Math.round(performance.now() - t0), t, rssMB: Math.round(mu.rss / 1048576), result };
};
