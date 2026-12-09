// W0 レビュー・監査の修正（M1〜M5・H1・S-M・LOW）の回帰テスト。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkLayout, renderLayout } from '../../src/shared/cms/layout.ts';
import { renderCmsHtml, validateCmsDoc } from '../../src/shared/cms/doc.ts';
import { checksHash, sha256Hex } from '../../src/shared/quality/registry.ts';
import { stageOf } from '../../src/shared/stage58/stage.ts';
import { robotsPatternMatches } from '../../functions/src/ai/site/robotsPattern.ts';
import { createRequire } from 'node:module';
import * as P from '../../functions/src/ai/diagnosisPayload.ts';
import { postprocessDiagnosis } from '../../functions/src/ai/diagnosisPostprocess.ts';
import { baseRaw, deep, CTX, PAGES } from './stg58Aidiag/stg58AidiagCommon.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// checks.ts は fetch.ts の parameter property のため strip-only で読めない → ビルド済みの functions/lib を使う（test:functions か functions の tsc で作る）
const libFile = path.join(root, 'functions/lib/ai/site/checks.js');
const robotsDisallowsPath = (...a) => {
  if (!fs.existsSync(libFile)) throw new Error(libFile + ' がありません（先に npm --prefix functions run build）');
  return createRequire(import.meta.url)(libFile).robotsDisallowsPath(...a);
};
const V = { title: 'alert(document.domain)', description: 'javascript:alert(1)', content: '', jsonLd: {} };

// ---- H1 (ST-03/T-08): レイアウトの属性・タグの検査 ----
test('H1: 属性名・on*・href・srcdoc・style・src・action の中の {{ }} は拒否', () => {
  for (const ng of [
    '<a href="{{description}}">x</a>', '<div onmouseover="{{title}}">x</div>', '<iframe srcdoc="{{title}}"></iframe>',
    '<div style="{{title}}">x</div>', '<img src="{{title}}">', '<form action="{{title}}"></form>', '<div {{title}}>x</div>', '<div data-{{title}}="x">x</div>',
    '<meta http-equiv="refresh" content="0;url={{title}}">',
  ]) assert.equal(checkLayout(ng).ok, false, ng);
});

test('H1: 引用符の取り違え（単一引用符の中の " ・引用符なしの値）で守りを抜けられない', () => {
  for (const ng of [
    `<div data-x='="' onclick=alert({{title}}) y='"'>x</div>`,
    `<div data-x="'" onclick=alert({{title}}) y="'">x</div>`,
    `<div a='"' b=c{{title}}>x</div>`,
  ]) assert.equal(checkLayout(ng).ok, false, ng);
});

test('H1: <! （コメント・DOCTYPE 以外）と <? ・</ + 非英字・プレースホルダ直前の < は拒否', () => {
  for (const ng of [
    '<!x ="><script>{{title}}</script>">', '<![CDATA[ {{title}} ]]>', '<?php {{title}} ?>', '<!-->{{title}}', '<!--->{{title}}', '<!-- a --!>{{title}}',
    '</ {{title}}>', '<{{title}}>', '<</{{title}}', '<noscript><img title="</noscript><script>{{title}}</script>"></noscript>', '<script type="text/plain">{{title}}</script>',
  ]) assert.equal(checkLayout(ng).ok, false, ng);
  for (const ok of ['<!DOCTYPE html><p>{{title}}</p>', '<!-- note --><p>{{description}}</p>', '<p>1 < 2 {{title}}</p>']) assert.equal(checkLayout(ok).ok, true, ok);
});

