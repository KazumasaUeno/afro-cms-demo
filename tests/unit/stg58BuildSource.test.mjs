// U-A（test-first）: build / quality の callable ソースの不変条件（ST-14・ST-15・X03）。Grep 型。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, read } from './stg58Shared/_h.mjs';

const listTs = (d) => {
  const dir = path.join(root, d);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => `${d}/${f}`) : [];
};
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:])\/\/.*$/gm, '$1');
const FILES = () => [...listTs('functions/src/build'), ...listTs('functions/src/quality')];
const BUILD_T = 'functions/src/build/transition.ts';
const QUALITY_T = 'functions/src/quality/transition.ts';

test('実装が存在する（build/transition.ts・quality/check.ts・quality/transition.ts）', () => {
  for (const f of [BUILD_T, 'functions/src/quality/check.ts', QUALITY_T]) assert.ok(fs.existsSync(path.join(root, f)), `${f} が無い`);
});

test('ST-15 ①: build / quality のコードに approvals・cmsEvents への set / update / delete が 0 件（追記は create のみ）', () => {
  const files = FILES();
  assert.ok(files.length >= 4, `対象ファイルが少ない: ${files.length}`);
  const offenders = [];
  for (const f of files) {
    const code = stripComments(read(f));
    // 承認記録を指す式（approvalRef / approvals / approval という名前）を第 1 引数にする tx|batch|ref の set / update / delete
    for (const m of code.matchAll(/(?:tx|batch|\w*[Rr]ef\w*)\s*\.\s*(set|update|delete)\s*\(\s*([^,)]*)/g)) {
      if (/approval|cmsEvents/i.test(m[2]) || /approval|cmsEvents/i.test(m[0])) offenders.push(`${f}: ${m[0].trim()}`);
    }
    if (/\.doc\([^)]*approvals[^)]*\)\s*\.\s*(set|update|delete)\s*\(/.test(code)) offenders.push(`${f}: doc(approvals).set/update/delete`);
  }
  assert.deepEqual(offenders, []);
});

test('ST-15 ①: 承認記録は tx.create（既存なら失敗＝上書き不能）で書く', () => {
  for (const f of [BUILD_T, QUALITY_T]) {
    assert.match(stripComments(read(f)), /\.create\(\s*approvalRef|\.create\(\s*\w*[Aa]pproval/, `${f} が承認記録を create していない`);
  }
});

test('ST-15 ②: approve 記録に prevHash を入れて連鎖させる（build・quality 両方）', () => {
  for (const f of [BUILD_T, QUALITY_T]) assert.match(stripComments(read(f)), /prevHash/, `${f} に prevHash が無い`);
});

test('ST-14: quality の complete 記録に checksHash を入れる（shared の checksHash を使う）', () => {
  const code = stripComments(read(QUALITY_T));
  assert.match(code, /checksHash/);
  assert.match(code, /from '\.\.\/shared\/quality\/registry'/, 'shared/quality/registry の checksHash を使っていない');
});

test('Q10: complete は同じ TX で operation.acceptedAt を書き、release の遷移は書かない（段階 6 の省略）', () => {
  const code = stripComments(read(QUALITY_T));
  assert.match(code, /operation/);
  assert.match(code, /acceptedAt/);
  assert.doesNotMatch(code, /release/i, 'release を書いている（省略のはず）');
});

test('X03: side・actorRole・actorUid は入力（req.data / input）から読まない', () => {
  assert.ok(FILES().length >= 4, '対象ファイルが無い');
  for (const f of FILES()) {
    const code = stripComments(read(f));
    assert.doesNotMatch(code, /(?:data|input|req\.data|d)\s*\.\s*(side|actorRole|actorUid|actorName|proxy)\b/, `${f} がクライアント値から読んでいる`);
  }
});

test('X03: 案件・accounts は TX の中で読み直す（resolveCaller と runTransaction を使う）', () => {
  for (const f of [BUILD_T, 'functions/src/quality/check.ts', QUALITY_T]) {
    const code = stripComments(read(f));
    assert.match(code, /resolveCaller/, `${f}`);
    assert.match(code, /runTransaction/, `${f}`);
  }
});

test('Q06: 制作の完了は design 承認済みが前提（design-not-approved）・reopen は品質着手後は拒否（quality-started）', () => {
  const code = stripComments(read(BUILD_T));
  assert.match(code, /design-not-approved/);
  assert.match(code, /quality-started/);
});

test('NC-3: 品質は登録簿が空なら checklist-missing（依頼を作らない）', () => {
  const code = stripComments(read('functions/src/quality/check.ts'));
  assert.match(code, /checklist-missing/);
  assert.match(code, /resolveChecklist/);
});

test('配線: quality barrel が checkQuality・transitionQuality を export する', () => {
  const code = stripComments(read('functions/src/quality/index.ts'));
  assert.match(code, /\bcheckQuality\b/);
  assert.match(code, /\btransitionQuality\b/);
});

test('functions/src/index.ts は U-A で触らない（barrel だけ）', () => {
  const idx = read('functions/src/index.ts');
  assert.match(idx, /export \* from '\.\/build'/);
  assert.match(idx, /export \* from '\.\/quality'/);
});

test('ST-15 ②（F1・F2）: 連鎖は prevId・chainSeq つきで、直前の記録は chainSeq の降順 1 件で引く（上限のない全件読みを毎回しない）', () => {
  for (const f of [BUILD_T, QUALITY_T]) {
    const code = stripComments(read(f));
    assert.match(code, /chainLinkOf\(/, `${f} が chainLinkOf を使っていない`);
    assert.match(code, /prevId/, `${f} に prevId が無い`);
    assert.match(code, /chainSeq/, `${f} に chainSeq が無い`);
  }
  const common = stripComments(read('functions/src/build/common.ts'));
  assert.match(common, /orderBy\(\s*'chainSeq'\s*,\s*'desc'\s*\)\s*\.limit\(\s*1\s*\)/);
});

test('F10: 承認後の URL の変更（build-u{seq}）に上限がある', () => {
  assert.match(stripComments(read(BUILD_T)), /seq > STAGE_MAX_URL_CHANGES/);
});

test('F5: staging URL の判定は shared の isStagingUrl 1 か所（画面と callable が同じ関数）', () => {
  assert.match(stripComments(read(BUILD_T)), /from '\.\.\/shared\/stage58\/url'/);
  assert.match(stripComments(read('src/live/build.ts')), /from '@\/shared\/stage58\/url'/);
  assert.doesNotMatch(stripComments(read('src/live/build.ts')), /https:/, 'src/live/build.ts に URL の判定が複製されている');
});
