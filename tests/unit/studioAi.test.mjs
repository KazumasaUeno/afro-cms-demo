// デザインスタジオ AI（U1）: pageKey・nodeHash・印の既定・3 案の方向・保存形の検査（THREAT T-09 C-09a/c・TEST-09）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  STUDIO_AI_DEFAULT_ON, isStudioAiPageKey, studioDefaultOn, studioNodeHash, studioPageCanon, studioTargetOn,
} from '../../src/shared/ai/studioAiPage.ts';
import { STUDIO_AI_DIRECTIONS, STUDIO_AI_VARIANT_IDS, isStudioAiVariantId, studioDirectionOf } from '../../src/shared/ai/studioAiVariants.ts';
import { STUDIO_AI_HTML_MAX_BYTES, checkStudioAiHtml, validateStudioSavedVariant } from '../../src/shared/ai/studioAiSaved.ts';
import { PRESENT_AFTER_CSP } from '../../src/shared/ai/presentContract.ts';
import { FRAME_SANDBOX, frameAttrs } from '../../src/features/present/live/presentLiveModel.ts';
import { SITEMAP_NODE_ID_RE } from '../../src/shared/ai/sitemapRules.ts';

// ---------- pageKey ----------
test('pageKey: a- 側の ID だけ（境界・型・b- は不可）', () => {
  for (const ok of ['a-home', 'a-x', 'a-' + 'z'.repeat(40), 'a-lm3k9x', 'a-1-2-3']) assert.equal(isStudioAiPageKey(ok), true, ok);
  for (const ng of ['', 'a-', 'b-home', 'home', 'a-' + 'z'.repeat(41), 'A-home', 'a-HOME', 'a_home', 'a-ho me', 'a-home\n', '../a-home', 'a-ho/me', null, undefined, 1, {}, ['a-home']]) {
    assert.equal(isStudioAiPageKey(ng), false, String(ng));
  }
  // サイトマップの ID 規則の a- 側と同じ集合（片方だけ変わったら気づく）
  for (const k of ['a-home', 'a-x', 'a-' + 'z'.repeat(40), 'a-', 'a-' + 'z'.repeat(41), 'a-Q']) {
    assert.equal(isStudioAiPageKey(k), SITEMAP_NODE_ID_RE.test(k) && k.startsWith('a-'), k);
  }
});

// ---------- 印の既定 ----------
test('印の既定: home/section/new/cta は on・page は off・知らない kind は off', () => {
  assert.deepEqual({ ...STUDIO_AI_DEFAULT_ON }, { home: true, section: true, new: true, cta: true, page: false });
  for (const k of ['home', 'section', 'new', 'cta']) assert.equal(studioDefaultOn(k), true, k);
  assert.equal(studioDefaultOn('page'), false);
  for (const k of ['', 'toString', '__proto__', 'constructor', undefined, null, 3]) assert.equal(studioDefaultOn(k), false, String(k));
});

test('印: overrides は「既定と違う値だけ」。旧データ（文書なし・overrides なし・壊れた値）は既定', () => {
  assert.equal(studioTargetOn('page', 'a-p', { 'a-p': true }), true);
  assert.equal(studioTargetOn('home', 'a-home', { 'a-home': false }), false);
  // 旧データ: 印の文書が無い
  for (const o of [undefined, null, {}, [], 'x', 5]) {
    assert.equal(studioTargetOn('home', 'a-home', o), true);
    assert.equal(studioTargetOn('page', 'a-p', o), false);
  }
  // boolean でない値は無視して既定
  assert.equal(studioTargetOn('page', 'a-p', { 'a-p': 'true' }), false);
  assert.equal(studioTargetOn('cta', 'a-c', { 'a-c': null }), true);
  // 他ページの値・プロトタイプは効かない
  assert.equal(studioTargetOn('page', 'a-p', { 'a-q': true }), false);
  assert.equal(studioTargetOn('page', 'toString', {}), false);
});

