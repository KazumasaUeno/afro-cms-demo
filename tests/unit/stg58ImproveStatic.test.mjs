// U-C: 配線の静的な確認（Firebase を起動しない）。callable 4 本・AI フラグ・上限定数・削除対象・quota scope
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (rel) => {
  const f = new URL(`../../${rel}`, import.meta.url);
  assert.ok(existsSync(f), `${rel} が無い`);
  return readFileSync(f, 'utf8');
};
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('functions/src/diagnosis/index.ts が 4 本を export（callable 3 + worker 1）', () => {
  const src = strip(read('functions/src/diagnosis/index.ts'));
  for (const name of ['requestDiagnosis', 'diagnoseSiteTask', 'shareDiagnosis', 'createFollowUpProject']) {
    assert.match(src, new RegExp(`\\b${name}\\b`), `${name} が barrel に無い`);
  }
});

test('functions/src/index.ts が診断の barrel を取り込む（呼び出し元 1 件以上。0 件なら未実装）', () => {
  assert.match(strip(read('functions/src/index.ts')), /diagnosis/);
});

test('AI_QUOTA_DIAGNOSIS = {perCycle: 3, globalPerMonth: 50}（limits.ts）', async () => {
  const limits = await import('../../functions/src/ai/limits.ts');
  assert.ok(limits.AI_QUOTA_DIAGNOSIS, 'AI_QUOTA_DIAGNOSIS が無い');
  assert.equal(limits.AI_QUOTA_DIAGNOSIS.perCycle, 3);
  assert.equal(limits.AI_QUOTA_DIAGNOSIS.globalPerMonth, 50);
  assert.equal(limits.AI_QUOTA.globalPerMonth, 200, '既存の上限は変えない（additive only）');
});

test('QuotaScope に diagnosis を足す（requirements / sitemap / design は残す）', () => {
  const q = strip(read('functions/src/ai/quota.ts'));
  assert.match(q, /type QuotaScope = [^;]*'diagnosis'/);
  for (const s of ['requirements', 'sitemap', 'design']) assert.match(q, new RegExp(`type QuotaScope = [^;]*'${s}'`));
});

test('AI_DIAGNOSIS_MODE: 既定 off（flags.ts）・本番既定 off', () => {
  const f = strip(read('functions/src/ai/flags.ts'));
  assert.match(f, /defineString\(\s*'AI_DIAGNOSIS_MODE'\s*,\s*\{\s*default:\s*(AI_MODE_DEFAULT|'off')/);
  assert.match(f, /AI_DESIGN_MODE/, '既存のフラグを消さない');
});

test('purge: AI_DRAFT_PURGE_TARGETS に diagnosis を足す（既存の sitemap・design は残す）', async () => {
  const purge = await import('../../functions/src/ai/purge.ts');
  assert.deepEqual([...purge.AI_DRAFT_PURGE_TARGETS], ['sitemap', 'design', 'diagnosis']);
});

test('purge: AI_DIAGNOSIS_RETENTION_DAYS を保持日数として読む（コードに既定値なし）', () => {
  const all = strip(read('functions/src/ai/purge.ts')) + strip(read('functions/src/ai/flags.ts'));
  assert.match(all, /AI_DIAGNOSIS_RETENTION_DAYS/);
});

test('AI を呼ぶ側は functions/src/diagnosis に generateDiagnosis の呼び出し元がある（W0 の Port の呼び出し元 1 件以上）', () => {
  const src = strip(read('functions/src/diagnosis/index.ts'));
  assert.match(src, /./);
  const files = ['task.ts', 'request.ts'].map((f) => `functions/src/diagnosis/${f}`).filter((f) => existsSync(new URL(`../../${f}`, import.meta.url)));
  assert.ok(files.length > 0, 'functions/src/diagnosis/ に request.ts / task.ts が無い');
  assert.ok(files.some((f) => /generateDiagnosis|createDiagnosisGenerator|diagnosisGeneratorFromClient/.test(read(f))), 'generateDiagnosis の呼び出し元が 0 件');
});

test('W0 の診断モジュールを編集していない（generateDiagnosis.ts の export は従来のまま）', () => {
  const g = read('functions/src/ai/generateDiagnosis.ts');
  for (const n of ['generateDiagnosis', 'createDiagnosisGenerator', 'buildDiagnosisRequest']) assert.match(g, new RegExp(`export (async )?function ${n}`));
});
