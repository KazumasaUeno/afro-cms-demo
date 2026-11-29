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
