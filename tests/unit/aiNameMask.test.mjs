// 既知名マスク（U-2。docs/design/AI_SEND_REDACTION_POLICY.md §3.2・§5 U-2 の規則 ①〜⑩・§6.1 NM-1〜NM-5）。
// src/shared/ai/nameMask.ts の buildNameMatchers(names, keep) / maskKnownNames(text, matcher)。純関数だけ。
// payload 3 経路（NM-6）と collectKnownNames（KN-1〜KN-4）は tests/functions/ai-known-names.test.mjs（エミュレータ）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNameMatchers, maskKnownNames } from '../../src/shared/ai/nameMask.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const M = '[氏名]';
const mask = (names, text, keep = []) => maskKnownNames(text, buildNameMatchers(names, keep));

test('NM-1: フルネームは 空白なし・半角空白・全角空白 の 3 形とも [氏名]', () => {
  for (const t of ['山田 太郎', '山田　太郎', '山田太郎']) assert.equal(mask(['山田 太郎'], t), M, t);
  assert.equal(mask(['山田 太郎'], '担当は山田太郎様です'), `担当は${M}様です`);
  assert.equal(mask(['山田 太郎'], 'A: 山田 太郎、B: 山田　太郎'), `A: ${M}、B: ${M}`);
  // 登録値が全角空白・前後空白でも同じ（① NFKC・trim）
  assert.equal(mask(['　山田　太郎 '], '山田 太郎'), M);
});

test('NM-1: NFKC（登録 ヤマダ タロウ に対し半角カナ ﾔﾏﾀﾞ ﾀﾛｳ）・2 文字の名だけ（太郎さん）も [氏名]', () => {
  assert.equal(mask(['ヤマダ タロウ'], 'ﾔﾏﾀﾞ ﾀﾛｳ'), M);
  assert.equal(mask(['ヤマダ タロウ'], 'ﾔﾏﾀﾞﾀﾛｳ'), M);
  assert.equal(mask(['ﾔﾏﾀﾞ ﾀﾛｳ'], 'ヤマダ タロウ'), M, '登録側が半角でも同じ');
  assert.equal(mask(['山田 太郎'], '太郎さんに確認'), `${M}さんに確認`);
  assert.equal(mask(['山田 太郎'], '山田さんに確認'), `${M}さんに確認`, '2 文字の姓も単独で');
});

test('NM-2: 1 文字の部分（森 一郎 の 森）は単独で置き換えない。フルネーム・2 文字以上の部分は置き換える', () => {
  assert.equal(mask(['森 一郎'], '森の中のカフェ'), '森の中のカフェ');
  assert.equal(mask(['森 一郎'], '森 一郎'), M);
  assert.equal(mask(['森 一郎'], '森一郎さん'), `${M}さん`);
  assert.equal(mask(['森 一郎'], '一郎さんと森へ'), `${M}さんと森へ`);
});

test('NM-3: keep（clientName・siteName）に含まれる部分は単独で置き換えない。フルネームは置き換える', () => {
  const keep = ['山田工務店'];
  assert.equal(mask(['山田 太郎'], '山田工務店', keep), '山田工務店');
  assert.equal(mask(['山田 太郎'], '山田 太郎', keep), M);
  assert.equal(mask(['山田 太郎'], '山田工務店の山田太郎です', keep), `山田工務店の${M}です`);
  assert.equal(mask(['山田 太郎'], '山田さん', keep), '山田さん', '屋号に含まれる姓は単独で残す');
  assert.equal(mask(['山田 太郎'], '太郎さん', keep), `${M}さん`, 'keep に無い部分は置き換える');
});

test('NM-4: 正規表現の特殊文字は文字として扱う（例外にならない・その文字列だけ置き換える）', () => {
  assert.equal(mask(['a.b(c)'], 'x a.b(c) y'), `x ${M} y`);
  assert.equal(mask(['a.b(c)'], 'axb(c) と abc'), 'axb(c) と abc');
  assert.doesNotThrow(() => buildNameMatchers(['(', '[', '\\', '.*', '+?', '$^', '{2}', '|'], []));
  assert.equal(mask(['.*', '+?', '|'], 'abc 本文'), 'abc 本文', '.* などがすべてに当たらない');
});

