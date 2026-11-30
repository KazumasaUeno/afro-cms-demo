#!/usr/bin/env node
// 対象ページの「今」を取る（PRM-DES-002 の入力と、一覧の Before）。prototypes/ だけ。AI は呼ばない。
//   node prototypes/ai-design-eval/snapshot.mjs --pages-file prototypes/ai-design-eval/out/<案件>/pages.mjs [--refresh]
// pages.mjs（out/ 配下＝Git に入らない）:
//   export const CASE_ID = 'r01-…';
//   export const PAGES = [{ id: 'search', label: '求人検索トップ', url: 'https://…/', site: true, sitemap: 'home' }, { id: 'list', label: '求人一覧', url: 'https://…/list', sitemap: 'n1' }];
//   site: true のページのヘッダー・ナビ・フッター・CSS を「サイト共通部分」とする（q-brand の基準）。sitemap はサイトマップの node id か 'home'
// 取得: 公開ページを curl で 1 回ずつ（汎用の User-Agent・Cookie なし・https のみ・同じサイトの CSS と画像だけ・大きさの上限あり）。
//   取ったものは out/<案件>/current/raw/（信用しないデータとして読むだけ。実行しない）。--refresh が無ければ取り直さない
// 出力: out/<案件>/current/<id>/page.html（取ったまま）・page.css（同じサイトの CSS を順に連結）・before.html（sandbox で開ける静的 HTML）・meta.json
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeForbidden, beforeHtmlOf, BEFORE_LIMITS } from './page-snapshot.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const fail = (m) => { console.error(m); process.exit(2); };
export const UA = 'Mozilla/5.0 (compatible; design-eval-snapshot/1.0)';
export const FETCH_LIMITS = { htmlBytes: 2_000_000, cssBytes: 1_000_000, cssFiles: 15, imageFiles: 80 };

/** pages ファイルを読む（out/ 配下だけ。形を検査） */
export async function loadPages(file) {
  const abs = resolve(file);
  const outDir = resolve(here, 'out') + (process.platform === 'win32' ? '\\' : '/');
  if (!abs.toLowerCase().startsWith(outDir.toLowerCase())) throw new Error('--pages-file は prototypes/ai-design-eval/out/ 配下（Git に入らない場所）だけ');
  const m = await import(new URL(`file:///${abs.replace(/\\/g, '/')}`).href);
  const pages = m.PAGES ?? [];
  if (typeof m.CASE_ID !== 'string' || !/^r\d{2}-[a-z0-9-]+$/.test(m.CASE_ID)) throw new Error('CASE_ID は r01-… の形');
  if (!Array.isArray(pages) || !pages.length || pages.length > 4) throw new Error('PAGES は 1〜4 件');
  for (const p of pages) {
    if (!/^[a-z][a-z0-9-]{0,20}$/.test(p.id ?? '')) throw new Error('page.id は英小文字');
    if (typeof p.label !== 'string' || !p.label) throw new Error(`${p.id}: label が無い`);
    let u; try { u = new URL(p.url); } catch { throw new Error(`${p.id}: url が読めない`); }
    if (u.protocol !== 'https:') throw new Error(`${p.id}: https だけ`);
    if (typeof p.sitemap !== 'string') throw new Error(`${p.id}: sitemap（node id か home）が無い`);
  }
  if (pages.filter((p) => p.site).length !== 1) throw new Error('site: true のページをちょうど 1 つ');
  if (new Set(pages.map((p) => new URL(p.url).origin)).size !== 1) throw new Error('全ページが同じサイト（origin）であること');
  return { caseId: m.CASE_ID, pages, dir: dirname(abs) };
}

