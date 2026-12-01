// node --test prototypes/present-stitch-spike/spike.test.mjs   (dry-run only: fake fetch, no network, no key)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  STITCH_MCP_URL, buildHeaders, keyAllowedFor, createProjectCall, generateScreenCall, getScreenCall, listScreensCall,
  initializeRequest, parseRpcBody, parseToolResult, projectIdOf, screenFromGenerate, screenIdOf, screenFiles, unwrapHtml,
  imageKind, scrub, createSession, probeDownload, SpikeError,
} from './stitch-mcp.mjs';
import { samplePrompt } from './run-live.mjs';

const KEY = 'FAKE_TEST_KEY_0123456789abcdef';

test('keyAllowedFor: exact https host only', () => {
  assert.equal(keyAllowedFor('https://stitch.googleapis.com/mcp'), true);
  for (const u of ['http://stitch.googleapis.com/mcp', 'https://stitch.googleapis.com.evil.example/x', 'https://evil.stitch.googleapis.com/x',
    'https://lh3.googleusercontent.com/abc', 'https://storage.googleapis.com/x', 'https://stitch.googleapis.com:8443/x',
    'https://user:pw@stitch.googleapis.com/x', 'not a url', '']) assert.equal(keyAllowedFor(u), false, u);
});

test('buildHeaders attaches key only for stitch.googleapis.com', () => {
  assert.equal(buildHeaders({ url: STITCH_MCP_URL, key: KEY })['X-Goog-Api-Key'], KEY);
  assert.equal(buildHeaders({ url: 'https://lh3.googleusercontent.com/x', key: KEY })['X-Goog-Api-Key'], undefined);
  const h = buildHeaders({ url: STITCH_MCP_URL, key: KEY, sessionId: 's1' });
  assert.equal(h['Mcp-Session-Id'], 's1');
  assert.match(h.Accept, /text\/event-stream/);
});

