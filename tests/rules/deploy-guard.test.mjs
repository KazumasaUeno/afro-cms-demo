// デプロイスクリプトの拒否条件（何も実行しない。checkDeploy は判定だけ）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAiLegalClearance, checkDeploy, parseDeployArgs } from '../../scripts/deploy-firebase.mjs';
import { checkAiSitemapLegalClearance, hasAiScopeLine } from '../../scripts/deploy-firebase.mjs';
import { builtIndexExportsPurge, checkAiDesignLegalClearance, checkAiDesignPurgeWiring, readBuiltPurgeTargets, readFunctionsEnvValue, sourceExportsPurge, stripJsComments } from '../../scripts/deploy-firebase.mjs';
import { PRODUCTION_PROJECT_IDS } from '../../scripts/firebase-projects.mjs';

test('--project が無ければ拒否', () => {
  assert.throws(() => checkDeploy({ project: null, only: 'hosting' }), /--project/);
});
test('許可リストは本案件の本番 ID だけ（2026-11-12 ユーザー作成。他案件の ID・demo- を入れない）', () => {
  assert.deepEqual([...PRODUCTION_PROJECT_IDS], ['afro-cms-4a6ff']);
  assert.doesNotThrow(() => checkDeploy({ project: 'afro-cms-4a6ff', only: 'hosting' }));
  assert.throws(() => checkDeploy({ project: 'some-other-prod', only: 'hosting' }), /許可リスト/);
});
test('TBD は許可リストに入っていても拒否', () => {
  assert.throws(() => checkDeploy({ project: 'TBD', only: 'hosting' }, ['TBD']), /許可リスト/);
});
test('許可リストに無い ID・demo- の ID は拒否', () => {
  const list = ['afro-cms-prod'];
  assert.throws(() => checkDeploy({ project: 'castfile-prod', only: 'hosting' }, list), /許可リスト/);
  assert.throws(() => checkDeploy({ project: 'demo-afro-cms', only: 'hosting' }, ['demo-afro-cms']), /エミュレータ専用/);
});
test('--only が無い・対象外を含むなら拒否', () => {
  const list = ['afro-cms-prod'];
  assert.throws(() => checkDeploy({ project: 'afro-cms-prod', only: null }, list), /--only/);
  assert.throws(() => checkDeploy({ project: 'afro-cms-prod', only: 'hosting,storage' }, list), /対象外/);
  assert.throws(() => checkDeploy({ project: 'afro-cms-prod', only: 'functions:other' }, list), /対象外/);
  assert.throws(() => checkDeploy({ project: 'afro-cms-prod', only: 'firestore' }, list), /対象外/);
});
test('functions は許可リストの ID でだけ通す（0.46.0。招待のアカウント作成）', () => {
  assert.deepEqual(checkDeploy({ project: 'afro-cms-prod', only: 'functions' }, ['afro-cms-prod']), { project: 'afro-cms-prod', targets: ['functions'] });
  assert.throws(() => checkDeploy({ project: 'castfile-prod', only: 'functions' }, ['afro-cms-prod']), /許可リスト/);
  assert.throws(() => checkDeploy({ project: 'demo-afro-cms', only: 'functions' }, ['demo-afro-cms']), /エミュレータ専用/);
});
test('functions と hosting を 1 回で出すのは拒否（functions を先に別で出す）', () => {
  assert.throws(() => checkDeploy({ project: 'afro-cms-prod', only: 'functions,hosting' }, ['afro-cms-prod']), /1 回で出せません/);
  assert.throws(() => checkDeploy({ project: 'afro-cms-prod', only: 'hosting,firestore:rules,functions' }, ['afro-cms-prod']), /1 回で出せません/);
  assert.doesNotThrow(() => checkDeploy({ project: 'afro-cms-prod', only: 'functions,firestore:rules' }, ['afro-cms-prod']));
});
test('許可リストと完全一致し、対象が許可内なら通す', () => {
  const r = checkDeploy({ project: 'afro-cms-prod', only: 'hosting,firestore:rules,firestore:indexes' }, ['afro-cms-prod']);
  assert.deepEqual(r, { project: 'afro-cms-prod', targets: ['hosting', 'firestore:rules', 'firestore:indexes'] });
});
test('引数の解析と不明な引数の拒否', () => {
  assert.deepEqual(parseDeployArgs(['--project', 'x', '--only=hosting', '--dry-run']), { project: 'x', only: 'hosting', dryRun: true });
  assert.throws(() => parseDeployArgs(['--force']), /不明な引数/);
});