// ---------- nodeHash ----------
const node = (id, label, path, kind = 'page', reason, x = 0) => ({ id, position: { x, y: 0 }, data: { label, path, kind, ...(reason === undefined ? {} : { reason }) } });
const AFTER = {
  nodes: [node('a-home', 'トップ', '/', 'home', '入口'), node('a-news', 'お知らせ', '/news', 'section'), node('a-faq', 'よくある質問', '/faq'), node('a-x', '別', '/x')],
  edges: [{ id: 'e1', source: 'a-home', target: 'a-news' }, { id: 'e2', source: 'a-home', target: 'a-faq' }, { id: 'e3', source: 'a-x', target: 'a-faq' }],
};
const clone = (o) => JSON.parse(JSON.stringify(o));

test('nodeHash: 64 桁 hex・決定的・node:crypto の sha256 と同じ（サーバーと画面で同じ値）', async () => {
  const canon = studioPageCanon(AFTER, 'a-home');
  assert.deepEqual(canon, { v: 1, id: 'a-home', label: 'トップ', path: '/', kind: 'home', reason: '入口', children: [{ label: 'お知らせ', path: '/news' }, { label: 'よくある質問', path: '/faq' }] });
  const h = await studioNodeHash(AFTER, 'a-home');
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, await studioNodeHash(clone(AFTER), 'a-home'));
  // 正規形のキー順で sha256（canonicalJson はキーを辞書順に並べる）
  const expected = createHash('sha256').update(
    '{"children":[{"label":"お知らせ","path":"/news"},{"label":"よくある質問","path":"/faq"}],"id":"a-home","kind":"home","label":"トップ","path":"/","reason":"入口","v":1}',
  ).digest('hex');
  assert.equal(h, expected);
});

test('nodeHash: position・他ページの変更・無関係な接続では変わらない／id 以外の中身・子の追加・順序で変わる', async () => {
  const base = await studioNodeHash(AFTER, 'a-home');
  const moved = clone(AFTER); moved.nodes[0].position = { x: 999, y: -5 }; moved.nodes[1].position.x = 5;
  assert.equal(await studioNodeHash(moved, 'a-home'), base, '配置を動かしただけでは変わらない');
  const other = clone(AFTER); other.nodes[3].data.label = '別のページを直した'; other.edges.push({ id: 'e9', source: 'a-x', target: 'a-news' });
  assert.equal(await studioNodeHash(other, 'a-home'), base, '他のページの変更だけでは変わらない（AC-13）');
  const edit = (fn) => { const c = clone(AFTER); fn(c); return studioNodeHash(c, 'a-home'); };
  const variants = [
    await edit((c) => { c.nodes[0].data.label = 'トップページ'; }),
    await edit((c) => { c.nodes[0].data.path = '/top'; }),
    await edit((c) => { c.nodes[0].data.kind = 'section'; }),
    await edit((c) => { c.nodes[0].data.reason = '入口です'; }),
    await edit((c) => { c.nodes[1].data.label = 'ニュース'; }), // 子の名前
    await edit((c) => { c.edges.push({ id: 'e8', source: 'a-home', target: 'a-x' }); }), // 子の追加
    await edit((c) => { c.edges.reverse(); }), // 子の順序
  ];
  for (const v of variants) assert.notEqual(v, base);
  assert.equal(new Set([base, ...variants]).size, variants.length + 1, '変更ごとに違う値');
});

test('nodeHash: reason なしの旧データは ""（あり・なしで割れない）／ノードが無ければ null／端の無い接続は数えない', async () => {
  const a = { nodes: [node('a-p', 'P', '/p')], edges: [] };
  const b = { nodes: [node('a-p', 'P', '/p', 'page', '')], edges: [] };
  assert.equal(await studioNodeHash(a, 'a-p'), await studioNodeHash(b, 'a-p'));
  assert.equal(await studioNodeHash(a, 'a-nope'), null);
  assert.equal(studioPageCanon(a, 'a-nope'), null);
  const dangling = { nodes: [node('a-p', 'P', '/p')], edges: [{ id: 'e', source: 'a-p', target: 'a-gone' }] };
  assert.equal(await studioNodeHash(dangling, 'a-p'), await studioNodeHash(a, 'a-p'));
  // 型の崩れた旧データでも落ちない
  const weird = { nodes: [{ id: 'a-p', data: { label: 5, path: null } }], edges: [] };
  assert.deepEqual(studioPageCanon(weird, 'a-p'), { v: 1, id: 'a-p', label: '', path: '', kind: '', reason: '', children: [] });
});

