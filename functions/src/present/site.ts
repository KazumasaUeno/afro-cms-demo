/**
 * U2 サイト取得（PRESENT_LIVE_PLAN §3・§7・§8 U2。ports.ts SiteFetcher の本物）。
 * - SSRF の守りは functions/src/ai/site/*（fetchFollow: URL・ポート・認証情報・IP リテラルの検査、名前解決後の私設 IP の拒否、リダイレクトごとの再検査、https→http 禁止）をそのまま使う（読み取りだけ）
 * - 全体の締め切り PRESENT_TIMEOUTS.siteFetchMs（ページ + CSS + 画像）。各リクエストの締め切りも残り時間と 1 本の上限（CSS_PER_FILE_MS / IMAGE_PER_FILE_MS）に縮める
 * - ページ: 2xx かつ HTML（text/html / application/xhtml+xml。型が無ければ先頭が <!doctype html / <html のときだけ）。2 MB 超は url-too-large
 * - outline は extract.ts（redactText 済み）から作る
 * - Before は「外部を 1 つも読まない自己完結の HTML」にする（0.57.3。§15 決定 C: live の CSP は緩めない。srcdoc の iframe は img-src data: / style-src inline だけ）:
 *   1. CSS: <link rel=stylesheet>（別ホストも）と <style> の @import を並行で取り、取れた stylesheet の @import（1 段だけ）を続けて取る。
 *      合計 PRESENT_SIZE_LIMITS.cssFiles 本・安全化の後で cssTotalBytes まで（超える stylesheet は外す）。text/css 以外は捨てる。CSS の失敗はページ全体の失敗にしない
 *   2. sanitize.ts で安全化（selfContained: 取れなかった link は消す・ルートだけを見せる上書きを足す）+ CSP meta
 *   3. 画像: <img>（別ホストも）と CSS の背景を fetchFollow で取り、data: に置き換える。ロゴ・<header> の中・文書の順を優先（同時に IMAGE_CONCURRENCY 枚）。
 *      最大 BEFORE_IMAGE_LIMITS.maxImages 枚・<img> 1 枚 maxBytes・CSS の背景 1 枚 cssMaxBytes・合計 totalBytes。型は先頭のバイトで PNG/JPEG/WebP、
 *      SVG は sharp で PNG にしてから（生の SVG は入れない）。受け取りは 1 枚 fetchMaxBytes（5 MB）まで、上限を超える写真は shrink.ts で縮めてから
 *      （幅 1200 → 800・JPEG / 透過は WebP。縮めても超えるなら消す）。フォントは入れない。取れなかった外部の参照は消す
 *   4. beforeTotalBytes を超えるなら優先の低い画像から外す（画像を全部外しても超えるなら null = outline カード）
 *   5. 0.59.0: 取得・安全化済みの CSS と HTML の <style>・style 属性から siteStyle.ts の extractSiteStyleWithStatus で色と書体の種類（と抽出の状態）を決める（新しい通信なし。失敗は null で snapshot は失敗にしない）
 * - 例外を外へ投げない。失敗は url-* の種別だけ。ページの中身・例外の文言はログにも戻り値にも出さない（この関数は何も記録しない）
 */
import { SITE_LIMITS } from '../ai/limits';
import { PRESENT_SIZE_LIMITS, PRESENT_TEXT_LIMITS, PRESENT_TIMEOUTS, presentSiteErrorCode, sniffImageMime, type PresentOutline } from '../ai/shared/presentContract';
import { siteErrorCode } from '../ai/site/checks';
import { extractHtml } from '../ai/site/extract';
import { fetchFollow, type FetchDeps } from '../ai/site/fetch';
import { systemResolver } from '../ai/site/lookup';
import type { SiteFetcher, SiteSnapshotOptions, SiteSnapshotResult } from './ports';
import {
  BEFORE_IMAGE_LIMITS, LOGO_RE, beforeImageCandidates, cleanCss, cssImportUrls, inlineBeforeImages, sanitizeBeforeHtml, styleImportUrls, stylesheetHrefs,
  type BeforeImageCandidate,
} from './sanitize';
import { BADGE_RE, MASCOT_RE, annotateBeforeImages, isFlatGraphic, logoTone } from './imageInventory';
import { beforeImageSrcs } from './imageReview';
import { shrinkImage } from './shrink';
import { looksLikeSvg, rasterizeSvg } from './svg';
import { extractSiteStyleWithStatus } from './siteStyle';