// ---------- AI 下書きの MODE=on は法務の記録が無ければ止める（AI 計画 §5 L-c・T-11・SEC-H1。一時ディレクトリだけを使う） ----------
function aiEnvDir(files) {
  const dir = mkdtempSync(join(tmpdir(), 'afro-ai-legal-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}
test('AI 法務: MODE が off・internal・未設定なら記録が無くても通す', () => {
  const dir = aiEnvDir({ '.env.p1': 'AI_REQUIREMENTS_MODE=off\n' });
  const legalFile = join(dir, 'missing.md');
  try {
    assert.equal(checkAiLegalClearance('p1', { functionsDir: dir, legalFile }), 'off');
    writeFileSync(join(dir, '.env.p1'), 'AI_REQUIREMENTS_MODE=internal\n');
    assert.equal(checkAiLegalClearance('p1', { functionsDir: dir, legalFile }), 'internal');
    assert.equal(checkAiLegalClearance('p2', { functionsDir: dir, legalFile }), '');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('AI 法務: MODE=on で記録が無ければ拒否（.env.<project> が .env より優先・大文字・引用符・CRLF も on）', () => {
  const dir = aiEnvDir({ '.env': 'AI_REQUIREMENTS_MODE=off\n', '.env.p1': '# c\r\nAI_REQUIREMENTS_MODE=" ON "\r\n' });
  try {
    assert.throws(() => checkAiLegalClearance('p1', { functionsDir: dir, legalFile: join(dir, 'missing.md') }), /LEGAL_CLEARANCE/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('AI 法務: MODE=on でも記録があれば通す', () => {
  const dir = aiEnvDir({ '.env.p1': 'AI_REQUIREMENTS_MODE=on\n', 'clearance.md': '# test\n' });
  try {
    assert.equal(checkAiLegalClearance('p1', { functionsDir: dir, legalFile: join(dir, 'clearance.md') }), 'on');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- サイトマップの AI_SITEMAP_MODE=on は法務の記録に行「AI-SCOPE: sitemap」が要る（LIVE_SITEMAP_AI.md §7・IMPL_PLAN sec M-3・SM-28） ----------
const SCOPE_CASES = [
  ['行として在る', '# 法務\nAI-SCOPE: sitemap\n', true],
  ['カンマ区切りの対象の 1 つ', '# 法務\nAI-SCOPE: requirements, sitemap\n', true],
  ['CRLF・前後の空白', '# 法務\r\nAI-SCOPE:   sitemap  \r\n', true],
  ['散文中の言及だけ', '# 法務\n本文では AI-SCOPE: sitemap を書く予定（未決）\n', false],
  ['sitemap-draft', 'AI-SCOPE: sitemap-draft\n', false],
  ['sitemaps', 'AI-SCOPE: sitemaps\n', false],
  ['要件定義書の記録だけ', 'AI-SCOPE: requirements\n', false],
  ['行頭の飾り（箇条書き）', '- AI-SCOPE: sitemap\n', false],
  ['行頭のバッククォート', '`AI-SCOPE: sitemap`\n', false],
  ['大文字の対象', 'AI-SCOPE: Sitemap\n', false],
  ['空のファイル', '', false],
  // sec L-3: コードブロックの中（書き方の例）は数えない。閉じた後の行は数える。閉じないブロックの中も数えない
  ['コードブロックの中', '# 法務\n書き方:\n```\nAI-SCOPE: sitemap\n```\n', false],
  ['~~~ のコードブロックの中', '~~~md\r\nAI-SCOPE: sitemap\r\n~~~\r\n', false],
  ['閉じないコードブロックの中', '```\nAI-SCOPE: sitemap\n', false],
  ['コードブロックの後の行', '```\nAI-SCOPE: sitemap\n```\nAI-SCOPE: sitemap\n', true],
];
for (const [name, body, ok] of SCOPE_CASES) {
  test(`AI 法務（サイトマップ）: ${name} → ${ok ? '許可' : '拒否'}`, () => {
    assert.equal(hasAiScopeLine(body, 'sitemap'), ok);
    const dir = aiEnvDir({ '.env.p1': 'AI_REQUIREMENTS_MODE=internal\nAI_SITEMAP_MODE=on\n', 'clearance.md': body });
    const legalFile = join(dir, 'clearance.md');
    try {
      if (ok) {
        assert.equal(checkAiSitemapLegalClearance('p1', { functionsDir: dir, legalFile }), 'on');
        assert.equal(checkAiLegalClearance('p1', { functionsDir: dir, legalFile }), 'internal');
      } else {
        assert.throws(() => checkAiSitemapLegalClearance('p1', { functionsDir: dir, legalFile }), /AI-SCOPE: sitemap/);
        assert.throws(() => checkAiLegalClearance('p1', { functionsDir: dir, legalFile }), /AI_SITEMAP_MODE=on/);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
test('AI 法務（サイトマップ）: AI_SITEMAP_MODE=on で記録ファイルが無ければ拒否（.env.<project> が優先・大文字・引用符も on）', () => {
  const dir = aiEnvDir({ '.env': 'AI_SITEMAP_MODE=off\n', '.env.p1': 'AI_SITEMAP_MODE=" ON "\r\n' });
  try {
    assert.throws(() => checkAiLegalClearance('p1', { functionsDir: dir, legalFile: join(dir, 'missing.md') }), /AI-SCOPE: sitemap/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('AI 法務（サイトマップ）: off・internal・未設定なら記録が無くても通す（要件定義書の判定は変わらない）', () => {
  const dir = aiEnvDir({ '.env.p1': 'AI_SITEMAP_MODE=off\n' });
  const legalFile = join(dir, 'missing.md');
  try {
    assert.equal(checkAiSitemapLegalClearance('p1', { functionsDir: dir, legalFile }), 'off');
    writeFileSync(join(dir, '.env.p1'), 'AI_SITEMAP_MODE=internal\n');
    assert.equal(checkAiSitemapLegalClearance('p1', { functionsDir: dir, legalFile }), 'internal');
    assert.equal(checkAiSitemapLegalClearance('p2', { functionsDir: dir, legalFile }), '');
    // 要件定義書が on で記録ファイルだけある（AI-SCOPE 行なし）でも、サイトマップが off なら通す
    writeFileSync(join(dir, '.env.p1'), 'AI_REQUIREMENTS_MODE=on\nAI_SITEMAP_MODE=off\n');
    writeFileSync(legalFile, '# 要件定義書の法務\n');
    assert.equal(checkAiLegalClearance('p1', { functionsDir: dir, legalFile }), 'on');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('本番の functions/.env.afro-cms-4a6ff は AI_SITEMAP_MODE=off（U-F2。internal へ変えるのはユーザー GO 後）', () => {
  assert.equal(checkAiSitemapLegalClearance('afro-cms-4a6ff'), 'off');
});

// ---------- デザインの AI 文言（AI_DESIGN_MODE）: internal|on は削除の配線（src と lib の両方）、on はさらに行「AI-SCOPE: design」（LIVE_DESIGN_IMPL_PLAN Q-10・DS-17・DT-27・H-2・M-7） ----------
// 一時ディレクトリの偽の functionsDir（package.json {}・src・lib）だけを使う。lib/index.js は先頭で throw する＝import されたら失敗する
const SRC_PURGE_OK = "const note = '// 文字列の中の // はコメントではない';\nexport const AI_DRAFT_PURGE_TARGETS: readonly string[] = ['design'] as const;\n";
const SRC_INDEX_OK = "import { makeAiFunctions } from './ai';\nconst purge = makeAiFunctions();\nexport const { requestRequirementsDraft, purgeAiDraftOutputs } = purge;\n";
const LIB_PURGE_OK = '"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\nexports.AI_DRAFT_PURGE_TARGETS = void 0;\nexports.AI_DRAFT_PURGE_TARGETS = ["design"];\n';
const LIB_INDEX_OK = 'throw new Error("lib/index.js must not be imported by deploy-firebase.mjs");\nexports.purgeAiDraftOutputs = exports.REGION = void 0;\nexports.requestRequirementsDraft = purge.requestRequirementsDraft, exports.purgeAiDraftOutputs = purge.purgeAiDraftOutputs;\n';
const WIRED = { 'src/ai/purge.ts': SRC_PURGE_OK, 'src/index.ts': SRC_INDEX_OK, 'lib/ai/purge.js': LIB_PURGE_OK, 'lib/index.js': LIB_INDEX_OK };

function designDir(env, files = {}, clearance = null) {
  const dir = mkdtempSync(join(tmpdir(), 'afro-ai-design-'));
  const all = { 'package.json': '{}', '.env.p1': env, ...files, ...(clearance === null ? {} : { 'clearance.md': clearance }) };
  for (const [rel, body] of Object.entries(all)) {
    if (body === null) continue;
    const p = join(dir, ...rel.split('/'));
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, body);
  }
  return dir;
}
function withDesign(env, files, clearance, fn) {
  const dir = designDir(env, files, clearance);
  try { return fn({ functionsDir: dir, legalFile: join(dir, 'clearance.md') }); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const rejects = (fn, re) => assert.throws(fn, re);

test('AI 法務（デザイン）: off・未設定・不明な値は配線も記録も無くても通す（要件定義書・サイトマップの判定は変わらない）', () => {
  withDesign('AI_DESIGN_MODE=off\n', {}, null, (o) => {
    assert.equal(checkAiDesignLegalClearance('p1', o), 'off');
    assert.equal(checkAiLegalClearance('p1', o), '');
  });
  withDesign('AI_REQUIREMENTS_MODE=internal\n', {}, null, (o) => {
    assert.equal(checkAiDesignLegalClearance('p1', o), '');
    assert.equal(checkAiLegalClearance('p1', o), 'internal');
  });
  withDesign('AI_DESIGN_MODE=yes\n', {}, null, (o) => assert.equal(checkAiDesignLegalClearance('p1', o), 'yes'));
});

test('AI 法務（デザイン）: internal + 配線（src と lib）→ 通す（lib/index.js は import しない）', () => {
  withDesign('AI_DESIGN_MODE=internal\n', WIRED, null, (o) => {
    assert.equal(checkAiDesignLegalClearance('p1', o), 'internal');
    assert.equal(checkAiLegalClearance('p1', o), '');
    checkAiDesignPurgeWiring(o.functionsDir);
  });
});

test('AI 法務（デザイン）: internal + 配線なし（src も lib も無い）→ 拒否（.env.<project> が .env より優先・大文字・引用符も internal）', () => {
  const dir = designDir('AI_DESIGN_MODE=" Internal "\r\n', { '.env': 'AI_DESIGN_MODE=off\n' });
  try {
    rejects(() => checkAiLegalClearance('p1', { functionsDir: dir, legalFile: join(dir, 'missing.md') }), /AI_DESIGN_MODE=internal ですが削除の配線.*purge\.ts/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('AI 法務（デザイン）: internal + 対象がコメントアウト（行・ブロック・配列の中のコメント）→ 拒否', () => {
  for (const purge of [
    "// export const AI_DRAFT_PURGE_TARGETS = ['design'];\n",
    "/*\nexport const AI_DRAFT_PURGE_TARGETS = ['design'];\n*/\n",
    "export const AI_DRAFT_PURGE_TARGETS = [/* 'design' */] as const;\n",
    "export const AI_DRAFT_PURGE_TARGETS = [\n  // 'design',\n  'sitemap',\n];\n",
  ]) {
    withDesign('AI_DESIGN_MODE=internal\n', { ...WIRED, 'src/ai/purge.ts': purge }, null, (o) =>
      rejects(() => checkAiDesignLegalClearance('p1', o), /purge\.ts の AI_DRAFT_PURGE_TARGETS に 'design' がありません/));
  }
  // 文字列の中の 'design'（別の名前の定数）・'design-copy' も対象と数えない
  withDesign('AI_DESIGN_MODE=internal\n', { ...WIRED, 'src/ai/purge.ts': "export const OTHER = ['design'];\nexport const AI_DRAFT_PURGE_TARGETS = ['design-copy'];\n" }, null, (o) =>
    rejects(() => checkAiDesignLegalClearance('p1', o), /AI_DRAFT_PURGE_TARGETS に 'design'/));
});

test('AI 法務（デザイン）: internal + 対象はあるが export なし（コメントアウト・別名で export・type だけ）→ 拒否', () => {
  for (const index of [
    "import { purgeAiDraftOutputs } from './ai';\n",
    "// export const { purgeAiDraftOutputs } = purge;\n",
    "/* export { purgeAiDraftOutputs } from './ai'; */\n",
    "export { purgeAiDraftOutputs as purgeLater } from './ai';\n",
    "export const { purgeAiDraftOutputsV2 } = purge;\n",
  ]) {
    withDesign('AI_DESIGN_MODE=internal\n', { ...WIRED, 'src/index.ts': index }, null, (o) =>
      rejects(() => checkAiDesignLegalClearance('p1', o), /src\/index\.ts が purgeAiDraftOutputs を export していません/));
  }
  // 認める形（export const の名前・export { } from・as で公開名にする）
  for (const index of [
    'export const purgeAiDraftOutputs = onSchedule({}, async () => {});\n',
    "export { purgeAiDraftOutputs } from './ai/purgeJob';\n",
    "export { runPurge as purgeAiDraftOutputs } from './ai/purgeJob';\n",
  ]) assert.equal(sourceExportsPurge(index), true, index);
});

test('AI 法務（デザイン）: 古い lib に配線が残り src には無い → 拒否（src を先に見る）', () => {
  withDesign('AI_DESIGN_MODE=internal\n', { ...WIRED, 'src/ai/purge.ts': "export const AI_DRAFT_PURGE_TARGETS: readonly string[] = [];\n" }, null, (o) =>
    rejects(() => checkAiDesignLegalClearance('p1', o), /purge\.ts の AI_DRAFT_PURGE_TARGETS/));
  withDesign('AI_DESIGN_MODE=internal\n', { ...WIRED, 'src/index.ts': 'export const REGION = 1;\n' }, null, (o) =>
    rejects(() => checkAiDesignLegalClearance('p1', o), /src\/index\.ts/));
});

test('AI 法務（デザイン）: src に配線があり lib が古い（purge.js 無し・対象なし・index の export なし／void 0 だけ）→ 拒否。purgeWiring:false は src だけで通す', () => {
  const stale = [
    [{ 'lib/ai/purge.js': null }, /lib\/ai\/purge\.js がありません/],
    [{ 'lib/ai/purge.js': 'exports.AI_DRAFT_PURGE_TARGETS = [];\n' }, /lib\/ai\/purge\.js の AI_DRAFT_PURGE_TARGETS に 'design' がありません/],
    [{ 'lib/ai/purge.js': 'exports.AI_DRAFT_PURGE_TARGETS = "design";\n' }, /lib\/ai\/purge\.js の AI_DRAFT_PURGE_TARGETS/],
    [{ 'lib/index.js': null }, /lib\/index\.js が purgeAiDraftOutputs を export していません/],
    [{ 'lib/index.js': 'exports.purgeAiDraftOutputs = exports.REGION = void 0;\n' }, /lib\/index\.js が purgeAiDraftOutputs/],
    [{ 'lib/index.js': '// exports.purgeAiDraftOutputs = purge.purgeAiDraftOutputs;\nexports.REGION = 1;\n' }, /lib\/index\.js が purgeAiDraftOutputs/],
  ];
  for (const [files, re] of stale) {
    withDesign('AI_DESIGN_MODE=internal\n', { ...WIRED, ...files }, null, (o) => {
      rejects(() => checkAiDesignLegalClearance('p1', o), re);
      rejects(() => checkAiLegalClearance('p1', o), re);
      assert.equal(checkAiDesignLegalClearance('p1', { ...o, purgeWiring: false }), 'internal');
      assert.equal(checkAiLegalClearance('p1', { ...o, purgeWiring: false }), '');
    });
  }
  // re-export の getter（export { } from の tsc 出力）は export と数える
  assert.equal(builtIndexExportsPurge('Object.defineProperty(exports, "purgeAiDraftOutputs", { enumerable: true, get: function () { return x.purgeAiDraftOutputs; } });\n'), true);
});

test('AI 法務（デザイン）: lib/ai/purge.js が firebase-functions を読み込むなら拒否（新しいキャッシュで purge.js だけ読む）', () => {
  for (const req of ['firebase-functions', 'firebase-functions/scheduler']) {
    withDesign('AI_DESIGN_MODE=internal\n', { ...WIRED, 'lib/ai/purge.js': `const f = require("${req}");\nexports.AI_DRAFT_PURGE_TARGETS = ["design"];\n` }, null, (o) =>
      rejects(() => checkAiDesignLegalClearance('p1', o), new RegExp(`purge\\.js が ${req.replace('/', '\\/')} を読み込みます`)));
  }
  // 前の読み込みのキャッシュを使わない（同じパスの中身を変えたら読み直す）
  withDesign('AI_DESIGN_MODE=internal\n', WIRED, null, (o) => {
    assert.deepEqual(readBuiltPurgeTargets(o.functionsDir), ['design']);
    writeFileSync(join(o.functionsDir, 'lib', 'ai', 'purge.js'), 'exports.AI_DRAFT_PURGE_TARGETS = [];\n');
    assert.deepEqual(readBuiltPurgeTargets(o.functionsDir), []);
  });
});

test('AI 法務（デザイン）: on + 行「AI-SCOPE: design」+ 配線 → 通す', () => {
  withDesign('AI_DESIGN_MODE=on\n', WIRED, '# 法務\nAI-SCOPE: requirements, sitemap, design\n', (o) => {
    assert.equal(checkAiDesignLegalClearance('p1', o), 'on');
    assert.equal(checkAiLegalClearance('p1', o), '');
  });
});

test('AI 法務（デザイン）: on + 行はあるが配線なし → 拒否', () => {
  withDesign('AI_DESIGN_MODE=on\n', {}, 'AI-SCOPE: design\n', (o) => rejects(() => checkAiLegalClearance('p1', o), /AI_DESIGN_MODE=on ですが削除の配線/));
  withDesign('AI_DESIGN_MODE=on\n', { ...WIRED, 'lib/ai/purge.js': 'exports.AI_DRAFT_PURGE_TARGETS = [];\n' }, 'AI-SCOPE: design\n', (o) =>
    rejects(() => checkAiDesignLegalClearance('p1', o), /lib\/ai\/purge\.js/));
});

test('AI 法務（デザイン）: on + 配線あり、記録が要件定義書だけ・sitemap だけ・design-copy・コードブロックの中・ファイル無し → 拒否', () => {
  for (const body of ['# 要件定義書の法務\n', 'AI-SCOPE: requirements\n', 'AI-SCOPE: sitemap\n', 'AI-SCOPE: design-copy\n', '```\nAI-SCOPE: design\n```\n', '- AI-SCOPE: design\n', null]) {
    withDesign('AI_DESIGN_MODE=on\n', WIRED, body, (o) => {
      rejects(() => checkAiDesignLegalClearance('p1', o), /AI-SCOPE: design/);
      rejects(() => checkAiLegalClearance('p1', o), /AI_DESIGN_MODE=on/);
    });
  }
});

test('stripJsComments: コメントを空白に、文字列・テンプレートの中身は残す（改行は保つ）', () => {
  assert.equal(stripJsComments("a // x\nb"), 'a \nb');
  assert.equal(stripJsComments("a /* x\ny */ b"), 'a     \n     b');
  assert.equal(stripJsComments("s = '// keep'; t = \"/* keep */\"; u = `// ${1}`;"), "s = '// keep'; t = \"/* keep */\"; u = `// ${1}`;");
  assert.equal(stripJsComments("s = 'it\\'s // in'; // out"), "s = 'it\\'s // in'; ");
});

test('本番の functions/.env.afro-cms-4a6ff は AI_DESIGN_MODE=off・allowlist 空（U-F2。配線が無くても関門を通る）', () => {
  assert.equal(checkAiDesignLegalClearance('afro-cms-4a6ff'), 'off');
  assert.equal(readFunctionsEnvValue('AI_DESIGN_PROJECT_ALLOWLIST', 'afro-cms-4a6ff'), '');
  assert.doesNotThrow(() => checkAiLegalClearance('afro-cms-4a6ff'));
  assert.doesNotThrow(() => checkAiLegalClearance('afro-cms-4a6ff', { purgeWiring: false }));
});

test('main(): ビルド前に purgeWiring:false の検査、checkFunctionsBeforeDeploy() の後に lib まで見る検査（順序を本文から読む）', () => {
  const src = readFileSync(new URL('../../scripts/deploy-firebase.mjs', import.meta.url), 'utf8');
  const main = src.slice(src.indexOf('function main()'));
  const fast = main.indexOf('checkAiLegalClearance(project, { purgeWiring: false });');
  const build = main.indexOf('checkFunctionsBeforeDeploy();');
  const full = main.indexOf('checkAiLegalClearance(project);');
  const deploy = main.indexOf("'deploy', '--project'");
  assert.ok(fast > 0 && build > fast && full > build && deploy > full, `fast=${fast} build=${build} full=${full} deploy=${deploy}`);
  assert.equal(main.split('checkAiLegalClearance(').length - 1, 2);
  // lib/index.js を import / require しない（本文の読み取りだけ）
  assert.doesNotMatch(src, /(?:require|import)\([^)]*index\.js/);
});
