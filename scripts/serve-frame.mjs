#!/usr/bin/env node
// 枠サイト（frame-site/）をエミュレータ・E2E 用に 127.0.0.1:5182 で配る小さなサーバ（依存なし。node:http だけ）。
// docs/design/IMPL_PLAN_SITE_AVATAR.md §8 P-2:
// - ヘッダは firebase.json の frame の entry と同じものを読んで付ける（二重管理しない）。ただし
//   * CSP の script-src の自分のオリジン（FRAME_ORIGIN_PROD）→ FRAME_ORIGIN_EMULATOR
//   * CSP の frame-ancestors → 開発用の CMS オリジン（5180 の vite dev・preview のポートの 127.0.0.1 / localhost）
// - shell.js の「const CMS_ORIGINS = [...];」の 1 行を開発用オリジンに差し替えて配る（本番の shell.js には開発用オリジンを入れない）。
//   その行が無い・2 つ以上あるときは 500（黙って本番の値で配らない）
// - 本番へは何も送らない。読み取り専用・GET/HEAD のみ・frame-site/ の外は読まない
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONSTANTS_FILE = join(root, 'src', 'shared', 'ai', 'siteAvatar.ts');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

const constant = (src, re, name) => {
  const m = re.exec(src);
  if (!m) throw new Error(`siteAvatar.ts から ${name} を読めません`);
  return m[1];
};

/** siteAvatar.ts の枠のサイト ID と、エミュレータの枠オリジン */
export function readFrameConstants(file = CONSTANTS_FILE) {
  const src = readFileSync(file, 'utf8');
  const frameSiteId = constant(src, /export const FRAME_SITE_ID = '([^']+)';/, 'FRAME_SITE_ID');
  return { frameSiteId, frameOriginProd: `https://${frameSiteId}.web.app`, frameOriginEmulator: constant(src, /export const FRAME_ORIGIN_EMULATOR = '([^']+)';/, 'FRAME_ORIGIN_EMULATOR') };
}

/** vite.config.ts の preview のポート（既定 4173）。無ければ throw */
export function readVitePorts(file = join(root, 'vite.config.ts')) {
  const src = readFileSync(file, 'utf8');
  return { dev: Number(constant(src, /server:\s*\{\s*port:\s*(\d+)/, 'server.port')), preview: Number(constant(src, /preview:\s*\{\s*port:\s*(\d+)/, 'preview.port')) };
}

/** 開発用の CMS オリジン（vite dev と vite preview の 127.0.0.1 / localhost） */
export function devCmsOrigins(ports = readVitePorts()) {
  return [...new Set([ports.dev, ports.preview].flatMap((p) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]))];
}

/** firebase.json の frame の entry から、配るヘッダを作る（CSP だけ開発用に差し替える） */
export function buildFrameHeaders(cfg, { frameOriginProd, frameOriginEmulator, frameSiteId }, cmsOrigins) {
  if (!Array.isArray(cfg.hosting)) throw new Error('firebase.json の hosting が配列ではありません');
  const entry = cfg.hosting.find((h) => h?.site === frameSiteId);
  if (!entry) throw new Error(`firebase.json に site=${frameSiteId} の entry がありません`);
  const rules = (entry.headers ?? []).filter((r) => r.source === '**');
  const out = [];
  for (const r of rules) for (const h of r.headers ?? []) out.push([h.key, String(h.value)]);
  let csp = 0;
  const headers = out.map(([k, v]) => {
    if (k.toLowerCase() !== 'content-security-policy') return [k, v];
    csp++;
    const dirs = v.split(';').map((s) => s.trim()).filter(Boolean).map((d) => {
      const [name, ...vals] = d.split(/\s+/);
      if (name === 'frame-ancestors') return `frame-ancestors ${cmsOrigins.join(' ')}`;
      if (name === 'script-src') return `script-src ${vals.map((t) => (t === frameOriginProd || t.startsWith(`${frameOriginProd}/`) ? frameOriginEmulator + t.slice(frameOriginProd.length) : t)).join(' ')}`;
      return d;
    });
    return [k, dirs.join('; ')];
  });
  if (csp !== 1) throw new Error(`frame の CSP が ${csp} 個です（ちょうど 1 つ）`);
  return headers;
}

/** shell.js の CMS_ORIGINS の行を開発用に差し替える。行がちょうど 1 つでなければ throw */
export function rewriteShell(src, cmsOrigins) {
  const re = /^const CMS_ORIGINS = .+;[ \t]*$/gm;
  const hits = src.match(re) ?? [];
  if (hits.length !== 1) throw new Error(`shell.js に「const CMS_ORIGINS = [...];」の行が ${hits.length} 個あります（ちょうど 1 つ）`);
  const line = `const CMS_ORIGINS = [${cmsOrigins.map((o) => `'${o}'`).join(', ')}];`;
  return src.replace(re, () => line);
}

/** サーバを作る（listen は呼び出し側）。テストは port 0 で listen する */
export function createFrameServer({ publicDir = join(root, 'frame-site'), firebaseJson = join(root, 'firebase.json'), constantsFile = CONSTANTS_FILE, cmsOrigins = devCmsOrigins() } = {}) {
  const consts = readFrameConstants(constantsFile);
  const headers = buildFrameHeaders(JSON.parse(readFileSync(firebaseJson, 'utf8')), consts, cmsOrigins);
  const base = resolve(publicDir);
  return createServer((req, res) => {
    const send = (status, body, extra = {}) => {
      res.writeHead(status, { ...Object.fromEntries(headers), 'Cache-Control': 'no-store', ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
      } catch {
        return send(400, 'Bad Request');
      }
      if (pathname.includes('\0')) return send(400, 'Bad Request');
      const file = resolve(join(base, pathname));
      if (file !== base && !file.startsWith(base + sep)) return send(404, 'Not Found');
      let st;
      try {
        st = statSync(file);
      } catch {
        return send(404, 'Not Found');
      }
      if (!st.isFile()) return send(404, 'Not Found');
      const type = TYPES[file.slice(file.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream';
      let body = readFileSync(file);
      if (file === join(base, 'shell.js')) body = Buffer.from(rewriteShell(body.toString('utf8'), cmsOrigins), 'utf8');
      return send(200, body, { 'Content-Type': type });
    } catch (e) {
      return send(500, `serve-frame: ${e.message}`, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
  });
}

function main() {
  const consts = readFrameConstants();
  const u = new URL(consts.frameOriginEmulator);
  if (u.hostname !== '127.0.0.1') throw new Error(`FRAME_ORIGIN_EMULATOR(${consts.frameOriginEmulator}) が 127.0.0.1 ではありません`);
  const origins = devCmsOrigins();
  const server = createFrameServer({ cmsOrigins: origins });
  server.listen(Number(u.port), '127.0.0.1', () => {
    console.log(`[serve-frame] ${consts.frameOriginEmulator} ← frame-site/（CMS オリジン: ${origins.join(' ')}）`);
  });
  server.on('error', (e) => {
    console.error(`[serve-frame] 起動できません: ${e.message}`);
    process.exit(1);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`[serve-frame] 中止: ${e.message}`);
    process.exit(1);
  }
}
