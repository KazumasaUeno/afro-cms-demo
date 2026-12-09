// U-C: AI_DIAGNOSIS_MODE の deploy 関門（DATA v0.2 §7.3 checkDiagnosisGuard）。fail closed。
// off（本番の既定）・未設定・不明な値は通す。internal|on は 行「AI-SCOPE: diagnosis」・AI_DIAGNOSIS_RETENTION_DAYS（1〜400）・削除の配線（'diagnosis'）が全部要る
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as guard from '../../scripts/deploy-firebase.mjs';
import { RETENTION_CASES } from './aiPurgeCases.mjs';

const PURGE_OK = "export const AI_DRAFT_PURGE_TARGETS: readonly string[] = ['sitemap', 'design', 'diagnosis'] as const;\n";
const INDEX_OK = "const purge = make();\nexport const { purgeAiDraftOutputs } = purge;\n";
const LIB_PURGE_OK = '"use strict";\nexports.AI_DRAFT_PURGE_TARGETS = ["sitemap", "design", "diagnosis"];\n';
const LIB_INDEX_OK = 'throw new Error("must not be imported");\nexports.purgeAiDraftOutputs = purge.purgeAiDraftOutputs;\n';
const WIRED = { 'src/ai/purge.ts': PURGE_OK, 'src/index.ts': INDEX_OK, 'lib/ai/purge.js': LIB_PURGE_OK, 'lib/index.js': LIB_INDEX_OK };
const INT = 'AI_DIAGNOSIS_MODE=internal\nAI_DIAGNOSIS_RETENTION_DAYS=30\n';
const ON = 'AI_DIAGNOSIS_MODE=on\nAI_DIAGNOSIS_RETENTION_DAYS=30\n';

function withDir(env, files, clearance, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'afro-ai-diag-'));
  const all = { 'package.json': '{}', '.env.p1': env, ...files, ...(clearance === null ? {} : { 'clearance.md': clearance }) };
  try {
    for (const [rel, body] of Object.entries(all)) {
      if (body === null) continue;
      const p = join(dir, ...rel.split('/'));
      mkdirSync(join(p, '..'), { recursive: true });
      writeFileSync(p, body);
    }
    return fn({ functionsDir: dir, legalFile: join(dir, 'clearance.md') });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const fn = () => {
  assert.equal(typeof guard.checkDiagnosisGuard, 'function', 'deploy-firebase.mjs が checkDiagnosisGuard を export していない（U-C 未実装）');
  return guard.checkDiagnosisGuard;
};

test('off・未設定・不明な値は配線も記録も無くても通す（本番の既定は off）', () => {
  const check = fn();
  withDir('AI_DIAGNOSIS_MODE=off\n', {}, null, (o) => assert.equal(check('p1', o), 'off'));
  withDir('AI_REQUIREMENTS_MODE=internal\n', {}, null, (o) => assert.equal(check('p1', o), ''));
  withDir('AI_DIAGNOSIS_MODE=yes\n', {}, null, (o) => assert.equal(check('p1', o), 'yes'));
});

test('internal: 記録の行 AI-SCOPE: diagnosis が無ければ拒否（on だけでなく internal から要求）', () => {
  const check = fn();
  withDir(INT, WIRED, null, (o) => assert.throws(() => check('p1', o), /AI-SCOPE: diagnosis/));
  withDir(INT, WIRED, '# 法務\nAI-SCOPE: sitemap, design\n', (o) => assert.throws(() => check('p1', o), /AI-SCOPE: diagnosis/));
  withDir(INT, WIRED, '```\nAI-SCOPE: diagnosis\n```\n', (o) => assert.throws(() => check('p1', o), /AI-SCOPE: diagnosis/));
});

test('internal|on: 記録・保持日数・配線がそろえば通す', () => {
  const check = fn();
  for (const env of [INT, ON]) {
    withDir(env, WIRED, 'AI-SCOPE: requirements, diagnosis\n', (o) => assert.equal(check('p1', o), env === INT ? 'internal' : 'on'));
  }
});

test('internal|on: 保持日数が未設定・不正なら拒否（RETENTION_CASES の表と同じ規則）', () => {
  const check = fn();
  for (const [name, raw, expected] of RETENTION_CASES) {
    if (typeof raw !== 'string' || /[\r\n"'#=]/.test(raw)) continue;
    withDir(`AI_DIAGNOSIS_MODE=internal\nAI_DIAGNOSIS_RETENTION_DAYS=${raw}\n`, WIRED, 'AI-SCOPE: diagnosis\n', (o) => {
      if (expected === null) assert.throws(() => check('p1', o), /AI_DIAGNOSIS_RETENTION_DAYS/, name);
      else assert.equal(check('p1', o), 'internal', name);
    });
  }
  withDir('AI_DIAGNOSIS_MODE=on\n', WIRED, 'AI-SCOPE: diagnosis\n', (o) => assert.throws(() => check('p1', o), /AI_DIAGNOSIS_RETENTION_DAYS/));
});

test('internal|on: 削除の配線が無ければ拒否（src に diagnosis なし・lib が古い・export なし・コメントアウト）', () => {
  const check = fn();
  const rec = 'AI-SCOPE: diagnosis\n';
  withDir(INT, { ...WIRED, 'src/ai/purge.ts': "export const AI_DRAFT_PURGE_TARGETS = ['sitemap', 'design'];\n" }, rec, (o) => assert.throws(() => check('p1', o), /diagnosis/));
  withDir(INT, { ...WIRED, 'src/ai/purge.ts': "// export const AI_DRAFT_PURGE_TARGETS = ['diagnosis'];\n" }, rec, (o) => assert.throws(() => check('p1', o), /diagnosis/));
  withDir(INT, { ...WIRED, 'lib/ai/purge.js': 'exports.AI_DRAFT_PURGE_TARGETS = ["sitemap","design"];\n' }, rec, (o) => assert.throws(() => check('p1', o), /diagnosis/));
  withDir(INT, { ...WIRED, 'src/index.ts': '// export const { purgeAiDraftOutputs } = purge;\n' }, rec, (o) => assert.throws(() => check('p1', o), /purgeAiDraftOutputs/));
  withDir(INT, { 'src/ai/purge.ts': null }, rec, (o) => assert.throws(() => check('p1', o), /diagnosis/));
});

test('checkAiLegalClearance（既存の入口）が診断の関門も呼ぶ: internal で記録が無ければここでも拒否', () => {
  withDir(INT, WIRED, null, (o) => assert.throws(() => guard.checkAiLegalClearance('p1', o), /AI_DIAGNOSIS_MODE=internal|AI-SCOPE: diagnosis/));
  withDir('AI_DIAGNOSIS_MODE=off\n', {}, null, (o) => assert.equal(guard.checkAiLegalClearance('p1', o), ''));
});

test('本番の functions/.env.afro-cms-4a6ff は AI_DIAGNOSIS_MODE=off を明示する（本番の既定 off。internal へはユーザー GO 後）', () => {
  assert.equal(fn()('afro-cms-4a6ff'), 'off');
  const env = readFileSync(new URL('../../functions/.env.afro-cms-4a6ff', import.meta.url), 'utf8');
  assert.match(env, /^AI_DIAGNOSIS_MODE=off\s*$/m);
});
