// デザイン要件定義の回答の検査 validateDesignAnswers（LIVE_DESIGN_IMPL_PLAN Q-19・§3。U-S1）。
// 6 問のキーだけ・trim 後の長さ・空白だけの拒否・制御文字の拒否と、requirements の Rules（firestore.rules の reMaxText / reMaxLongtext）と
// 文字の境界表で同じ結果になることの確認。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDesignAnswers } from '../../src/shared/ai/designAnswers.ts';
import { DESIGN_QUESTIONS } from '../../src/shared/ai/designQuestions.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ok = (a) => validateDesignAnswers(a).ok;
const TEXT_ID = 'q-image';
const LONG_ID = 'q-design-dislike';

test('6 qids only / unknown qid rejected', () => {
  assert.deepEqual(DESIGN_QUESTIONS.map((q) => q.id), ['q-design-dislike', 'q-image', 'q-design-ref', 'q-brand', 'q-design-media', 'q-design-sp']);
  const all = Object.fromEntries(DESIGN_QUESTIONS.map((q) => [q.id, '回答']));
  assert.deepEqual(validateDesignAnswers(all), { ok: true, answers: all });
  assert.deepEqual(validateDesignAnswers({}), { ok: true, answers: {} });
  assert.deepEqual(validateDesignAnswers({ ...all, 'q-strength': 'x' }), { ok: false, field: 'answers', count: 1 });
  assert.deepEqual(validateDesignAnswers({ __proto__x: 'a', constructor: 'b' }), { ok: false, field: 'answers', count: 2 });
  for (const bad of [null, undefined, 'x', 1, [], ['a'], new Map()]) assert.deepEqual(validateDesignAnswers(bad), { ok: false, field: 'answers', count: 1 });
  for (const v of [['a'], 1, null, true, { a: 1 }]) assert.equal(ok({ [TEXT_ID]: v }), false, JSON.stringify(v));
});

test('text 120 ok 121 ng / longtext 600 ok 601 ng (trim 後)', () => {
  assert.equal(ok({ [TEXT_ID]: 'a'.repeat(120) }), true);
  assert.equal(ok({ [TEXT_ID]: 'a'.repeat(121) }), false);
  assert.equal(ok({ [TEXT_ID]: `  ${'a'.repeat(120)}\u3000` }), true);
  assert.equal(ok({ [TEXT_ID]: 'あ'.repeat(120) }), true);
  assert.equal(ok({ [LONG_ID]: 'a'.repeat(600) }), true);
  assert.equal(ok({ [LONG_ID]: 'a'.repeat(601) }), false);
  assert.equal(ok({ [LONG_ID]: ` ${'a'.repeat(600)} ` }), true);
  assert.equal(ok({ [LONG_ID]: 'a' }), true);
  assert.equal(ok({ [TEXT_ID]: 'a' }), true);
});

test('empty / whitespace-only (\\s, U+3000, U+FEFF, \\v) rejected', () => {
  for (const v of ['', ' ', '\u3000', '\uFEFF', '\u00A0', ' \u3000 ']) {
    assert.equal(ok({ [TEXT_ID]: v }), false, JSON.stringify(v));
    assert.equal(ok({ [LONG_ID]: v }), false, JSON.stringify(v));
  }
  assert.equal(ok({ [TEXT_ID]: '\v' }), false);
});

test('C0 / DEL / U+202A-202E / U+2066-2069 rejected', () => {
  const ctl = ['\u0000', '\u0001', '\t', '\n', '\r', '\u001F', '\u007F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069'];
  for (const c of ctl) {
    assert.equal(ok({ [TEXT_ID]: `a${c}b` }), false, c.codePointAt(0).toString(16));
    if (c !== '\n') assert.equal(ok({ [LONG_ID]: `a${c}b` }), false, c.codePointAt(0).toString(16));
  }
  // longtext は LF だけ許す（lead 判定。CRLF→LF・TAB→空白の正規化は送る側）。text の改行は拒否
  assert.equal(ok({ [LONG_ID]: '1行目\n2行目\n\n3行目' }), true);
  assert.equal(ok({ [TEXT_ID]: '1行目\n2行目' }), false);
  for (const c of ['\t', '\r', '\r\n', '\u202E', '\u000B', '\u007F']) assert.equal(ok({ [LONG_ID]: `a\n${c}b` }), false, JSON.stringify(c));
  for (const c of ['\u0020', '\u0080', '\u200B', '\u2029x', '\u2070']) assert.equal(ok({ [TEXT_ID]: `a${c}b` }), true, c.codePointAt(0).toString(16));
  const r = validateDesignAnswers({ [TEXT_ID]: 'a\u202Eb', [LONG_ID]: 'secret\u0000' });
  assert.deepEqual(r, { ok: false, field: 'answers', count: 2 });
  assert.ok(!JSON.stringify(r).includes('secret'));
});

/** firestore.rules の生成区間の reMax*()（RE2）を JS の正規表現にする（\s は RE2 の [\t\n\f\r ]） */
function rulesRe(name) {
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const m = rules.match(new RegExp(`function ${name}\\(\\) \\{ return '(.*)'; \\}`));
  assert.ok(m, `${name} が firestore.rules に無い`);
  const src = m[1].replace(/\\\\/g, '\\').replace(/^\(\?s\)/, '').replace(/\\s/g, '\\t\\n\\f\\r ').replace(/\\x\{([0-9A-Fa-f]+)\}/g, '\\u{$1}');
  return new RegExp(`^(?:${src})$`, 'su');
}

test('same outcomes as requirements Rules table', () => {
  const table = [
    '', ' ', '\u3000', '\uFEFF', '\u000B', '\u00A0', '\u2028', 'a', ' a ', '\u3000a\u3000', '\uFEFFa', 'a b',
    'a'.repeat(119), 'a'.repeat(120), 'a'.repeat(121), ` ${'a'.repeat(120)} `, 'あ'.repeat(120), 'あ'.repeat(121),
    '😀'.repeat(120), '😀'.repeat(121), 'a'.repeat(599), 'a'.repeat(600), 'a'.repeat(601), `\u3000${'b'.repeat(600)}\u3000`,
  ];
  const reText = rulesRe('reMaxText');
  const reLong = rulesRe('reMaxLongtext');
  for (const v of table) {
    assert.equal(ok({ [TEXT_ID]: v }), reText.test(v), `text ${JSON.stringify(v.slice(0, 8))} len=${v.length}`);
    assert.equal(ok({ [LONG_ID]: v }), reLong.test(v), `longtext ${JSON.stringify(v.slice(0, 8))} len=${v.length}`);
  }
});
