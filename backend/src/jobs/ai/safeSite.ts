// SSRF guard for the diagnosis site fetch (security review M2, A10). The ONLY way to obtain a collector the runtime accepts.
// The inner collector (page parsing + rule checks; written when the provider is wired) never opens a socket itself: it receives a guarded `fetch`
// that enforces, for the first request AND every redirect hop (max 3):
//   scheme/port: https:443 or http:80 only (explicit port must equal the scheme default); no userinfo
//   address:     the host is resolved ONCE per hop; ANY answer that is not public global unicast refuses the hop (loopback, private, link-local, ULA,
//                CGNAT, multicast, v4-mapped / NAT64 / 6to4 forms, documentation ranges, 0.0.0.0 ...). IP literals (incl. decimal / hex / octal forms,
//                which the WHATWG URL parser normalises) go through the same check.
//   pinning:     the connection is made to the checked IP (transport gets `ip`; it must not resolve again) => DNS rebinding cannot swap the address
//   caps:        body size, per-hop timeout, total deadline. The transport has NO header input: no cookie, no authorization, fixed user agent.
// No dependency: node:dns / node:net / node:http(s) only. The default transport (nodeTransport) is the only code here that touches the network.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import type { CollectedSite, SiteCollector } from './runtime.ts';

export const MAX_REDIRECTS = 3;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const HOP_TIMEOUT_MS = 8_000;
export const TOTAL_TIMEOUT_MS = 25_000;

export interface SafeTransportReq { url: URL; ip: string; family: 4 | 6; timeoutMs: number; maxBytes: number }
export interface SafeTransportRes { status: number; location?: string; contentType?: string; body: Uint8Array }
/** Connects to `ip` (never resolves `url.hostname`), sends a fixed GET without cookies / authorization, reads at most `maxBytes` (reject beyond), applies `timeoutMs`. */
export type SafeTransport = (req: SafeTransportReq) => Promise<SafeTransportRes>;
export interface SafeDeps { resolve?(host: string): Promise<string[]>; transport?: SafeTransport; now?(): number }

export interface SafeResponse { status: number; finalUrl: string; contentType: string; body: Uint8Array }
export type SafeFetch = (url: string) => Promise<SafeResponse>;
/** Parses pages and runs the rule checks. `siteUrl` is already validated; every network read goes through `fetch`. */
export interface InnerSiteCollector { collect(siteUrl: string, fetch: SafeFetch): Promise<CollectedSite> }

class Unsafe extends Error { constructor(why: string) { super(why); this.name = 'Unsafe'; } }
class FetchFailed extends Error { constructor(why: string) { super(why); this.name = 'FetchFailed'; } }

// ---- address classification (allow-list: only public global unicast passes)
function parseV4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o : null;
}
function publicV4(o: number[]): boolean {
  const [a, b, c] = o as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local + metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF assignments, TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}
function parseV6(raw: string): number[] | null {
  let s = raw.toLowerCase();
  const pct = s.indexOf('%'); if (pct >= 0) s = s.slice(0, pct);
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) { const o = parseV4(v4[1] as string); if (!o) return null; s = `${s.slice(0, s.length - (v4[1] as string).length)}${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`; }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (h: string): string[] => (h === '' ? [] : h.split(':'));
  const head = toGroups(halves[0] as string), tail = halves.length === 2 ? toGroups(halves[1] as string) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}
/** true only for public global unicast. Unparseable => false (fail closed). */
export function isPublicIp(ip: string): boolean {
  const k = isIP(ip);
  if (k === 4) { const o = parseV4(ip); return o !== null && publicV4(o); }
  if (k === 6) {
    const g = parseV6(ip);
    if (!g) return false;
    if ((g[0]! & 0xe000) !== 0x2000) return false; // only 2000::/3 (global unicast); ::, ::1, ::ffff:0:0/96, fc00::/7, fe80::/10, ff00::/8 ... all fall out
    if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
    if (g[0] === 0x2002) return false; // 6to4 (embeds a v4 we do not want to reason about)
    if (g[0] === 0x2001 && g[1] === 0) return false; // Teredo
    return true;
  }
  return false;
}

// ---- URL validation
const SCHEME_PORT: Record<string, string> = { 'https:': '443', 'http:': '80' };
/** Syntax-level check of one hop. Throws Unsafe. Hostnames are NOT trusted here: DNS is checked per hop in `guarded`. */
function checkUrl(raw: string, base?: string): URL {
  let u: URL;
  try { u = new URL(raw, base); } catch { throw new Unsafe('url'); }
  const def = SCHEME_PORT[u.protocol];
  if (!def) throw new Unsafe('scheme');
  if (u.username !== '' || u.password !== '') throw new Unsafe('userinfo');
  if (u.port !== '' && u.port !== def) throw new Unsafe('port');
  if (u.hostname === '') throw new Unsafe('host');
  const h = u.hostname.startsWith('[') ? u.hostname.slice(1, -1) : u.hostname;
  if (isIP(h) !== 0 && !isPublicIp(h)) throw new Unsafe('address');
  return u;
}

