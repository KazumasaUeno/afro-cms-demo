// デザインの AI の裸のドメインの除去 stripBareDomains（LIVE_DESIGN_IMPL_PLAN U-S2・LIVE_DESIGN_AI §1.2・threat model DS-16・DT-26）。
// 2 ラベルのドメイン・大文字・全角・punycode を [URL] にし、`1.2.3` は変えず、共用の redactText の挙動は変わらないことの確認。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripBareDomains } from '../../src/shared/ai/designRedact.ts';
import { redactText } from '../../src/shared/ai/redact.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('DT-26: bare domains → [URL] (5 cases)', () => {
  const cases = ['example.jp', 'minamo.com', 'shop.example.co.jp', 'ＥＸＡＭＰＬＥ．ＪＰ', 'xn--eckwd4c7c.jp'];
  for (const c of cases) {
    assert.equal(stripBareDomains(c), '[URL]', c);
    assert.equal(stripBareDomains(`参考は ${c} です`), '参考は [URL] です', c);
    assert.equal(stripBareDomains(`サイト（${c}）を見て`), 'サイト([URL])を見て', c); // NFKC で全角括弧も半角
  }
  assert.equal(stripBareDomains('EXAMPLE.JP'), '[URL]');
  assert.equal(stripBareDomains('a.example.jp と b.minamo.com'), '[URL] と [URL]');
  // 2 回目も同じ（/g の lastIndex が残らない）
  assert.equal(stripBareDomains('example.jp'), '[URL]');
});

test('1.2.3 and plain text untouched', () => {
  for (const s of ['1.2.3', 'v1.2.3', '価格は 1.5 倍', '誠実で温かい雰囲気', '', 'abc', '3.14']) assert.equal(stripBareDomains(s), s.normalize('NFKC'), s);
  // ハイフンで終わる・ラベル 1 つだけは拾わない
  assert.equal(stripBareDomains('localhost'), 'localhost');
});

test('email domain after @ is not split (redactText handles emails first)', () => {
  assert.equal(stripBareDomains('info@example.jp'), 'info@example.jp');
  assert.equal(stripBareDomains(redactText('連絡は info@example.jp まで。参考 example.jp')), '連絡は [メール] まで。参考 [URL]');
});

test('redactText existing behaviour unchanged (bare domains are not its job)', () => {
  assert.equal(redactText('example.jp'), 'example.jp');
  assert.equal(redactText('https://example.jp/a'), '[URL]');
  assert.equal(redactText('www.example.jp'), '[URL]');
  // redact.ts は U-S2 で変えない（Do Not Change）。裸のドメインの除去は designRedact.ts だけ
  assert.ok(!fs.readFileSync(path.join(root, 'src/shared/ai/redact.ts'), 'utf8').includes('stripBareDomains'));
});

test('DS-16: 規則の文言（foldRuleCopy）も裸のドメインを除く。サイトマップの理由・回答から来る位置だけで、サイト名・domain・ページ名・パスとドメインの無い文は変えない', async () => {
  const { foldRuleCopy } = await import('../../src/shared/ai/designCopyFold.ts');
  const { designContextFrom } = await import('../../src/shared/ai/designRules.ts');
  const node = (id, label, kind, reason, y = 1) => ({ id, position: { x: 0, y: 150 * y }, data: { label, path: `/${id}`, kind, reason } });
  const after = {
    nodes: [
      { id: 'home', position: { x: 0, y: 0 }, data: { label: 'ホーム', path: '/', kind: 'home' } },
      node('menu', 'メニュー', 'new', '詳しくは shop.example を見てください（全角のカッコ）'),
      node('access', 'アクセス', 'section', undefined),
      node('contact', 'お問い合わせ', 'cta', undefined),
    ],
    edges: [{ id: 'e1', source: 'home', target: 'menu' }, { id: 'e2', source: 'home', target: 'access' }, { id: 'e3', source: 'home', target: 'contact' }],
  };
  const ctx = designContextFrom({
    project: { id: 'p9', siteName: 'MINAMO.CAFE', clientName: '株式会社みなも', siteUrl: 'https://minamo.example.jp', industry: '飲食', accent: null },
    hearing: { 'q-strength': '自家焙煎（毎朝）', 'q-target': 'example.com を見た人', 'q-content': 'メニュー・アクセス' },
    designAnswers: { 'q-image': '落ち着いた' },
    sitemapAfter: after,
  });
  assert.match(ctx.pages[0].lead, /shop\.example/, '前提: サイトマップの理由がページの説明に入る');
  for (const id of ['minimal', 'creative', 'premium']) {
    const out = foldRuleCopy(ctx, id);
    const json = JSON.stringify({ ...out, siteName: '', logo: '', domain: '', footer: '', eyebrow: '', strip: '' });
    assert.doesNotMatch(json, /shop\.example|example\.com/, `${id}: 裸のドメインが残った`);
    assert.equal(out.pages[0].lead, '詳しくは [URL] を見てください(全角のカッコ)', id);
    assert.match(out.sub, /^\[URL\] を見た人へ。/, id);
    assert.ok(out.highlights.some((h) => h.text.includes('[URL]')), `${id}: highlights の理由`);
    // 変えない位置
    assert.equal(out.siteName, 'MINAMO.CAFE');
    assert.equal(out.domain, 'minamo.example.jp');
    assert.equal(out.footer, '© MINAMO.CAFE');
    assert.deepEqual(out.pages.map((p) => [p.label, p.path]), ctx.pages.map((p) => [p.label, p.path]));
    // ドメインの無い文は NFKC を掛けない（全角の括弧のまま）
    assert.deepEqual(out.headline, ctx.headline);
    assert.ok(out.headline.join('').includes('（'), '全角の括弧が半角になった');
    assert.equal(out.variantCopy, undefined);
  }
});

test('sec LOW-2: 規則の文言の https:// つきのドメインは [URL] 1 つになる（https://[URL] を残さない）', async () => {
  const { foldRuleCopy } = await import('../../src/shared/ai/designCopyFold.ts');
  const { designContextFrom } = await import('../../src/shared/ai/designRules.ts');
  const after = {
    nodes: [{ id: 'home', position: { x: 0, y: 0 }, data: { label: 'ホーム', path: '/', kind: 'home' } }, { id: 'c', position: { x: 0, y: 150 }, data: { label: 'お問い合わせ', path: '/c', kind: 'cta' } }],
    edges: [{ id: 'e1', source: 'home', target: 'c' }],
  };
  const ctx = designContextFrom({
    project: { id: 'p9', siteName: 'S', clientName: 'C', siteUrl: null, industry: '飲食', accent: null },
    hearing: { 'q-target': 'https://example.co.jp/shop と HTTP://Shop.Example を見た人' },
    designAnswers: {},
    sitemapAfter: after,
  });
  const out = foldRuleCopy(ctx, 'minimal');
  assert.doesNotMatch(out.sub, /https?:\/\//i);
  assert.match(out.sub, /^\[URL\]\/shop と \[URL\] を見た人へ。/);
});
