// U0 Stitch spike (PRESENT_LIVE_PLAN.md §8 U0). prototypes/ only. No SDK: raw MCP JSON-RPC (Streamable HTTP) over fetch.
// Source of shapes (verifiedAt 2026-12-01): Stitch MCP reference (tools create_project / list_screens / get_screen /
// generate_screen_from_text, Screen.htmlCode/screenshot = File{downloadUrl,mimeType}) and @google/stitch-sdk 0.3.5 dist
// (endpoint https://stitch.googleapis.com/mcp, header X-Goog-Api-Key, result = structuredContent or JSON in text content,
// screen at outputComponents[].design.screens[0]). See docs/design/PRESENT_STITCH_SPIKE.md.
//
// Key rule (plan §7 Secret leakage): the key is attached ONLY when protocol === 'https:' && host === 'stitch.googleapis.com'.
// Redirects are manual (never followed). Error text from the server is never returned as-is: only fixed codes + HTTP status.

export const STITCH_HOST = 'stitch.googleapis.com';
export const STITCH_MCP_URL = `https://${STITCH_HOST}/mcp`;
export const MCP_PROTOCOL_VERSION = '2025-06-18';
export const DEVICE_TYPES = ['MOBILE', 'DESKTOP', 'TABLET', 'AGNOSTIC'];
// GEMINI_3_PRO is documented as deprecated (reference, 2026-12-01). Prior prototype (2026-12-01): modelId values returned
// "invalid argument" -> default = omit.
export const MODEL_IDS = ['GEMINI_3_FLASH', 'GEMINI_3_1_PRO'];

/** true only for https://stitch.googleapis.com/... (exact host, no subdomain, no port). */
export function keyAllowedFor(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && u.host === STITCH_HOST && !u.username && !u.password;
}

/** Request headers. Key is added only when keyAllowedFor(url). Never throws with the key in the message. */
export function buildHeaders({ url, key, sessionId, json = true } = {}) {
  const h = { Accept: 'application/json, text/event-stream' };
  if (json) h['Content-Type'] = 'application/json';
  if (sessionId) { h['Mcp-Session-Id'] = sessionId; h['MCP-Protocol-Version'] = MCP_PROTOCOL_VERSION; }
  if (key && keyAllowedFor(url)) h['X-Goog-Api-Key'] = key;
  return h;
}

// ---- JSON-RPC builders (pure) ----
export function rpcRequest(id, method, params) { return { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }; }
export function initializeRequest(id = 0) {
  return rpcRequest(id, 'initialize', {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'afro-cms-present-spike', version: '0.0.1' },
  });
}
export function initializedNotification() { return { jsonrpc: '2.0', method: 'notifications/initialized' }; }
export function toolCall(id, name, args) {
  const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  return rpcRequest(id, 'tools/call', { name, arguments: clean });
}

