// ライブ営業プレゼンの契約 presentContract（PRESENT_LIVE_PLAN §2〜§6・§8 U1）。
// 上限の値・質問の構造・validateAnswers・エラー文言の網羅・タスク鍵（世代で変わる）・payload 検査・月の鍵（JST）・画像の判定・費用の表示。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PRESENT_CAPS, PRESENT_TIMEOUTS, PRESENT_LEASE_MS, PRESENT_TTL_HOURS, PRESENT_TTL_GROUPS, PRESENT_COLLECTIONS, PRESENT_TEXT_LIMITS,
  PRESENT_QUESTIONS, PRESENT_ERROR_CODES, PRESENT_ERROR_MESSAGES, PRESENT_RUN_STATES,
  validateAnswers, presentAnswerText, presentErrorMessage, presentSiteErrorCode, isPresentUrlError, isPresentCapError,
  presentTaskKey, presentCallKey, isPresentTaskPayload, isStartPresentRunInput, isRetryPresentStageInput, isPresentId,
  presentMonthKey, presentHourKey, sniffImageMime, presentCostLine, presentWritable, presentVariantPath, presentReservationPath,
  PRESENT_IMAGE_ROLES, PRESENT_AFTER_ATTRS, PRESENT_AFTER_PLACEHOLDER_SRC, PRESENT_AFTER_CSP, PRESENT_AFTER_LIMITS, PRESENT_AFTER_CONFIG_KEY_RE,
  isPresentAfterDataUrl, isPresentBeforeImages, presentUsableImageIds, presentImageSummary,
  PRESENT_VARIANT_ROLES, presentVariantRole, presentMotionLevel, PRESENT_FONT_KINDS, PRESENT_SITE_STYLE_HEX_RE, PRESENT_SITE_STYLE_LIMITS, isPresentSiteStyle,
  PRESENT_PERSONAS, isPresentPersona, PRESENT_PERSONA_KEYWORDS, choosePresentPersona, PRESENT_PERSONA_PACK, PRESENT_AFTER_PACK_KEYS, presentAfterPackKey, presentMascotPick,
  PRESENT_HERO_PATTERNS, PRESENT_TYPE_SCALES, PRESENT_ART_LIMITS, isPresentArtDirection,
} from '../../src/shared/ai/presentContract.ts';
import { MOCK_ART_VARIANTS } from '../../functions/src/present/fixtures/mockData.ts';
import { detectIndustries, selectDesignKnowledge } from '../../functions/src/present/designKnowledge.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** 必須の問いに最初のチップを入れた最小の回答 */
function minimal() {
  return Object.fromEntries(PRESENT_QUESTIONS.filter((q) => q.required).map((q) => [q.id, { choices: [q.options[0].id] }]));
}

test('caps / timeouts / ttl = plan §5・AC1・AC8・AC12・AC14', () => {
  assert.deepEqual({ ...PRESENT_CAPS }, { runJpy: Infinity, monthJpy: Infinity, stitchMonthUnits: Infinity, startsPerHour: 20 });
  assert.equal(PRESENT_TIMEOUTS.siteFetchMs, 18000);
  assert.equal(PRESENT_TIMEOUTS.displayMs, 20000);
  assert.equal(PRESENT_TIMEOUTS.stitchPerVariantMs, 1560000);
  // 0.63.1: 案の lease は Stitch 予算 + チェック・書き込み 120 s。worker の timeout（functions/src/present/index.ts PRESENT_WORKER 1740 s。0.66.3）の内側
  assert.equal(PRESENT_LEASE_MS.variant, 1680000);
  assert.ok(PRESENT_LEASE_MS.variant - PRESENT_TIMEOUTS.stitchPerVariantMs >= 120000);
  assert.ok(PRESENT_LEASE_MS.variant <= 1740000);
  assert.deepEqual({ ...PRESENT_TTL_HOURS }, { min: 1, max: 72, recommended: 48 });
  assert.equal(PRESENT_TEXT_LIMITS.answerFreeText, 300);
});

test('collections: present prefix, TTL groups = 5, usage not a TTL group', () => {
  for (const name of Object.values(PRESENT_COLLECTIONS)) assert.match(name, /^present[A-Z]/);
  assert.deepEqual([...PRESENT_TTL_GROUPS], ['presentRuns', 'presentParts', 'presentVariants', 'presentBlobs', 'presentReservations']);
  assert.equal(PRESENT_TTL_GROUPS.includes('presentUsage'), false);
  assert.equal(presentVariantPath('run_abcdefgh', 2), 'presentRuns/run_abcdefgh/presentVariants/2');
  assert.equal(presentReservationPath('run_abcdefgh', 'k'), 'presentRuns/run_abcdefgh/presentReservations/k');
});

test('states include deleting; worker writes refused when run missing / deleting / token mismatch', () => {
  assert.ok(PRESENT_RUN_STATES.includes('deleting'));
  assert.equal(presentWritable(null), false);
  assert.equal(presentWritable(undefined, 't'), false);
  assert.equal(presentWritable({ state: 'deleting', execToken: 't' }, 't'), false);
  assert.equal(presentWritable({ state: 'generating', execToken: 'other' }, 't'), false);
  assert.equal(presentWritable({ state: 'generating', execToken: 't' }, 't'), true);
  assert.equal(presentWritable({ state: 'fetched' }), true);
});

