/**
 * U2 サイト取得（PRESENT_LIVE_PLAN §3・§7・§8 U2。ports.ts SiteFetcher の本物）。
 * - SSRF の守りは functions/src/ai/site/*（fetchFollow・fetchOnce・guardedLookup・isPublicAddress・parseSiteUrl）をそのまま使う（読み取りだけ）
 * - 全体の締め切り PRESENT_TIMEOUTS.siteFetchMs（ページ + CSS）。各リクエストの締め切りも残り時間に縮める
 * - CSS: 最終 URL と同じホストの stylesheet だけ・最大 PRESENT_SIZE_LIMITS.cssFiles 本を並行で取る。リダイレクトは毎回検査し、別ホストへ向かうものは追わずに捨てる。
 *   `@import` は追わない（cleanCss が消す）。text/css 以外は捨てる。CSS の失敗はページ全体の失敗にしない
 * - ページ: 2xx かつ HTML（text/html / application/xhtml+xml。型が無ければ先頭が <!doctype html / <html のときだけ）。2 MB 超は url-too-large
 * - outline は extract.ts（redactText 済み）から作る。Before は sanitize.ts で安全化 + CSP meta。1.5 MB を超えたら null（outline カード）
 * - Before の画像（§15 決定 C）: 安全化の後、<img> と CSS の url() の外部画像を fetchFollow（同じ SSRF の守り）で並行に取り、data: に置き換える。
 *   最大 10 枚・1 枚 300 KB・合計 2 MB・全体の締め切り内・先頭のバイトで PNG/JPEG/WebP。取れなかった外部の画像の参照は消す。1.5 MB を超えるなら後ろの画像から外す
 * - 例外を外へ投げない。失敗は url-* の種別だけ。ページの中身・例外の文言はログにも戻り値にも出さない（この関数は何も記録しない）
 */
import { SITE_LIMITS } from '../ai/limits';
import { PRESENT_SIZE_LIMITS, PRESENT_TEXT_LIMITS, PRESENT_TIMEOUTS, presentSiteErrorCode, sniffImageMime, type PresentOutline } from '../ai/shared/presentContract';
import { siteErrorCode } from '../ai/site/checks';
import { extractHtml } from '../ai/site/extract';
import { fetchFollow, fetchOnce, type FetchDeps } from '../ai/site/fetch';
import { systemResolver } from '../ai/site/lookup';
import { parseRedirect, parseSiteUrl } from '../ai/site/url';
import type { SiteFetcher, SiteSnapshotResult } from './ports';
import { BEFORE_IMAGE_LIMITS, beforeImageUrls, cleanCss, inlineBeforeImages, sanitizeBeforeHtml, stylesheetHrefs } from './sanitize';

export interface SiteSnapshotDeps extends Omit<FetchDeps, 'now'> {
  now?: () => number;
  /** 全体の締め切り（既定 PRESENT_TIMEOUTS.siteFetchMs。テストで縮める） */
  deadlineMs?: number;
}

type UrlCode = Extract<SiteSnapshotResult, { ok: false }>['code'];

/** 残り時間がこれ未満なら CSS を取りに行かない（ミリ秒） */
const CSS_MIN_REMAINING_MS = 300;

const TIMEOUT = Symbol('timeout');

