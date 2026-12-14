/**
 * スタジオ AI worker の入力の組み立て（T-05 本文取得・T-07 伏せ字の 1 か所）。外部へ出るのは fetchStudioPageText だけ（サイト本文。同一 origin・各ホップで検査）。
 * ログは種別のコードと host だけ（T-12）
 */
import { redactText } from '../ai/shared/redact';
import { stripBareDomains } from '../ai/shared/designRedact';
import { NAME_MASK, buildNameMatchers, maskKnownNames, type NameMatcher } from '../ai/shared/nameMask';
import { extractHtml } from '../ai/site/extract';
import { fetchOnce, type FetchDeps } from '../ai/site/fetch';
import { systemResolver } from '../ai/site/lookup';
import { SiteUrlError, parseRedirect, parseSiteUrl } from '../ai/site/url';
import { decodeHtml } from '../present/site';
import * as shared from '../ai/shared/studioNeutralize';

/**
 * AI（Anthropic・Stitch）へ送る文字の唯一の通り道: redactText → stripBareDomains → maskKnownNames → 文字数の上限（SO-SEC-12）。clientName・siteUrl はここへ渡さない。
 * names は必須（既知名の出所が読めなければ呼び出し側が AI を呼ばない＝fail-closed。SO-SEC-13）。cap に Infinity を渡すと切らない
 */
export function redactForAi(s: unknown, cap: number, names: NameMatcher): string {
  return typeof s === 'string' ? maskKnownNames(stripBareDomains(redactText(s)), names).slice(0, cap) : '';
}

/** 登録名だけを伏せる（電話・メールは触らない。Stitch の見える文字の「入力に無い連絡先」の検出を壊さないため） */
export function maskNamesOnly(s: unknown, names: NameMatcher): string {
  return typeof s === 'string' ? maskKnownNames(s, names) : '';
}

/**
 * ビルド済み lib の配線確認（関門 U7 が呼ぶ）: redactForAi が既知名を実際に [氏名] へ置き換えるときだけ true。
 * 登録名のカナリアを渡して出力を見る（ソースの文字列一致ではなく、動いている関数を確かめる）
 */
export function studioRedactUsesKnownNames(): boolean {
  const canary = '蒼井 カナリア';
  const out = redactForAi(`ご担当は${canary}様です`, 200, buildNameMatchers([canary], []));
  return out.includes(NAME_MASK) && !out.includes('蒼井') && !out.includes('カナリア');
}

export type StudioFetchOnce = (url: URL) => Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>;
export const defaultStudioFetchOnce = (deps: Partial<FetchDeps> = {}): StudioFetchOnce => (url) => fetchOnce(url, { resolve: systemResolver, ...deps });

export type PageText = { status: 'read'; text: string; host: string } | { status: 'none' | 'failed'; code: string; host: string };

/** path は '/' で始まり、'//'・'\'・'@'・空白を含まない（別 origin への化け防止。C-05c）。結果の origin が siteUrl と違えば取らない */
export async function fetchStudioPageText(siteUrl: unknown, path: unknown, fetchFn: StudioFetchOnce, names: NameMatcher, maxChars = 12_000): Promise<PageText> {
  let base: URL;
  try { base = parseSiteUrl(String(siteUrl ?? '')); } catch { return { status: 'none', code: 'bad-site-url', host: '' }; }
  const host = base.hostname;
  if (typeof path !== 'string' || !/^\/[^\\@\s]*$/.test(path) || path.startsWith('//')) return { status: 'none', code: 'bad-path', host };
  let url: URL;
  try { url = parseSiteUrl(new URL(path, base.origin).href); } catch { return { status: 'none', code: 'bad-path', host }; }
  if (url.origin !== base.origin) return { status: 'none', code: 'origin-mismatch', host };
  try {
    for (let hop = 0; hop <= 3; hop += 1) {
      const r = await fetchFn(url);
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.location;
        if (typeof loc !== 'string' || !loc) return { status: 'failed', code: 'bad-redirect', host };
        const next = parseRedirect(loc, url); // 各ホップを検査（fetchFollow はホストを比べない。M2）
        if (next.origin !== base.origin) return { status: 'none', code: 'redirect-offsite', host };
        url = next;
        continue;
      }
      if (r.status < 200 || r.status >= 300) return { status: 'failed', code: 'http-status', host };
      const ct = String(r.headers['content-type'] ?? '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('xhtml')) return { status: 'failed', code: 'not-html', host };
      const ex = extractHtml(decodeHtml(r.body, ct), maxChars, url);
      return { status: 'read', text: redactForAi(ex.text, maxChars, names), host };
    }
    return { status: 'failed', code: 'too-many-redirects', host };
  } catch (e) {
    return { status: 'failed', code: e instanceof SiteUrlError ? e.code : 'network', host };
  }
}

// ---------- 入力・送信の部品を飾りにする（実装は src/shared/ai/studioNeutralize.ts。取り込みと同じ関数を通す＝IMPL_PLAN_STUDIO_HTML_IO P-3） ----------
// 再公開は `export const` で書く（`export { } from` だと commonjs では getter になり、テストの `pageMod.neutralizeLinks = …` の代入が TypeError）
export const neutralizeFormControls = shared.neutralizeFormControls;
export const neutralizeLinks = shared.neutralizeLinks;