test('NM-4: ASCII の名前は大文字小文字を無視し、英数字の境界で区切る（Yamadashop の途中は置き換えない）', () => {
  for (const t of ['Taro Yamada', 'TARO YAMADA', 'taro yamada', 'TaroYamada', 'Taro　Yamada']) assert.equal(mask(['Taro Yamada'], t), M, t);
  assert.equal(mask(['Taro Yamada'], 'Mr. Yamada.'), `Mr. ${M}.`);
  assert.equal(mask(['Taro Yamada'], 'Yamadashop と shopYamada と Yamada2'), 'Yamadashop と shopYamada と Yamada2');
  assert.equal(mask(['Taro Yamada'], '担当Yamada様'), `担当${M}様`, '日本語との境目は区切りとして扱う');
});

test('NM-5: 名前 0 件は入力と同一（NFKC もかけない）', () => {
  const t = 'ＡＢＣ　山田 太郎 ﾃｽﾄ';
  assert.equal(maskKnownNames(t, buildNameMatchers([], [])), t);
  assert.equal(maskKnownNames(t, buildNameMatchers(['', '   ', '　'], [])), t, '空の名前は数えない（全体に当たらない）');
  assert.equal(maskKnownNames('', buildNameMatchers(['山田 太郎'], [])), '');
});

test('NM-5: 2 回掛けても同じ（冪等）', () => {
  const matcher = buildNameMatchers(['山田 太郎', 'Taro Yamada', '佐藤 花子'], ['山田工務店']);
  for (const t of ['山田太郎様と佐藤さん', 'TARO YAMADA / 花子', '山田工務店の太郎', `${M}と${M}`]) {
    const once = maskKnownNames(t, matcher);
    assert.equal(maskKnownNames(once, matcher), once, t);
  }
});

test('NM-5: 長い名前が先（山田 太郎 と 山田 が両方あっても [氏名] 1 つ）', () => {
  assert.equal(mask(['山田', '山田 太郎'], '山田太郎です'), `${M}です`);
  assert.equal(mask(['山田 太郎', '山田'], '山田太郎です'), `${M}です`);
  assert.equal(mask(['山田', '山田 太郎'], '山田 太郎と山田'), `${M}と${M}`);
});

test('⑩ 名前は最大 50 件・各 40 字 [TARGET]: 50 件までは置き換え、多すぎる・長すぎる入力でも例外にならない', () => {
  const names = Array.from({ length: 60 }, (_, i) => `架${String(i).padStart(2, '0')}山 太${String(i).padStart(2, '0')}郎`);
  const matcher = buildNameMatchers(names, []);
  const text = names.slice(0, 50).map((n) => n.replace(' ', '')).join('、');
  const out = maskKnownNames(text, matcher);
  assert.equal(out, Array.from({ length: 50 }, () => M).join('、'));
  assert.doesNotThrow(() => maskKnownNames('本文'.repeat(1000), buildNameMatchers(Array.from({ length: 1000 }, (_, i) => `名前${i} ${'あ'.repeat(1000)}`), [])));
});

test('scripts/gen-ai-shared.mjs が functions/src/ai/shared/nameMask.ts へ写している（写しが正と同じ）', async () => {
  const { plan } = await import('../../scripts/gen-ai-shared.mjs');
  const item = plan().find((i) => i.path.replace(/\\/g, '/').endsWith('functions/src/ai/shared/nameMask.ts'));
  assert.ok(item, 'plan に nameMask.ts が無い');
  const copy = path.join(root, 'functions/src/ai/shared/nameMask.ts');
  assert.ok(fs.existsSync(copy), '写しが無い（node scripts/gen-ai-shared.mjs）');
  assert.equal(fs.readFileSync(copy, 'utf8').replace(/\r\n/g, '\n'), item.text);
});

test('redact.ts・designRedact.ts は U-2 で変えない（nameMask を取り込まない）', () => {
  for (const f of ['src/shared/ai/redact.ts', 'src/shared/ai/designRedact.ts']) {
    assert.ok(!fs.readFileSync(path.join(root, f), 'utf8').includes('nameMask'), f);
  }
});