test('questions: 5 requirements + 5 design, unique ids/options, maxSelect sane', () => {
  assert.equal(PRESENT_QUESTIONS.filter((q) => q.group === 'requirements').length, 5);
  assert.equal(PRESENT_QUESTIONS.filter((q) => q.group === 'design').length, 5);
  assert.equal(new Set(PRESENT_QUESTIONS.map((q) => q.id)).size, 10);
  for (const q of PRESENT_QUESTIONS) {
    assert.equal(new Set(q.options.map((o) => o.id)).size, q.options.length, q.id);
    if (q.kind === 'single') assert.equal(q.maxSelect, 1, q.id);
    if (q.kind === 'text') assert.deepEqual([q.options.length, q.maxSelect, q.required], [0, 0, false], q.id);
    if (q.kind === 'multi') assert.ok(q.maxSelect >= 2 && q.maxSelect <= q.options.length, q.id);
  }
  assert.equal(PRESENT_QUESTIONS.find((q) => q.id === 'd1-impression').maxSelect, 3);
});

test('validateAnswers: minimal ok, normalizes order / trim / drops empty optional', () => {
  const a = minimal();
  assert.deepEqual(validateAnswers(a), { ok: true, answers: a });
  const r = validateAnswers({ ...a, 'd1-impression': { choices: ['friendly', 'trust'], text: '  丁寧に  ' }, 'r4-keep': { choices: [], text: '   ' } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.answers['d1-impression'], { choices: ['trust', 'friendly'], text: '丁寧に' });
  assert.equal('r4-keep' in r.answers, false);
  const withKeep = validateAnswers({ ...a, 'r4-keep': { choices: [], text: '募集要項' } });
  assert.deepEqual(withKeep.answers['r4-keep'], { choices: [], text: '募集要項' });
  // 改行は可
  assert.equal(validateAnswers({ ...a, 'r4-keep': { text: '1行目\n2行目' } }).ok, true);
});

test('validateAnswers: rejects (reason + qid)', () => {
  const a = minimal();
  const bad = (v) => { const r = validateAnswers(v); assert.equal(r.ok, false); assert.equal(r.code, 'bad-answers'); return [r.qid, r.reason]; };
  for (const v of [null, undefined, 'x', 1, [], new Map()]) assert.deepEqual(bad(v), [null, 'shape']);
  assert.deepEqual(bad({ ...a, 'q-x': { choices: [] } }), ['q-x', 'unknown-question']);
  assert.deepEqual(bad({ ...a, __proto__: { x: 1 } }), [null, 'shape']);
  const { ['r1-action']: _drop, ...noR1 } = a;
  assert.deepEqual(bad(noR1), ['r1-action', 'required']);
  assert.deepEqual(bad({ ...a, 'r1-action': { choices: [] } }), ['r1-action', 'required']);
  assert.deepEqual(bad({ ...a, 'r1-action': { choices: ['nope'] } }), ['r1-action', 'unknown-choice']);
  assert.deepEqual(bad({ ...a, 'r1-action': { choices: ['apply', 'contact'] } }), ['r1-action', 'too-many']);
  assert.deepEqual(bad({ ...a, 'd1-impression': { choices: ['trust', 'warm', 'bright', 'modern'] } }), ['d1-impression', 'too-many']);
  assert.deepEqual(bad({ ...a, 'd1-impression': { choices: ['trust', 'trust'] } }), ['d1-impression', 'duplicate']);
  assert.deepEqual(bad({ ...a, 'r4-keep': { choices: ['x'] } }), ['r4-keep', 'unknown-choice']);
  assert.deepEqual(bad({ ...a, 'r1-action': 'apply' }), ['r1-action', 'shape']);
  assert.deepEqual(bad({ ...a, 'r1-action': { choices: ['apply'], extra: 1 } }), ['r1-action', 'shape']);
  assert.deepEqual(bad({ ...a, 'r1-action': { choices: [1] } }), ['r1-action', 'shape']);
  assert.deepEqual(bad({ ...a, 'r1-action': { choices: ['apply'], text: 1 } }), ['r1-action', 'shape']);
  assert.deepEqual(bad({ ...a, 'r4-keep': { text: '\u0001' } }), ['r4-keep', 'control-char']);
  assert.deepEqual(bad({ ...a, 'r4-keep': { text: 'a‮b' } }), ['r4-keep', 'control-char']);
});

test('validateAnswers: free text 300 ok / 301 ng (after trim)', () => {
  const a = minimal();
  assert.equal(validateAnswers({ ...a, 'r4-keep': { text: ` ${'あ'.repeat(300)} ` } }).ok, true);
  const r = validateAnswers({ ...a, 'r4-keep': { text: 'あ'.repeat(301) } });
  assert.deepEqual([r.ok, r.reason], [false, 'text-too-long']);
});

test('presentAnswerText: labels + free text', () => {
  const q = PRESENT_QUESTIONS.find((x) => x.id === 'd1-impression');
  assert.equal(presentAnswerText(q, { choices: ['trust', 'warm'], text: '落ち着き' }), '信頼、あたたかい：落ち着き');
  assert.equal(presentAnswerText(q, undefined), '');
});

test('error codes: every code has a Japanese message; unknown → internal; no message leaks', () => {
  assert.deepEqual(Object.keys(PRESENT_ERROR_MESSAGES).sort(), [...PRESENT_ERROR_CODES].sort());
  for (const c of PRESENT_ERROR_CODES) assert.match(PRESENT_ERROR_MESSAGES[c], /[぀-ヿ一-鿿]/, c);
  for (const c of ['url-unreachable', 'url-timeout', 'cap-run', 'cap-month', 'cap-stitch-month', 'permission-denied', 'rate-limited', 'offline', 'pdf-failed', 'feature-disabled'])
    assert.ok(PRESENT_ERROR_CODES.includes(c), c);
  assert.equal(PRESENT_ERROR_MESSAGES.offline, '通信が切れました。再接続すると続きから表示します');
  assert.equal(presentErrorMessage('Error: ECONNRESET at 10.0.0.1'), PRESENT_ERROR_MESSAGES.internal);
  assert.equal(presentErrorMessage(undefined), PRESENT_ERROR_MESSAGES.internal);
  assert.equal(isPresentUrlError('url-timeout'), true);
  assert.equal(isPresentUrlError('cap-run'), false);
  assert.deepEqual(['cap-run', 'cap-month', 'cap-stitch-month', 'rate-limited'].map(isPresentCapError), [true, true, true, false]);
});

test('presentSiteErrorCode maps existing site-* codes (checks.ts siteErrorCode)', () => {
  const m = {
    'site-url-invalid-url': 'url-invalid', 'site-url-bad-scheme': 'url-blocked', 'site-url-ip-literal': 'url-blocked', 'site-url-credentials': 'url-blocked',
    'site-blocked-address': 'url-blocked', 'site-blocked-name': 'url-blocked', 'site-resolve-failed': 'url-unreachable', 'site-network': 'url-unreachable',
    'site-timeout': 'url-timeout', 'site-too-large': 'url-too-large', 'site-too-many-redirects': 'url-too-many-redirects', 'site-bad-redirect': 'url-blocked',
    'site-bad-encoding': 'url-not-html', 'site-error': 'url-unreachable',
  };
  for (const [k, v] of Object.entries(m)) assert.equal(presentSiteErrorCode(k), v, k);
});

test('task keys: plan format, change per gen / attempt; callKey is a doc-id', () => {
  const runId = 'run_abcdefgh';
  assert.equal(presentTaskKey({ kind: 'analyze', runId, requestId: 'req_12345678', gen: 0 }), 'present:run_abcdefgh:analyze:0');
  assert.equal(presentTaskKey({ kind: 'brief', runId, requestId: 'req_12345678', gen: 2 }), 'present:run_abcdefgh:brief:2');
  assert.equal(presentTaskKey({ kind: 'variant', runId, requestId: 'req_12345678', gen: 1, index: 2, attempt: 3 }), 'present:run_abcdefgh:v2:3');
  // 積み直すたびに鍵が変わる（同じ鍵だと ALREADY_EXISTS で止まる）
  const keys = new Set([0, 1, 2].map((attempt) => presentTaskKey({ kind: 'variant', runId, requestId: 'req_12345678', gen: 1, index: 0, attempt })));
  assert.equal(keys.size, 3);
  assert.notEqual(presentTaskKey({ kind: 'brief', runId, requestId: 'r', gen: 1 }), presentTaskKey({ kind: 'brief', runId, requestId: 'r', gen: 2 }));
  const ck = presentCallKey('present:run_abcdefgh:v2:3', 'stitch-1');
  assert.equal(ck, 'present_run_abcdefgh_v2_3_stitch-1');
  assert.doesNotMatch(ck, /[/:]/);
});

test('payload / input shape checks', () => {
  const base = { runId: 'run_abcdefgh', requestId: 'req_12345678', gen: 0 };
  assert.equal(isPresentTaskPayload({ kind: 'analyze', ...base }), true);
  assert.equal(isPresentTaskPayload({ kind: 'variant', ...base, index: 1, attempt: 0 }), true);
  for (const v of [null, {}, { kind: 'analyze', ...base, extra: 1 }, { kind: 'variant', ...base, index: 3, attempt: 0 }, { kind: 'variant', ...base, index: 0, attempt: -1 },
    { kind: 'brief', ...base, gen: 1.5 }, { kind: 'x', ...base }, { kind: 'analyze', ...base, runId: '../evil/x' }])
    assert.equal(isPresentTaskPayload(v), false, JSON.stringify(v));
  assert.equal(isPresentId('abc'), false);
  assert.equal(isPresentId('a/bcdefghij'), false);
  assert.equal(isStartPresentRunInput({ requestId: 'req_12345678', url: 'https://example.jp/' }), true);
  assert.equal(isStartPresentRunInput({ requestId: 'req_12345678', url: null }), true);
  assert.equal(isStartPresentRunInput({ requestId: 'req_12345678', url: '' }), false);
  assert.equal(isStartPresentRunInput({ requestId: 'x', url: null }), false);
  assert.equal(isRetryPresentStageInput({ runId: 'run_abcdefgh', target: 'variants' }), true);
  assert.equal(isRetryPresentStageInput({ runId: 'run_abcdefgh', target: 'fetch' }), false);
});

test('month / hour keys are JST', () => {
  // 2026-11-30T15:00Z = 2026-12-01 00:00 JST
  assert.equal(presentMonthKey(Date.UTC(2026, 10, 30, 14, 59, 59)), '202611');
  assert.equal(presentMonthKey(Date.UTC(2026, 10, 30, 15, 0, 0)), '202612');
  assert.equal(presentHourKey(Date.UTC(2026, 10, 30, 15, 30), 'u1'), '2026-12-01T00:u1');
});

test('sniffImageMime: png / jpeg / webp, else null', () => {
  assert.equal(sniffImageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
  assert.equal(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffImageMime(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50])), 'image/webp');
  assert.equal(sniffImageMime(new TextEncoder().encode('<svg onload=x>')), null);
  assert.equal(sniffImageMime(new Uint8Array()), null);
});