/** p が締め切りまでに終わらなければ TIMEOUT（p 自体は各リクエストの締め切りで止まる） */
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), Math.max(0, ms));
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/** Content-Type の charset → <meta charset> → utf-8 の順で文字コードを決めて文字列にする（知らない名前は utf-8） */
export function decodeHtml(body: Buffer, contentType: string): string {
  const fromHeader = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
  const head = body.subarray(0, 4096).toString('latin1');
  const fromMeta = /<meta\b[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
  const label = (fromHeader ?? fromMeta ?? 'utf-8').toLowerCase();
  try {
    return new TextDecoder(label, { fatal: false }).decode(body);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(body);
  }
}

function isHtml(contentType: string, body: Buffer): boolean {
  const type = contentType.split(';')[0].trim();
  if (type === 'text/html' || type === 'application/xhtml+xml') return true;
  if (type !== '') return false;
  return /^\s*(<!doctype\s+html|<html\b)/i.test(body.subarray(0, 1024).toString('latin1').replace(/^﻿|^ï»¿/, ''));
}

/**
 * 同じホストの CSS を 1 本取る（取れなければ null。例外を投げない）。
 * 最初の URL も parseSiteUrl（スキーム・認証情報・ポート・IP リテラル・禁止名）を通す。リダイレクトは fetchOnce で 1 回ずつ追い、
 * 毎回 parseRedirect（URL の検査・https→http 禁止）と「host（ポートを含む）が同じか」を見る。別ホストなら追わない（SEC-LOW1）
 */
async function fetchSameHostCss(start: URL, host: string, deps: FetchDeps): Promise<{ css: string; bytes: number } | null> {
  try {
    let url = parseSiteUrl(start.href);
    for (let redirects = 0; ; redirects++) {
      if (url.host !== host) return null;
      const r = await fetchOnce(url, deps);
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.location;
        if (typeof loc !== 'string' || loc.length === 0 || redirects >= SITE_LIMITS.maxRedirects) return null;
        url = parseRedirect(loc, url);
        continue;
      }
      const type = String(r.headers['content-type'] ?? '').toLowerCase().split(';')[0].trim();
      if (r.status < 200 || r.status >= 300 || type !== 'text/css') return null;
      return { css: cleanCss(decodeHtml(r.body, String(r.headers['content-type'] ?? '')), url), bytes: r.bytes };
    }
  } catch {
    return null;
  }
}

interface InlineImage {
  dataUrl: string;
  bytes: number;
}

/**
 * Before に埋め込む画像を 1 枚取る（取れなければ null。例外を投げない）。
 * fetchFollow（URL・ポート・IP の検査、リダイレクトごとの再検査、https→http 禁止）をそのまま通る。maxBytes を超えたら fetchFollow が止める。
 * 型は Content-Type ではなく先頭のバイトで決める（PNG / JPEG / WebP だけ。SVG・GIF は使わない）
 */
async function fetchInlineImage(url: string, deps: FetchDeps): Promise<InlineImage | null> {
  try {
    const r = await fetchFollow(url, deps);
    if (r.status < 200 || r.status >= 300 || r.body.length === 0 || r.body.length > BEFORE_IMAGE_LIMITS.maxBytes) return null;
    const mime = sniffImageMime(r.body);
    if (mime === null) return null;
    return { dataUrl: `data:${mime};base64,${r.body.toString('base64')}`, bytes: r.body.length };
  } catch {
    return null;
  }
}

function outlineOf(html: string, base: URL): PresentOutline {
  const e = extractHtml(html, PRESENT_TEXT_LIMITS.outlineChars, base);
  return { title: e.title, headings: e.headings.map((h) => h.text), nav: e.navLinks, body: e.text };
}