const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
/** curl で 1 つ取る（同じ origin・https だけ。リダイレクト先も同じ origin でなければ捨てる） */
function fetchTo(url, file, maxBytes, origin) {
  mkdirSync(dirname(file), { recursive: true });
  const r = spawnSync('curl', ['-sS', '-L', '--max-redirs', '3', '--proto', '=https', '--proto-redir', '=https', '--max-time', '30', '--max-filesize', String(maxBytes), '-A', UA, '-o', file, '-w', '%{http_code} %{url_effective}', url], { encoding: 'utf8' });
  const [code, effective] = (r.stdout ?? '').trim().split(' ');
  const ok = r.status === 0 && code === '200' && effective && new URL(effective).origin === origin;
  if (!ok) rmSync(file, { force: true }); // 失敗した中身をキャッシュに残さない（次回それを成功扱いしない）
  return { ok, code, error: ok ? null : (r.stderr || `HTTP ${code}`).trim().slice(0, 120) };
}
const sameOrigin = (ref, base, origin) => { try { const u = new URL(ref, base); return u.origin === origin && u.protocol === 'https:' ? u : null; } catch { return null; } };
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
const extOf = (u) => (u.pathname.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();

export async function snapshotPages({ caseId, pages, dir }, { refresh = false, log = console.log } = {}) {
  const cur = join(dir, 'current');
  const raw = join(cur, 'raw');
  const origin = new URL(pages[0].url).origin;
  const got = (url, file, max) => { if (!refresh && existsSync(file) && statSync(file).size > 0) return { ok: true, cached: true }; return fetchTo(url, file, max, origin); };
  const results = [];
  for (const p of pages) {
    const htmlFile = join(raw, `${p.id}.html`);
    const r = got(p.url, htmlFile, FETCH_LIMITS.htmlBytes);
    if (!r.ok) throw new Error(`${p.id}: 取得できない（${r.error}）。URL を確認（例: 一覧の正しい URL）`);
    const html = readFileSync(htmlFile, 'utf8');
    // CSS（<link rel=stylesheet> の順。同じサイトだけ）
    const cssList = [];
    for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
      if (!/rel\s*=\s*["']?stylesheet/i.test(m[1])) continue;
      const href = m[1].match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
      const u = href && sameOrigin(href, p.url, origin);
      if (!u || cssList.length >= FETCH_LIMITS.cssFiles) continue;
      const f = join(raw, 'css', `${hash(u.href)}.css`);
      const c = got(u.href, f, FETCH_LIMITS.cssBytes);
      // url() は CSS の場所からの相対 → 絶対にしておく（画像の解決と、HTML の場所からの解決を同じにする）
      const text = c.ok ? readFileSync(f, 'utf8').replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (all, _q, ref) => { if (/^data:/i.test(ref.trim())) return all; try { return `url("${new URL(ref.trim(), u.href).href}")`; } catch { return 'none'; } }) : '';
      cssList.push({ href, url: u.href, ok: c.ok, text });
    }
    const css = cssList.map((c) => c.text).join('\n');
    // 画像（img / input[type=image] の src と CSS の url()。同じサイト・既知の拡張子・上限まで）
    const refs = new Set();
    for (const m of html.matchAll(/<(?:img|input)\b[^>]*\ssrc\s*=\s*["']\s*([^"']+?)\s*["']/gi)) refs.add(m[1]);
    for (const m of css.matchAll(/url\("([^"]+)"\)/g)) refs.add(m[1]);
    const images = new Map();
    let fetched = 0;
    for (const ref of refs) {
      const u = sameOrigin(ref, p.url, origin);
      if (!u) continue;
      if (fetched >= FETCH_LIMITS.imageFiles) break;
      const ext = extOf(u);
      const mime = MIME[ext] ?? (/\/image\//.test(u.pathname) ? 'image/jpeg' : null); // 求人の写真は拡張子なしの URL
      if (!mime || images.has(u.href)) continue;
      const f = join(raw, 'img', `${hash(u.href)}.${ext || 'bin'}`);
      fetched++;
      const g = got(u.href, f, BEFORE_LIMITS.imageBytes);
      if (!g.ok) continue;
      const buf = readFileSync(f);
      images.set(u.href, { bytes: buf.length, dataUri: `data:${mime};base64,${buf.toString('base64')}` });
    }
    const cssFor = (href) => { const u = sameOrigin(href, p.url, origin); return u ? cssList.find((c) => c.url === u.href)?.text ?? null : null; };
    const imageFor = (ref) => { const u = sameOrigin(ref, p.url, origin); return u ? images.get(u.href) ?? null : null; };
    const before = beforeHtmlOf(html, { cssFor, imageFor });
    const forbidden = beforeForbidden(before);
    const out = join(cur, p.id);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'page.html'), html);
    writeFileSync(join(out, 'page.css'), css);
    writeFileSync(join(out, 'before.html'), before);
    const meta = { caseId, id: p.id, label: p.label, sitemap: p.sitemap, site: !!p.site, fetchedAt: new Date().toISOString(), htmlBytes: Buffer.byteLength(html), cssFiles: cssList.filter((c) => c.ok).length, cssBytes: Buffer.byteLength(css), imagesEmbedded: images.size, imageRefs: refs.size, beforeBytes: Buffer.byteLength(before), beforeForbidden: forbidden.length, beforeForbiddenKinds: [...new Set(forbidden.map((h) => h.kind))] };
    writeFileSync(join(out, 'meta.json'), JSON.stringify(meta, null, 2));
    log(`${p.id}（${p.label}）: HTML ${meta.htmlBytes}B・CSS ${meta.cssFiles} 本 ${meta.cssBytes}B・画像 ${meta.imagesEmbedded}/${meta.imageRefs}・Before ${meta.beforeBytes}B・禁止 ${meta.beforeForbidden}${meta.beforeForbidden ? ` ${meta.beforeForbiddenKinds.join(',')}` : ''}`);
    results.push(meta);
  }
  writeFileSync(join(cur, 'index.json'), JSON.stringify({ caseId, pages: results.map((m) => ({ id: m.id, label: m.label, sitemap: m.sitemap, site: m.site })) }, null, 2));
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = opt('--pages-file');
  if (!file) fail('--pages-file prototypes/ai-design-eval/out/<案件>/pages.mjs を指定');
  let def;
  try { def = await loadPages(file); } catch (e) { fail(e.message); }
  try {
    const r = await snapshotPages(def, { refresh: args.includes('--refresh') });
    if (r.some((m) => m.beforeForbidden)) { console.error('Before に外部 URL・スクリプトが残っている（一覧に出さない）'); process.exit(1); }
    console.log(`保存: ${join(def.dir, 'current')}（Git に入らない）`);
  } catch (e) { fail(e.message); }
}