// ---------- 3 案の方向 ----------
test('3 案の方向: 案 id は minimal/creative/premium の固定・方向は互いに違い・不変・知らない id は null', () => {
  assert.deepEqual([...STUDIO_AI_VARIANT_IDS], ['minimal', 'creative', 'premium']);
  assert.deepEqual(Object.keys(STUDIO_AI_DIRECTIONS), ['minimal', 'creative', 'premium']);
  for (const id of STUDIO_AI_VARIANT_IDS) {
    const d = studioDirectionOf(id);
    assert.equal(d.id, id);
    assert.ok(['light', 'tinted', 'dark'].includes(d.background));
    assert.ok(['sans', 'serif', 'rounded'].includes(d.font));
    assert.ok(['low', 'mid', 'high'].includes(d.motion));
    assert.ok(d.mood.length > 0 && d.mood.length <= 200);
  }
  assert.equal(new Set(STUDIO_AI_VARIANT_IDS.map((i) => STUDIO_AI_DIRECTIONS[i].background)).size, 3, '背景の役割は 3 案で違う');
  assert.equal(new Set(STUDIO_AI_VARIANT_IDS.map((i) => STUDIO_AI_DIRECTIONS[i].accent)).size, 3, 'アクセントの役割は 3 案で違う');
  assert.equal(studioDirectionOf('minimal').background, 'light');
  assert.equal(studioDirectionOf('premium').background, 'dark');
  assert.throws(() => { 'use strict'; STUDIO_AI_DIRECTIONS.minimal.font = 'sans'; }, TypeError, '固定（書き換えられない）');
  for (const bad of ['', 'Minimal', 'toString', undefined, null, 1]) { assert.equal(studioDirectionOf(bad), null); assert.equal(isStudioAiVariantId(bad), false); }
});

