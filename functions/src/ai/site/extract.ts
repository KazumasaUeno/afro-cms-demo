/**
 * HTML → AI へ渡す材料（設計 §3「HTML → 入力」）。依存を増やさない決定的な抽出（完全な HTML パーサーではない）。
 * - 取り出す: title・meta description・viewport・canonical・h1〜h3・ナビのリンク文字列（最大 50）・本文（最大 12,000 文字）
 * - 除く: script / style / noscript / template / コメント / 非表示の要素（hidden 属性・aria-hidden="true"・style の display:none / visibility:hidden）
 * - 本文と見出しにも連絡先の除去（shared/redact.ts）をかける。生 HTML は返さない・保存しない
 * - 基本チェック用の事実（画像の数と alt の欠け・構造化データの有無）もここで数える（script を除く前に）
 * - navItems（サイトマップの「現在」。LIVE_SITEMAP_AI.md §1.3）: baseUrl を渡したときだけ、ナビの <a> の href を parseRedirect で解釈し、
 *   取得したトップと同じホストのパスだけを残す（クエリ・フラグメントは捨てる・小文字・末尾 / 除去・validatePath を通るものだけ）。navLinks は不変
 * - 診断（LIVE_DIAGNOSIS_AI.md §3.1）用の欄を**足すだけ**: lang・noindex・hasForm・telCount・hasContactLink・hasPrivacyLink・hasCompanyLink・
 *   externalAssetCount・hasMixedContent。既存の欄の値は変えない（siteTextOf・basicChecks の出力＝他経路の configHash を守る）。
 *   tel: は件数だけ（番号は持たない）。リンクの語は diagnosisCatalog.ts の DIAG_LINK_WORDS（データ）
 */
import { DIAG_LINK_WORDS } from '../diagnosisCatalog';
import { SITE_LIMITS } from '../limits';
import { redactText } from '../shared/redact';
import { SITEMAP_LIMITS, validatePath } from '../shared/sitemapRules';
import { parseRedirect } from './url';

export interface NavItem {
  text: string;
  path: string;
}

export interface Extracted {
  title: string;
  description: string;
  viewport: string;
  canonical: string;
  headings: { level: 1 | 2 | 3; text: string }[];
  navLinks: string[];
  /** ナビの文字と同一ホストのパス（baseUrl を渡したときだけ。渡さなければ []） */
  navItems: NavItem[];
  text: string;
  images: number;
  imagesMissingAlt: number;
  hasStructuredData: boolean;
  /** <html lang> の値（無ければ ''） */
  lang: string;
  /** meta robots に noindex がある */
  noindex: boolean;
  /** 表示される <form> がある */
  hasForm: boolean;
  /** tel: のリンクの数（番号は持たない） */
  telCount: number;
  /** 問い合わせ・応募等へのリンク（文字かパス）がある */
  hasContactLink: boolean;
  /** プライバシーポリシーへのリンクがある */
  hasPrivacyLink: boolean;
  /** 会社概要（運営者情報）へのリンクがある */
  hasCompanyLink: boolean;
  /** script[src]・link[rel=stylesheet][href] のファイルの数 */
  externalAssetCount: number;
  /** http:// の画像・script・stylesheet・iframe 等がある（https のページなら混在コンテンツ） */
  hasMixedContent: boolean;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const squash = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  if (!m) return new RegExp(`\\s${name}(?=[\\s/>])`, 'i').test(tag) ? '' : null;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

const isHiddenTag = (tag: string) => {
  if (attr(tag, 'hidden') !== null) return true;
  if ((attr(tag, 'aria-hidden') ?? '').toLowerCase() === 'true') return true;
  const style = (attr(tag, 'style') ?? '').toLowerCase().replace(/\s+/g, '');
  return style.includes('display:none') || style.includes('visibility:hidden');
};

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** 非表示の要素を中身ごと除く（同じ名前の入れ子も数えて閉じる） */
function stripHidden(html: string): string {
  const open = /<([a-z][a-z0-9-]*)\b[^>]*>/gi;
  let out = '';
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = open.exec(html))) {
    const name = m[1].toLowerCase();
    if (!isHiddenTag(m[0]) || /\/>$/.test(m[0]) || VOID.has(name)) continue;
    const re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
    re.lastIndex = m.index + m[0].length;
    let depth = 1;
    // 閉じタグが無ければタグだけを除く（以降を丸ごと消さない）
    let end = m.index + m[0].length;
    let t: RegExpExecArray | null;
    while ((t = re.exec(html))) {
      depth += t[1] === '/' ? -1 : 1;
      if (depth === 0) {
        end = t.index + t[0].length;
        break;
      }
    }
    out += html.slice(pos, m.index) + ' ';
    pos = end;
    open.lastIndex = end;
  }
  return out + html.slice(pos);
}

