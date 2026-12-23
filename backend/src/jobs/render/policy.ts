// U3e render: network + environment policy for the headless Chromium (pure functions, tested). Port of functions/src/present/render.ts (:21-27 env, :169 interception),
// hardened: literal IPs / localhost / *.internal are refused even if someone lists them, data: is allowed for images and fonts only (never data:text/html), non-default ports refused.
export const RENDER_FONT_HOSTS: readonly string[] = Object.freeze(['fonts.googleapis.com', 'fonts.gstatic.com']);
export interface RenderPolicy { allowedHosts: readonly string[] }
/** Default = Google Fonts (parity with Firebase). With RENDER_FONT_DIR set (Noto Sans JP bundled in the layer) nothing is allowed over the network. */
export function policyFromEnv(env: Record<string, string | undefined>): RenderPolicy {
  return { allowedHosts: env.RENDER_FONT_DIR ? [] : RENDER_FONT_HOSTS };
}

const DATA_OK = /^data:(?:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml)|font\/(?:woff2?|ttf|otf)|application\/(?:font-woff2?|x-font-(?:woff|ttf|otf)|vnd\.ms-fontobject))[;,]/i;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** Hosts that are never reachable from a render, whatever the allow-list says. */
export function isForbiddenHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return h === '' || h.includes(':') || h.startsWith('[') || IPV4.test(h) || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local') || h === 'metadata' || !h.includes('.');
}

/** May this request leave Chromium? file:, ftp:, http:, data:text/html, javascript:, blob:, private / loopback / metadata hosts, userinfo and ports => false. */
export function renderRequestAllowed(url: string, policy: RenderPolicy = policyFromEnv({})): boolean {
  if (url === 'about:blank') return true;
  if (url.startsWith('data:')) return DATA_OK.test(url);
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port !== '' || isForbiddenHost(u.hostname)) return false;
  return policy.allowedHosts.includes(u.hostname);
}

/** Environment names handed to Chromium (render.ts:21-27). Secret-looking names are dropped even if listed; AWS_* credentials are not in the list. */
export const RENDER_ENV_ALLOW: readonly string[] = Object.freeze(['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'FONTCONFIG_PATH', 'FONTCONFIG_FILE', 'LD_LIBRARY_PATH', 'LANG', 'LC_ALL', 'TZ']);
const SECRET_NAME_RE = /(?:KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|SESSION)/i;
export function renderChildEnv(src: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of RENDER_ENV_ALLOW) { const v = src[k]; if (typeof v === 'string' && !SECRET_NAME_RE.test(k)) out[k] = v; }
  return out;
}
export const RENDER_HARDENING_ARGS: readonly string[] = Object.freeze(['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-webrtc', '--dns-prefetch-disable', '--js-flags=--max-old-space-size=256']);
const DROP_ARG_RE = /^--(?:disable-web-security|allow-running-insecure-content|disable-site-isolation-trials)(?:=|$)/;
export function renderArgs(base: readonly string[], extra: readonly string[] = []): string[] {
  return [...new Set([...base, ...extra, ...RENDER_HARDENING_ARGS])].filter((a) => !DROP_ARG_RE.test(a));
}
