// スタジオ AI のデプロイ関門（IMPL_PLAN U5・DATA §12・THREAT T-13/T-14 TEST-14）。何もデプロイしない・gcloud は偽物・一時ディレクトリだけ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { STUDIO_AI_COLLECTIONS_EXPECTED, checkAiLegalClearance, checkDesignStudioGuard, parseStudioAllowlist, parseStudioModeStrict, sourceStudioCollections } from '../../scripts/deploy-firebase.mjs';

const P = 'afro-test-proj';
const ENV = 'STUDIO_AI_MODE=internal\nSTUDIO_AI_PROJECT_ALLOWLIST=p1\nPRESENT_JPY_PER_USD=160\nPRESENT_STITCH_JPY_PER_SCREEN=50\n';
const LEGAL = '# 法務\nAI-SCOPE: design-studio\n';
const CONTRACT = `export const STUDIO_AI_PROJECT_COLLECTIONS = [${STUDIO_AI_COLLECTIONS_EXPECTED.map((c) => `'${c}'`).join(', ')}] as const;\n`;
const FILES = {
  'src/index.ts': 'export const { purgeStudioAiProject } = make();\n', 'src/ai/shared/studioAiContract.ts': CONTRACT,
  'src/ai/index.ts': 'async function f() { await sweepStudioAiRuns(db); }\n',
  'lib/index.js': 'exports.purgeStudioAiProject = x.purgeStudioAiProject;\n', 'lib/ai/index.js': '(0, s.sweepStudioAiRuns)(db);\n',
  'lib/ai/shared/studioAiContract.js': `exports.STUDIO_AI_PROJECT_COLLECTIONS = ${JSON.stringify(STUDIO_AI_COLLECTIONS_EXPECTED)};\n`,
};
const RETENTION = 'x\nSTUDIO-AI-PURGE: purgeStudioAiProject を先に実行する\n';
const okExec = () => ({ status: 0, stdout: JSON.stringify([{ name: 'v1' }]) });

