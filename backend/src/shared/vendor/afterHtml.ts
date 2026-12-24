// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/present/{sanitize,afterHtml}.ts + ai/site/extract.ts decodeEntities (TAG_RE, parseAttrs, unsafeAfterHtml only) @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
export const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
export const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
export interface Attr {
  name: string;
  value: string | null;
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

export function parseAttrs(s: string): Attr[] {
  const out: Attr[] = [];
  for (const m of s.matchAll(ATTR_RE)) {
    const raw = m[2] ?? m[3] ?? m[4];
    out.push({ name: m[1].toLowerCase(), value: raw === undefined ? null : decodeEntities(raw) });
  }
  return out;
}

const TAG_OR_LT_RE = new RegExp(`${TAG_RE.source}|<(?!!doctype\\b)`, 'gi');
export function unsafeAfterHtml(html: string): boolean {
  for (const m of html.matchAll(TAG_OR_LT_RE)) {
    if (m[2] === undefined) return true;
    if (m[1] === '/') continue;
    if (m[2].toLowerCase() === 'script') return true;
    if (m[3] && parseAttrs(m[3]).some((a) => a.name.startsWith('on'))) return true;
  }
  return /<script\b/i.test(html);
}