export interface SiteSnapshotDeps extends Omit<FetchDeps, 'now'> {
  now?: () => number;
  /** 全体の締め切り（既定 PRESENT_TIMEOUTS.siteFetchMs。テストで縮める） */
  deadlineMs?: number;
  /** SVG → PNG（既定 svg.ts の rasterizeSvg。テストで差し替える） */
  rasterizeSvg?: (svg: Uint8Array) => Promise<Uint8Array>;
  /** 上限を超えた PNG / JPEG / WebP を maxBytes 以下にする（既定 shrink.ts の shrinkImage。テストで差し替える。失敗は例外） */
  shrinkImage?: (img: Uint8Array, maxBytes: number) => Promise<Uint8Array>;
}

type UrlCode = Extract<SiteSnapshotResult, { ok: false }>['code'];

/** 残り時間がこれ未満なら CSS・画像を取りに行かない（ミリ秒） */
const MIN_REMAINING_MS = 300;
/** CSS 1 本・画像 1 枚の締め切りの上限（残り時間が短ければそちら） */
export const CSS_PER_FILE_MS = 5_000;
/** 2026-12-16: 5 秒 → 12 秒（画像の配信が遅いサイトで、スライダーの写真 600〜900KB が 1 枚 5.7〜7 秒かかり全部落ちていた。aigran-recruit.net） */
export const IMAGE_PER_FILE_MS = 12_000;
/** CSS の取得は、全体の締め切りのこの時間前までに終える（画像の時間を残す） */
export const IMAGE_RESERVE_MS = 3_000;
/** 画像を同時に取る数（1 枚最大 fetchMaxBytes を持つので、受け取ったままのバイトを同時に 6 × 5 MB までに抑える。優先の順に取る） */
export const IMAGE_CONCURRENCY = 6;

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

interface RawCss {
  text: string;
  /** リダイレクトの後の URL（CSS の中の相対 URL の基準） */
  url: URL;
  bytes: number;
}

/** CSS を 1 本取る（取れなければ null。例外を投げない）。fetchFollow の検査をそのまま通る（別ホストも可）。2xx の text/css だけ */
async function fetchCss(url: string, deps: FetchDeps): Promise<RawCss | null> {
  try {
    const r = await fetchFollow(url, deps);
    if (r.status < 200 || r.status >= 300 || r.contentType.split(';')[0].trim() !== 'text/css') return null;
    return { text: decodeHtml(r.body, r.contentType), url: r.url, bytes: r.bytes };
  } catch {
    return null;
  }
}

interface InlineImage {
  dataUrl: string;
  /** 埋め込むバイト数（縮めた後） */
  bytes: number;
  /** 受け取ったバイト数（縮める前） */
  received: number;
}

type ImageCodecs = {
  rasterize: (svg: Uint8Array) => Promise<Uint8Array>;
  shrink: (img: Uint8Array, maxBytes: number) => Promise<Uint8Array>;
};

/**
 * Before に埋め込む画像を 1 枚取る（取れなければ null。例外を投げない）。
 * fetchFollow（URL・ポート・IP の検査、リダイレクトごとの再検査、https→http 禁止）をそのまま通る。受け取りは BEFORE_IMAGE_LIMITS.fetchMaxBytes（5 MB）まで（超えたら fetchFollow が止める）。
 * 型は Content-Type ではなく先頭のバイトで決める（PNG / JPEG / WebP）。SVG は元が maxBytes 以下のときだけ PNG に描く。GIF 等は使わない。
 * maxBytes を超えたら shrink（sharp で幅 1200 → 800・JPEG / 透過は WebP）で縮める。縮めても超える・縮められないなら null
 */