// ---------- 保存形（C-09a） ----------
const GOOD = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><meta charset="utf-8"><style>body{background:#fff;color:#111}.a{background:url(data:image/png;base64,AAAA)}</style></head><body><h1 class="a">見出し</h1><a href="#">詳細</a><img src="data:," data-pimg="p1" alt=""><img src="data:image/png;base64,onAb=="></body></html>`;
const docOf = async (html, over = {}) => ({
  variant: 'minimal', slot: 'a', html, bytes: Buffer.byteLength(html, 'utf8'), htmlSha256: createHash('sha256').update(html).digest('hex'), ...over,
});

test('保存形: 正しい文書は通る（data URL の base64 に on…= があっても誤検出しない）', async () => {
  const r = await validateStudioSavedVariant(await docOf(GOOD));
  assert.deepEqual(r, { ok: true, codes: [] });
  assert.deepEqual(checkStudioAiHtml(GOOD), []);
});

test('保存形: 保存後に改ざんした HTML を拒否（script・on*・外部 URL・iframe・javascript:・CSP 抜け）', async () => {
  const tamper = {
    script: [GOOD.replace('<body>', '<body><script>alert(1)</script>'), 'script'],
    'script 大文字': [GOOD.replace('<body>', '<body><SCRIPT SRC=x></SCRIPT >'), 'script'],
    'on 属性': [GOOD.replace('<h1 ', '<h1 onclick="x()" '), 'event-handler'],
    'on 属性（引用なし）': [GOOD.replace('<h1 ', '<h1 onmouseover=x() '), 'event-handler'],
    'a の外部 href': [GOOD.replace('href="#"', 'href="https://evil.example/"'), 'external-url'],
    '外部画像': [GOOD.replace('src="data:,"', 'src="https://evil.example/p.png"'), 'external-url'],
    'プロトコル相対': [GOOD.replace('src="data:,"', 'src="//evil.example/p.png"'), 'external-url'],
    'srcset の外部': [GOOD.replace('<h1 ', '<img srcset="data:, 1x, https://e.example/a.png 2x"><h1 '), 'external-url'],
    'css の外部 url': [GOOD.replace('url(data:image/png;base64,AAAA)', 'url(https://evil.example/a.png)'), 'external-url'],
    '@import': [GOOD.replace('body{', '@import "https://e.example/x.css";body{'), 'external-url'],
    'style 属性の外部 url': [GOOD.replace('<h1 ', '<h1 style="background:url(//e.example/a)" '), 'external-url'],
    'javascript:': [GOOD.replace('href="#"', 'href="java\tscript:alert(1)"'), 'js-url'],
    iframe: [GOOD.replace('<body>', '<body><iframe src="data:,"></iframe>'), 'bad-tag'],
    object: [GOOD.replace('<body>', '<body><object data="#"></object>'), 'bad-tag'],
    base: [GOOD.replace('<head>', '<head><base href="#">'), 'bad-tag'],
    link: [GOOD.replace('<head>', '<head><link rel="stylesheet" href="#">'), 'bad-tag'],
    'meta refresh': [GOOD.replace('<head>', '<head><meta http-equiv="refresh" content="0;url=#">'), 'bad-tag'],
    '読めない <': [GOOD.replace('<h1', '<<h1').replace('</h1>', '</h1><1'), 'unreadable-lt'],
    'CSP の meta 抜け': [GOOD.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''), 'no-csp'],
  };
  for (const [name, [html, code]] of Object.entries(tamper)) {
    const r = await validateStudioSavedVariant(await docOf(html));
    assert.equal(r.ok, false, name);
    assert.ok(r.codes.includes(code), `${name}: ${r.codes}`);
  }
});

test('保存形: 形・大きさ・ハッシュ・bytes の不一致を拒否（改ざんは hash と bytes でも分かる）', async () => {
  const ok = await docOf(GOOD);
  const code = async (d) => (await validateStudioSavedVariant(d)).codes;
  assert.deepEqual(await validateStudioSavedVariant(null), { ok: false, codes: ['shape'] });
  assert.deepEqual(await validateStudioSavedVariant('x'), { ok: false, codes: ['shape'] });
  assert.ok((await code({ ...ok, variant: 'bold' })).includes('variant'));
  assert.ok((await code({ ...ok, slot: 'c' })).includes('slot'));
  assert.ok((await code({ ...ok, html: '' })).includes('html-type'));
  assert.ok((await code({ ...ok, html: 5 })).includes('html-type'));
  assert.ok((await code({ ...ok, bytes: ok.bytes + 1 })).includes('bytes-mismatch'));
  assert.ok((await code({ ...ok, htmlSha256: 'a'.repeat(64) })).includes('hash-mismatch'));
  assert.ok((await code({ ...ok, htmlSha256: undefined })).includes('hash-mismatch'));
  // script を足しただけ（hash・bytes は元のまま）→ 3 つとも検出
  const forged = { ...ok, html: GOOD.replace('<body>', '<body><script>1</script>') };
  const fc = await code(forged);
  assert.ok(['hash-mismatch', 'bytes-mismatch', 'script'].every((c) => fc.includes(c)), fc.join());
  // 大きさ: 上限ちょうどは通る（pad で調整）・1 バイト超は拒否。バイト数で数える（日本語 3 バイト）
  const pad = (n) => GOOD.replace('</body>', `<p>${'あ'.repeat(Math.floor(n / 3))}</p></body>`);
  const big = pad(STUDIO_AI_HTML_MAX_BYTES + 3);
  assert.ok(Buffer.byteLength(big) > STUDIO_AI_HTML_MAX_BYTES);
  assert.ok((await code(await docOf(big))).includes('too-large'));
  const edge = GOOD.replace('</body>', `<p>${'a'.repeat(STUDIO_AI_HTML_MAX_BYTES - Buffer.byteLength(GOOD) - 7)}</p></body>`);
  assert.equal(Buffer.byteLength(edge), STUDIO_AI_HTML_MAX_BYTES);
  assert.deepEqual(await validateStudioSavedVariant(await docOf(edge)), { ok: true, codes: [] });
});

