// スタジオ AI のデプロイ関門（IMPL_PLAN U5・DATA §12・THREAT T-13/T-14 TEST-14）。何もデプロイしない・gcloud は偽物・一時ディレクトリだけ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESIGN_PIN_COLLECTIONS_EXPECTED, STUDIO_AI_COLLECTIONS_EXPECTED, checkAiLegalClearance, checkDesignStudioGuard, checkStudioHtmlIoGuard, checkStudioImagesGuard, STUDIO_SECRETS, parseStudioHtmlIoStrict, parseStudioImagesStrict, sourceDesignPinCollections, parseStudioAllowlist, parseStudioModeStrict, sourceStudioCollections, studioRedactWiringOk } from '../../scripts/deploy-firebase.mjs';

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
const run = (cfg, o = {}) => withDir(cfg, (d) => checkDesignStudioGuard(P, { redactCheck: () => true, ...d, ...o }));

test('mode: 未設定・空・off は何も見ない（gcloud も呼ばない）。綴り違いは拒否。on は受ける（関門は別テスト）', () => {
  for (const env of [null, 'STUDIO_AI_MODE=off\n', 'STUDIO_AI_MODE=\n']) assert.equal(run({ env, legal: null, retention: null, files: { 'src/index.ts': null } }, { exec: () => { throw new Error('called'); } }), 'off');
  for (const v of ['onn', 'true', '1']) assert.throws(() => parseStudioModeStrict(v), /不正/);
  assert.equal(parseStudioModeStrict(' ON '), 'on'); // on は U7 から受ける（関門は下の on のテスト）
  assert.equal(parseStudioModeStrict(' Internal '), 'internal');
});
test('internal: すべてそろえば通る（保持日数は要求しない）', () => { assert.equal(run({}), 'internal'); });
test('internal: AI-SCOPE: design-studio が無い・AI-SCOPE: design だけ → 止まる（TEST-14）', () => {
  for (const legal of [null, '# x\n', 'AI-SCOPE: design\n', 'AI-SCOPE: design-studios\n', '```\nAI-SCOPE: design-studio\n```\n']) assert.throws(() => run({ legal }), /AI-SCOPE: design-studio/, String(legal));
  assert.equal(run({ legal: 'AI-SCOPE: present, design-studio\n' }), 'internal');
});
test('internal: 許可リストは要求しない・効かせない（SO-INT 12-13 仕様変更。空・不正・欠けでも通る。値があれば警告だけ）', () => {
  for (const l of ['', ' , ', 'a b!', 'p1']) assert.equal(run({ env: ENV.replace('ALLOWLIST=p1', `ALLOWLIST=${l}`) }), 'internal', JSON.stringify(l));
  assert.equal(run({ env: ENV.replace('STUDIO_AI_PROJECT_ALLOWLIST=p1\n', '') }), 'internal');
  assert.deepEqual(parseStudioAllowlist('p1, p2,p1,bad id'), ['p1', 'p2']);
});
test('internal: 費用 params が無い・不正 → 止まる', () => {
  for (const bad of ['PRESENT_JPY_PER_USD=', 'PRESENT_JPY_PER_USD=0', 'PRESENT_STITCH_JPY_PER_SCREEN=-1', 'PRESENT_STITCH_JPY_PER_SCREEN=1e3']) assert.throws(() => run({ env: ENV + bad + '\n' }), /費用の params/, bad);
  assert.throws(() => run({ env: ENV.replace('PRESENT_JPY_PER_USD=160\n', '') }), /PRESENT_JPY_PER_USD/);
});
test('internal: Gemini・Anthropic の Secret の有効な版が無い・gcloud 失敗 → 止まる（--project を明示）', () => {
  const calls = [];
  const exec = (args) => { calls.push(args); return args[3] === 'ANTHROPIC_API_KEY' ? { status: 0, stdout: '[]' } : { status: 0, stdout: '[{}]' }; };
  assert.throws(() => run({}, { exec }), /ANTHROPIC_API_KEY に有効な版がありません/);
  assert.ok(calls.every((a) => a.includes('--project') && a.includes(P)));
  assert.throws(() => run({}, { exec: (a) => (a[3] === 'GEMINI_API_KEY' ? { status: 0, stdout: '[]' } : okExec()) }), /GEMINI_API_KEY に有効な版がありません/);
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
  // 本番の値は段階 1 では off か internal（SO-INT: internal は全案件・許可リスト不要）。on は段階 1 で出さない（12-13 a6f69e2 で internal へ）
  const prodEnv = readFileSync(new URL('../../functions/.env.afro-cms-4a6ff', import.meta.url), 'utf8');
  assert.match(prodEnv, /^STUDIO_AI_MODE=(off|internal)$/m);
});