function requireId(label, v) {
  if (typeof v !== 'string' || !/^[0-9A-Za-z_-]{1,64}$/.test(v)) throw new SpikeError('VALIDATION', `${label} must be a bare id`);
  return v;
}
/** Accepts "123" or "projects/123" (create_project returns name=projects/{id}). */
export function bareProjectId(v) { return requireId('projectId', String(v ?? '').replace(/^projects\//, '')); }

export function createProjectCall(id, title) {
  if (typeof title !== 'string' || title.length === 0 || title.length > 100) throw new SpikeError('VALIDATION', 'title 1..100');
  return toolCall(id, 'create_project', { title });
}
export function generateScreenCall(id, { projectId, prompt, deviceType, modelId }) {
  if (typeof prompt !== 'string' || prompt.trim().length === 0) throw new SpikeError('VALIDATION', 'prompt required');
  if (prompt.length > 20000) throw new SpikeError('VALIDATION', 'prompt too long');
  if (deviceType !== undefined && !DEVICE_TYPES.includes(deviceType)) throw new SpikeError('VALIDATION', 'deviceType');
  if (modelId !== undefined && !MODEL_IDS.includes(modelId)) throw new SpikeError('VALIDATION', 'modelId');
  return toolCall(id, 'generate_screen_from_text', { projectId: bareProjectId(projectId), prompt, deviceType, modelId });
}
export function getScreenCall(id, { projectId, screenId }) {
  const p = bareProjectId(projectId), s = requireId('screenId', screenId);
  // Reference: projectId/screenId deprecated in favour of name, but all three currently required.
  return toolCall(id, 'get_screen', { name: `projects/${p}/screens/${s}`, projectId: p, screenId: s });
}
export function listScreensCall(id, { projectId }) { return toolCall(id, 'list_screens', { projectId: bareProjectId(projectId) }); }

// ---- response parsing (pure) ----
export class SpikeError extends Error {
  constructor(code, detail, extra = {}) { super(`${code}${detail ? `: ${detail}` : ''}`); this.code = code; Object.assign(this, extra); }
}

/** Body may be application/json or text/event-stream (Streamable HTTP). Returns the JSON-RPC message with the given id. */
export function parseRpcBody(contentType, text, id) {
  const ct = String(contentType ?? '').toLowerCase();
  const msgs = [];
  if (ct.includes('text/event-stream')) {
    for (const block of String(text).split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
      if (!data) continue;
      try { const j = JSON.parse(data); (Array.isArray(j) ? j : [j]).forEach((m) => msgs.push(m)); } catch { /* skip non-JSON event */ }
    }
  } else {
    let j;
    try { j = JSON.parse(text); } catch { throw new SpikeError('BAD_RESPONSE', 'not JSON'); }
    (Array.isArray(j) ? j : [j]).forEach((m) => msgs.push(m));
  }
  const m = msgs.find((x) => x && x.id === id);
  if (!m) throw new SpikeError('BAD_RESPONSE', 'no message for id');
  if (m.error) throw new SpikeError('RPC_ERROR', null, { rpcCode: typeof m.error.code === 'number' ? m.error.code : null });
  return m.result;
}

/** Fixed classification of a tool error text. The text itself is NOT kept (may echo input). */
export function classifyToolError(text) {
  const t = String(text ?? '').toLowerCase();
  if (t.includes('rate limit') || t.includes('429') || t.includes('quota') || t.includes('resource_exhausted')) return 'RATE_LIMITED';
  if (t.includes('not found') || t.includes('404')) return 'NOT_FOUND';
  if (t.includes('permission') || t.includes('403')) return 'PERMISSION_DENIED';
  if (t.includes('unauthenticated') || t.includes('unauthorized') || t.includes('credential') || t.includes('401')) return 'AUTH_FAILED';
  if (t.includes('invalid argument') || t.includes('invalid_argument') || t.includes('400')) return 'INVALID_ARGUMENT';
  return 'UPSTREAM';
}

/** tools/call result -> object. isError -> SpikeError(TOOL_<class>). Mirrors SDK parseToolResponse without keeping text. */
export function parseToolResult(result) {
  if (!result || typeof result !== 'object') throw new SpikeError('BAD_RESPONSE', 'empty result');
  const texts = Array.isArray(result.content) ? result.content.filter((c) => c?.type === 'text').map((c) => String(c.text ?? '')) : [];
  if (result.isError) throw new SpikeError(`TOOL_${classifyToolError(texts.join(' '))}`, null);
  if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  for (const t of texts) { try { return JSON.parse(t); } catch { /* next */ } }
  throw new SpikeError('BAD_RESPONSE', 'no structured content');
}

export function projectIdOf(created) {
  const v = created?.projectId ?? created?.project?.projectId ?? created?.name ?? created?.project?.name;
  return bareProjectId(v);
}

/** generate result -> Screen (outputComponents or output_components). null if absent ("Incomplete API response"). */
export function screenFromGenerate(raw) {
  const comps = raw?.outputComponents ?? raw?.output_components ?? [];
  if (!Array.isArray(comps)) return null;
  const s = comps.find((c) => Array.isArray(c?.design?.screens) && c.design.screens.length)?.design.screens[0];
  return s && typeof s === 'object' ? s : null;
}
export function screenIdOf(screen) {
  if (typeof screen?.id === 'string' && screen.id) return requireId('screenId', screen.id);
  const m = String(screen?.name ?? '').match(/\/screens\/([^/]+)$/);
  return m ? requireId('screenId', m[1]) : null;
}
export function screensFromList(raw) { return Array.isArray(raw?.screens) ? raw.screens : Array.isArray(raw) ? raw : []; }

/** Download URLs + host facts. No key decision is made by host suffix: only exact STITCH_HOST may get the key. */
export function screenFiles(screen) {
  const pick = (f) => {
    const url = typeof f?.downloadUrl === 'string' ? f.downloadUrl : null;
    let host = null, https = false;
    try { const u = new URL(url); host = u.host; https = u.protocol === 'https:'; } catch { /* null */ }
    return { url, host, https, mimeType: f?.mimeType ?? null, keyAllowed: url ? keyAllowedFor(url) : false };
  };
  return { html: pick(screen?.htmlCode), screenshot: pick(screen?.screenshot) };
}

/** Prior prototype (2026-12-01): keyed download returned {"dataString":"<!DOCTYPE html>..."}. Unwrap when present. */
export function unwrapHtml(body) {
  try { const j = JSON.parse(body); if (typeof j?.dataString === 'string') return j.dataString; } catch { /* raw HTML */ }
  return String(body);
}

export function imageKind(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'webp';
  return null;
}

/** Replace every occurrence of secret values (and their URL-encoded form) in a string. */
export function scrub(text, secrets = []) {
  let s = String(text ?? '');
  for (const k of secrets) if (k && k.length >= 8) { s = s.split(k).join('[REDACTED]').split(encodeURIComponent(k)).join('[REDACTED]'); }
  return s;
}

// ---- transport (fetch injectable for tests) ----
/**
 * MCP session over Streamable HTTP. initialize -> notifications/initialized -> tools/call.
 * Every request: POST to STITCH_MCP_URL, redirect 'manual', AbortSignal timeout. Errors carry code + httpStatus only.
 */
export function createSession({ key, fetchImpl = globalThis.fetch, url = STITCH_MCP_URL, defaultTimeoutMs = 60_000 } = {}) {
  if (!keyAllowedFor(url)) throw new SpikeError('CONFIG', 'MCP url must be https://stitch.googleapis.com/...');
  let sessionId = null, nextId = 1, ready = null, lastBytes = null;

  async function post(body, timeoutMs) {
    let res;
    try {
      res = await fetchImpl(url, { method: 'POST', headers: buildHeaders({ url, key, sessionId }), body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new SpikeError(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', null);
    }
    if (res.status >= 300 && res.status < 400) throw new SpikeError('REDIRECT', null, { httpStatus: res.status });
    return res;
  }
  async function rpc(msg, timeoutMs) {
    const res = await post(msg, timeoutMs);
    const sid = res.headers.get('mcp-session-id');
    if (sid && !sessionId) sessionId = sid;
    if (!res.ok) {
      const code = res.status === 401 ? 'AUTH_FAILED' : res.status === 403 ? 'PERMISSION_DENIED' : res.status === 429 ? 'RATE_LIMITED' : res.status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR';
      throw new SpikeError(code, null, { httpStatus: res.status });
    }
    const text = await res.text();
    lastBytes = Buffer.byteLength(text);
    return parseRpcBody(res.headers.get('content-type'), text, msg.id);
  }
  async function init() {
    await rpc(initializeRequest(0), defaultTimeoutMs);
    const res = await post(initializedNotification(), defaultTimeoutMs);
    if (!res.ok && res.status !== 202) throw new SpikeError('INIT_FAILED', null, { httpStatus: res.status });
    await res.text().catch(() => '');
  }
  async function call(build, timeoutMs = defaultTimeoutMs) {
    ready ??= init().catch((e) => { ready = null; throw e; });
    await ready;
    return parseToolResult(await rpc(build(nextId++), timeoutMs));
  }
  return {
    get sessionId() { return sessionId; },
    get lastResponseBytes() { return lastBytes; },
    createProject: (title, t) => call((id) => createProjectCall(id, title), t),
    generateScreen: (args, t) => call((id) => generateScreenCall(id, args), t),
    getScreen: (args, t) => call((id) => getScreenCall(id, args), t),
    listScreens: (args, t) => call((id) => listScreensCall(id, args), t),
  };
}

/**
 * Download check for one file URL. Unkeyed GET first. The key is sent ONLY if keyAllowedFor(url) and the unkeyed GET
 * was 401/403. Never follows redirects. Returns facts only (statuses, host, sizes); body returned for local saving.
 */
export async function probeDownload(url, { key, fetchImpl = globalThis.fetch, timeoutMs = 60_000, maxBytes = 5_000_000 } = {}) {
  const host = (() => { try { return new URL(url).host; } catch { return null; } })();
  const out = { host, keyAllowed: keyAllowedFor(url), attempts: [] };
  if (!host || !url.startsWith('https://')) { out.result = 'NOT_HTTPS_URL'; return out; }
  const get = async (withKey) => {
    const headers = withKey ? buildHeaders({ url, key, json: false }) : { Accept: '*/*' };
    if (withKey && !headers['X-Goog-Api-Key']) throw new SpikeError('KEY_NOT_ALLOWED', null); // defence in depth
    try {
      const r = await fetchImpl(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      const loc = r.headers.get('location');
      const a = { keyed: withKey, status: r.status, contentType: r.headers.get('content-type'), redirectHost: loc ? (() => { try { return new URL(loc, url).host; } catch { return '?'; } })() : null, wwwAuth: (r.headers.get('www-authenticate') ?? '').split(/[ ,]/)[0] || null };
      if (r.ok) { const buf = new Uint8Array(await r.arrayBuffer()); a.bytes = buf.length; if (buf.length > maxBytes) a.oversize = true; return { a, buf }; }
      await r.arrayBuffer().catch(() => null);
      return { a, buf: null };
    } catch (e) {
      if (e instanceof SpikeError) throw e;
      return { a: { keyed: withKey, status: null, error: e?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK' }, buf: null };
    }
  };
  let { a, buf } = await get(false);
  out.attempts.push(a);
  if (!buf && (a.status === 401 || a.status === 403)) {
    if (out.keyAllowed && key) { ({ a, buf } = await get(true)); out.attempts.push(a); }
    else out.keySkipped = 'host-not-allowlisted';
  }
  out.result = buf ? 'OK' : 'FAILED';
  out.body = buf;
  return out;
}