test('presentCostLine (AC11)', () => {
  assert.equal(presentCostLine({ runJpy: 187, monthJpy: 1234.2 }), '今回 ¥187 / 上限なし・今月 ¥1,235 / 上限なし');
  assert.equal(presentCostLine({ runJpy: -1, monthJpy: 0 }), '今回 ¥0 / 上限なし・今月 ¥0 / 上限なし');
});

test('generated copy for functions is in sync and contract imports nothing outside', () => {
  const src = fs.readFileSync(path.join(root, 'src/shared/ai/presentContract.ts'), 'utf8').replace(/\r\n/g, '\n');
  const gen = fs.readFileSync(path.join(root, 'functions/src/ai/shared/presentContract.ts'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(gen.endsWith(src), 'run npm run ai:gen');
  assert.doesNotMatch(src, /^import /m);
  const ports = fs.readFileSync(path.join(root, 'functions/src/present/ports.ts'), 'utf8');
  assert.match(ports, /from '\.\.\/ai\/shared\/presentContract'/);
  assert.match(ports, /'not-found' \| 'deleting'/);
});

// ---------------------------------------------------------------------------
// 0.58.0 After に今のサイトの画像を使う（PLAN_0.58.0_AFTER_SITE_IMAGES §5・Review r1 L5/S1/S4/S6/S8）
// ---------------------------------------------------------------------------

const img = (id, role, w, h, bytes = 1000) => ({ id, role, w, h, bytes });

test('0.58.0 After: constants (attrs, CSP has no script / network, limits)', () => {
  assert.deepEqual([...PRESENT_IMAGE_ROLES], ['logo', 'photo', 'illustration', 'skip']);
  assert.deepEqual({ ...PRESENT_AFTER_ATTRS }, { pid: 'data-pid', pimg: 'data-pimg', pbg: 'data-pbg' });
  assert.equal(PRESENT_AFTER_PLACEHOLDER_SRC, 'data:,');
  assert.doesNotMatch(PRESENT_AFTER_CSP, /script-src|https?:|\*/);
  assert.match(PRESENT_AFTER_CSP, /default-src 'none'/);
  assert.match(PRESENT_AFTER_CSP, /img-src data:;/);
  assert.match(PRESENT_AFTER_CSP, /connect-src 'none'/);
  assert.match(PRESENT_AFTER_CSP, /form-action 'none'/);
  assert.equal(PRESENT_AFTER_LIMITS.configBytes, 16 * 1024);
  assert.equal(PRESENT_AFTER_LIMITS.configDepth, 4);
  assert.equal(PRESENT_AFTER_LIMITS.configKeys, 200);
  assert.equal(PRESENT_AFTER_LIMITS.configStringChars, 200);
  assert.equal(PRESENT_AFTER_LIMITS.photoUses, 2);
  assert.equal(PRESENT_AFTER_LIMITS.maxImages, 20);
});

test('0.58.0 After: config key regex (S4)', () => {
  for (const k of ['primary', 'primary-container', 'on_surface', 'a1']) assert.ok(PRESENT_AFTER_CONFIG_KEY_RE.test(k), k);
  for (const k of ['', '__proto__ ', 'a.b', 'a b', 'x'.repeat(41), '<x>', 'a"b']) assert.ok(!PRESENT_AFTER_CONFIG_KEY_RE.test(k), k);
});

test('0.58.0 After: isPresentAfterDataUrl accepts png/jpeg/webp base64 only (S1)', () => {
  assert.ok(isPresentAfterDataUrl('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(isPresentAfterDataUrl('data:image/jpeg;base64,/9j/4AAQ'));
  assert.ok(isPresentAfterDataUrl('data:image/webp;base64,UklGRg=='));
  for (const v of [
    'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/gif;base64,R0lGOD==', 'data:image/png,raw', 'data:,', 'https://x.example/a.png',
    'data:image/png;base64,abc" onerror="x', 'data:image/png;base64,abc)', 'data:image/png;base64,abc' + String.fromCharCode(10), ' data:image/png;base64,abc', null, 1,
  ]) assert.equal(isPresentAfterDataUrl(v), false, String(v));
  // 長い入力でも線形（破滅的なバックトラックなし）
  const t = Date.now();
  assert.equal(isPresentAfterDataUrl('data:image/png;base64,' + 'A'.repeat(4_000_000) + '!'), false);
  assert.ok(Date.now() - t < 1000);
});

test('0.58.0 After: isPresentBeforeImages validates shape (client does not trust Firestore)', () => {
  assert.ok(isPresentBeforeImages([]));
  assert.ok(isPresentBeforeImages([img(0, 'logo', 300, 80), img(1, 'photo', 1200, 800)]));
  for (const v of [
    null, {}, [null], [img(0, 'hero', 1, 1)], [img(-1, 'photo', 1, 1)], [img(0.5, 'photo', 1, 1)], [img(0, 'photo', '1', 1)],
    [img(0, 'photo', 1, 1), img(0, 'logo', 1, 1)], Array.from({ length: 21 }, (_, i) => img(i, 'photo', 1, 1)),
  ]) assert.equal(isPresentBeforeImages(v), false, JSON.stringify(v));
});

test('0.58.0 After: presentUsableImageIds drops skip / unknown size / over maxPixels (L5/S8)', () => {
  const ids = presentUsableImageIds([
    img(0, 'logo', 300, 80), img(1, 'photo', 1200, 800), img(2, 'skip', 1200, 800), img(3, 'photo', 0, 800),
    img(4, 'photo', 4000, 2001), img(5, 'illustration', 4000, 2000),
  ]);
  assert.deepEqual([...ids].sort(), [0, 1, 5]);
  assert.equal(presentUsableImageIds(null).size, 0);
  assert.equal(presentUsableImageIds(undefined).size, 0);
});

test('0.58.0 After: presentImageSummary has counts only (S6)', () => {
  const s = presentImageSummary([
    img(0, 'logo', 300, 80), img(1, 'photo', 1200, 800), img(2, 'photo', 800, 1200), img(3, 'photo', 1000, 1000),
    img(4, 'photo', 1200, 600), img(5, 'illustration', 600, 600), img(6, 'skip', 2000, 2000), img(7, 'photo', 5000, 5000),
  ]);
  assert.deepEqual(s, { logo: 1, photos: { landscape: 2, portrait: 1, square: 1 }, illustrations: 1 });
  assert.deepEqual(presentImageSummary(null), { logo: 0, photos: { landscape: 0, portrait: 0, square: 0 }, illustrations: 0 });
  // 数値と固定のキーだけ（画像・alt・URL・寸法の生値を持たない）
  assert.match(JSON.stringify(s), /^[{}":,0-9a-z]+$/);
  assert.doesNotMatch(JSON.stringify(s), /1200|800|data:|http/);
});

// ---------- 0.59.0 今のサイトの面影（PLAN_0.59.0_RESEMBLANCE §5.7・AC-10） ----------

test('0.59.0 roles and motion are fixed by index (resemble/middle/bold, subtle/lively)', () => {
  assert.deepEqual([...PRESENT_VARIANT_ROLES], ['resemble', 'middle', 'bold']);
  assert.deepEqual([0, 1, 2].map(presentVariantRole), ['resemble', 'middle', 'bold']);
  assert.deepEqual([0, 1, 2].map(presentMotionLevel), ['subtle', 'lively', 'lively']);
  assert.deepEqual([...PRESENT_FONT_KINDS], ['sans', 'serif', 'rounded']);
  assert.deepEqual({ ...PRESENT_SITE_STYLE_LIMITS }, { deadlineMs: 50, styleAttrs: 2000, headingsMax: 10, headingChars: 24 });
});

test('0.59.0 PRESENT_SITE_STYLE_HEX_RE: uppercase #RRGGBB only, anchored (SE C4)', () => {
  assert.ok(PRESENT_SITE_STYLE_HEX_RE.test('#1A2B3C'));
  for (const bad of ['#1a2b3c', '#FFF', '#12345G', ' #123456', '#123456 ', '#123456\n', '#1234567', 'red', '']) assert.equal(PRESENT_SITE_STYLE_HEX_RE.test(bad), false, bad);
});

test('0.59.0 isPresentSiteStyle: exact keys, uppercase hex or null, fixed fontKind (AC-10)', () => {
  const ok = { bg: '#FFFFFF', text: '#222222', primary: '#0A7F5A', accent: null, fontKind: 'sans' };
  assert.equal(isPresentSiteStyle(ok), true);
  assert.equal(isPresentSiteStyle({ bg: null, text: null, primary: null, accent: null, fontKind: null }), true);
  const bad = [
    null, undefined, 'x', [], [ok],
    { ...ok, primary: '#0a7f5a' }, // 小文字
    { ...ok, primary: '#12345G' },
    { ...ok, bg: '#FFF' },
    { ...ok, text: ' #222222' },
    { ...ok, accent: '#FFFFFF</content>' },
    { ...ok, fontKind: 'Noto Sans JP' }, // 書体名は持たない（r1 F4）
    { ...ok, fontName: 'Noto Sans JP' }, // 余分なキー
    { bg: '#FFFFFF', text: '#222222', primary: '#0A7F5A', fontKind: 'sans' }, // キーが足りない
    { ...ok, primary: 0xffffff },
  ];
  for (const b of bad) assert.equal(isPresentSiteStyle(b), false, JSON.stringify(b));
});

// ---------------------------------------------------------------------------
// 0.60.0 U0 演出パックの契約（PLAN_0.60.0_WOW §5.1・§11.1 T-U0-1〜4）
// ---------------------------------------------------------------------------

const brief = (o) => ({ impressions: [], audience: '', goal: '', summary: '', ...o });

test('T-U0-1: choosePresentPersona は brief の語だけで決める（決定的）', () => {
  assert.deepEqual([...PRESENT_PERSONAS], ['dynamic', 'storybook', 'natural', 'luxe']);
  for (const p of PRESENT_PERSONAS) assert.ok(PRESENT_PERSONA_KEYWORDS[p].length > 0, p);
  const cases = [
    [brief({ impressions: ['信頼', 'あたたかい'], audience: '保育士を目指す人', goal: '求人への応募を増やす' }), 'storybook', 'keywords'],
    [brief({ impressions: ['清潔', '安心'], audience: '地域の患者', goal: '予約' }), 'natural', 'keywords'],
    [brief({ impressions: ['上質', '洗練'], audience: '旅行者', goal: '予約' }), 'luxe', 'keywords'],
    [brief({ impressions: ['挑戦', 'スピード'], audience: 'エンジニア', goal: '応募' }), 'dynamic', 'keywords'],
    [brief({ impressions: ['わかりやすい'] }), 'natural', 'default'],
    [null, 'natural', 'default'],
    [undefined, 'natural', 'default'],
    [{ impressions: 'not-array', audience: 1, goal: null, summary: undefined }, 'natural', 'default'],
  ];
  for (const [b, persona, source] of cases) {
    const r = choosePresentPersona(b);
    assert.equal(r.persona, persona, JSON.stringify(b));
    assert.equal(r.source, source, JSON.stringify(b));
    assert.deepEqual(choosePresentPersona(b), r, '同じ入力 → 同じ答え');
  }
  // personality の項目があっても見ない（r1 F1。BRF に聞かない）
  assert.equal(choosePresentPersona({ ...brief({ impressions: ['元気'] }), personality: 'luxe' }).persona, 'dynamic');
  // 同点は natural > storybook > luxe > dynamic
  assert.equal(choosePresentPersona(brief({ impressions: ['元気', '安心'] })).persona, 'natural');
  assert.equal(choosePresentPersona(brief({ impressions: ['元気', '家族'] })).persona, 'storybook');
  // impressions は重み 2
  assert.equal(choosePresentPersona(brief({ impressions: ['元気'], audience: '家族' })).persona, 'dynamic');
  assert.equal(isPresentPersona('luxe'), true);
  assert.equal(isPresentPersona('LUXE'), false);
  assert.equal(isPresentPersona(null), false);
});

test('T-U0-2: presentMascotPick は使えるイラストの面積最大（2 番目は飾り）', () => {
  const img = (id, role, w, h) => ({ id, role, w, h, bytes: 1000 });
  assert.deepEqual(presentMascotPick(null), { mascotId: null, decoId: null });
  assert.deepEqual(presentMascotPick([img(0, 'logo', 300, 80), img(1, 'photo', 1200, 800)]), { mascotId: null, decoId: null });
  assert.deepEqual(presentMascotPick([img(3, 'illustration', 200, 200)]), { mascotId: 3, decoId: null });
  // aigran と同じ形（1: 765x665・13: 438x324）
  assert.deepEqual(presentMascotPick([img(0, 'logo', 695, 208), img(13, 'illustration', 438, 324), img(1, 'illustration', 765, 665), img(3, 'photo', 1200, 1013)]), { mascotId: 1, decoId: 13 });
  // skip・寸法 0 は使わない
  assert.deepEqual(presentMascotPick([img(5, 'skip', 900, 900), img(6, 'illustration', 0, 100), img(7, 'illustration', 100, 100)]), { mascotId: 7, decoId: null });
  // 同面積は id の小さい方
  assert.deepEqual(presentMascotPick([img(9, 'illustration', 100, 200), img(4, 'illustration', 200, 100)]), { mascotId: 4, decoId: 9 });
});

test('T-U0-3: presentAfterPackKey と luxe → natural', () => {
  assert.equal(PRESENT_PERSONA_PACK.luxe, 'natural');
  assert.equal(presentAfterPackKey(0, 'dynamic'), 'v1');
  assert.equal(presentAfterPackKey(1, 'storybook'), 'v2');
  assert.equal(presentAfterPackKey(2, 'dynamic'), 'v3-dynamic');
  assert.equal(presentAfterPackKey(2, 'storybook'), 'v3-storybook');
  assert.equal(presentAfterPackKey(2, 'natural'), 'v3-natural');
  assert.equal(presentAfterPackKey(2, 'luxe'), 'v3-natural');
  for (const i of [0, 1, 2]) for (const p of PRESENT_PERSONAS) assert.ok(PRESENT_AFTER_PACK_KEYS.includes(presentAfterPackKey(i, p)));
});

test('T-U0-4（r1 F4）: 合成の S1 brief（あたたかい・保育の求人）は dynamic にならない（期待 storybook）', () => {
  const s1 = {
    summary: '保育園の求人ページを、あたたかく親しみのある雰囲気で作り直し、保育士の応募を増やす',
    goal: '保育士の求人への応募を増やす',
    audience: '保育士を目指す人・経験のある保育士',
    mustKeep: ['募集要項', '園の紹介'],
    impressions: ['あたたかい', '信頼', '楽しい'],
    colorPolicy: 'keep', brandColor: null, imagery: 'photo', density: 'rich', device: 'both',
    sections: ['ヒーロー', '園の紹介', '募集要項', '応募'], directions: ['a', 'b', 'c'],
  };
  const r = choosePresentPersona(s1);
  assert.notEqual(r.persona, 'dynamic');
  assert.equal(r.persona, 'storybook');
});

// ---------------------------------------------------------------------------
// 0.61.0 U0 アートディレクションの契約（PLAN_0.61.0_ART_DIRECTION.md §5.1・T-U0-1）
// ---------------------------------------------------------------------------

/** 保存される形の手本（MOCK_ART_VARIANTS ＋ メタ） */
function artDir(over = {}) {
  return {
    variants: MOCK_ART_VARIANTS.map((v) => ({ ...v, avoid: [...v.avoid], refs: [...v.refs] })),
    promptVersion: 'PRM-PRES-ART-001@1.0.0',
    pack: { ids: ['principles@0.2.0', 'roles@0.2.0'], hash: 'kp-0123456789ab', droppedSections: 0, industries: ['recruiting-childcare'] },
    persona: 'storybook',
    blanked: 0,
    ...over,
  };
}

test('T-U0-1a: 列挙と上限の値 = plan §5.1', () => {
  assert.deepEqual([...PRESENT_HERO_PATTERNS], ['keep-current', 'full-bleed-photo', 'split', 'editorial-type', 'mosaic']);
  assert.deepEqual([...PRESENT_TYPE_SCALES], ['1.2', '1.25', '1.333', '1.5']);
  assert.deepEqual({ ...PRESENT_ART_LIMITS }, {
    knowledgeChars: 12_000, briefJsonChars: 4_000, siteJsonChars: 1_500, maxTokens: 2_500, timeoutMs: 60_000, leaseRenewMs: 90_000,
    concept: 120, typography: 120, colorUse: 160, imagery: 160, sectionRhythm: 200, avoidItems: 3, avoidChars: 60, refsItems: 6, refChars: 60,
    stitchBlockChars: 1_200, savedBytes: 6_144,
  });
  // 予約の閉じ方とログに使う失敗コードは文言つき（画面には出ない）
  for (const c of ['art-failed', 'art-too-large']) assert.ok(PRESENT_ERROR_CODES.includes(c), c);
  assert.equal(presentCallKey('present:r:brief:1', 'claude-art'), 'present_r_brief_1_claude-art');
});

test('T-U0-1b: isPresentArtDirection は正しい形だけ true（MOCK_ART_VARIANTS が手本として通る）', () => {
  assert.equal(isPresentArtDirection(artDir()), true);
  // 空にされた項目（''・[]）は正しい形
  const blanked = artDir({ blanked: 3 });
  blanked.variants[1] = { ...blanked.variants[1], typography: '', colorUse: '', avoid: [], refs: [] };
  assert.equal(isPresentArtDirection(blanked), true);
  // 保存の大きさの上限に収まる
  assert.ok(new TextEncoder().encode(JSON.stringify(artDir())).length <= PRESENT_ART_LIMITS.savedBytes);
});

test('T-U0-1c: isPresentArtDirection は形違い・件数・列挙外・字数超え・null を false（= 0.60.0 の経路）', () => {
  const bad = [];
  bad.push(null, undefined, 'x', [], {});
  bad.push(artDir({ variants: artDir().variants.slice(0, 2) }));
  const withVariant = (i, patch) => { const d = artDir(); d.variants[i] = { ...d.variants[i], ...patch }; return d; };
  bad.push(withVariant(0, { hero: 'carousel' }));
  bad.push(withVariant(1, { typeScale: '1.618' }));
  bad.push(withVariant(1, { typeScale: 1.25 }));
  bad.push(withVariant(2, { concept: '' }));
  bad.push(withVariant(2, { concept: '   ' }));
  bad.push(withVariant(0, { concept: 'a'.repeat(PRESENT_ART_LIMITS.concept + 1) }));
  bad.push(withVariant(0, { typography: 'a'.repeat(PRESENT_ART_LIMITS.typography + 1) }));
  bad.push(withVariant(0, { colorUse: 'a'.repeat(PRESENT_ART_LIMITS.colorUse + 1) }));
  bad.push(withVariant(0, { imagery: 'a'.repeat(PRESENT_ART_LIMITS.imagery + 1) }));
  bad.push(withVariant(0, { sectionRhythm: 'a'.repeat(PRESENT_ART_LIMITS.sectionRhythm + 1) }));
  bad.push(withVariant(0, { avoid: ['a', 'b', 'c', 'd'] }));
  bad.push(withVariant(0, { avoid: ['a'.repeat(PRESENT_ART_LIMITS.avoidChars + 1)] }));
  bad.push(withVariant(0, { refs: Array.from({ length: PRESENT_ART_LIMITS.refsItems + 1 }, (_, i) => `r#${i}`) }));
  bad.push(withVariant(0, { refs: [1] }));
  bad.push(withVariant(0, { extra: 'x' }));
  const { imagery: _drop, ...missing } = artDir().variants[0];
  bad.push(artDir({ variants: [missing, ...artDir().variants.slice(1)] }));
  bad.push(artDir({ persona: 'cool' }));
  bad.push(artDir({ blanked: -1 }));
  bad.push(artDir({ blanked: 1.5 }));
  bad.push(artDir({ promptVersion: '' }));
  bad.push(artDir({ pack: { ...artDir().pack, hash: 'kp-XYZ' } }));
  bad.push(artDir({ pack: { ...artDir().pack, industries: ['a', 'b', 'c'] } }));
  bad.push(artDir({ pack: { ...artDir().pack, droppedSections: -1 } }));
  bad.push(artDir({ pack: { ids: [], hash: 'kp-0123456789ab', droppedSections: 0 } }));
  bad.push({ ...artDir(), extra: 1 });
  for (const [i, v] of bad.entries()) assert.equal(isPresentArtDirection(v), false, `bad[${i}]`);
});

test('T-U0-1d: MOCK_ART_VARIANTS は役割の規則の手本（案1 keep-current・hero は互いに違う・typeScale の範囲・英語だけ）', () => {
  assert.equal(MOCK_ART_VARIANTS.length, 3);
  assert.equal(MOCK_ART_VARIANTS[0].hero, 'keep-current');
  assert.equal(new Set(MOCK_ART_VARIANTS.map((v) => v.hero)).size, 3);
  const scale = MOCK_ART_VARIANTS.map((v) => Number(v.typeScale));
  assert.ok(scale[0] <= 1.25 && scale[1] <= 1.333 && scale[2] >= 1.333, String(scale));
  for (const v of MOCK_ART_VARIANTS) {
    for (const t of [v.concept, v.typography, v.colorUse, v.imagery, v.sectionRhythm, ...v.avoid]) {
      assert.doesNotMatch(t, /[぀-ヿ一-鿿＀-￯]/, t);
      assert.doesNotMatch(t, /["'`“”‘’「」<>#]|https?:|www\./, t);
    }
  }
  // 案1・案2 は書体の固有名（大文字で始まる語）を typography に書かない（U4）
  for (const i of [0, 1]) assert.doesNotMatch(MOCK_ART_VARIANTS[i].typography, /\b[A-Z]/, MOCK_ART_VARIANTS[i].typography);
});

test('T-U0-1e: designKnowledge の stub は署名だけ（本体は Unit K）', () => {
  assert.equal(typeof detectIndustries, 'function');
  assert.equal(typeof selectDesignKnowledge, 'function');
  // 既定引数（files = DESIGN_KNOWLEDGE）を除いた必須の引数の数
  assert.equal(detectIndustries.length, 1);
  assert.equal(selectDesignKnowledge.length, 2);
});

// ---------- 0.66.0 device=both のスマホ案（PLAN_0.66.0_PRESENT_BOTH_DEVICES） ----------
import * as C066 from '../../src/shared/ai/presentContract.ts';

test('0.66.0 スマホ案の path・タスク鍵・payload・device 判定・文書 ID の見分け', () => {
  assert.equal(C066.presentMobilePath('r1', 2), 'presentRuns/r1/presentVariants/m2');
  assert.equal(C066.presentMobileBlobPath('r1', 0, 3), 'presentRuns/r1/presentBlobs/m0-3');
  assert.equal(C066.presentMobileTaskKey('r1', 1, 4), 'present:r1:m1:4');
  const p = { kind: 'mobile', runId: 'run-0001', requestId: 'req-00000001', gen: 1, index: 1, attempt: 0 };
  assert.equal(C066.isPresentTaskPayload(p), true);
  assert.equal(C066.presentTaskKey(p), 'present:run-0001:m1:0');
  assert.equal(C066.presentTaskKey({ ...p, kind: 'variant' }), 'present:run-0001:v1:0', 'PC 案の鍵は変わらない');
  assert.equal(C066.isPresentTaskPayload({ ...p, index: 3 }), false);
  assert.equal(C066.isPresentTaskPayload({ ...p, extra: 1 }), false);
  assert.equal(C066.presentWantsMobile({ device: 'both' }), true);
  assert.equal(C066.presentWantsMobile({ device: 'pc' }), false);
  assert.equal(C066.presentWantsMobile({ device: 'mobile' }), false);
  assert.equal(C066.presentWantsMobile(null), false);
  assert.deepEqual(C066.presentVariantDocKind('0'), { kind: 'desktop', index: 0 });
  assert.deepEqual(C066.presentVariantDocKind('m2'), { kind: 'mobile', index: 2 });
  for (const bad of ['3', 'm3', 'mm0', '', '00', 'x1']) assert.equal(C066.presentVariantDocKind(bad), null, bad);
});