// ---- STUDIO_AI_MODE=on（IMPL_PLAN_STUDIO_AI_ONLY U7。AC-SO-18・SO-SEC-16・26） ----
const ENV_ON = 'STUDIO_AI_MODE=on\nPRESENT_JPY_PER_USD=160\nPRESENT_STITCH_JPY_PER_SCREEN=50\n';
const LEGAL_ON = '# 法務\nAI-SCOPE: design-studio-customer\n';
const okRules = () => ({ tests: 120, pass: 120, fail: 0 });
const onOpts = (o = {}) => ({ redactCheck: () => true, rulesTests: okRules, ...o });
const runOn = (cfg = {}, o = {}) => run({ env: ENV_ON, legal: LEGAL_ON, ...cfg }, onOpts(o));

test('on: 全部そろえば通る（許可リストは要らない）', () => { assert.equal(runOn(), 'on'); });
test('on: 法務の行が無い・design-studio だけ・綴り違い・コードブロック内 → 止まる（internal の行では出せない）', () => {
  for (const legal of [null, '# x\n', 'AI-SCOPE: design-studio\n', 'AI-SCOPE: design-studio-customers\n', 'AI-SCOPE: design\n', '```\nAI-SCOPE: design-studio-customer\n```\n']) assert.throws(() => runOn({ legal }), /AI-SCOPE: design-studio-customer/, String(legal));
  assert.equal(runOn({ legal: 'AI-SCOPE: present, design-studio-customer\n' }), 'on');
});
test('internal は今まで通り: design-studio の行で通り、design-studio-customer だけでは止まる', () => {
  assert.equal(run({}), 'internal');
  assert.throws(() => run({ legal: LEGAL_ON }), /AI-SCOPE: design-studio\b/);
});
test('on: 許可リストがあっても無視する（警告ログ。止めない・効かせない）', () => {
  const logs = []; const orig = console.warn; console.warn = (m) => logs.push(String(m));
  try { assert.equal(runOn({ env: ENV_ON + 'STUDIO_AI_PROJECT_ALLOWLIST=p1\n' }), 'on'); } finally { console.warn = orig; }
  assert.ok(logs.some((l) => /ALLOWLIST/.test(l) && /無視/.test(l)), logs.join('|'));
  const logs2 = []; console.warn = (m) => logs2.push(String(m));
  try { runOn(); } finally { console.warn = orig; }
  assert.equal(logs2.length, 0);
});
test('on: 既知名マスクの配線（ビルド済み lib の確認）が偽・失敗 → 止まる。lib を見ない段（purgeWiring:false）では呼ばない', () => {
  assert.throws(() => runOn({}, { redactCheck: () => false }), /既知名|studioRedactUsesKnownNames/);
  assert.throws(() => runOn({}, { redactCheck: () => { throw new Error('boom'); } }), /既知名|studioRedactUsesKnownNames|boom/);
  const r = withDir({ env: ENV_ON, legal: LEGAL_ON }, (d) => checkDesignStudioGuard(P, { ...d, ...onOpts({ redactCheck: () => { throw new Error('called'); }, rulesTests: () => { throw new Error('called'); } }), purgeWiring: false }));
  assert.equal(r, 'on');
});
test('on: 費用 params が無い・不正 → 止まる', () => {
  assert.throws(() => runOn({ env: ENV_ON.replace('PRESENT_JPY_PER_USD=160\n', '') }), /費用の params/);
  assert.throws(() => runOn({ env: ENV_ON + 'PRESENT_STITCH_JPY_PER_SCREEN=0\n' }), /費用の params/);
});
test('on: Secret の有効な版が無い → 止まる', () => {
  assert.throws(() => runOn({}, { exec: (a) => (a[3] === 'GEMINI_API_KEY' ? { status: 0, stdout: '[]' } : okExec()) }), /GEMINI_API_KEY に有効な版がありません/);
  assert.throws(() => runOn({}, { exec: (a) => (a[3] === 'ANTHROPIC_API_KEY' ? { status: 0, stdout: '[]' } : okExec()) }), /ANTHROPIC_API_KEY に有効な版がありません/);
});
test('on: 削除の配線の欠け・保持文書の印が無い → 止まる', () => {
  assert.throws(() => runOn({ files: { 'src/index.ts': 'export const x = 1;\n' } }), /purgeStudioAiProject を export/);
  assert.throws(() => runOn({ files: { 'src/ai/shared/studioAiContract.ts': CONTRACT.replace(", 'studioAiRuns'", '') } }), /一致しません/);
  assert.throws(() => runOn({ retention: null }), /STUDIO-AI-PURGE/);
});
test('on: Rules テストの件数 0・失敗あり・件数不一致・失敗（throw）→ 止まる', () => {
  for (const c of [{ tests: 0, pass: 0, fail: 0 }, { tests: 5, pass: 4, fail: 1 }, { tests: 5, pass: 4, fail: 0 }, { tests: null, pass: null, fail: null }]) assert.throws(() => runOn({}, { rulesTests: () => c }), /Rules/, JSON.stringify(c));
  assert.throws(() => runOn({}, { rulesTests: () => { throw new Error('emu down'); } }), /Rules|emu down/);
});
test('on: 綴り違い（onn・true）は止まる（黙って off/internal にしない）', () => {
  for (const v of ['onn', 'ON!', 'true']) assert.throws(() => runOn({ env: ENV_ON.replace('=on', `=${v}`) }), /不正/, v);
});
test('studioRedactWiringOk: 実物のビルド済み lib は true。lib が無い・偽の lib は false', () => {
  const real = fileURLToPath(new URL('../../functions', import.meta.url));
  assert.equal(studioRedactWiringOk(real), true);
  assert.equal(withDir({ files: { 'lib/studioAi/page.js': 'exports.studioRedactUsesKnownNames = () => false;\n' } }, (d) => studioRedactWiringOk(d.functionsDir)), false);
  assert.equal(withDir({ files: { 'lib/studioAi/page.js': 'exports.other = 1;\n' } }, (d) => studioRedactWiringOk(d.functionsDir)), false);
  assert.equal(withDir({}, (d) => studioRedactWiringOk(d.functionsDir)), false);
});

