// 移行の書き込み停止 F-3: Rules の停止版（scripts/gen-freeze-rules.mjs が今の Rules から生成。手書きしない）の静的な検査。実行: npm run test:unit
// エミュレータでの挙動（読み取りの結果が今と同じ・全 match パスで書き込み拒否）は tests/rules/freeze.test.mjs・tests/storage/freeze-storage.test.mjs（JDK 21 が要る）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertFreezeOutput, buildAll, concreteMatchPaths, freezeRules, parseAllows, FREEZE_TARGETS } from '../../scripts/gen-freeze-rules.mjs';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const READ = new Set(['get', 'list', 'read']);
const normEol = (s) => s.replace(/\r\n/g, '\n');

test('コミット済みの停止版は今の Rules から作った結果と一致する（rules:gen の作り忘れを止める）', () => {
  for (const { out, text } of buildAll()) assert.equal(normEol(read(out)), normEol(text), `${out} が古い（npm run rules:gen）`);
});

test('停止版には create・update・delete・write の allow が 1 つも無い（Firestore・Storage）', () => {
  for (const { out } of FREEZE_TARGETS) {
    const stmts = parseAllows(read(out));
    assert.ok(stmts.length > 10 || out.startsWith('storage'), `${out}: allow が少なすぎる（${stmts.length}）`);
    for (const s of stmts) assert.ok(s.methods.every((m) => READ.has(m)), `${out}: 書き込みの許可が残っている: ${s.text.slice(0, 80)}`);
  }
});

test('読み取りの allow は元と同じ順・同じ条件（メソッド一覧の書き込み分を外しただけ）。読み取りの結果は変わらない', () => {
  for (const { src, out } of FREEZE_TARGETS) {
    const before = parseAllows(read(src)).map((s) => ({ methods: s.methods.filter((m) => READ.has(m)), cond: normEol(s.text.slice(s.bodyStart - s.start)) })).filter((s) => s.methods.length > 0);
    const after = parseAllows(read(out)).map((s) => ({ methods: s.methods, cond: normEol(s.text.slice(s.bodyStart - s.start)) }));
    assert.equal(after.length, before.length, `${out}: 読み取りの allow の数が違う`);
    assert.deepEqual(after, before);
  }
});

test('元の Rules の allow は Firestore 数百・Storage 数件で、書き込みのある文が 1 件以上ある（検査が空振りしていない）', () => {
  const fs = parseAllows(read('firestore.rules'));
  const st = parseAllows(read('storage.rules'));
  assert.ok(fs.length > 100, `firestore.rules の allow ${fs.length} 件`);
  assert.ok(st.length >= 4, `storage.rules の allow ${st.length} 件`);
  assert.ok(fs.some((s) => s.methods.some((m) => !READ.has(m))));
});

test('match のパス: Firestore 50 以上・Storage 4 以上を列挙できる（全 match パスの書き込み拒否の試験が空振りしない）', () => {
  assert.ok(concreteMatchPaths(read('firestore.rules')).length >= 50);
  assert.ok(concreteMatchPaths(read('storage.rules')).length >= 4);
});

// ---- 変換の規則（合成入力） ----
const SAMPLE = `rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    function f(x) { return x == 'a;b' || x == "//c"; }   // allow create: if true;
    match /a/{id} {
      allow get, list: if f(id);   // allow write: if true;
      allow create: if request.auth != null
        && (id == 'x;'); /* allow delete: if true; */
      allow update, delete: if false;
    }
    match /b/{id} {
      allow read, write: if isOk(
        id, [1;2]);
    }
  }
}`;

test('変換の規則: 書き込み専用の文は文ごと外す・read, write は read だけ残す・文字列とコメントの中の allow / ; は文として扱わない', () => {
  const out = freezeRules(SAMPLE, 'sample.rules');
  const stmts = parseAllows(out);
  assert.deepEqual(stmts.map((s) => s.methods), [['get', 'list'], ['read']]);
  assert.match(out, /allow get, list: if f\(id\);/);
  assert.match(out, /allow read: if isOk\(\s+id, \[1;2\]\);/);
  assert.match(out, /function f\(x\) \{ return x == 'a;b' \|\| x == "\/\/c"; \}/);
  assert.ok(!/allow create: if request/.test(out));
});

test('変換: CRLF の入力は CRLF で返す。読めない allow・閉じない文は throw', () => {
  assert.ok(freezeRules(SAMPLE.replace(/\n/g, '\r\n'), 's').includes('\r\n'));
  assert.throws(() => parseAllows('match /a { allow rite: if true; }'), /読めません/);
  assert.throws(() => parseAllows('match /a { allow read: if true '), /閉じていません/);
});

test('変換: 同じ入力から同じ出力（冪等・生成日時などを入れない）', () => {
  assert.equal(freezeRules(SAMPLE, 's'), freezeRules(SAMPLE, 's'));
});

test('コメントを挟んだ allow（allow/*x*/write・allow//c 改行）も検出して外す。残さない', () => {
  const src = 'service x { match /a/{id} { allow/*x*/write: if true;\n allow /*y*/ get, /*z*/ update: if f();\n allow// c\n delete: if true; } }';
  const stmts = parseAllows(src);
  assert.deepEqual(stmts.map((s) => s.methods), [['write'], ['get', 'update'], ['delete']]);
  const out = freezeRules(src, 's');
  assert.deepEqual(parseAllows(out).map((s) => s.methods), [['get']]);
});

test('自己検査: 書き込みの allow が残った出力・読み飛ばした allow がある出力は throw', () => {
  assert.doesNotThrow(() => assertFreezeOutput('match /a { allow read: if true; /* allow write: if true; */ }'));
  assert.throws(() => assertFreezeOutput('match /a { allow get, create: if true; }'), /書き込み/);
  assert.throws(() => assertFreezeOutput('match /a { allow/*x*/write: if true; }'), /書き込み/);
});

test('allow read; のような未対応の形は形を名指しして throw', () => {
  assert.throws(() => parseAllows('match /a { allow read; }'), /未対応の allow の形.*allow read;/);
  assert.throws(() => freezeRules('match /a { allow write; allow read: if true; }', 's'), /未対応の allow の形/);
});