test('H1: 許す置換先（text・title/alt/content/aria-label の二重引用符・title の中身・JSON-LD 専用枠）', () => {
  for (const ok of [
    '<p>{{title}}</p>', '<p>{{content}}</p>', '<meta name="description" content="{{description}}">', '<img alt="{{title}}" src="/a.png">', '<a title="{{title}}" aria-label="{{description}}">x</a>',
    '<title>{{title}}</title>', "<script type='application/ld+json'>{{jsonLd}}</script>", '<script type="application/ld+json">{{jsonLd}}</script>',
  ]) assert.equal(checkLayout(ok).ok, true, ok);
  // content は属性・title の中に置けない／jsonLd は JSON-LD 枠の外に置けない
  for (const ng of ['<div title="{{content}}">x</div>', '<title>{{content}}</title>', '<p>{{jsonLd}}</p>', '<script type="application/ld+json">{{title}}</script>']) assert.equal(checkLayout(ng).ok, false, ng);
});

test('H1 (nit): data-type=... は JSON-LD の type として扱わない', () => {
  assert.equal(checkLayout('<script data-type="application/ld+json">{{jsonLd}}</script>').ok, false);
});

test('H1: 置き換え結果に危険な値が出ない（title の値は属性の中でエスケープされる）', () => {
  const out = renderLayout('<a title="{{title}}">{{description}}</a>', { ...V, title: '"><script>x</script>' });
  assert.ok(!out.includes('<script'));
  assert.ok(out.includes('&quot;&gt;&lt;script&gt;'));
});

// ---- S-M: content は renderCmsHtml が返した HTML だけ（型の印。ここでは本文の HTML 化を通す経路を固定する） ----
test('S-M: renderCmsHtml の結果を {{content}} に入れる（本文中の {{description}} は再置換されない）', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '{{description}} <script>x</script>' }] }] };
  const content = renderCmsHtml(doc, { assetUrl: (id) => `/a/${id}` });
  const out = renderLayout('<main>{{content}}</main>', { ...V, content });
  assert.ok(out.includes('{{description}}'));
  assert.ok(!out.includes('<script'));
});

// ---- T-07: 乱数の本文でも出力の属性は許可リストだけ・script/on*/javascript: が出ない ----
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; }; }
const NASTY = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "' onmouseover='x", 'javascript:alert(1)', ' onclick=x ', '&lt;b&gt;', '{{content}}', '\u202e', '<svg/onload=x>', 'a"b\'c<d>e&f'];
const HREFS = ['https://example.com/a?b=1&c="2"', 'http://a.test/', 'javascript:alert(1)', 'JaVaScRiPt:x', 'data:text/html,x', '//evil.test', ' https://a.test', 'https://u:p@a.test', 'vbscript:x', ''];