test('SO-INT: internal も既知名マスクの配線が無ければ止まる（全案件が対象のため）。purgeWiring:false は lib を見ない', () => {
  assert.throws(() => run({}, { redactCheck: () => false }), /既知名マスク/);
  assert.throws(() => run({}, { redactCheck: () => { throw new Error('boom'); } }), /既知名マスク/);
  assert.equal(run({}, { redactCheck: () => true }), 'internal');
});

// ---- STUDIO_AI_IMAGES の関門（IMPL_PLAN_STUDIO_IMAGES_PINS U0d・SO2-SEC-15・SO2-TEST-15） ----
const PIN_SRC = `export const DESIGN_PIN_COLLECTIONS = [${DESIGN_PIN_COLLECTIONS_EXPECTED.map((c) => `'${c}'`).join(', ')}] as const;\n`;
const IMG_FILES = {
  'src/ai/shared/designPins.ts': PIN_SRC,
  'lib/ai/shared/designPins.js': `exports.DESIGN_PIN_COLLECTIONS = ${JSON.stringify(DESIGN_PIN_COLLECTIONS_EXPECTED)};\n`,
};
const IMG_RETENTION = 'x\nSTUDIO-IMAGES-PINS-RETENTION: 画像とピンの保持\n';
const IMG_LEGAL = 'AI-SCOPE: studio-images\n';
const imgRun = (cfg = {}, o = {}) => {
  const { files, ...rest } = cfg;
  return withDir({ env: 'STUDIO_AI_IMAGES=on\nSTUDIO_AI_MODE=internal\n', legal: IMG_LEGAL, retention: IMG_RETENTION, files: { ...IMG_FILES, ...(files ?? {}) }, ...rest }, (d) => checkStudioImagesGuard(P, { ...d, ...o }));
};