const defaultResolve = async (host: string): Promise<string[]> => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** The default transport (not reachable from tests; conformance tests inject a fake). Pins the socket to `ip` via a `lookup` override. */
export const nodeTransport: SafeTransport = (r) => new Promise((resolveP, reject) => {
  const mod = r.url.protocol === 'https:' ? https : http;
  const req = mod.request({
    protocol: r.url.protocol, hostname: r.url.hostname.replace(/^\[|\]$/g, ''), port: r.url.port || undefined, path: `${r.url.pathname}${r.url.search}`, method: 'GET', timeout: r.timeoutMs,
    headers: { 'user-agent': 'afro-cms-diagnosis/1', accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1', 'accept-encoding': 'identity' },
    servername: r.url.hostname, agent: false,
    lookup: (_h: string, _o: unknown, cb: (e: Error | null, address: string, family: number) => void) => cb(null, r.ip, r.family),
  } as http.RequestOptions, (res) => {
    const chunks: Buffer[] = []; let n = 0;
    res.on('data', (c: Buffer) => { n += c.length; if (n > r.maxBytes) { req.destroy(new Error('too large')); return; } chunks.push(c); });
    res.on('end', () => resolveP({ status: res.statusCode ?? 0, ...(typeof res.headers.location === 'string' ? { location: res.headers.location } : {}), ...(typeof res.headers['content-type'] === 'string' ? { contentType: res.headers['content-type'] } : {}), body: new Uint8Array(Buffer.concat(chunks)) }));
    res.on('error', reject);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', reject);
  req.end();
});

const BRANDED = new WeakSet<object>();
/** Runtime half of the brand: configureAiRuntime refuses a collector that was not built by safeSiteCollector. */
export const isSafeSiteCollector = (c: unknown): boolean => typeof c === 'object' && c !== null && BRANDED.has(c);
declare const SAFE_BRAND: unique symbol;
/** Type half of the brand: `AiRuntime.site` has this type, so a plain `{ collect }` does not compile. */
export type SafeSiteCollector = SiteCollector & { readonly [SAFE_BRAND]: true };

export function safeSiteCollector(inner: InnerSiteCollector, deps: SafeDeps = {}): SafeSiteCollector {
  const resolve = deps.resolve ?? defaultResolve, transport = deps.transport ?? nodeTransport, now = deps.now ?? Date.now;
  const c: SiteCollector = {
    async collect(siteUrl) {
      const deadline = now() + TOTAL_TIMEOUT_MS;
      const guarded: SafeFetch = async (start) => {
        let u = checkUrl(start);
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const left = deadline - now();
          if (left <= 0) throw new FetchFailed('deadline');
          const host = u.hostname.startsWith('[') ? u.hostname.slice(1, -1) : u.hostname;
          const answers = isIP(host) !== 0 ? [host] : await resolve(host);
          if (answers.length === 0) throw new FetchFailed('no address');
          if (!answers.every(isPublicIp)) throw new Unsafe('address'); // ANY non-public answer refuses the hop
          const ip = answers[0] as string;
          const res = await transport({ url: u, ip, family: isIP(ip) === 6 ? 6 : 4, timeoutMs: Math.min(HOP_TIMEOUT_MS, left), maxBytes: MAX_BODY_BYTES });
          if (res.body.byteLength > MAX_BODY_BYTES) throw new FetchFailed('too large');
          if ([301, 302, 303, 307, 308].includes(res.status) && res.location) {
            if (hop === MAX_REDIRECTS) throw new FetchFailed('too many redirects');
            u = checkUrl(res.location, u.href); // re-validated like the first URL; DNS re-checked at the top of the next hop
            continue;
          }
          return { status: res.status, finalUrl: u.href, contentType: res.contentType ?? '', body: res.body };
        }
        throw new FetchFailed('too many redirects');
      };
      try {
        const first = checkUrl(siteUrl);
        return await inner.collect(first.href, guarded);
      } catch (e) {
        if (e instanceof Unsafe) return { ok: false, code: 'site-unsafe' };
        return { ok: false, code: 'site-fetch' };
      }
    },
  };
  BRANDED.add(c);
  return c as SafeSiteCollector;
}