// ---------- C-09c: 描画経路の固定 ----------
test('C-09c: FRAME_SANDBOX は before・after とも "" ／ frameAttrs の sandbox・PDF の sandbox は allow-same-origin だけ（allow-scripts を足したら落ちる）', () => {
  assert.deepEqual(Object.keys(FRAME_SANDBOX), ['before', 'after']);
  assert.equal(FRAME_SANDBOX.before, '');
  assert.equal(FRAME_SANDBOX.after, '');
  assert.equal(frameAttrs('after', '<p>x</p>', 't').sandbox, '');
  assert.equal(frameAttrs('before', '<p>x</p>', 't').sandbox, '');
  const pdf = readFileSync(new URL('../../src/features/present/live/pdf/presentPdfRender.ts', import.meta.url), 'utf8');
  const sets = [...pdf.matchAll(/setAttribute\('sandbox',\s*'([^']*)'\)/g)].map((m) => m[1]);
  assert.deepEqual(sets, ['allow-same-origin'], 'PDF の sandbox はこの 1 か所・allow-same-origin だけ');
  assert.ok(!/allow-scripts/.test(pdf.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'コメント以外に allow-scripts が無い');
  assert.match(PRESENT_AFTER_CSP, /^default-src 'none';/);
  assert.ok(!/script-src/.test(PRESENT_AFTER_CSP));
});

// ---------- U1 検査の穴（SO-SEC-06 / SO-TEST-02） ----------
test('SO-TEST-02: 追加の拒否 fixture（form・入力・submit・SVG の動き・外部参照の use・値の URL 形・data:image/svg+xml・target）', async () => {
  const add = (frag) => GOOD.replace('<h1 class="a">', `${frag}<h1 class="a">`);
  const rejected = {
    form: [add('<form action="https://evil.example/p"><p>x</p></form>'), 'form'],
    'form（action なし）': [add('<form></form>'), 'form'],
    input: [add('<input name="email">'), 'form'],
    textarea: [add('<textarea></textarea>'), 'form'],
    select: [add('<select><option>a</option></select>'), 'form'],
    'button submit': [add('<button type="submit">送信</button>'), 'form'],
    'button SUBMIT 大文字': [add('<button type="SUBMIT">送信</button>'), 'form'],
    'svg animate href': [add('<svg><a href="#"><animate attributeName="href" values="https://evil.example"/><text>x</text></a></svg>'), 'svg-active'],
    'svg animate の値が外部': [add('<svg><a href="#"><animate attributeName="href" values="https://evil.example"/></a></svg>'), 'external-url'],
    'svg set': [add('<svg><a href="#"><set attributeName="href" to="javascript:alert(1)"/></a></svg>'), 'svg-active'],
    'svg set の to が javascript:': [add('<svg><a href="#"><set attributeName="href" to="javascript:alert(1)"/></a></svg>'), 'js-url'],
    animateMotion: [add('<svg><animateMotion path="M0,0"/></svg>'), 'svg-active'],
    animateTransform: [add('<svg><animateTransform attributeName="transform"/></svg>'), 'svg-active'],
    foreignObject: [add('<svg><foreignObject><p>x</p></foreignObject></svg>'), 'svg-active'],
    'use の外部': [add('<svg><use href="https://evil.example/s.svg#a"/></svg>'), 'svg-use'],
    'use の相対ファイル': [add('<svg><use xlink:href="sprite.svg#a"/></svg>'), 'svg-use'],
    'from が // 形': [add('<svg><a href="#"><animate from="//evil.example/x" to="#"/></a></svg>'), 'external-url'],
    'img の data:image/svg+xml': [add('<img src="data:image/svg+xml,%3Csvg%20onload=alert(1)%3E">'), 'svg-data'],
    'img の data:image/svg+xml（base64）': [add('<img src="data:image/svg+xml;base64,PHN2Zy8+">'), 'svg-data'],
    'css の data:image/svg+xml': [GOOD.replace('url(data:image/png;base64,AAAA)', 'url("data:image/svg+xml,<svg/>")'), 'svg-data'],
    'a の target': [add('<a href="#" target="_blank">x</a>'), 'target'],
    'a の target（大文字）': [add('<a href="#" TARGET=_top>x</a>'), 'target'],
    'meta refresh': [GOOD.replace('<head>', '<head><meta http-equiv="refresh" content="0;url=#">'), 'bad-tag'],
  };
  for (const [name, [html, code]] of Object.entries(rejected)) {
    const r = await validateStudioSavedVariant(await docOf(html));
    assert.equal(r.ok, false, name);
    assert.ok(r.codes.includes(code), `${name}: ${r.codes}`);
  }
});

test('SO-TEST-02: 正常な静的 HTML は通る（逆方向）: 静的 SVG・# の use・値が URL でない animate 以外・button（type なし/button）・data:image/png', () => {
  const ok = [
    GOOD,
    GOOD.replace('<h1 class="a">', '<svg viewBox="0 0 10 10"><defs><symbol id="s"><path d="M0 0h10v10z"/></symbol></defs><use href="#s"/><circle cx="5" cy="5" r="2" fill="#c00"/><g transform="scale(2)"><path d="M0,0 L1,1"/></g></svg><h1 class="a">'),
    GOOD.replace('<h1 class="a">', '<button type="button">詳細</button><button>メニュー</button><h1 class="a">'),
    GOOD.replace('<h1 class="a">', '<a href="#top">戻る</a><p>お問い合わせは、フォームから。target と input という語を含む本文</p><h1 class="a">'),
  ];
  ok.forEach((html, i) => assert.deepEqual(checkStudioAiHtml(html), [], `ok[${i}]`));
});

// ---------- 12-13 本番: Stitch の CSS だけの開閉（input type=checkbox）を拒否して全案が「安全の確認を通らなかった」になった ----------
test('SO-SEC-06 補正: input は checkbox / radio だけ許す（文字を入れる欄・type 無し・hidden 等は拒否のまま）', async () => {
  const add = (frag) => GOOD.replace('<h1 class="a">', `${frag}<h1 class="a">`);
  for (const frag of ['<input class="peer sr-only" type="checkbox" checked="">', '<input id="t" type=radio name=g />', '<input type="CHECKBOX">']) {
    const r = await validateStudioSavedVariant(await docOf(add(frag)));
    assert.deepEqual(r.codes, [], frag);
  }
  for (const frag of ['<input>', '<input name="email">', '<input type="text">', '<input type="hidden" value="x">', '<input type="file">', '<input type="submit">', '<input type="image" src="#">', '<input type="checkbox" formaction="https://evil.example/">', '<input type=" checkbox">', '<input type="checkbox ">', '<input type>', '<input type=>']) {
    const r = await validateStudioSavedVariant(await docOf(add(frag)));
    assert.equal(r.ok, false, frag);
  }
});

test('固まりの再発防止: useSnapshot の empty に新しいリテラルを渡さない（読み込み中に毎回新しい参照→ effect が回り続ける）', () => {
  const api = readFileSync(new URL('../../src/live/studioAiApi.ts', import.meta.url), 'utf8');
  const body = api.slice(api.indexOf('export function useStudioAiSection'), api.indexOf('export function useNow'));
  assert.ok(!/fail\), (\{|\[)/.test(body), 'empty にリテラルを渡している');
  assert.match(body, /EMPTY_VARIANTS\);/);
  assert.match(body, /EMPTY_LOCK\);/);
  const sec = readFileSync(new URL('../../src/live/LiveStudioAiSection.tsx', import.meta.url), 'utf8');
  assert.match(sec, /\[docsKey\]/, '検査の effect は文字列の鍵で回す');
  assert.ok(!/\}, \[docs\]\)/.test(sec), 'docs（配列）を依存にしない');
});