test('images: 値は off / on だけ。綴り違いは常に止める。未設定・空・off は何も見ない', () => {
  for (const v of ['onn', 'true', '1', 'internal']) assert.throws(() => parseStudioImagesStrict(v), /不正/, v);
  assert.equal(parseStudioImagesStrict(' ON '), 'on'); assert.equal(parseStudioImagesStrict(undefined), 'off'); assert.equal(parseStudioImagesStrict(''), 'off');
  for (const env of [null, 'STUDIO_AI_IMAGES=off\n', 'STUDIO_AI_IMAGES=\n']) assert.equal(imgRun({ env, legal: null, retention: null }, { purgeWiring: false }), 'off');
  assert.throws(() => imgRun({ env: 'STUDIO_AI_IMAGES=onn\n' }, { purgeWiring: false }), /STUDIO_AI_IMAGES=onn/);
});
test('images on: すべてそろえば通る', () => { assert.equal(imgRun(), 'on'); });
test('images on: 法務の行 AI-SCOPE: studio-images が無い・別の語・コードブロック内 → 止まる（SO2-TEST-15）', () => {
  for (const legal of [null, '# x\n', 'AI-SCOPE: design-studio\n', 'AI-SCOPE: studio-images-x\n', '```\nAI-SCOPE: studio-images\n```\n']) assert.throws(() => imgRun({ legal }), /AI-SCOPE: studio-images/, String(legal));
  assert.equal(imgRun({ legal: 'AI-SCOPE: design-studio, studio-images\n' }), 'on');
});
test('images on: STUDIO_AI_MODE が off・未設定なら止まる（internal / on は通る）', () => {
  for (const env of ['STUDIO_AI_IMAGES=on\n', 'STUDIO_AI_IMAGES=on\nSTUDIO_AI_MODE=off\n']) assert.throws(() => imgRun({ env }), /STUDIO_AI_MODE が off/, env);
  assert.equal(imgRun({ env: 'STUDIO_AI_IMAGES=on\nSTUDIO_AI_MODE=on\n' }), 'on');
});
test('images: 保持の印が無い → 止まる（on は常に。off は lib を見る段で）', () => {
  assert.throws(() => imgRun({ retention: 'STUDIO-IMAGES-PINS-RETENTION が行頭に無い\n  STUDIO-IMAGES-PINS-RETENTION: 先頭が空白\n' }), /STUDIO-IMAGES-PINS-RETENTION/);
  assert.throws(() => imgRun({ retention: null }), /STUDIO-IMAGES-PINS-RETENTION/);
  assert.throws(() => imgRun({ env: 'STUDIO_AI_IMAGES=off\n', retention: null }, { pinsWiring: true }), /STUDIO-IMAGES-PINS-RETENTION/);
  assert.equal(imgRun({ env: 'STUDIO_AI_IMAGES=off\n', retention: null }), 'off', 'pinsWiring なし・off は何も見ない（既存の checkAiLegalClearance の入口を壊さない）');
});
test('images: ピンの purge の配線漏れ（src・lib の DESIGN_PIN_COLLECTIONS の不一致・欠け・読めない）→ 止まる。画像が off でも pinsWiring: true なら見る（deploy の本流）', () => {
  for (const env of ['STUDIO_AI_IMAGES=on\nSTUDIO_AI_MODE=internal\n', 'STUDIO_AI_IMAGES=off\n']) {
    for (const [files, re] of [
      [{ 'src/ai/shared/designPins.ts': PIN_SRC.replace(", 'designPinRate'", '') }, /designPins\.ts の DESIGN_PIN_COLLECTIONS/],
      [{ 'src/ai/shared/designPins.ts': PIN_SRC.replace(']', ", 'designPinNew']") }, /designPins\.ts の DESIGN_PIN_COLLECTIONS/],
      [{ 'src/ai/shared/designPins.ts': null }, /designPins\.ts の DESIGN_PIN_COLLECTIONS/],
      [{ 'lib/ai/shared/designPins.js': 'exports.DESIGN_PIN_COLLECTIONS = ["designPins"];\n' }, /lib の DESIGN_PIN_COLLECTIONS/],
      [{ 'lib/ai/shared/designPins.js': 'require("firebase-functions");\n' }, /読めません/],
      [{ 'lib/ai/shared/designPins.js': null }, /がありません/],
    ]) assert.throws(() => imgRun({ env, files }, { pinsWiring: true }), re, `${env}${Object.keys(files)}`);
  }
  assert.deepEqual(sourceDesignPinCollections(PIN_SRC), DESIGN_PIN_COLLECTIONS_EXPECTED);
  assert.equal(imgRun({ env: 'STUDIO_AI_IMAGES=off\n' }, { pinsWiring: true }), 'off');
  assert.equal(imgRun({ env: 'STUDIO_AI_IMAGES=off\n', files: { 'lib/ai/shared/designPins.js': null } }, { pinsWiring: true, purgeWiring: false }), 'off', 'purgeWiring:false は lib を見ない');
  assert.equal(imgRun({ env: 'STUDIO_AI_IMAGES=off\n', files: { 'src/ai/shared/designPins.ts': null, 'lib/ai/shared/designPins.js': null }, retention: null }), 'off', '何も渡さなければ見ない');
});
test('images: checkAiLegalClearance から呼ばれる（関門の配線。on で法務の行が無ければ止まる）。実物の保持の印がある', () => {
  withDir({ env: 'AI_REQUIREMENTS_MODE=off\nSTUDIO_AI_IMAGES=on\nSTUDIO_AI_MODE=off\n', legal: 'AI-SCOPE: studio-images\n' }, (d) => assert.throws(() => checkAiLegalClearance(P, { functionsDir: d.functionsDir, legalFile: d.legalFile, purgeWiring: false }), /STUDIO_AI_IMAGES=on ですが STUDIO_AI_MODE が off/));
  assert.match(readFileSync(new URL('../../docs/design/DATA_RETENTION_DRAFT.md', import.meta.url), 'utf8'), /^STUDIO-IMAGES-PINS-RETENTION:/m);
  assert.match(readFileSync(new URL('../../docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md', import.meta.url), 'utf8'), /^AI-SCOPE: studio-images\r?$/m);
  const prodEnv = readFileSync(new URL('../../functions/.env.afro-cms-4a6ff', import.meta.url), 'utf8');
  assert.match(prodEnv, /^STUDIO_AI_IMAGES=on\r?$/m, '本番は on（2026-12-14 ユーザー GO。アイグランのデモ。戻すときは off にして functions を再 deploy）');
});

