// U-0S: CMS の共用（AC-O13・O15・ST-03・ST-04・ST-10・ST-13）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateCmsDoc, renderCmsHtml, normalizeLinkHref } from '../../src/shared/cms/doc.ts';
import { validateCmsSlug } from '../../src/shared/cms/slug.ts';
import { checkLayout, renderLayout } from '../../src/shared/cms/layout.ts';

const p = (...content) => ({ type: 'paragraph', content });
const t = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const doc = (...content) => ({ type: 'doc', content });
const assetUrl = (id) => `/assets/${id}.png`;

test('許可リストのノード・マークは通り、HTML になる', () => {
  const d = doc({ type: 'heading', attrs: { level: 2 }, content: [t('見出し')] }, p(t('本文', [{ type: 'bold' }])),
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a'))] }] });
  assert.deepEqual(validateCmsDoc(d), { ok: true });
  const h = renderCmsHtml(d, { assetUrl });
  assert.match(h, /<h2>見出し<\/h2>/);
  assert.match(h, /<strong>本文<\/strong>/);
  assert.match(h, /<ul><li><p>a<\/p><\/li><\/ul>/);
});

test('AC-O13: 本文の < > & " はエスケープして出る（script が実行されない）', () => {
  const h = renderCmsHtml(doc(p(t('<script>alert(1)</script> "x" & <img onerror=x>'))), { assetUrl });
  assert.ok(!h.includes('<script'));
  assert.ok(!h.includes('<img'));
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /&amp;/);
});

test('T-07: 未知のノード・マーク・属性・深さ・ノード数は invalid（path つき）', () => {
  const bad = [
    doc({ type: 'script', content: [t('x')] }),
    doc(p(t('x', [{ type: 'underline' }]))),
    doc({ type: 'paragraph', attrs: { class: 'a', style: 'x' }, content: [t('x')] }),
    doc({ type: 'image', attrs: { src: 'https://evil.example/a.png' } }),
    doc({ type: 'image', attrs: { src: 'data:image/svg+xml,x', assetId: 'a1' } }),
  ];
  let deep = p(t('x'));
  for (let i = 0; i < 21; i++) deep = { type: 'blockquote', content: [deep] };
  bad.push(doc(deep));
  bad.push(doc(...Array.from({ length: 5001 }, () => p(t('x')))));
  for (const d of bad) {
    const r = validateCmsDoc(d);
    assert.equal(r.ok, false, JSON.stringify(d).slice(0, 80));
    assert.equal(typeof r.path, 'string');
  }
});

test('画像は assetId だけ。URL は assetUrl(assetId) で組み、属性エスケープ', () => {
  const d = doc({ type: 'image', attrs: { assetId: 'a1', alt: '"><b>' } });
  assert.deepEqual(validateCmsDoc(d), { ok: true });
  const h = renderCmsHtml(d, { assetUrl });
  assert.match(h, /src="\/assets\/a1\.png"/);
  assert.ok(!h.includes('<b>'));
  assert.match(h, /alt="&quot;&gt;&lt;b&gt;"/);
});

test('ST-10: リンクは new URL() で解析し http/https だけ。正規化 href を属性エスケープ', () => {
  for (const ok of ['https://example.com/a?b=1&c=2', 'http://example.com']) assert.ok(normalizeLinkHref(ok), ok);
  for (const ng of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' https://example.com', '\thttps://example.com', 'data:text/html,x', 'mailto:a@b.c', 'tel:123',
    'https://user:pw@example.com', 'https://example.com/a b', 'https://example.com\\evil', 'https://' + 'a'.repeat(2050) + '.com', '//evil.example', '/relative']) {
    assert.equal(normalizeLinkHref(ng), null, JSON.stringify(ng));
  }
  const d = doc(p(t('x', [{ type: 'link', attrs: { href: 'https://example.com/?a=1&b="2"' } }])));
  assert.deepEqual(validateCmsDoc(d), { ok: true });
  const h = renderCmsHtml(d, { assetUrl });
  assert.match(h, /rel="noopener noreferrer nofollow"/);
  assert.ok(!/href="[^"]*"[^>]*"2"/.test(h));
  const bad = doc(p(t('x', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])));
  assert.equal(validateCmsDoc(bad).ok, false);
});

test('AC-O15・ST-04: スラッグ（小文字 ASCII・数字・-）と予約語', () => {
  for (const ok of ['about', 'a-1', 'news-2026']) assert.equal(validateCmsSlug(ok, { excluded: [] }).ok, true, ok);
  for (const ng of ['', 'About', '..', 'a/b', '/a', 'a%2e', 'あ', 'a b', '-', 'a'.repeat(101)]) assert.equal(validateCmsSlug(ng, { excluded: [] }).ok, false, ng);
  for (const r of ['index.html', 'index', '_cms', 'news', 'assets', '.well-known', 'robots.txt', 'sitemap.xml']) assert.equal(validateCmsSlug(r, { excluded: [] }).ok, false, r);
  assert.equal(validateCmsSlug('private', { excluded: ['private'] }).ok, false);
});

const LAYOUT = '<html><head><title>{{title}}</title><meta name="description" content="{{description}}"><script type="application/ld+json">{{jsonLd}}</script></head><body><main>{{content}}</main></body></html>';

test('ST-03: レイアウトの検査（要素の中身・二重引用符の属性値だけ。script/style/コメント/引用符なしは拒否）', () => {
  assert.equal(checkLayout(LAYOUT).ok, true);
  for (const ng of [
    '<script>var x="{{title}}"</script>', '<style>a{content:"{{title}}"}</style>', '<!-- {{title}} -->', '<a href={{title}}>x</a>', "<a href='{{title}}'>x</a>",
    '<script type="application/ld+json">{{title}}</script>', '<div {{title}}>x</div>',
  ]) assert.equal(checkLayout(ng).ok, false, ng);
  assert.equal(checkLayout('x'.repeat(200 * 1024 + 1)).ok, false);
});

test('ST-03: 1 回の走査で置き換え（本文中の {{description}} は再置換されない）・文脈に応じたエスケープ', () => {
  const out = renderLayout(LAYOUT, { title: '</title><script>x</script>', description: '"><svg onload=x>', content: renderCmsHtml({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '{{description}}' }] }] }, { assetUrl }), jsonLd: { name: '</script><b>' } });
  assert.ok(!out.includes('</title><script>'));
  assert.ok(!out.includes('"><svg'));
  assert.match(out, /<main><p>\{\{description\}\}<\/p><\/main>/);
  const ld = out.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
  assert.ok(!ld.includes('<'));
  assert.equal(JSON.parse(ld).name, '</script><b>');
});

test('ST-03: タイトル・説明の制御文字・向き制御は拒否', () => {
  for (const bad of ['a\u0000b', 'a\u202Eb', 'a\nb']) assert.throws(() => renderLayout(LAYOUT, { title: bad, description: 'd', content: '', jsonLd: {} }));
});