/** URL を取得して Before（安全化 + CSP meta）と outline を作る（例外を投げない） */
export async function snapshotSite(rawUrl: string, deps: SiteSnapshotDeps): Promise<SiteSnapshotResult> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const deadline = t0 + (deps.deadlineMs ?? PRESENT_TIMEOUTS.siteFetchMs);
  const remaining = () => deadline - now();
  const fail = (code: UrlCode): SiteSnapshotResult => ({ ok: false, code, elapsedMs: Math.max(0, now() - t0) });
  // SITE_LIMITS は as const（リテラル型）なので、残り時間に縮めた値は型の主張で渡す
  const reqDeps = (): FetchDeps => ({
    resolve: deps.resolve,
    route: deps.route,
    limits: { ...(deps.limits ?? {}), totalMs: Math.max(1, Math.min(deps.limits?.totalMs ?? SITE_LIMITS.totalMs, remaining())) } as FetchDeps['limits'],
  });

  // ---- ページ ----
  let page;
  try {
    const r = await withDeadline(fetchFollow(rawUrl, reqDeps()), remaining());
    if (r === TIMEOUT) return fail('url-timeout');
    page = r;
  } catch (e) {
    const code = presentSiteErrorCode(siteErrorCode(e));
    return fail(code.startsWith('url-') ? (code as UrlCode) : 'url-unreachable');
  }
  if (page.status < 200 || page.status >= 300) return fail('url-unreachable');
  if (!isHtml(page.contentType, page.body)) return fail('url-not-html');
  const html = decodeHtml(page.body, page.contentType);
  const finalUrl = page.url;
  /** 表示用のホスト名（finalHost） */
  const hostname = finalUrl.hostname;
  /** 同じホストの判定はポートを含む host で（SEC-LOW1） */
  const host = finalUrl.host;

  // ---- 同じホストの CSS（並行・最大 5 本・残り時間まで） ----
  const targets = stylesheetHrefs(html, finalUrl)
    .filter((u) => u.host === host)
    .slice(0, PRESENT_SIZE_LIMITS.cssFiles);
  const stylesheets = new Map<string, { css: string; bytes: number }>();
  if (targets.length > 0 && remaining() >= CSS_MIN_REMAINING_MS) {
    const d = reqDeps();
    const jobs = targets.map(async (u) => {
      const got = await fetchSameHostCss(u, host, d);
      if (got !== null) stylesheets.set(u.href, got);
    });
    // 締め切りに間に合ったものだけ使う（残りは各リクエストの締め切りで止まる）
    await withDeadline(Promise.allSettled(jobs), remaining());
  }
  // 締め切り後に届いたものを混ぜない
  const used = [...stylesheets];
  const usedCss = new Map(used.map(([href, v]) => [href, v.css]));
  const cssBytes = used.reduce((n, [, v]) => n + v.bytes, 0);

  const outline = outlineOf(html, finalUrl);
  const safe = sanitizeBeforeHtml(html, { baseUrl: finalUrl, stylesheets: usedCss });

  // ---- 画像を data: に埋め込む（§15 決定 C。並行・最大 10 枚・1 枚 300 KB・残り時間まで。別ホストも可、毎回 fetchFollow の検査を通る） ----
  const imageUrls = beforeImageUrls(safe).slice(0, BEFORE_IMAGE_LIMITS.maxImages);
  const images = new Map<string, InlineImage>();
  if (imageUrls.length > 0 && remaining() >= CSS_MIN_REMAINING_MS) {
    const base = reqDeps();
    const d: FetchDeps = { ...base, limits: { ...base.limits, maxBytes: BEFORE_IMAGE_LIMITS.maxBytes } as FetchDeps['limits'] };
    const jobs = imageUrls.map(async (u) => {
      const got = await fetchInlineImage(u, d);
      if (got !== null) images.set(u, got);
    });
    await withDeadline(Promise.allSettled(jobs), remaining());
  }
  // 締め切り後に届いたものを混ぜない。文書の順に合計 2 MB まで
  const gotImages = new Map(images);
  const inline: [string, string][] = [];
  let imageBytes = 0;
  for (const u of imageUrls) {
    const g = gotImages.get(u);
    if (!g || imageBytes + g.bytes > BEFORE_IMAGE_LIMITS.totalBytes) continue;
    imageBytes += g.bytes;
    inline.push([u, g.dataUrl]);
  }
  // Before 全体の上限を超えるなら、後ろの画像から外す（画像を全部外しても超えるなら null = outline カード）
  const fits = (h: string) => Buffer.byteLength(h, 'utf8') <= PRESENT_SIZE_LIMITS.beforeTotalBytes;
  let kept = inline.length;
  let withImages = inlineBeforeImages(safe, new Map(inline));
  while (kept > 0 && !fits(withImages)) {
    kept--;
    withImages = inlineBeforeImages(safe, new Map(inline.slice(0, kept)));
  }
  const beforeHtml = fits(withImages) ? withImages : null;
  const receivedImageBytes = [...gotImages.values()].reduce((n, g) => n + g.bytes, 0);
  return {
    ok: true,
    snapshot: {
      finalHost: hostname,
      outline,
      beforeHtml,
      bytes: page.bytes + cssBytes + receivedImageBytes,
      cssFiles: usedCss.size,
      elapsedMs: Math.max(0, now() - t0),
    },
  };
}

/** 本番の SiteFetcher（名前解決は systemResolver。route は渡さない） */
export function createSiteFetcher(deps: Partial<SiteSnapshotDeps> = {}): SiteFetcher {
  const d: SiteSnapshotDeps = { resolve: systemResolver, ...deps };
  return { snapshot: (url: string) => snapshotSite(url, d) };
}