// ---- STUDIO_HTML_IO の関門（IMPL_PLAN_STUDIO_HTML_IO U7・D-3） ----
const HIO_NAMES = ['designRefine', 'submitDesignRefine', 'transitionDesignRefine'];
const HIO_FILES = {
  'src/index.ts': `export const { purgeStudioAiProject } = make();\nexport const { ${HIO_NAMES.join(', ')} } = design;\n`,
  'lib/index.js': `exports.purgeStudioAiProject = x.purgeStudioAiProject;\n${HIO_NAMES.map((n) => `exports.${n} = d.${n};\n`).join('')}`,
};
const HIO_RETENTION = 'x\nSTUDIO-HTML-IO-RETENTION: 系列の保持\n';
const HIO_LEGAL = 'AI-SCOPE: studio-html-io\n';
const hioRun = (cfg = {}, o = {}) => {
  const { files, ...rest } = cfg;
  return withDir({ env: 'STUDIO_HTML_IO=on\nSTUDIO_AI_MODE=internal\n', legal: HIO_LEGAL, retention: HIO_RETENTION, files: { ...HIO_FILES, ...(files ?? {}) }, ...rest }, (d) => checkStudioHtmlIoGuard(P, { rulesTests: okRules, ...d, ...o }));
};

test('html-io: 値は off / internal / on。綴り違いは常に止める。未設定・空・off は何も見ない', () => {
  for (const v of ['onn', 'true', '1', 'enabled']) assert.throws(() => parseStudioHtmlIoStrict(v), /不正/, v);
  assert.equal(parseStudioHtmlIoStrict(' ON '), 'on'); assert.equal(parseStudioHtmlIoStrict('Internal'), 'internal'); assert.equal(parseStudioHtmlIoStrict(undefined), 'off'); assert.equal(parseStudioHtmlIoStrict(''), 'off');
  for (const env of [null, 'STUDIO_HTML_IO=off\n', 'STUDIO_HTML_IO=\n']) assert.equal(hioRun({ env, legal: null, retention: null, files: { 'src/index.ts': null, 'lib/index.js': null } }, { rulesTests: () => { throw new Error('called'); } }), 'off');
  assert.throws(() => hioRun({ env: 'STUDIO_HTML_IO=onn\n' }), /STUDIO_HTML_IO=onn/);
});
test('html-io: on はすべてそろえば通る（Rules のテストは件数つきで確かめる）。internal は法務の行も Rules も要らない', () => {
  assert.equal(hioRun(), 'on');
  assert.equal(hioRun({ env: 'STUDIO_HTML_IO=internal\nSTUDIO_AI_MODE=internal\n', legal: null }, { rulesTests: () => { throw new Error('called'); } }), 'internal');
});
test('html-io on: 法務の行 AI-SCOPE: studio-html-io が無い・別の語・コードブロック内 → 止まる（D-3）。internal は止まらない', () => {
  for (const legal of [null, '# x\n', 'AI-SCOPE: design-studio\n', 'AI-SCOPE: studio-html-io-x\n', '```\nAI-SCOPE: studio-html-io\n```\n']) assert.throws(() => hioRun({ legal }), /AI-SCOPE: studio-html-io/, String(legal));
  assert.equal(hioRun({ legal: 'AI-SCOPE: design-studio, studio-html-io\n' }), 'on');
  assert.equal(hioRun({ env: 'STUDIO_HTML_IO=internal\nSTUDIO_AI_MODE=on\n', legal: 'AI-SCOPE: design-studio\n' }), 'internal');
});
test('html-io: STUDIO_AI_MODE が off・未設定なら internal も on も止まる', () => {
  for (const mode of ['internal', 'on']) for (const env of [`STUDIO_HTML_IO=${mode}\n`, `STUDIO_HTML_IO=${mode}\nSTUDIO_AI_MODE=off\n`]) assert.throws(() => hioRun({ env }), /STUDIO_AI_MODE が off/, env);
});
test('html-io: 保持の印 STUDIO-HTML-IO-RETENTION: が無い（行頭でない・ファイル無し）→ internal も on も止まる', () => {
  for (const env of ['STUDIO_HTML_IO=on\nSTUDIO_AI_MODE=internal\n', 'STUDIO_HTML_IO=internal\nSTUDIO_AI_MODE=internal\n']) {
    assert.throws(() => hioRun({ env, retention: '  STUDIO-HTML-IO-RETENTION: 先頭が空白\n' }), /STUDIO-HTML-IO-RETENTION/);
    assert.throws(() => hioRun({ env, retention: null }), /STUDIO-HTML-IO-RETENTION/);
  }
});
test('html-io: 3 callable の配線漏れ（src の export 欠け・lib の export 欠け）→ 止まる。purgeWiring:false は lib を見ない', () => {
  for (const name of HIO_NAMES) {
    assert.throws(() => hioRun({ files: { 'src/index.ts': HIO_FILES['src/index.ts'].replace(name, 'other') } }), new RegExp(`src/index.ts が ${name}`), name);
    assert.throws(() => hioRun({ files: { 'lib/index.js': HIO_FILES['lib/index.js'].replace(`exports.${name} =`, 'var x =') } }), new RegExp(`lib/index.js が ${name}`), name);
  }
  assert.throws(() => hioRun({ files: { 'src/index.ts': null } }), /src\/index\.ts が designRefine/);
  assert.throws(() => hioRun({ files: { 'lib/index.js': null } }), /lib\/index\.js が designRefine/);
  assert.equal(hioRun({ files: { 'lib/index.js': null } }, { purgeWiring: false }), 'on');
});
test('html-io on: Rules のテストが 0 件・失敗あり・終了コード≠0・実行できない → 止まる', () => {
  for (const c of [{ tests: 0, pass: 0, fail: 0, status: 0 }, { tests: 3, pass: 2, fail: 1, status: 1 }, { tests: 3, pass: 3, fail: 0, status: 1 }, null]) assert.throws(() => hioRun({}, { rulesTests: () => c }), /Rules のテストが通りません/);
  assert.throws(() => hioRun({}, { rulesTests: () => { throw new Error('boom'); } }), /実行できません: boom/);
});
test('html-io: checkAiLegalClearance から呼ばれる（関門の配線）。実物の保持の印・本番の値・3 callable の export がある', () => {
  withDir({ env: 'AI_REQUIREMENTS_MODE=off\nSTUDIO_HTML_IO=internal\nSTUDIO_AI_MODE=off\n' }, (d) => assert.throws(() => checkAiLegalClearance(P, { functionsDir: d.functionsDir, legalFile: d.legalFile, purgeWiring: false }), /STUDIO_HTML_IO=internal ですが STUDIO_AI_MODE が off/));
  assert.match(readFileSync(new URL('../../docs/design/DATA_RETENTION_DRAFT.md', import.meta.url), 'utf8'), /^STUDIO-HTML-IO-RETENTION:/m);
  assert.doesNotMatch(readFileSync(new URL('../../docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md', import.meta.url), 'utf8'), /^AI-SCOPE:.*studio-html-io/m, '法務の行はユーザーの判断まで書かない');
  const prodEnv = readFileSync(new URL('../../functions/.env.afro-cms-4a6ff', import.meta.url), 'utf8');
  assert.match(prodEnv, /^STUDIO_HTML_IO=internal\r?$/m, '本番は internal（on は法務の行が要る）');
  const src = readFileSync(new URL('../../functions/src/index.ts', import.meta.url), 'utf8');
  for (const name of HIO_NAMES) assert.match(src, new RegExp(`\\b${name}\\b`), name);
  const design = readFileSync(new URL('../../functions/src/design/index.ts', import.meta.url), 'utf8');
  for (const name of HIO_NAMES) assert.match(design, new RegExp(`const ${name} = guardedOnCall\\('${name}',`), `${name} は guardedOnCall（enforceAppCheck は callableOpts）`);
  assert.match(design, /const callableOpts = \{ enforceAppCheck: opts\.enforceAppCheck/);
});

test('F2: スタジオの Secret は GEMINI+ANTHROPIC・Stitch の Secret の版が無くてもスタジオの関門は通る', () => {
  assert.deepEqual(STUDIO_SECRETS, ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY']);
  const asked = [];
  const exec = (a) => { asked.push(a[3]); return a[3] === 'STITCH_API_KEY' ? { status: 0, stdout: '[]' } : okExec(); };
  assert.equal(run({}, { exec }), 'internal');
  assert.ok(!asked.includes('STITCH_API_KEY'), 'Stitch の Secret を問い合わせない');
});