test('JSON-RPC builders: shapes per Stitch MCP reference', () => {
  assert.deepEqual(initializeRequest(0).params.capabilities, {});
  assert.deepEqual(createProjectCall(1, 'demo'), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_project', arguments: { title: 'demo' } } });
  const g = generateScreenCall(2, { projectId: 'projects/123', prompt: 'p' });
  assert.deepEqual(g.params, { name: 'generate_screen_from_text', arguments: { projectId: '123', prompt: 'p' } }, 'undefined device/model omitted, prefix stripped');
  assert.deepEqual(generateScreenCall(3, { projectId: '1', prompt: 'p', deviceType: 'MOBILE', modelId: 'GEMINI_3_FLASH' }).params.arguments, { projectId: '1', prompt: 'p', deviceType: 'MOBILE', modelId: 'GEMINI_3_FLASH' });
  assert.deepEqual(getScreenCall(4, { projectId: '1', screenId: 'abc' }).params.arguments, { name: 'projects/1/screens/abc', projectId: '1', screenId: 'abc' });
  assert.deepEqual(listScreensCall(5, { projectId: '1' }).params, { name: 'list_screens', arguments: { projectId: '1' } });
});

test('builders reject bad input', () => {
  assert.throws(() => generateScreenCall(1, { projectId: '1', prompt: ' ' }), SpikeError);
  assert.throws(() => generateScreenCall(1, { projectId: '1', prompt: 'p', deviceType: 'WATCH' }), SpikeError);
  assert.throws(() => generateScreenCall(1, { projectId: '1', prompt: 'p', modelId: 'GEMINI_3_PRO' }), SpikeError, 'deprecated model not allowed');
  assert.throws(() => getScreenCall(1, { projectId: '1/../2', screenId: 'a' }), SpikeError);
  assert.throws(() => createProjectCall(1, ''), SpikeError);
});

test('parseRpcBody: JSON and SSE; rpc error keeps code only', () => {
  assert.deepEqual(parseRpcBody('application/json', '{"jsonrpc":"2.0","id":7,"result":{"a":1}}', 7), { a: 1 });
  const sse = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":8,"result":{"b":2}}\n\n';
  assert.deepEqual(parseRpcBody('text/event-stream', sse, 8), { b: 2 });
  try { parseRpcBody('application/json', '{"jsonrpc":"2.0","id":9,"error":{"code":-32602,"message":"secret echo"}}', 9); assert.fail(); }
  catch (e) { assert.equal(e.code, 'RPC_ERROR'); assert.equal(e.rpcCode, -32602); assert.doesNotMatch(e.message, /secret echo/); }
});

test('parseToolResult: structuredContent, JSON text, isError classified without text', () => {
  assert.deepEqual(parseToolResult({ structuredContent: { x: 1 }, content: [] }), { x: 1 });
  assert.deepEqual(parseToolResult({ content: [{ type: 'text', text: '{"y":2}' }] }), { y: 2 });
  try { parseToolResult({ isError: true, content: [{ type: 'text', text: 'Request had invalid authentication credentials. prompt=顧客名' }] }); assert.fail(); }
  catch (e) { assert.equal(e.code, 'TOOL_AUTH_FAILED'); assert.doesNotMatch(e.message, /顧客名/); }
  assert.throws(() => parseToolResult({ isError: true, content: [{ type: 'text', text: 'Quota exceeded' }] }), (e) => e.code === 'TOOL_RATE_LIMITED');
});

test('result extraction: project id, screen (camel + snake), files, host facts', () => {
  assert.equal(projectIdOf({ name: 'projects/4044680601076201931', title: 't' }), '4044680601076201931');
  assert.equal(projectIdOf({ project: { projectId: '42' } }), '42');
  const screen = { name: 'projects/1/screens/s9', htmlCode: { downloadUrl: 'https://contribution.usercontent.google.com/download?x', mimeType: 'text/html' }, screenshot: { downloadUrl: 'https://lh3.googleusercontent.com/abc', mimeType: 'image/png' } };
  assert.equal(screenFromGenerate({ outputComponents: [{ text: 'hi' }, { design: { screens: [screen] } }] }), screen);
  assert.equal(screenFromGenerate({ output_components: [{ design: { screens: [screen] } }] }), screen);
  assert.equal(screenFromGenerate({ outputComponents: [{ text: 'only text' }] }), null);
  assert.equal(screenIdOf(screen), 's9');
  const f = screenFiles(screen);
  assert.equal(f.html.host, 'contribution.usercontent.google.com');
  assert.equal(f.html.keyAllowed, false);
  assert.equal(f.screenshot.keyAllowed, false);
  assert.equal(screenFiles({ htmlCode: { downloadUrl: 'https://stitch.googleapis.com/v1/x' } }).html.keyAllowed, true);
});

test('unwrapHtml, imageKind, scrub', () => {
  assert.equal(unwrapHtml('{"dataString":"<!DOCTYPE html><p>a</p>"}'), '<!DOCTYPE html><p>a</p>');
  assert.equal(unwrapHtml('<html></html>'), '<html></html>');
  assert.equal(imageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'png');
  assert.equal(imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  assert.equal(imageKind(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'webp');
  assert.equal(imageKind(new TextEncoder().encode('<svg>')), null);
  assert.equal(scrub(`a ${KEY} b ${encodeURIComponent(KEY)}`, [KEY]), 'a [REDACTED] b [REDACTED]');
});

// Fake MCP server: records every request (url + headers) so the key rule can be asserted.
function fakeFetch(handlers, log) {
  return async (url, init = {}) => {
    log.push({ url: String(url), headers: { ...(init.headers ?? {}) }, redirect: init.redirect, body: init.body ? JSON.parse(init.body) : null });
    return handlers(String(url), init.body ? JSON.parse(init.body) : null);
  };
}
const json = (obj, extra = {}) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json', ...extra } });

test('createSession: initialize -> initialized -> tools/call, session id reused, manual redirect, key only to Stitch', async () => {
  const log = [];
  const f = fakeFetch((url, body) => {
    if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: {} } }, { 'mcp-session-id': 'sess-1' });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.params.name === 'create_project') return json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: '{"name":"projects/77","title":"t"}' }] } });
    if (body.params.name === 'generate_screen_from_text') return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { structuredContent: { outputComponents: [{ design: { screens: [{ id: 'sc1' }] } }] } } })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    throw new Error('unexpected');
  }, log);
  const s = createSession({ key: KEY, fetchImpl: f });
  const p = await s.createProject('t');
  assert.equal(projectIdOf(p), '77');
  const g = await s.generateScreen({ projectId: '77', prompt: 'x' });
  assert.equal(screenIdOf(screenFromGenerate(g)), 'sc1');
  assert.deepEqual(log.map((l) => l.body.method), ['initialize', 'notifications/initialized', 'tools/call', 'tools/call']);
  assert.ok(log.every((l) => l.url === STITCH_MCP_URL && l.redirect === 'manual' && l.headers['X-Goog-Api-Key'] === KEY));
  assert.equal(log[0].headers['Mcp-Session-Id'], undefined);
  assert.ok(log.slice(1).every((l) => l.headers['Mcp-Session-Id'] === 'sess-1'));
});