async function fetchInlineImage(url: string, maxBytes: number, deps: FetchDeps, codecs: ImageCodecs): Promise<InlineImage | null> {
  try {
    const r = await fetchFollow(url, deps);
    if (r.status < 200 || r.status >= 300 || r.body.length === 0 || r.body.length > BEFORE_IMAGE_LIMITS.fetchMaxBytes) return null;
    let bytes: Uint8Array = r.body;
    let mime = sniffImageMime(bytes);
    if (mime === null && looksLikeSvg(bytes)) {
      if (bytes.length > maxBytes) return null;
      bytes = await codecs.rasterize(bytes);
      mime = sniffImageMime(bytes) === 'image/png' ? 'image/png' : null;
    }
    if (mime === null || bytes.length === 0) return null;
    if (bytes.length > maxBytes) {
      bytes = await codecs.shrink(bytes, maxBytes);
      mime = bytes instanceof Uint8Array ? sniffImageMime(bytes) : null;
    }
    if (mime === null || bytes.length === 0 || bytes.length > maxBytes) return null;
    return { dataUrl: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`, bytes: bytes.length, received: r.body.length };
  } catch {
    return null;
  }
}

function outlineOf(html: string, base: URL): PresentOutline {
  const e = extractHtml(html, PRESENT_TEXT_LIMITS.outlineChars, base);
  return { title: e.title, headings: e.headings.map((h) => h.text), nav: e.navLinks, body: e.text };
}

/**
 * URL を取得して Before（自己完結の安全化 + CSP meta）と outline を作る（例外を投げない）。
 * 0.63.0: opts.images=false なら画像を取りに行かない（HTML ＋ CSS だけ。新設の参考サイトは色と書体の種類しか使わない）。既定 true（今まで通り）
 */
export async function snapshotSite(rawUrl: string, deps: SiteSnapshotDeps, opts: SiteSnapshotOptions = {}): Promise<SiteSnapshotResult> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const totalMs = deps.deadlineMs ?? PRESENT_TIMEOUTS.siteFetchMs;
  const deadline = t0 + totalMs;
  const remaining = () => deadline - now();
  const fail = (code: UrlCode): SiteSnapshotResult => ({ ok: false, code, elapsedMs: Math.max(0, now() - t0) });
  // SITE_LIMITS は as const（リテラル型）なので、残り時間に縮めた値は型の主張で渡す
  const reqDeps = (capMs: number = Number.POSITIVE_INFINITY, maxBytes?: number): FetchDeps => ({
    resolve: deps.resolve,
    route: deps.route,
    limits: {
      ...(deps.limits ?? {}),
      totalMs: Math.max(1, Math.min(deps.limits?.totalMs ?? SITE_LIMITS.totalMs, capMs, remaining())),
      ...(maxBytes === undefined ? {} : { maxBytes }),
    } as FetchDeps['limits'],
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

  // ---- CSS（別ホストも・@import 1 段・合計 cssFiles 本・画像の時間を残して締め切る） ----
  // 画像の時間を残す（全体が短いとき＝テストは全体の 1/5）
  const reserveMs = Math.min(IMAGE_RESERVE_MS, Math.floor(totalMs / 5));
  const cssRemaining = () => remaining() - reserveMs;
  const raw = new Map<string, RawCss>();
  const fetchRound = async (urls: string[]) => {
    if (urls.length === 0 || cssRemaining() < MIN_REMAINING_MS) return;
    const d = reqDeps(Math.min(CSS_PER_FILE_MS, cssRemaining()), PRESENT_SIZE_LIMITS.cssTotalBytes);
    const jobs = urls.map(async (u) => {
      const got = await fetchCss(u, d);
      if (got !== null) raw.set(u, got);
    });
    // 締め切りに間に合ったものだけ使う（残りは各リクエストの締め切りで止まる）
    await withDeadline(Promise.allSettled(jobs), cssRemaining());
  };
  const sheetUrls = stylesheetHrefs(html, finalUrl).map((u) => u.href);
  const styleImports = styleImportUrls(html, finalUrl);
  const round1 = [...new Set([...sheetUrls, ...styleImports])].slice(0, PRESENT_SIZE_LIMITS.cssFiles);
  await fetchRound(round1);
  const afterRound1 = new Map(raw);
  const sheetImports: string[] = [];
  for (const u of sheetUrls) {
    const got = afterRound1.get(u);
    if (!got) continue;
    for (const i of cssImportUrls(got.text, got.url)) if (!round1.includes(i) && !sheetImports.includes(i)) sheetImports.push(i);
  }
  await fetchRound(sheetImports.slice(0, Math.max(0, PRESENT_SIZE_LIMITS.cssFiles - round1.length)));
  // 締め切り後に届いたものを混ぜない
  const gotCss = new Map(raw);

  // 安全化（@import の中身は 1 段だけ。中身の @import は消える）。文書の順に合計 cssTotalBytes まで
  const importBodies = new Map<string, { css: string }>();
  for (const u of [...styleImports, ...sheetImports]) {
    const got = gotCss.get(u);
    if (got) importBodies.set(u, { css: cleanCss(got.text, got.url) });
  }
  const importCss = new Map([...importBodies].map(([u, v]) => [u, v.css]));
  let cssChars = 0;
  let cssFiles = 0;
  const usedSheets = new Map<string, string>();
  for (const u of sheetUrls) {
    const got = gotCss.get(u);
    if (!got) continue;
    const css = cleanCss(got.text, got.url, importCss);
    const size = Buffer.byteLength(css, 'utf8');
    if (cssChars + size > PRESENT_SIZE_LIMITS.cssTotalBytes) continue;
    cssChars += size;
    cssFiles += 1 + cssImportUrls(got.text, got.url).filter((i) => importBodies.has(i)).length;
    usedSheets.set(u, css);
  }
  const usedStyleImports = new Map<string, string>();
  for (const u of styleImports) {
    const got = importBodies.get(u);
    if (!got) continue;
    const size = Buffer.byteLength(got.css, 'utf8');
    if (cssChars + size > PRESENT_SIZE_LIMITS.cssTotalBytes) continue;
    cssChars += size;
    cssFiles += 1;
    usedStyleImports.set(u, got.css);
  }
  /** 受け取った CSS のバイト数（使わなかったものも含む） */
  const cssBytes = [...gotCss.values()].reduce((n, v) => n + v.bytes, 0);

  // 0.59.0 C2: 今のサイトの色と書体の種類（読んだ CSS と HTML だけ。締め切りは抽出の中で見る。例外を投げない）
  const { style: siteStyle, status: siteStyleStatus } = extractSiteStyleWithStatus({ html, cssTexts: [...usedSheets.values(), ...usedStyleImports.values()] });
  const outline = outlineOf(html, finalUrl);
  const safe = sanitizeBeforeHtml(html, { baseUrl: finalUrl, stylesheets: usedSheets, imports: usedStyleImports, selfContained: true });

  // ---- 画像を data: に埋め込む（並行・優先の順に最大 maxImages 枚・残り時間まで。別ホストも可、毎回 fetchFollow の検査を通る） ----
  const candidates: BeforeImageCandidate[] = opts.images === false ? [] : beforeImageCandidates(safe).slice(0, BEFORE_IMAGE_LIMITS.maxImages);
  const codecs: ImageCodecs = { rasterize: deps.rasterizeSvg ?? rasterizeSvg, shrink: deps.shrinkImage ?? shrinkImage };
  const images = new Map<string, InlineImage>();
  if (candidates.length > 0 && remaining() >= MIN_REMAINING_MS) {
    // IMAGE_CONCURRENCY 本の取り手が優先の順に 1 枚ずつ取る（各リクエストの締め切りは取り始めの残り時間で決める）
    let next = 0;
    const worker = async () => {
      while (next < candidates.length && remaining() >= MIN_REMAINING_MS) {
        const c = candidates[next++];
        const max = c.ref === 'img' ? BEFORE_IMAGE_LIMITS.maxBytes : BEFORE_IMAGE_LIMITS.cssMaxBytes;
        const got = await fetchInlineImage(c.url, max, reqDeps(IMAGE_PER_FILE_MS, BEFORE_IMAGE_LIMITS.fetchMaxBytes), codecs);
        if (got !== null) images.set(c.url, got);
      }
    };
    await withDeadline(Promise.allSettled(Array.from({ length: Math.min(IMAGE_CONCURRENCY, candidates.length) }, worker)), remaining());
  }
  // 締め切り後に届いたものを混ぜない。優先の順に合計 totalBytes まで
  const gotImages = new Map(images);
  const inline: [string, string][] = [];
  let imageBytes = 0;
  for (const c of candidates) {
    const g = gotImages.get(c.url);
    if (!g || imageBytes + g.bytes > BEFORE_IMAGE_LIMITS.totalBytes) continue;
    imageBytes += g.bytes;
    inline.push([c.url, g.dataUrl]);
  }
  // Before 全体の上限を超えるなら、優先の低い画像から外す（画像を全部外しても超えるなら null = outline カード）
  const fits = (h: string) => Buffer.byteLength(h, 'utf8') <= PRESENT_SIZE_LIMITS.beforeTotalBytes;
  const bare = inlineBeforeImages(safe, new Map());
  const bareBytes = Buffer.byteLength(bare, 'utf8');
  // 概算（1 つの URL が何度も出ることがあるので最後は実物で確かめる）
  let kept = inline.length;
  while (kept > 0 && bareBytes + inline.slice(0, kept).reduce((n, [, d]) => n + d.length, 0) > PRESENT_SIZE_LIMITS.beforeTotalBytes) kept--;
  // 0.58.0: 各 <img src="data:image/…"> に data-pid を付けてから大きさを確かめる（付けた分も上限に数える）。ロゴの手がかりは取り込む前の URL
  const logoHints = new Set(inline.filter(([u]) => LOGO_RE.test(u)).map(([, d]) => d));
  // 方式C（strictImages）だけ: 認証マーク・バナー・図版を写真にしない。それ以外は main と同じ（badgeHints は空）
  const strict = opts.strictImages === true;
  const badgeHints = new Set(strict ? inline.filter(([u]) => BADGE_RE.test(u.split('?')[0])).map(([, d]) => d) : []);
  // 画面のキャプチャ・図（色の少ない不透明な画像）も写真として使わない（中身を見ずに大きい順に入れると背景にチャット画面が入るため）
  if (strict) for (const [, d] of inline) if (!badgeHints.has(d) && (await isFlatGraphic(d))) badgeHints.add(d);
  const mascotHints = new Set(inline.filter(([u]) => MASCOT_RE.test((u.split('?')[0].split('/').pop() ?? ''))).map(([, d]) => d));
  const build = (n: number) => annotateBeforeImages(inlineBeforeImages(safe, new Map(inline.slice(0, n))), logoHints, badgeHints, mascotHints, strict);
  let withImages = build(kept);
  while (kept > 0 && !fits(withImages.html)) {
    kept--;
    withImages = build(kept);
  }
  const beforeHtml = fits(withImages.html) ? withImages.html : null;
  // ロゴの明るさ（オープニングの幕の色）
  if (beforeHtml && strict) {
    const logoImg = withImages.images.find((i) => i.role === 'logo');
    const src = logoImg ? beforeImageSrcs(beforeHtml).get(logoImg.id) : undefined;
    if (logoImg && src) logoImg.tone = await logoTone(src);
  }
  const receivedImageBytes = [...gotImages.values()].reduce((n, g) => n + g.received, 0);
  return {
    ok: true,
    snapshot: {
      finalHost: finalUrl.hostname,
      outline,
      beforeHtml,
      beforeImages: beforeHtml ? withImages.images : null,
      bytes: page.bytes + cssBytes + receivedImageBytes,
      cssFiles,
      siteStyle,
      siteStyleStatus,
      elapsedMs: Math.max(0, now() - t0),
    },
  };
}

/** 本番の SiteFetcher（名前解決は systemResolver。route は渡さない） */
export function createSiteFetcher(deps: Partial<SiteSnapshotDeps> = {}): SiteFetcher {
  const d: SiteSnapshotDeps = { resolve: systemResolver, ...deps };
  return { snapshot: (url: string, opts?: SiteSnapshotOptions) => snapshotSite(url, d, opts) };
}
