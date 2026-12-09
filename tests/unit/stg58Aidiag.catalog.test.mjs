// U-AI: 項目表（R-2: functions 側だけ）・点数（§4）。I07 点数はサーバー計算。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../../functions/src/ai/diagnosisCatalog.ts';
import * as S from '../../functions/src/ai/diagnosisScore.ts';
import { AI_IDS, CATEGORIES } from './stg58Aidiag/stg58AidiagCommon.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('CAT-1: 項目表は diag-catalog@1・32 項目（rule 21 + ai 11）・id 一意・R-C2 は点数項目に入らない', () => {
  assert.equal(C.DIAG_CATALOG_VERSION, 'diag-catalog@1');
  assert.equal(C.DIAG_ITEMS.length, 32);
  assert.equal(C.DIAG_ITEMS.filter((i) => i.kind === 'rule').length, 21);
  assert.deepEqual(C.DIAG_ITEMS.filter((i) => i.kind === 'ai').map((i) => i.id).sort(), [...AI_IDS].sort());
  assert.equal(new Set(C.DIAG_ITEMS.map((i) => i.id)).size, 32);
  assert.ok(!C.DIAG_ITEMS.some((i) => i.id === 'R-C2'));
  for (const i of C.DIAG_ITEMS) { assert.equal(i.weight, 1, i.id); assert.ok(CATEGORIES.includes(i.categoryId), i.id); }
});

test('CAT-2 (R-2): 項目表は functions だけ。src/ と gen-ai-shared の対象に入れない', () => {
  assert.ok(fs.existsSync(path.join(root, 'functions/src/ai/diagnosisCatalog.ts')), 'functions/src/ai/diagnosisCatalog.ts が無い');
  assert.ok(!fs.existsSync(path.join(root, 'functions/src/ai/shared/diagCatalog.ts')), 'shared/diagCatalog.ts を作らない（R-2）');
  assert.ok(!fs.existsSync(path.join(root, 'src/shared/ai/diagCatalog.ts')));
  // U-0S は src/shared/diagnosis（期限ロジック）を共有対象にする＝'diag' の語自体は許す。禁止するのは項目表（Catalog）を対象に入れること（R-2）
  assert.ok(!/diagw*catalog/i.test(fs.readFileSync(path.join(root, 'scripts/gen-ai-shared.mjs'), 'utf8')), 'gen-ai-shared の対象に項目表を入れない');
});

const mk = (cat, n, outcome, start = 0) => Array.from({ length: n }, (_, i) => ({ id: `${cat}-${start + i}`, categoryId: cat, weight: 1, outcome }));

test('SC-1: 項目の点（pass/good=1・partial=0.5・fail/poor=0）。カテゴリ点は round(100×Σ/Σw)', () => {
  const r = S.scoreDiagnosis([...mk('seo', 1, 'pass'), ...mk('seo', 1, 'partial', 1), ...mk('seo', 2, 'fail', 2)]);
  assert.equal(r.categories.seo, 38); // round(100 * 1.5 / 4) = 37.5 -> 38
});

test('SC-2: unknown・unverified は分母から外す。評価できた項目が 2 未満のカテゴリは null（未評価）', () => {
  const r = S.scoreDiagnosis([...mk('seo', 1, 'pass'), ...mk('seo', 3, 'unknown', 1), ...mk('trust', 2, 'pass'), ...mk('trust', 1, 'unverified', 2)]);
  assert.equal(r.categories.seo, null);
  assert.equal(r.categories.trust, 100);
  assert.equal(r.evaluated, 3);
  assert.equal(r.totalItems, 7);
});

test('SC-3: 総合は点のあるカテゴリの単純平均（整数）。点のあるカテゴリが 5 未満なら null', () => {
  const five = CATEGORIES.slice(0, 5).flatMap((c, i) => mk(c, 2, i % 2 ? 'fail' : 'pass'));
  const r5 = S.scoreDiagnosis(five);
  assert.equal(r5.total, Math.round((100 + 0 + 100 + 0 + 100) / 5));
  const four = CATEGORIES.slice(0, 4).flatMap((c) => mk(c, 2, 'pass'));
  assert.equal(S.scoreDiagnosis(four).total, null);
});

test('SC-4: 版が違う回どうしは差を出さない・同じ版だけ差を出す', () => {
  assert.equal(S.diffScore({ catalogVersion: 'diag-catalog@1', total: 60 }, { catalogVersion: 'diag-catalog@2', total: 70 }), null);
  assert.equal(S.diffScore({ catalogVersion: 'diag-catalog@1', total: 60 }, { catalogVersion: 'diag-catalog@1', total: 70 }), 10);
});