function withDir({ env = ENV, legal = LEGAL, files = {}, retention = RETENTION }, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'afro-studio-guard-'));
  try {
    if (env !== null) writeFileSync(join(dir, `.env.${P}`), env);
    for (const [rel, text] of Object.entries({ ...FILES, ...files })) {
      if (text === null) continue;
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const legalFile = join(dir, 'legal.md'); if (legal !== null) writeFileSync(legalFile, legal);
    const retentionFile = join(dir, 'retention.md'); if (retention !== null) writeFileSync(retentionFile, retention);
    return fn({ functionsDir: dir, legalFile, retentionFile, exec: okExec });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const run = (cfg, o = {}) => withDir(cfg, (d) => checkDesignStudioGuard(P, { ...d, ...o }));

test('mode: 未設定・空・off は何も見ない（gcloud も呼ばない）。綴り違いは拒否。on は段階 1 では拒否', () => {
  for (const env of [null, 'STUDIO_AI_MODE=off\n', 'STUDIO_AI_MODE=\n']) assert.equal(run({ env, legal: null, retention: null, files: { 'src/index.ts': null } }, { exec: () => { throw new Error('called'); } }), 'off');
  for (const v of ['onn', 'true', '1']) assert.throws(() => parseStudioModeStrict(v), /不正/);
  assert.throws(() => run({ env: 'STUDIO_AI_MODE=on\n' }), /段階 1 では出せません/);
  assert.equal(parseStudioModeStrict(' Internal '), 'internal');
});
test('internal: すべてそろえば通る（保持日数は要求しない）', () => { assert.equal(run({}), 'internal'); });
test('internal: AI-SCOPE: design-studio が無い・AI-SCOPE: design だけ → 止まる（TEST-14）', () => {
  for (const legal of [null, '# x\n', 'AI-SCOPE: design\n', 'AI-SCOPE: design-studios\n', '```\nAI-SCOPE: design-studio\n```\n']) assert.throws(() => run({ legal }), /AI-SCOPE: design-studio/, String(legal));
  assert.equal(run({ legal: 'AI-SCOPE: present, design-studio\n' }), 'internal');
});
test('internal: 許可リストが空・不正だけ → 止まる', () => {
  for (const l of ['', ' , ', 'a b!']) assert.throws(() => run({ env: ENV.replace('ALLOWLIST=p1', `ALLOWLIST=${l}`) }), /ALLOWLIST/);
  assert.deepEqual(parseStudioAllowlist('p1, p2,p1,bad id'), ['p1', 'p2']);
});
test('internal: 費用 params が無い・不正 → 止まる', () => {
  for (const bad of ['PRESENT_JPY_PER_USD=', 'PRESENT_JPY_PER_USD=0', 'PRESENT_STITCH_JPY_PER_SCREEN=-1', 'PRESENT_STITCH_JPY_PER_SCREEN=1e3']) assert.throws(() => run({ env: ENV + bad + '\n' }), /費用の params/, bad);
  assert.throws(() => run({ env: ENV.replace('PRESENT_JPY_PER_USD=160\n', '') }), /PRESENT_JPY_PER_USD/);
});
test('internal: Stitch・Anthropic の Secret の有効な版が無い・gcloud 失敗 → 止まる（--project を明示）', () => {
  const calls = [];
  const exec = (args) => { calls.push(args); return args[3] === 'ANTHROPIC_API_KEY' ? { status: 0, stdout: '[]' } : { status: 0, stdout: '[{}]' }; };
  assert.throws(() => run({}, { exec }), /ANTHROPIC_API_KEY に有効な版がありません/);
  assert.ok(calls.every((a) => a.includes('--project') && a.includes(P)));
  assert.throws(() => run({}, { exec: (a) => (a[3] === 'STITCH_API_KEY' ? { status: 0, stdout: '[]' } : okExec()) }), /STITCH_API_KEY に有効な版がありません/);
  assert.throws(() => run({}, { exec: () => ({ status: 1, stdout: '', error: null }) }), /STUDIO_AI_MODE=internal ですが Secret/);
});
test('internal: 削除の配線の欠け（export・コレクション不一致・runbook の印・片付けの段・lib）→ それぞれ止まる', () => {
  for (const [files, re] of [
    [{ 'src/index.ts': 'export const x = 1;\n' }, /purgeStudioAiProject を export/],
    [{ 'src/ai/shared/studioAiContract.ts': CONTRACT.replace(", 'studioAiRuns'", '') }, /一致しません/],
    [{ 'src/ai/shared/studioAiContract.ts': CONTRACT.replace("]", ", 'studioAiNew']") }, /一致しません/],
    [{ 'src/ai/index.ts': '// sweepStudioAiRuns(db)\n' }, /sweepStudioAiRuns/],
    [{ 'lib/index.js': 'exports.purgeStudioAiProject = void 0;\n' }, /lib\/index\.js が purgeStudioAiProject/],
    [{ 'lib/ai/shared/studioAiContract.js': 'exports.STUDIO_AI_PROJECT_COLLECTIONS = ["studioAi"];\n' }, /lib の STUDIO_AI_PROJECT_COLLECTIONS/],
    [{ 'lib/ai/index.js': '// nothing\n' }, /lib\/ai\/index\.js に sweepStudioAiRuns/],
    [{ 'lib/ai/shared/studioAiContract.js': 'require("firebase-functions");\n' }, /読めません/],
  ]) assert.throws(() => run({ files }), re, JSON.stringify(Object.keys(files)));
  assert.throws(() => run({ retention: 'STUDIO-AI-PURGE が行頭に無い\n  STUDIO-AI-PURGE: 先頭が空白\n' }), /STUDIO-AI-PURGE/);
  assert.throws(() => run({ retention: null }), /STUDIO-AI-PURGE/);
  assert.equal(withDir({ files: { 'lib/index.js': null, 'lib/ai/index.js': null } }, (d) => checkDesignStudioGuard(P, { ...d, purgeWiring: false })), 'internal', 'purgeWiring:false は lib を見ない');
});
test('checkAiLegalClearance から呼ばれる（既存の関門は変わらない）。実物の docs・contract が関門の期待値と一致', () => {
  withDir({ env: 'AI_REQUIREMENTS_MODE=off\nSTUDIO_AI_MODE=internal\n', legal: null }, (d) => assert.throws(() => checkAiLegalClearance(P, { functionsDir: d.functionsDir, legalFile: d.legalFile, purgeWiring: false }), /AI-SCOPE: design-studio|ALLOWLIST/));
  withDir({ env: 'AI_REQUIREMENTS_MODE=off\n' }, (d) => assert.equal(checkAiLegalClearance(P, { functionsDir: d.functionsDir, legalFile: d.legalFile, purgeWiring: false }), 'off'));
  const real = readFileSync(new URL('../../functions/src/ai/shared/studioAiContract.ts', import.meta.url), 'utf8');
  assert.deepEqual(sourceStudioCollections(real), STUDIO_AI_COLLECTIONS_EXPECTED);
  assert.match(readFileSync(new URL('../../docs/design/DATA_RETENTION_DRAFT.md', import.meta.url), 'utf8'), /^STUDIO-AI-PURGE:/m);
  assert.match(readFileSync(new URL('../../docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md', import.meta.url), 'utf8'), /^AI-SCOPE: design-studio$/m);
  // 本番の値は段階 1 では off か internal（internal は許可リスト必須）。on は段階 1 で出さない（12-13 a6f69e2 で internal へ）
  const prodEnv = readFileSync(new URL('../../functions/.env.afro-cms-4a6ff', import.meta.url), 'utf8');
  assert.match(prodEnv, /^STUDIO_AI_MODE=(off|internal)$/m);
  if (/^STUDIO_AI_MODE=internal$/m.test(prodEnv)) assert.match(prodEnv, /^STUDIO_AI_PROJECT_ALLOWLIST=\S+$/m);
});