test('T-07: 乱数の本文（200 件）の出力に <script・on*=（属性）・javascript:（属性）が出ない', () => {
  const r = rng(58);
  const pick = (a) => a[Math.floor(r() * a.length)];
  let rendered = 0;
  for (let n = 0; n < 200; n++) {
    const block = () => {
      const kind = pick(['paragraph', 'heading', 'blockquote', 'bulletList', 'image']);
      const text = () => {
        const marks = [];
        if (r() < 0.4) marks.push({ type: pick(['bold', 'italic', 'code']) });
        if (r() < 0.5) marks.push({ type: 'link', attrs: { href: pick(HREFS) } });
        return { type: 'text', text: pick(NASTY) + (r() < 0.5 ? pick(NASTY) : ''), ...(marks.length ? { marks } : {}) };
      };
      if (kind === 'image') return { type: 'image', attrs: { assetId: pick(['a1', 'b_2', 'x"y', '../x', 'ok-3']), alt: pick(NASTY) } };
      if (kind === 'heading') return { type: 'heading', attrs: { level: pick([1, 2, 7, 0, 3]) }, content: [text()] };
      if (kind === 'bulletList') return { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text()] }] }] };
      return { type: kind, content: [text()] };
    };
    const doc = { type: 'doc', content: Array.from({ length: 1 + Math.floor(r() * 4) }, block) };
    if (!validateCmsDoc(doc).ok) { assert.throws(() => renderCmsHtml(doc, { assetUrl: (id) => `/a/${id}` })); continue; }
    const html = renderCmsHtml(doc, { assetUrl: (id) => `/a/${id}` });
    rendered++;
    assert.ok(!/<script/i.test(html), html);
    for (const m of html.matchAll(/<([a-z][a-z0-9]*)((?:[^>"]|"[^"]*")*)>/gi)) {
      const attrText = m[2];
      const names = [...attrText.replace(/"[^"]*"/g, '""').matchAll(/([^\s=]+)/g)].map((x) => x[1]).filter((x) => x !== '""');
      for (const nm of names) assert.ok(['href', 'rel', 'src', 'alt'].includes(nm), `属性 ${nm}: ${html}`);
      for (const h of attrText.matchAll(/href="([^"]*)"/g)) assert.match(h[1], /^https?:\/\//, html);
      assert.ok(!/ on\w+=/i.test(attrText.replace(/"[^"]*"/g, '""')), html);
    }
  }
  assert.ok(rendered > 20, `検査できた件数 ${rendered}`);
});

// ---- S-M ReDoS: robots.txt のパターン ----
test('S-M: robots.txt の `*` を並べても 50ms 未満（正規表現を使わない）', () => {
  robotsDisallowsPath('User-agent: *\nDisallow: /x\n', '/x'); // 読み込み（require）を計測に入れない
  for (const n of [6, 8, 10, 40]) {
    const rule = `Disallow: /${'*a'.repeat(n)}$`;
    const t = performance.now();
    robotsDisallowsPath(`User-agent: *\n${rule}\n`, `/${'a'.repeat(40)}b`);
    assert.ok(performance.now() - t < 50, `n=${n}`);
  }
  const t2 = performance.now();
  assert.equal(robotsPatternMatches(`/${'*a'.repeat(8)}$`, `/${'a'.repeat(5000)}b`), false);
  assert.ok(performance.now() - t2 < 50);
});

test('S-M: robots.txt のパターン照合の意味（* は任意・$ は終端・長すぎる規則と * の多すぎる規則は無視）', () => {
  const m = robotsPatternMatches;
  assert.ok(m('/a', '/abc') && !m('/b', '/abc') && m('/', '/x'));
  assert.ok(m('/a*c', '/abc') && m('/a*c', '/ac') && m('/a*c$', '/abc') && !m('/a*c$', '/abcd') && m('/a*c', '/abcd'));
  assert.ok(m('/*.pdf$', '/x/y.pdf') && !m('/*.pdf$', '/x/y.pdf?a') && m('/a$', '/a') && !m('/a$', '/ab'));
  assert.ok(m('/a**b', '/axxb') && m('/*a*a*', '/xaya'));
  assert.ok(!m(`/${'x'.repeat(600)}`, `/${'x'.repeat(600)}`));
  assert.ok(!m(`/${'*a'.repeat(11)}`, `/${'a'.repeat(30)}`));
  assert.equal(robotsDisallowsPath('User-agent: *\nDisallow: /private\nAllow: /private/open\n', '/private/open/x'), false);
  assert.equal(robotsDisallowsPath('User-agent: *\nDisallow: /private\n', '/private/x'), true);
});

// ---- M2: registry は Node の型に依存しない・sha256 は node:crypto と一致 ----
test('M2: registry.ts は node:crypto・node の型参照を持たない', () => {
  const src = fs.readFileSync(path.join(root, 'src/shared/quality/registry.ts'), 'utf8');
  assert.ok(!/node:crypto|types="node"|from 'node:/.test(src.replace(/^\/\/.*$/gm, '')), 'node 依存が残っている');
  assert.ok(!/reference\s+types/.test(src));
});

test('M2: sha256Hex は node:crypto と一致（ブロック境界・日本語・空）', () => {
  for (const s of ['', 'a', 'abc', 'あ'.repeat(7), 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(63), 'x'.repeat(64), 'x'.repeat(65), 'x'.repeat(119), 'x'.repeat(120), '日本語 🙂 ' + 'y'.repeat(1000)]) {
    assert.equal(sha256Hex(s), createHash('sha256').update(s).digest('hex'), `len=${s.length}`);
  }
});

// ---- ST-14 (security MEDIUM): checksHash の入力は素の JSON だけ・at は ISO 文字列だけ ----
test('ST-14: checksHash は Date・undefined・クラスのインスタンス・非 ISO の at を拒否', () => {
  const ev = (at) => ({ afro: { uid: 'a', at }, client: { uid: 'c', at: '2026-12-02T00:00:00.000Z' } });
  const base = { projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'h' };
  assert.equal(typeof checksHash({ ...base, items: { a1: ev('2026-12-01T00:00:00.000Z') } }), 'string');
  for (const bad of [new Date('2026-12-01T00:00:00.000Z'), undefined, 1764547200000, '2026-12-01', 'x', null])
    assert.throws(() => checksHash({ ...base, items: { a1: ev(bad) } }), /checksHash/, String(bad));
  class Foo { constructor() { this.uid = 'a'; } }
  assert.throws(() => checksHash({ ...base, items: { a1: new Foo() } }), /non-plain/);
  assert.throws(() => checksHash({ ...base, items: { a1: { uid: undefined } } }), /unsupported/);
  assert.throws(() => checksHash({ ...base, items: { a1: { n: NaN } } }), /non-finite/);
  assert.throws(() => checksHash({ ...base, items: { a1: { d: new Date(0) } } }), /non-plain/);
  assert.equal(checksHash({ ...base, items: { a1: Object.assign(Object.create(null), { uid: 'a' }) } }), checksHash({ ...base, items: { a1: { uid: 'a' } } }));
});

// ---- M4: 品質チェック依頼中の段階（DATA §4） ----
const approved = { design: { status: 'approved' }, build: { status: 'approved' } };
test('M4: 依頼中で done<total は pending 0・「品質チェック（N問）を進める」・64+round(30×done/total)', () => {
  const s = stageOf({ ...approved, quality: { status: 'requested', done: 55, total: 110 } });
  assert.deepEqual([s.stage, s.progress, s.next, s.pending], ['quality', 79, '品質チェック（110問）を進める', 0]);
  const z = stageOf({ ...approved, quality: { status: 'requested', done: 0, total: 110 } });
  assert.deepEqual([z.progress, z.next, z.pending], [64, '品質チェック（110問）を進める', 0]);
  const last = stageOf({ ...approved, quality: { status: 'requested', done: 109, total: 110 } });
  assert.deepEqual([last.progress, last.pending], [94, 0]);
});

test('M4: 依頼中で done==total は 94・pending 1・お客様の検収待ち', () => {
  const s = stageOf({ ...approved, quality: { status: 'requested', done: 110, total: 110 } });
  assert.deepEqual([s.progress, s.next, s.pending], [94, 'お客様の品質チェックの完了（納品検収）を待つ', 1]);
});

test('M4: 下書きは「品質チェックを依頼する」・pending 0（done>0 なら進捗に反映）', () => {
  const d0 = stageOf({ ...approved, quality: { status: 'draft', done: 0, total: 110 } });
  assert.deepEqual([d0.progress, d0.next, d0.pending], [64, '品質チェックを依頼する', 0]);
  const d1 = stageOf({ ...approved, quality: { status: 'draft', done: 22, total: 110 } });
  assert.deepEqual([d1.progress, d1.next, d1.pending], [70, '品質チェックを依頼する', 0]);
});

// ---- M3 (G-7/AC-I08): 英字＋数字の語に紛れた作り話の数字 ----
const pp = (mut) => { const raw = baseRaw(); mut(raw); return postprocessDiagnosis(raw, CTX); };
test('M3: CVR5%・PV3500・Top13・LCP4・No1 のような作り話の数字は捨てる（提案・所見・summary・note）', () => {
  for (const bad of ['CVR5%向上', 'PV3500件に', 'Top13入り', 'LCP4秒', 'No1になる', 'KPI12倍']) {
    const r = pp((raw) => {
      raw.findings.push({ categoryId: 'seo', title: '効果', detail: `直すと${bad}が見込めます`, basedOn: ['R-S2'] });
      raw.proposals.push({ categoryId: 'seo', title: `案 ${bad}`, detail: 'ok', priority: 'low', effort: 'S', basedOn: ['R-S2'] });
      raw.summary = `全体として${bad}です。`;
      raw.items.find((i) => i.id === 'A-S2').note = `根拠 ${bad}`;
    });
    assert.equal(r.ok, true);
    assert.ok(!JSON.stringify(r).includes(bad), bad);
    assert.equal(r.summary, '', bad);
    assert.ok(r.flags.unsupportedNumbers >= 4, `${bad}: ${r.flags.unsupportedNumbers}`);
    assert.equal(r.findings.length, 1, bad);
    assert.equal(r.proposals.length, 1, bad);
  }
});

test('M3: 許可リストの語（h1〜h6・項目 ID・pageKey）は数として数えない', () => {
  const r = pp((raw) => {
    raw.summary = 'h1 と h2 の構成を R-S2 と A-N3 で確認し、p0 と p1 を見ました。';
    raw.findings.push({ categoryId: 'seo', title: 'h3 が飛ぶ', detail: 'R-S1 と p1 の見出しを直します。', basedOn: ['R-S2'] });
  });
  assert.equal(r.ok, true);
  assert.ok(r.summary.includes('h1'));
  assert.equal(r.findings.length, 2);
  assert.equal(r.flags.unsupportedNumbers, 0);
});

test('M3: 入力に実在する数字は通る（3,000円・ルール結果の 1850ms）', () => {
  const r = pp((raw) => { raw.summary = '料金は 3,000円、応答は 1850ms でした。'; });
  assert.equal(r.ok, true);
  assert.ok(r.summary.includes('3,000円'));
});

// ---- Minor: 引用に連絡先・ドメインがあれば捨てる（空白を畳んだ形も） ----
test('Minor: 引用の連絡先・ドメイン（空白で割った形を含む）は捨てる', () => {
  for (const leak of ['お問い合わせは info@example.co.jp まで', 'メール info @ example.co.jp まで', 'サイト www.example.co.jp をご覧ください']) {
    const ctx = { ...CTX, pages: [{ pageKey: 'p0', text: `ご予約はお電話からどうぞ。${leak}` }, PAGES[1]] };
    const raw = baseRaw();
    raw.items.find((i) => i.id === 'A-F1').evidence = [{ pageKey: 'p0', quote: leak }];
    const r = postprocessDiagnosis(raw, ctx);
    const f1 = (r.items ?? []).find((i) => i.id === 'A-F1');
    assert.ok(f1, leak);
    assert.deepEqual(f1.evidence, [], leak);
    assert.ok(!JSON.stringify(r).includes('example.co.jp'), leak);
    assert.ok(r.flags.redactedDropped >= 1, leak);
  }
});

// ---- LOW: 既知名が 0 件なら AI を呼ばない（fail-closed） ----
test('LOW: names=[]（unreadable 0）は取れていないのと同じ扱い（AI を呼ばない）', () => {
  const page = { path: '/', title: 't', description: 'd', headings: [], nav: [], text: '本文' };
  const r = P.buildDiagnosisPayload({ pages: [page], ruleResults: [], names: { names: [], keep: [], unreadable: 0 } });
  assert.equal(r.ok, false);
  assert.equal(P.buildDiagnosisPayload({ pages: [page], ruleResults: [], names: { names: ['山田 太郎'], keep: [], unreadable: 0 } }).ok, true);
});

// ---- T-22: 送信内容の形（ホスト名・画像 URL が入らない） ----
test('T-22: 送信内容のスナップショット（欄の形・ホスト名・画像 URL・URL を含まない）', () => {
  const host = 'shop-secret.example.com';
  const page = {
    path: `https://${host}/menu/`, title: `店 ${host}`, description: `詳しくは https://${host}/img/a.png`, headings: ['見出し'], nav: ['ホーム'],
    text: `写真 https://cdn.${host}/photo.jpg と <img src="https://${host}/b.webp"> ${host}`,
  };
  const r = P.buildDiagnosisPayload({ pages: [page, { ...page, path: '/about' }], ruleResults: [{ id: 'R-S2', ok: false, display: '無し' }], names: { names: ['山田 太郎'], keep: [], unreadable: 0 } });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.payload).sort(), ['pages', 'ruleResults']);
  for (const p of r.payload.pages) assert.deepEqual(Object.keys(p).sort(), ['description', 'headings', 'nav', 'pageKey', 'path', 'text', 'title']);
  const json = JSON.stringify(r.payload);
  assert.ok(!json.includes(host), 'ホスト名');
  assert.ok(!/example\.com/.test(json));
  assert.ok(!/https?:\/\//i.test(json.split('https://redacted/').join('')), 'URL（パスの host は https://redacted/ に置き換わる）');
  assert.ok(!/\.(png|jpe?g|webp|gif|svg)\b/i.test(json), '画像');
});

// ---- M5: test:functions のファイル指定は検査してから動く ----
test('M5: test:functions は tests/functions/*.test.mjs 以外の指定を（ビルド前に）拒否する', () => {
  for (const bad of ['tests/functions/nope.test.mjs', '../x.test.mjs', 'tests/functions/a.test.mjs;calc']) {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts/test-functions.mjs'), bad], { cwd: root, encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: '' } });
    assert.notEqual(r.status, 0, bad);
    assert.match(r.stderr, /テストファイルを指定してください|中止/, bad);
  }
});

test('M5: src/live/firebase.ts は firebase/storage を静的 import しない（getStorageLazy だけ動的）', () => {
  const src = fs.readFileSync(path.join(root, 'src/live/firebase.ts'), 'utf8');
  assert.ok(!/^import\s+(?!type)[^;]*from 'firebase\/storage'/m.test(src), '静的 import がある');
  assert.match(src, /import\('firebase\/storage'\)/);
  assert.match(src, /export function getStorageLazy/);
});

// ---- H1 残: 外来コンテンツ（svg/math）と raw/rcdata 本文の `<` ----
test('H1残: svg / math と raw・rcdata 本文の `<` を拒否する', () => {
  const bad = [
    `<svg><style><image href=x onerror="/*</style>*/{{title}}"/></style></svg>`,
    `<svg><title><image href=x onerror="/*</title>*/{{title}}"/></title></svg>`,
    `<math><mtext><table><mglyph><style><img src=x onerror="/*</style>*/{{title}}">`,
    `<SVG><STYLE><image href=x onerror="/*</style>*/{{title}}"/></STYLE></SVG>`,
    `<svg:svg><svg:style>x</svg:style></svg:svg>`,
    `<MaTh><mi>x</mi></MaTh>`,
    `<noscript><p id="</noscript><img src=x onerror={{title}}>"></noscript>`,
    `<noscript><b>x</b></noscript>`,
    `<style>a{}<b></style>`,
    `<textarea><b></textarea>`,
    `<title>a<b>{{title}}</title>`,
  ];
  for (const c of bad) assert.equal(checkLayout(c).ok, false, c);
  assert.throws(() => renderLayout(bad[0], { title: 'x', description: 'y', content: '', jsonLd: {} }));
  // 正常系は通る（専用 JSON-LD 枠・title 内のプレースホルダ）
  for (const ok of [`<title>{{title}}</title>`, `<script type="application/ld+json">{{jsonLd}}</script>`, `<style>a{color:red}</style><p>{{content}}</p>`])
    assert.equal(checkLayout(ok).ok, true, ok);
});
