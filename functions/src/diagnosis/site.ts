/**
 * 診断の対象サイトの取得（LIVE_STAGES_5_8_DATA.md §7.2・LIVE_DIAGNOSIS_AI.md §2.1）。トップ 1 枚＋同じオリジンのナビのページ（最大 4）・robots.txt・sitemap.xml・http→https。
 * 守りは既存の fetchFollow（SSRF・リダイレクト・2 MB・タイムアウト）をそのまま通る。失敗は種別の code だけ（URL・本文を入れない）
 */
import { computeRuleResults, type DiagRuleResult } from '../ai/diagnosisCatalog';
import type { DiagnosisSourcePage } from '../ai/diagnosisPayload';
import { DIAGNOSIS_AI_LIMITS } from '../ai/diagnosisSchema';
import { robotsDisallowsPath, robotsDisallowsRoot, siteErrorCode } from '../ai/site/checks';
import { extractHtml } from '../ai/site/extract';
import { fetchFollow, fetchOnce, SiteFetchError, type FetchDeps } from '../ai/site/fetch';
import { parseSiteUrl } from '../ai/site/url';

export type CollectedSite =
  | { ok: false; code: string }
  | { ok: true; pages: DiagnosisSourcePage[]; ruleResults: DiagRuleResult[]; targetUrls: string[]; topText: string };

const HTML = /^text\/html\b|^application\/xhtml\+xml\b/;
const toSource = (path: string, e: ReturnType<typeof extractHtml>): DiagnosisSourcePage => ({ path, title: e.title, description: e.description, headings: e.headings, nav: e.navLinks, text: e.text });

export async function collectSite(siteUrl: string, deps: FetchDeps): Promise<CollectedSite> {
  let top: URL;
  try {
    top = parseSiteUrl(siteUrl);
  } catch (e) {
    return { ok: false, code: siteErrorCode(e) };
  }
  const origin = `${top.protocol}//${top.host}`;
  try {
    let robots = '';
    try {
      const r = await fetchFollow(`${origin}/robots.txt`, deps);
      if (r.status === 200) robots = r.body.toString('utf8');
    } catch (e) {
      if (!(e instanceof SiteFetchError)) throw e;
    }
    if (robotsDisallowsRoot(robots)) return { ok: false, code: 'site-robots-disallow' };
    const page = await fetchFollow(top, deps);
    if (page.status < 200 || page.status >= 300) return { ok: false, code: `site-http-${page.status}` };
    if (!HTML.test(page.contentType)) return { ok: false, code: 'site-not-html' };
    const ex = extractHtml(page.body.toString('utf8'), undefined, page.url);
    let sitemap = false;
    try { sitemap = (await fetchFollow(`${origin}/sitemap.xml`, deps)).status === 200; } catch (e) { if (!(e instanceof SiteFetchError)) throw e; }
    // http → https の転送（取れなければ null＝未計測）
    let toHttps: boolean | null = null;
    if (page.url.protocol === 'https:') {
      try {
        const h = await fetchOnce(new URL(`http://${page.url.host}/`), deps);
        toHttps = h.status >= 300 && h.status < 400 && /^https:/i.test(String(h.headers.location ?? ''));
      } catch { toHttps = null; }
    }
    // ナビのページ（同じオリジンのパスだけ・robots が禁じるパスは取らない・最大 4）
    const navTargets = [...new Map(ex.navItems.filter((n) => n.path && n.path !== '/' && !robotsDisallowsPath(robots, n.path)).map((n) => [n.path, n])).values()].slice(0, DIAGNOSIS_AI_LIMITS.pages - 1);
    const pages: DiagnosisSourcePage[] = [toSource('/', ex)];
    const targetUrls = [page.url.href];
    let navFetched = 0;
    for (const n of navTargets) {
      try {
        const r = await fetchFollow(new URL(n.path, page.url), deps);
        if (r.status < 200 || r.status >= 300 || !HTML.test(r.contentType)) continue;
        pages.push(toSource(n.path, extractHtml(r.body.toString('utf8'), undefined, r.url)));
        targetUrls.push(r.url.href);
        navFetched += 1;
      } catch (e) {
        if (!(e instanceof SiteFetchError)) throw e;
      }
    }
    const ruleResults = computeRuleResults({ https: page.url.protocol === 'https:', httpRedirectsToHttps: toHttps, extracted: ex, bytes: page.bytes, elapsedMs: page.elapsedMs, sitemap, navFetched, navTotal: navTargets.length });
    return { ok: true, pages, ruleResults, targetUrls, topText: ex.text };
  } catch (e) {
    return { ok: false, code: siteErrorCode(e) };
  }
}