test('createSession: HTTP 401 / redirect / timeout -> fixed codes, no body text', async () => {
  const s401 = createSession({ key: KEY, fetchImpl: async () => new Response('API key not valid. key=' + KEY, { status: 401 }) });
  await assert.rejects(s401.createProject('t'), (e) => e.code === 'AUTH_FAILED' && e.httpStatus === 401 && !e.message.includes(KEY));
  const s302 = createSession({ key: KEY, fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }) });
  await assert.rejects(s302.createProject('t'), (e) => e.code === 'REDIRECT');
  const sTo = createSession({ key: KEY, fetchImpl: async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; } });
  await assert.rejects(sTo.createProject('t'), (e) => e.code === 'TIMEOUT');
  assert.throws(() => createSession({ key: KEY, url: 'https://example.com/mcp' }), (e) => e.code === 'CONFIG');
});

test('probeDownload: key never sent to non-Stitch host even on 401', async () => {
  const log = [];
  const f = fakeFetch(() => new Response('no', { status: 401, headers: { 'www-authenticate': 'Bearer realm=x' } }), log);
  const r = await probeDownload('https://contribution.usercontent.google.com/download?id=1', { key: KEY, fetchImpl: f });
  assert.equal(r.result, 'FAILED');
  assert.equal(r.keySkipped, 'host-not-allowlisted');
  assert.equal(log.length, 1);
  assert.ok(log.every((l) => !('X-Goog-Api-Key' in l.headers) && l.redirect === 'manual'));
});

test('probeDownload: Stitch host 401 -> one keyed retry; redirect not followed', async () => {
  const log = [];
  const f = fakeFetch((url) => (log.length === 1 ? new Response('no', { status: 401 }) : new Response('{"dataString":"<html></html>"}', { status: 200, headers: { 'content-type': 'application/json' } })), log);
  const r = await probeDownload('https://stitch.googleapis.com/v1/projects/1/files/2:download', { key: KEY, fetchImpl: f });
  assert.equal(r.result, 'OK');
  assert.deepEqual(r.attempts.map((a) => [a.keyed, a.status]), [[false, 401], [true, 200]]);
  assert.equal(log[1].headers['X-Goog-Api-Key'], KEY);
  const log2 = [];
  const f2 = fakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://other.example/x' } }), log2);
  const r2 = await probeDownload('https://lh3.googleusercontent.com/a', { key: KEY, fetchImpl: f2 });
  assert.equal(r2.result, 'FAILED');
  assert.equal(r2.attempts[0].redirectHost, 'other.example');
  assert.equal(log2.length, 1);
});

test('sample prompts are fictional (no URL, phone, email)', () => {
  for (let i = 0; i < 3; i++) {
    const p = samplePrompt(i);
    assert.doesNotMatch(p, /https?:\/\/|www\.|@|\d{2,4}-\d{2,4}-\d{3,4}/);
    assert.match(p, /架空/);
  }
});

test('run-live: --dry-run makes no network call and redacts the header; no key -> exit 2', () => {
  const script = fileURLToPath(new URL('./run-live.mjs', import.meta.url));
  const env = { ...process.env }; delete env.STITCH_API_KEY;
  const dry = spawnSync(process.execPath, [script, '--dry-run'], { env, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\[REDACTED\]/);
  assert.match(dry.stdout, /generate_screen_from_text/);
  const live = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
  assert.equal(live.status, 2);
  assert.match(live.stderr, /STITCH_API_KEY is not set/);
});
