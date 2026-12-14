// 手直しの HTML の取り込み・書き出し（IMPL_PLAN_STUDIO_HTML_IO U1。REQ §7.2・§7.3・§8.1。THREAT HIO-TEST-01・03〜08・16・17）。純関数。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  REFINE_CSP_META, REFINE_PARSE_LIMITS, buildExportFile, cspInvariantOk, embedForExport, hasNewDataUrl, injectRefineCsp, normalizeRefineImport, refineStoreGate, unembedForImport,
} from '../../src/shared/ai/studioRefineHtml.ts';
import { PRESENT_AFTER_CSP } from '../../src/shared/ai/presentContract.ts';
import { STUDIO_AI_HTML_MAX_BYTES } from '../../src/shared/ai/studioAiSaved.ts';
import { parseExportMark } from '../../src/shared/ai/studioRefine.ts';

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
// 1x1 の PNG と JPEG・WebP の最小の先頭（sniff が見るのは先頭だけ。中身は不問）
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'));
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const GIF = Uint8Array.from(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
const b64 = (b) => Buffer.from(b).toString('base64');
const S1 = sha256(PNG);
const S2 = sha256(JPG);
const FX = readFileSync(new URL('../fixtures/studio-refine/approved-home.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace('__SHA__', S1).replace('__SHA2__', S2);
const IMAGES = new Map([[S1, { mime: 'image/png', data: PNG }], [S2, { mime: 'image/jpeg', data: JPG }]]);
const KNOWN = new Set([S1, S2]);
const MARK = { rootRevision: 3, pageKey: 'a-home', k: 2, sha: 'b'.repeat(64) };

const norm = (h) => normalizeRefineImport(h);
const withBody = (body) => FX.replace('<main>', `<main>${body}`);
const reasonOf = async (h) => { const r = await norm(h); return r.ok ? 'ok' : r.reason; };

test('土台: CSP の meta は injectCspMeta（functions）と同じ出力・承認版の形の fixture は正規化しても 1 バイトも変わらない（往復の冪等・INV-HIO-2）', async () => {
  assert.equal(REFINE_CSP_META, `<meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}">`);
  // injectCspMeta（functions/src/present/sanitize.ts）の出力の形は `<meta http-equiv="Content-Security-Policy" content="${escAttr(csp)}">`（escAttr は PRESENT_AFTER_CSP に対して恒等）
  assert.ok(cspInvariantOk(FX));
  assert.deepEqual(refineStoreGate(FX), { ok: true });
  const r = await norm(FX);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.html, FX);
  assert.deepEqual(r.fixed, []);
  assert.equal(r.sha, sha256(FX));
  assert.equal(r.bytes, Buffer.byteLength(FX));
  assert.deepEqual(r.refs, [S1, S2].filter((s) => FX.indexOf(s) >= 0).sort((a, b) => FX.indexOf(a) - FX.indexOf(b)));
  assert.equal(r.contacts, 0);
});

test('HIO-TEST-01 / IO-01: script・on*・動く SVG・javascript:・iframe・base・外部 URL・target・フォームは unsafe-html＋codes で、html を返さない（大文字・実体参照・空白で崩した形も）', async () => {
  const bad = {
    script: '<script>alert(1)</script>', SCRIPT: '<SCRIPT >alert(1)</SCRIPT >', onclick: '<div onclick="x()">a</div>', ONCLICK: '<div OnClick = "x()">a</div>',
    animate: '<svg><animate attributeName="href" to="javascript:alert(1)"/></svg>', jsurl: '<img src="javascript:alert(1)">', jsurl2: '<img src=" jav&#x61;script:alert(1)">',
    iframe: '<iframe srcdoc="<script>1</script>"></iframe>', base: '<base href="https://evil.example/">', extimg: '<img src="https://evil.example/a.png">', extcss: '<div style="background:url(https://evil.example/a.png)">a</div>',
    importcss: '<style>@import url(https://evil.example/a.css);</style>', target: '<a href="#" target="_blank">x</a>', embed: '<embed src="#">', objectTag: '<object data="#"></object>', svgdata: '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">',
  };
  for (const [k, v] of Object.entries(bad)) {
    const r = await norm(withBody(v));
    assert.equal(r.ok, false, k);
    assert.ok(['unsafe-html', 'image-new'].includes(r.reason), `${k}: ${r.reason}`);
    assert.equal('html' in r, false, `${k}: 落ちた物は html を返さない（HIO-TEST-03）`);
  }
  const r = await norm(withBody('<script>1</script><div onclick="x()">'));
  assert.ok(r.codes.includes('script') && r.codes.includes('event-handler'));
  assert.equal(r.reason, 'unsafe-html');
  // meta refresh は S-2 で http-equiv ごと消える（拒否ではなく自動で直す）。結果に refresh は残らない
  const m = await norm(FX.replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta http-equiv="refresh" content="0;url=https://evil.example/">'));
  assert.equal(m.ok, true); assert.ok(!/refresh/i.test(m.html)); assert.ok(m.fixed.includes('meta-http-equiv')); assert.equal(m.html, FX);
});

test('S-2 / AC-HIO-07 / IO-02: コメント・他の CSP・link・読めない < を直して fixed に返し、CSP の meta はちょうど 1 つ（完全一致）', async () => {
  const h = FX.replace('<body class="bg-white">', '<body class="bg-white"><!-- メモ --><link rel="stylesheet" href="https://x/a.css"><meta http-equiv="Content-Security-Policy" content="default-src *"><p>1 < 2 と <3 と <.</p>');
  const r = await norm(h);
  assert.equal(r.ok, true, JSON.stringify(r));
  for (const f of ['comment', 'link', 'meta-http-equiv', 'unreadable-lt']) assert.ok(r.fixed.includes(f), f);
  assert.ok(r.html.includes('1 &lt; 2 と &lt;3 と &lt;.'));
  assert.equal(r.html.split('Content-Security-Policy').length - 1, 1);
  assert.ok(!r.html.includes('メモ') && !/<link/i.test(r.html));
  assert.ok(cspInvariantOk(r.html));
  // 閉じ忘れのコメントも文字になる（後ろを黙って消さない）
  const u = await norm(withBody('<!-- 閉じない <p>続き</p>'));
  assert.equal(u.ok, true); assert.ok(u.html.includes('&lt;!-- 閉じない <p>続き</p>'));
});

test('P-5: charset は書き換えない（utf-8 の大小・引用符は不問、それ以外は shape、無ければ足さない）', async () => {
  assert.equal((await norm(FX.replace('<meta charset="utf-8">', "<meta charset='UTF-8'>"))).ok, true);
  assert.equal(await reasonOf(FX.replace('<meta charset="utf-8">', '<meta charset="shift_jis">')), 'shape');
  const none = await norm(FX.replace('<meta charset="utf-8">', ''));
  assert.equal(none.ok, true); assert.ok(!/charset/i.test(none.html));
});

test('HIO-TEST-04 / IO: CSP の不変条件 — 2 つ・弱い CSP・body 内・head 無し・head が先頭でない・style の中の偽の head → 結果は必ず 1 つ・head の最初・完全一致', async () => {
  const cases = {
    two: FX.replace('<meta charset="utf-8">', REFINE_CSP_META.replace('none', 'self') + '<meta charset="utf-8">'),
    weak: FX.replace(PRESENT_AFTER_CSP, "default-src *"),
    inBody: FX.replace(REFINE_CSP_META, '').replace('<body class="bg-white">', '<body class="bg-white">' + REFINE_CSP_META),
    noHead: '<!DOCTYPE html><html><body><p>こんにちは</p></body></html>',
    noHtml: '<p>こんにちは</p>',
    bodyFirst: '<!DOCTYPE html><html><body><p>x</p><head><title>t</title></head></body></html>',
    fakeHeadInStyle: '<style><head></style><p>こんにちは</p>',
    divBeforeHead: '<div>a</div><head><title>t</title></head><p>b</p>',
    htmlOnly: '<html><p>a</p></html>',
  };
  for (const [k, v] of Object.entries(cases)) {
    const r = await norm(v);
    assert.equal(r.ok, true, `${k}: ${JSON.stringify(r)}`);
    assert.ok(cspInvariantOk(r.html), k);
    assert.equal(r.html.split('Content-Security-Policy').length - 1, 1, k);
    assert.equal(r.html.split(PRESENT_AFTER_CSP).length - 1, 1, k);
    assert.ok(r.fixed.includes('csp'), k);
    // CSP の meta は文書の最初のタグか、DOCTYPE・html の直後の head の先頭
    assert.match(r.html, /^\s*(?:<!doctype[^>]*>\s*)?(?:<html[^>]*>\s*)?<head[^>]*>(?:<meta http-equiv="Content-Security-Policy")/i, k);
  }
  // 不変条件を壊した HTML は、保存の直前の関所で no-csp
  for (const broken of [FX.replace(REFINE_CSP_META, ''), FX.replace(PRESENT_AFTER_CSP, 'default-src *'), FX.replace('<meta charset="utf-8">', REFINE_CSP_META + '<meta charset="utf-8">'), FX.replace(REFINE_CSP_META, '<meta charset="utf-8">' + REFINE_CSP_META).replace('<meta charset="utf-8"><meta name="viewport"', '<meta name="viewport"'),
    '<html><body>' + REFINE_CSP_META + '</body></html>']) {
    assert.equal(cspInvariantOk(broken), false);
    const g = refineStoreGate(broken);
    assert.equal(g.ok, false); assert.equal(g.reason, 'no-csp');
  }
  assert.equal(cspInvariantOk(42), false);
  assert.equal(injectRefineCsp('<p>a</p>'), '<head>' + REFINE_CSP_META + '</head><p>a</p>');
});

test('HIO-TEST-05 / IO-05: data: は属性の値と CSS の url() だけ見る — png・svg・font・text/html は拒否、data:, と本文の "data:" は許す、空白・実体参照・CSS の \\ で崩した形も', async () => {
  const bg = (v) => `<div style="${v}">x</div>`;
  const cases = {
    png: ['<img src="data:image/png;base64,' + b64(PNG) + '">', 'image-new'],
    jpegBg: [bg(`background:url(data:image/jpeg;base64,${b64(JPG)})`), 'image-new'],
    quotedBg: [bg(`background:url('data:image/png;base64,${b64(PNG)}')`), 'image-new'],
    svg: ['<img src="data:image/svg+xml;utf8,<svg/>">', 'unsafe-html'],
    htmlData: ['<img src="data:text/html,<b>">', 'unsafe-html'],
    fontInStyle: ['<style>@font-face{font-family:f;src:url(data:font/woff2;base64,AAAA)}</style>', 'image-new'],
    cssEscape: [bg('background:u\\72l(da\\74 a:image/png;base64,' + b64(PNG) + ')'), 'image-new'],
    entity: [`<img src="d&#97;ta:image/png;base64,${b64(PNG)}">`, 'unsafe-html'],
    imageSet: [bg(`background-image:image-set(&quot;data:image/png;base64,${b64(PNG)}&quot; 1x)`), 'image-new'],
    srcset: ['<img srcset="data:image/png;base64,' + b64(PNG) + ' 1x" src="data:,">', 'unsafe-html'],
  };
  for (const [k, [v, reason]] of Object.entries(cases)) assert.equal(await reasonOf(withBody(v)), reason, k);
  const ok = await norm(withBody('<p>data: x と data:image/png の説明</p><img src="data:," alt="">'));
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(hasNewDataUrl(FX), false);
  assert.equal(hasNewDataUrl(withBody('<p title="data:text/plain,a">x</p>')), true);
});

test('HIO-TEST-05 / SO-SEC-HIO-05: 根の版の sha の参照だけが refs に出る（存在の確認は callable）。data-pimg の sha でない値は参照ではない', async () => {
  const r = await norm(withBody('<img data-pimg="' + 'c'.repeat(64) + '" src="data:," alt=""><img data-pimg="12" src="data:," alt="">'));
  assert.equal(r.ok, true);
  assert.ok(r.refs.includes('c'.repeat(64)) && r.refs.includes(S1) && !r.refs.includes('12'));
});

test('HIO-TEST-06 / IO-05: 埋め込み画像を参照に戻す — 一致すれば戻る（data-pimg が消えていても）。1 バイト違い・GIF・SVG・上限超・不正な base64・別の sha は戻さない', async () => {
  const mk = (data, extra = ' data-pimg="' + S1 + '"') => `<img${extra} src="data:image/png;base64,${data}" alt="">`;
  const target = (h) => `<p>a</p>${h}<p>b</p>`;
  // 一致
  let r = await unembedForImport(target(mk(b64(PNG))), KNOWN);
  assert.equal(r.restored, 1); assert.equal(r.html, target(`<img data-pimg="${S1}" src="data:," alt="">`));
  // data-pimg 無し → sha から足し直す
  r = await unembedForImport(target(mk(b64(PNG), '')), KNOWN);
  assert.equal(r.restored, 1); assert.equal(r.html, target(`<img src="data:," alt="" data-pimg="${S1}">`));
  // 別の sha を名乗っていても、バイト列が正
  r = await unembedForImport(target(mk(b64(PNG), ` data-pimg="${'d'.repeat(64)}"`)), KNOWN);
  assert.ok(r.html.includes(`data-pimg="${S1}"`) && !r.html.includes('d'.repeat(64)));
  // 背景
  const bgHtml = `<div style="color:red;background:url(data:image/jpeg;base64,${b64(JPG)}) center">x</div>`;
  r = await unembedForImport(bgHtml, KNOWN);
  assert.equal(r.restored, 1); assert.equal(r.html, `<div style="color:red;background:none center" data-pbg="${S2}">x</div>`);
  // 書き出しが足した宣言は外す（style が空になれば属性ごと）
  r = await unembedForImport(`<div style="color:red;background-image:url(data:image/jpeg;base64,${b64(JPG)})">x</div><p data-pbg="${S2}" style="background-image:url(data:image/jpeg;base64,${b64(JPG)})">y</p>`, KNOWN);
  assert.equal(r.restored, 2); assert.equal(r.html, `<div style="color:red" data-pbg="${S2}">x</div><p data-pbg="${S2}">y</p>`);
  // 戻さない
  const bad = {
    oneByte: mk(b64(Uint8Array.from([...PNG.slice(0, 20), PNG[20] ^ 1, ...PNG.slice(21)]))), gif: mk(b64(GIF)), pngDeclaredButGif: mk(b64(GIF)), garbage: mk('AAAA!!!!'),
    notCanonical: mk(b64(PNG).replace(/=*$/, '') + '='.repeat(0) + '\n'), unknownSha: mk(b64(WEBP)),
    svg: '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">',
  };
  for (const [k, v] of Object.entries(bad)) {
    const res = await unembedForImport(target(v), KNOWN);
    assert.equal(res.restored, 0, k); assert.equal(res.html, target(v), k);
    assert.equal(await reasonOf(withBody(res.html)), k === 'svg' ? 'unsafe-html' : 'image-new', k);
  }
  // 上限超（1 枚 300KB 超）は戻さない
  const bigPng = Uint8Array.from([...PNG, ...new Uint8Array(STUDIO_IMAGE_LIMITS_EACH).fill(1)]);
  const bigRes = await unembedForImport(target(mk(b64(bigPng))), new Set([sha256(bigPng)]));
  assert.equal(bigRes.restored, 0);
  // 1 バイトも変えずに戻すと、取り込みは通る
  const back = await unembedForImport(withBody(target(mk(b64(PNG)))), KNOWN);
  assert.equal((await norm(back.html)).ok, true);
});
const STUDIO_IMAGE_LIMITS_EACH = 300 * 1024;

test('往復の冪等（AC-HIO-06）: unembed(embed(x)) === x、normalize(x).html === x、書き出し → 手を入れず取り込み → 同じ sha', async () => {
  const e = embedForExport(FX, IMAGES);
  assert.equal(e.embedded, 2); assert.deepEqual(e.missing, []);
  assert.ok(e.html.includes(`data:image/png;base64,${b64(PNG)}`) && e.html.includes(`url(data:image/jpeg;base64,${b64(JPG)})`));
  assert.ok(e.html.length > FX.length);
  const u = await unembedForImport(e.html, KNOWN);
  assert.equal(u.restored, 2); assert.equal(u.html, FX);
  // 画像が無い sha はそのまま
  const m = embedForExport(FX, new Map([[S1, IMAGES.get(S1)]]));
  assert.equal(m.embedded, 1); assert.deepEqual(m.missing, [S2]);
  // 書き出し → 取り込み
  const ex = buildExportFile(FX, MARK, IMAGES);
  assert.equal(ex.ok, true, JSON.stringify(ex));
  const imp = await norm((await unembedForImport(ex.text, KNOWN)).html);
  assert.equal(imp.ok, true, JSON.stringify(imp));
  assert.equal(imp.html, FX); assert.equal(imp.sha, sha256(FX)); assert.deepEqual(imp.fixed, []);
  // 画像を埋め込まない書き出しでも同じ
  const ex2 = buildExportFile(FX, MARK);
  assert.equal((await norm(ex2.text)).html, FX);
});

test('HIO-TEST-16 / AC-HIO-22 / IO-07: 書き出しのファイルは UTF-8・BOM なし・CSP の直後に印・pid・会社名・uid を含まない', () => {
  const ex = buildExportFile(FX, MARK);
  assert.equal(ex.ok, true);
  assert.ok(!ex.text.startsWith('\ufeff'));
  assert.ok(ex.text.includes(REFINE_CSP_META + '<meta name="afro-studio-export" content="v1;r3;a-home;2;' + 'b'.repeat(64) + '">'));
  assert.deepEqual(parseExportMark(ex.text), MARK);
  assert.equal(ex.bytes, Buffer.byteLength(ex.text, 'utf8'));
  for (const forbidden of ['proj-', 'pid', 'uid', '株式会社', '@example', 'companyName']) assert.ok(!ex.text.includes(forbidden), forbidden);
  assert.ok(ex.text.includes('<style>') && ex.text.includes('charset'));
});

test('HIO-TEST-17: 検査に落ちる保存物は書き出されない', () => {
  for (const bad of [FX.replace('<main>', '<main><script>1</script>'), FX.replace(REFINE_CSP_META, ''), FX.replace('<main>', '<main><img src="data:image/png;base64,' + b64(PNG) + '">'), '']) {
    const r = buildExportFile(bad, MARK);
    assert.equal(r.ok, false); assert.equal('text' in r, false);
  }
  assert.throws(() => buildExportFile(FX, { ...MARK, pageKey: 'bad key' }));
});

test('HIO-TEST-08 / IO-04: U+FFFD・NUL・孤立サロゲート・空・型違い → shape。保存する物＝検査した物（sha は返した html のもの）', async () => {
  for (const [k, v] of Object.entries({ fffd: withBody('a\ufffdb'), nul: withBody('a\u0000b'), lone: withBody('a\ud800b'), loneLow: withBody('a\udc00b'), empty: '', blank: '  \n ', num: 5, nul2: null })) assert.equal(await reasonOf(v), 'shape', k);
  const pair = await norm(withBody('絵文字 \ud83d\ude00 OK'));
  assert.equal(pair.ok, true);
  const r = await norm(withBody('<!-- c --><p>1 < 2</p>'));
  assert.equal(r.sha, sha256(r.html)); assert.equal(r.bytes, Buffer.byteLength(r.html));
  assert.deepEqual(refineStoreGate(r.html), { ok: true });
});

test('S-8 / HIO-TEST-07: 300KB+1 バイトは正規化の前に too-large（日本語は 3 バイト）。正規化後に超えても too-large。ちょうど上限は通る', async () => {
  const pad = (n) => 'a'.repeat(n);
  const head = FX.replace('<p>連絡先は', '<p>');
  assert.equal(await reasonOf(pad(STUDIO_AI_HTML_MAX_BYTES + 1)), 'too-large');
  assert.equal(await reasonOf(head.replace('<main>', '<main><p>' + 'あ'.repeat(Math.ceil(STUDIO_AI_HTML_MAX_BYTES / 3)) + '</p>')), 'too-large');
  const base = Buffer.byteLength(head);
  const exact = head.replace('<main>', '<main>' + pad(STUDIO_AI_HTML_MAX_BYTES - base));
  assert.equal(Buffer.byteLength(exact), STUDIO_AI_HTML_MAX_BYTES);
  assert.equal((await norm(exact)).ok, true);
  assert.equal(await reasonOf(exact + 'a'), 'too-large');
  // 10MB は検査・走査に入る前に落ちる
  const t = Date.now();
  assert.equal(await reasonOf('<'.repeat(10 * 1024 * 1024)), 'too-large');
  assert.ok(Date.now() - t < 500);
});

test('HIO-TEST-07 / P-12: 最悪形（300KB）で正規化＋検査が 2 秒以内（落ちる形は too-complex・通る形は通る）', async () => {
  const L = REFINE_PARSE_LIMITS;
  const shell = (body) => `<!DOCTYPE html><html><head>${REFINE_CSP_META}</head><body>${body}</body></html>`;
  const fill = (s, n) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
  const MAX = STUDIO_AI_HTML_MAX_BYTES - 400;
  const shapes = {
    tagsAtLimit: shell('<b>'.repeat(2900) + 'x'.repeat(MAX - 8700)),
    tagsLowOverLimit: shell(fill('<b>', 50_000) + 'x'.repeat(MAX - 150_000)),
    longText: shell('<p>' + 'a.'.repeat(140_000) + '</p>'),
    longAlt: shell('<img alt="' + 'a.'.repeat(140_000) + '" src="data:,">'),
    digits: shell('<p>' + '1'.repeat(290_000) + '</p>'),
    tagsOverLimit: shell(fill('<b>', MAX)),
    manyAttrs: shell(`<div ${Array.from({ length: 10_000 }, (_, i) => `a${i}=1`).join(' ')}>x</div>`),
    unclosedQuotes: shell(fill('<a "', MAX)),
    unclosedQuoteTail: shell('<a href="x>' + fill('<i ', MAX - 20)),
    ltRun: shell(fill('<', MAX)),
    ltAndQuotes: shell(fill('<a " <b \' ', MAX)),
    unclosedComments: shell(fill('<!-- ', MAX)),
    unclosedSelects: shell(fill('<select><option>a', MAX)),
    selectsAtLimit: shell('<select><option>a'.repeat(L.maxSelect) + 'x'.repeat(MAX - 20 * L.maxSelect)),
    longSpaces: shell('<a' + ' '.repeat(MAX) + 'href="#">x</a>'),
    spacesUnderLimit: shell(fill('<a' + ' '.repeat(L.maxWhitespaceRun - 2) + 'href="#">x</a>', MAX)),
    manyTextareas: shell(fill('<textarea>a<b>', MAX)),
    tagsWithQuotes: shell(fill('<a title=">" href="#">', MAX)),
    manyInputs: shell(fill('<input type="text" placeholder="a">', MAX)),
    deepStyle: shell(fill('<style>.a{}', MAX)),
    metas: shell(fill('<meta http-equiv="x">', MAX)),
  };
  const out = [];
  for (const [k, v] of Object.entries(shapes)) {
    assert.ok(Buffer.byteLength(v) <= STUDIO_AI_HTML_MAX_BYTES, `${k}: ${Buffer.byteLength(v)}`);
    const t = performance.now();
    const r = await norm(v);
    const ms = Math.round(performance.now() - t);
    out.push(`${k}=${ms}ms:${r.ok ? 'ok' : r.reason}`);
    assert.ok(ms < 2000, `${k}: ${ms}ms`);
    assert.equal(typeof r.ok, 'boolean');
    const t2 = performance.now(); refineStoreGate(v); assert.ok(performance.now() - t2 < 2000, `gate ${k}`);
  }
  console.log('worst-case:', out.join(' '));
  assert.equal(await reasonOf(shapes.tagsOverLimit), 'too-complex');
  assert.equal(await reasonOf(shapes.longSpaces), 'too-complex');
});

test('HIO-TEST-07: <select の数の上限（maxSelect ちょうどは通り、maxSelect+1 は未閉じでも正規化の前に too-complex）', async () => {
  const L = REFINE_PARSE_LIMITS;
  const shell = (body) => `<!DOCTYPE html><html><head>${REFINE_CSP_META}</head><body>${body}</body></html>`;
  assert.equal(await reasonOf(shell('<select><option>a'.repeat(L.maxSelect))) === 'too-complex', false);
  assert.equal(await reasonOf(shell('<select><option>a'.repeat(L.maxSelect + 1))), 'too-complex');
  assert.equal(await reasonOf(shell('<SELECT>'.repeat(L.maxSelect + 1))), 'too-complex');
  assert.equal(await reasonOf(shell('<selector>'.repeat(L.maxSelect + 1))) === 'too-complex', false); // select で始まる別のタグ名は数えない
});

test('S-1: 読めない < の判定は検査と同じ文法 — 引用符の入れ子・> を含む属性値・大文字のタグを正しく読む（読み違えて通さない）', async () => {
  const r = await norm(withBody('<A TITLE=\'a>b\' data-x="<b>">c</A><p>1<2</p>'));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.html.includes('data-x="<b>"') && r.html.includes('1&lt;2'));
  // タグ名の直後に引用符がある・閉じない引用符の後ろにも > がある
  const q = await norm(withBody('<div class="a>b">x</div><p title="unclosed>y</p>'));
  assert.equal(q.ok, true, JSON.stringify(q));
  assert.ok(cspInvariantOk(q.html));
});

test('連絡先の検出: 置き換えず件数だけ返す（C-06・NC-HIO-10）', async () => {
  const r = await norm(withBody('<p>電話 03-1234-5678 / info@example.com</p>'));
  assert.equal(r.ok, true);
  assert.ok(r.contacts >= 2); assert.ok(r.html.includes('03-1234-5678'));
});

test('S-3: <a href="javascript:…"> は自動で # になる（危険なリンクは直せる＝拒否しない）。画像・その他の属性の javascript: は拒否のまま', async () => {
  const r = await norm(withBody('<a href="javascript:alert(1)">x</a>'));
  assert.equal(r.ok, true); assert.ok(!/javascript/i.test(r.html)); assert.ok(r.fixed.includes('links'));
});

test('neutralize: リンクとフォームの部品は自動で飾りになる（S-3・S-4）。生成の経路と同じ関数', async () => {
  const r = await norm(withBody('<a href="https://evil.example/x">l</a><form action="/x"><input type="text" placeholder="氏名"><button type="submit">送る</button></form>'));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.fixed.includes('links') && r.fixed.includes('form-controls'));
  assert.ok(!/evil\.example/.test(r.html) && !/<form|<input/i.test(r.html));
});