/** ナビの href → 同一ホストのパス（取れなければ null。例外を投げない） */
export function navPathOf(href: string | null, base: URL): string | null {
  if (!href || !href.trim()) return null;
  let u: URL;
  try {
    u = parseRedirect(href.trim(), base);
  } catch {
    return null;
  }
  if (u.hostname !== base.hostname) return null;
  let path = u.pathname.toLowerCase();
  if (path.length > 1) path = path.replace(/\/+$/, '') || '/';
  return validatePath(path, []) === null ? path : null;
}

function toBase(baseUrl: URL | string | undefined): URL | null {
  if (baseUrl === undefined) return null;
  try {
    return baseUrl instanceof URL ? baseUrl : new URL(baseUrl);
  } catch {
    return null;
  }
}

/** リンクの文字・href が語の一覧に当たるか（NFKC・小文字で部分一致） */
function linkMatches(words: readonly string[], text: string, href: string): boolean {
  let h = href;
  try {
    h = decodeURIComponent(href);
  } catch {
    // 不正な %xx はそのまま照合する
  }
  const s = `${text} ${h}`.normalize('NFKC').toLowerCase();
  return words.some((w) => s.includes(w.toLowerCase()));
}

/** 診断用の追加の欄（既存の欄とは独立に数える。noComments はコメントを除いた HTML・head は head・visible は非表示要素を除いた body） */
function diagnosisFacts(noComments: string, head: string, visible: string) {
  const htmlTag = /<html\b[^>]*>/i.exec(noComments)?.[0] ?? '';
  const lang = (attr(htmlTag, 'lang') ?? '').trim().slice(0, 35);
  const noindex = (head.match(/<meta\b[^>]*>/gi) ?? []).some((t) => {
    const name = (attr(t, 'name') ?? '').toLowerCase();
    return (name === 'robots' || name === 'googlebot') && /(^|[\s,])(noindex|none)($|[\s,])/i.test(attr(t, 'content') ?? '');
  });
  const hasForm = /<form\b/i.test(visible);
  let telCount = 0;
  let hasContactLink = false;
  let hasPrivacyLink = false;
  let hasCompanyLink = false;
  for (const a of visible.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const openTag = /^<a\b[^>]*>/i.exec(a[0])?.[0] ?? '';
    const href = (attr(openTag, 'href') ?? '').trim();
    if (/^tel:/i.test(href)) {
      telCount += 1;
      continue;
    }
    if (/^(mailto|javascript|data):/i.test(href)) continue;
    const text = squash(a[1]);
    hasContactLink ||= linkMatches(DIAG_LINK_WORDS.contact, text, href);
    hasPrivacyLink ||= linkMatches(DIAG_LINK_WORDS.privacy, text, href);
    hasCompanyLink ||= linkMatches(DIAG_LINK_WORDS.company, text, href);
  }
  const scripts = (noComments.match(/<script\b[^>]*>/gi) ?? []).filter((t) => (attr(t, 'src') ?? '').trim() !== '');
  const sheets = (noComments.match(/<link\b[^>]*>/gi) ?? [])
    .filter((t) => (attr(t, 'rel') ?? '').toLowerCase().split(/\s+/).includes('stylesheet') && (attr(t, 'href') ?? '').trim() !== '');
  const externalAssetCount = scripts.length + sheets.length;
  const subresources = [
    ...(noComments.match(/<(?:img|script|iframe|source|audio|video|embed)\b[^>]*>/gi) ?? []).map((t) => attr(t, 'src') ?? ''),
    ...sheets.map((t) => attr(t, 'href') ?? ''),
  ];
  const hasMixedContent = subresources.some((u) => /^\s*http:\/\//i.test(u));
  return { lang, noindex, hasForm, telCount, hasContactLink, hasPrivacyLink, hasCompanyLink, externalAssetCount, hasMixedContent };
}

export function extractHtml(html: string, maxChars: number = SITE_LIMITS.maxTextChars, baseUrl?: URL | string): Extracted {
  const hasStructuredData = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json/i.test(html) || /\sitemscope(?=[\s>=])/i.test(html);
  const noComments = html.replace(/<!--[\s\S]*?(-->|$)/g, ' ');
  let h = noComments
    .replace(/<(script|style|noscript|template)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ');
  const head = /<head\b[\s\S]*?<\/head>/i.exec(h)?.[0] ?? h;
  const title = squash(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '');
  const metas = head.match(/<meta\b[^>]*>/gi) ?? [];
  const meta = (name: string) => {
    for (const t of metas) if ((attr(t, 'name') ?? '').toLowerCase() === name) return (attr(t, 'content') ?? '').trim();
    return '';
  };
  const links = head.match(/<link\b[^>]*>/gi) ?? [];
  const canonical = links.map((t) => ((attr(t, 'rel') ?? '').toLowerCase().split(/\s+/).includes('canonical') ? attr(t, 'href') ?? '' : '')).find((x) => x) ?? '';

  h = stripHidden(h.replace(/<head\b[\s\S]*?<\/head>/i, ' '));
  const facts = diagnosisFacts(noComments, head, h);
  const imgs = h.match(/<img\b[^>]*>/gi) ?? [];
  const imagesMissingAlt = imgs.filter((t) => (attr(t, 'alt') ?? null) === null).length;
  const headings: Extracted['headings'] = [];
  for (const m of h.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)) {
    const text = redactText(squash(m[2]));
    if (text) headings.push({ level: Number(m[1]) as 1 | 2 | 3, text: text.slice(0, 200) });
  }
  const navLinks: string[] = [];
  const navItems: NavItem[] = [];
  const base = toBase(baseUrl);
  for (const nav of h.matchAll(/<nav\b[^>]*>([\s\S]*?)<\/nav\s*>/gi)) {
    for (const a of nav[1].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
      const t = redactText(squash(a[1]));
      if (t && navLinks.length < SITE_LIMITS.maxNavLinks) navLinks.push(t.slice(0, 100));
      if (!base || !t || navItems.length >= SITE_LIMITS.maxNavLinks) continue;
      const openTag = /^<a\b[^>]*>/i.exec(a[0])?.[0] ?? '';
      const path = navPathOf(attr(openTag, 'href'), base);
      if (path) navItems.push({ text: t.slice(0, 100), path: path.slice(0, SITEMAP_LIMITS.path) });
    }
  }
  const body = /<body\b[^>]*>([\s\S]*)/i.exec(h)?.[1] ?? h;
  const text = [...redactText(squash(body.replace(/<\/(p|div|li|h[1-6]|br|tr|section|article)\s*>/gi, ' ')))].slice(0, maxChars).join('');
  return {
    title: redactText(title),
    description: redactText(meta('description')),
    viewport: meta('viewport'),
    canonical,
    headings,
    navLinks,
    navItems,
    text,
    images: imgs.length,
    imagesMissingAlt,
    hasStructuredData,
    ...facts,
  };
}
