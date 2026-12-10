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
// 期限削除の関門（AI_DRAFT_PURGE.md §8.2 G-1〜G-4・T-P8）の新しい export は名前空間で読む（未実装のうちもファイル全体の読み込みは失敗させない）
import * as guard from '../../scripts/deploy-firebase.mjs';
import { RETENTION_CASES } from '../unit/aiPurgeCases.mjs';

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
  assert.throws(() => checkDeploy({ project: 'afro-cms-prod', only: 'hosting,database' }, list), /対象外/);
  // storage は 2026-12-09 から対象（storage.rules。送る前に test-storage.mjs を通す）
  assert.deepEqual(checkDeploy({ project: 'afro-cms-prod', only: 'storage' }, list).targets, ['storage']);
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
    // G-2 以降、on は削除の配線と保持日数も要る。ここでは配線・日数をそろえて「記録の行」だけを変える
    withDesign('AI_REQUIREMENTS_MODE=internal\nAI_SITEMAP_MODE=on\nAI_SITEMAP_RETENTION_DAYS=30\n', WIRED, body, (o) => {
      if (ok) {
        assert.equal(checkAiSitemapLegalClearance('p1', o), 'on');
        assert.equal(checkAiLegalClearance('p1', o), 'internal');
      } else {
        assert.throws(() => checkAiSitemapLegalClearance('p1', o), /AI-SCOPE: sitemap/);
        assert.throws(() => checkAiLegalClearance('p1', o), /AI_SITEMAP_MODE=on/);
      }
    });
  });
}
test('AI 法務（サイトマップ）: AI_SITEMAP_MODE=on で記録ファイルが無ければ拒否（.env.<project> が優先・大文字・引用符も on）', () => {
  const dir = designDir('AI_SITEMAP_MODE=" ON "\r\nAI_SITEMAP_RETENTION_DAYS=30\r\n', { ...WIRED, '.env': 'AI_SITEMAP_MODE=off\n' });
  try {
    assert.throws(() => checkAiLegalClearance('p1', { functionsDir: dir, legalFile: join(dir, 'missing.md') }), /AI-SCOPE: sitemap/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('AI 法務（サイトマップ）: off・未設定なら配線も記録も無くても通す（要件定義書の判定は変わらない。internal は G-2 で配線が要る＝下の T-P8）', () => {
  const dir = aiEnvDir({ '.env.p1': 'AI_SITEMAP_MODE=off\n' });
  const legalFile = join(dir, 'missing.md');
  try {
    assert.equal(checkAiSitemapLegalClearance('p1', { functionsDir: dir, legalFile }), 'off');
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
// 対象は sitemap と design（AI_DRAFT_PURGE.md §1-2・N-6）。デザインの保持日数は G-3 で internal|on に要る
const SRC_PURGE_OK = "const note = '// 文字列の中の // はコメントではない';\nexport const AI_DRAFT_PURGE_TARGETS: readonly string[] = ['sitemap', 'design'] as const;\n";
const DESIGN_INTERNAL = 'AI_DESIGN_MODE=internal\nAI_DESIGN_RETENTION_DAYS=30\n';
const DESIGN_ON = 'AI_DESIGN_MODE=on\nAI_DESIGN_RETENTION_DAYS=30\n';
const SRC_INDEX_OK = "import { makeAiFunctions } from './ai';\nconst purge = makeAiFunctions();\nexport const { requestRequirementsDraft, purgeAiDraftOutputs } = purge;\n";
const LIB_PURGE_OK = '"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\nexports.AI_DRAFT_PURGE_TARGETS = void 0;\nexports.AI_DRAFT_PURGE_TARGETS = ["sitemap", "design"];\n';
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
  withDesign(DESIGN_INTERNAL, WIRED, null, (o) => {
    assert.equal(checkAiDesignLegalClearance('p1', o), 'internal');
    assert.equal(checkAiLegalClearance('p1', o), '');
    checkAiDesignPurgeWiring(o.functionsDir);
  });
});

test('AI 法務（デザイン）: internal + 配線なし（src も lib も無い）→ 拒否（.env.<project> が .env より優先・大文字・引用符も internal）', () => {
  const dir = designDir('AI_DESIGN_MODE=" Internal "\r\nAI_DESIGN_RETENTION_DAYS=30\r\n', { '.env': 'AI_DESIGN_MODE=off\n' });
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
    withDesign(DESIGN_INTERNAL, { ...WIRED, 'src/ai/purge.ts': purge }, null, (o) =>
      rejects(() => checkAiDesignLegalClearance('p1', o), /purge\.ts の AI_DRAFT_PURGE_TARGETS に 'design' がありません/));
  }
  // 文字列の中の 'design'（別の名前の定数）・'design-copy' も対象と数えない
  withDesign(DESIGN_INTERNAL, { ...WIRED, 'src/ai/purge.ts': "export const OTHER = ['design'];\nexport const AI_DRAFT_PURGE_TARGETS = ['design-copy'];\n" }, null, (o) =>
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
    withDesign(DESIGN_INTERNAL, { ...WIRED, 'src/index.ts': index }, null, (o) =>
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
  withDesign(DESIGN_INTERNAL, { ...WIRED, 'src/ai/purge.ts': "export const AI_DRAFT_PURGE_TARGETS: readonly string[] = [];\n" }, null, (o) =>
    rejects(() => checkAiDesignLegalClearance('p1', o), /purge\.ts の AI_DRAFT_PURGE_TARGETS/));
  withDesign(DESIGN_INTERNAL, { ...WIRED, 'src/index.ts': 'export const REGION = 1;\n' }, null, (o) =>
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
    withDesign(DESIGN_INTERNAL, { ...WIRED, ...files }, null, (o) => {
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
    withDesign(DESIGN_INTERNAL, { ...WIRED, 'lib/ai/purge.js': `const f = require("${req}");\nexports.AI_DRAFT_PURGE_TARGETS = ["design"];\n` }, null, (o) =>
      rejects(() => checkAiDesignLegalClearance('p1', o), new RegExp(`purge\\.js が ${req.replace('/', '\\/')} を読み込みます`)));
  }
  // 前の読み込みのキャッシュを使わない（同じパスの中身を変えたら読み直す）
  withDesign(DESIGN_INTERNAL, WIRED, null, (o) => {
    assert.deepEqual(readBuiltPurgeTargets(o.functionsDir), ['sitemap', 'design']);
    writeFileSync(join(o.functionsDir, 'lib', 'ai', 'purge.js'), 'exports.AI_DRAFT_PURGE_TARGETS = [];\n');
    assert.deepEqual(readBuiltPurgeTargets(o.functionsDir), []);
  });
});

test('AI 法務（デザイン）: on + 行「AI-SCOPE: design」+ 配線 → 通す', () => {
  withDesign(DESIGN_ON, WIRED, '# 法務\nAI-SCOPE: requirements, sitemap, design\n', (o) => {
    assert.equal(checkAiDesignLegalClearance('p1', o), 'on');
    assert.equal(checkAiLegalClearance('p1', o), '');
  });
});

test('AI 法務（デザイン）: on + 行はあるが配線なし → 拒否', () => {
  withDesign(DESIGN_ON, {}, 'AI-SCOPE: design\n', (o) => rejects(() => checkAiLegalClearance('p1', o), /AI_DESIGN_MODE=on ですが削除の配線/));
  withDesign(DESIGN_ON, { ...WIRED, 'lib/ai/purge.js': 'exports.AI_DRAFT_PURGE_TARGETS = [];\n' }, 'AI-SCOPE: design\n', (o) =>
    rejects(() => checkAiDesignLegalClearance('p1', o), /lib\/ai\/purge\.js/));
});

test('AI 法務（デザイン）: on + 配線あり、記録が要件定義書だけ・sitemap だけ・design-copy・コードブロックの中・ファイル無し → 拒否', () => {
  for (const body of ['# 要件定義書の法務\n', 'AI-SCOPE: requirements\n', 'AI-SCOPE: sitemap\n', 'AI-SCOPE: design-copy\n', '```\nAI-SCOPE: design\n```\n', '- AI-SCOPE: design\n', null]) {
    withDesign(DESIGN_ON, WIRED, body, (o) => {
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

// ---------- 期限削除の関門（AI_DRAFT_PURGE.md §8.2 G-1〜G-4・§10 T-P8。G-5 は今回入れない＝N-5） ----------
// サイトマップも internal|on で削除の配線（src と lib に 'sitemap'・purgeAiDraftOutputs の export）と保持日数（1〜400 の整数）を要求する。off・未設定・不明な値は今どおり通す
const SITEMAP_INTERNAL = 'AI_SITEMAP_MODE=internal\nAI_SITEMAP_RETENTION_DAYS=30\n';
const SRC_PURGE_DESIGN_ONLY = "export const AI_DRAFT_PURGE_TARGETS: readonly string[] = ['design'] as const;\n";
const LIB_PURGE_DESIGN_ONLY = 'exports.AI_DRAFT_PURGE_TARGETS = ["design"];\n';

test('G-1: checkAiPurgeWiring(dir, target) は対象名を引数で受ける（sitemap・design。checkAiDesignPurgeWiring は残す）', () => {
  assert.equal(typeof guard.checkAiPurgeWiring, 'function', 'deploy-firebase.mjs が checkAiPurgeWiring を export していない');
  withDesign('', WIRED, null, (o) => {
    assert.doesNotThrow(() => guard.checkAiPurgeWiring(o.functionsDir, 'sitemap'));
    assert.doesNotThrow(() => guard.checkAiPurgeWiring(o.functionsDir, 'design'));
    assert.doesNotThrow(() => checkAiDesignPurgeWiring(o.functionsDir));
  });
  withDesign('', { ...WIRED, 'src/ai/purge.ts': SRC_PURGE_DESIGN_ONLY, 'lib/ai/purge.js': LIB_PURGE_DESIGN_ONLY }, null, (o) => {
    rejects(() => guard.checkAiPurgeWiring(o.functionsDir, 'sitemap'), /purge\.ts の AI_DRAFT_PURGE_TARGETS に 'sitemap' がありません/);
    assert.doesNotThrow(() => guard.checkAiPurgeWiring(o.functionsDir, 'design'));
  });
  // src は sitemap あり・lib が古い（design だけ）→ lib の検査で拒否。purgeWiring:false は src だけで通す
  withDesign('', { ...WIRED, 'lib/ai/purge.js': LIB_PURGE_DESIGN_ONLY }, null, (o) => {
    rejects(() => guard.checkAiPurgeWiring(o.functionsDir, 'sitemap'), /lib\/ai\/purge\.js の AI_DRAFT_PURGE_TARGETS に 'sitemap' がありません/);
    assert.doesNotThrow(() => guard.checkAiPurgeWiring(o.functionsDir, 'sitemap', { purgeWiring: false }));
  });
});

test('T-P8 サイトマップ internal + 配線なし（src も lib も無い）→ 拒否（.env.<project> が優先・大文字・引用符も internal）', () => {
  const dir = designDir('AI_SITEMAP_MODE=" Internal "\r\nAI_SITEMAP_RETENTION_DAYS=30\r\n', { '.env': 'AI_SITEMAP_MODE=off\n' });
  try {
    const o = { functionsDir: dir, legalFile: join(dir, 'missing.md') };
    rejects(() => checkAiSitemapLegalClearance('p1', o), /AI_SITEMAP_MODE=internal ですが削除の配線.*purge\.ts/);
    rejects(() => checkAiLegalClearance('p1', o), /AI_SITEMAP_MODE=internal ですが削除の配線/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('T-P8 サイトマップ internal + 対象が design だけ（src も lib も）→ 拒否。同じファイルでデザイン internal は通る（対象ごとに別の判定）', () => {
  const files = { ...WIRED, 'src/ai/purge.ts': SRC_PURGE_DESIGN_ONLY, 'lib/ai/purge.js': LIB_PURGE_DESIGN_ONLY };
  withDesign(SITEMAP_INTERNAL, files, null, (o) => {
    rejects(() => checkAiSitemapLegalClearance('p1', o), /AI_DRAFT_PURGE_TARGETS に 'sitemap' がありません/);
    rejects(() => checkAiLegalClearance('p1', o), /AI_SITEMAP_MODE=internal/);
  });
  withDesign(DESIGN_INTERNAL, files, null, (o) => assert.equal(checkAiDesignLegalClearance('p1', o), 'internal'));
});

test('T-P8 サイトマップ internal + src にだけ配線・lib が古い → 拒否（checkAiLegalClearance が purgeWiring を渡す）。purgeWiring:false は src だけで通す', () => {
  const stale = [
    [{ 'lib/ai/purge.js': LIB_PURGE_DESIGN_ONLY }, /lib\/ai\/purge\.js の AI_DRAFT_PURGE_TARGETS に 'sitemap' がありません/],
    [{ 'lib/ai/purge.js': null }, /lib\/ai\/purge\.js がありません/],
    [{ 'lib/index.js': 'exports.purgeAiDraftOutputs = exports.REGION = void 0;\n' }, /lib\/index\.js が purgeAiDraftOutputs/],
    [{ 'lib/index.js': null }, /lib\/index\.js が purgeAiDraftOutputs/],
  ];
  for (const [files, re] of stale) {
    withDesign(SITEMAP_INTERNAL, { ...WIRED, ...files }, null, (o) => {
      rejects(() => checkAiSitemapLegalClearance('p1', o), re);
      rejects(() => checkAiLegalClearance('p1', o), re);
      assert.equal(checkAiSitemapLegalClearance('p1', { ...o, purgeWiring: false }), 'internal');
      assert.equal(checkAiLegalClearance('p1', { ...o, purgeWiring: false }), '');
    });
  }
});

test('T-P8 サイトマップ internal + src と lib に sitemap・export・日数 30 → 通す（lib/index.js は import しない）', () => {
  withDesign(SITEMAP_INTERNAL, WIRED, null, (o) => {
    assert.equal(checkAiSitemapLegalClearance('p1', o), 'internal');
    assert.equal(checkAiLegalClearance('p1', o), '');
  });
});

test('T-P8 サイトマップ internal + コメントアウトした配線は数えない（DT-27 と同じ）', () => {
  for (const purge of [
    "export const AI_DRAFT_PURGE_TARGETS = [/* 'sitemap', */ 'design'] as const;\n",
    "export const AI_DRAFT_PURGE_TARGETS = [\n  // 'sitemap',\n  'design',\n];\n",
    "// export const AI_DRAFT_PURGE_TARGETS = ['sitemap', 'design'];\nexport const AI_DRAFT_PURGE_TARGETS = ['design'];\n",
    "export const OTHER = ['sitemap'];\nexport const AI_DRAFT_PURGE_TARGETS = ['sitemaps', 'design'];\n",
  ]) {
    withDesign(SITEMAP_INTERNAL, { ...WIRED, 'src/ai/purge.ts': purge }, null, (o) =>
      rejects(() => checkAiSitemapLegalClearance('p1', o), /purge\.ts の AI_DRAFT_PURGE_TARGETS に 'sitemap' がありません/));
  }
  for (const index of ["// export const { purgeAiDraftOutputs } = purge;\n", "/* export { purgeAiDraftOutputs } from './ai'; */\n"]) {
    withDesign(SITEMAP_INTERNAL, { ...WIRED, 'src/index.ts': index }, null, (o) =>
      rejects(() => checkAiSitemapLegalClearance('p1', o), /src\/index\.ts が purgeAiDraftOutputs を export していません/));
  }
});

// 保持日数（G-3）: 解釈は purge.ts の parseRetentionDays と同じ表（tests/unit/aiPurgeCases.mjs。両方の一致は tests/unit/aiPurge.test.mjs でも見る）
test('G-3: deploy-firebase.mjs の parseRetentionDays が表どおり（1〜400 の整数・前後の空白を除く・既定値なし）', () => {
  assert.equal(typeof guard.parseRetentionDays, 'function', 'deploy-firebase.mjs が parseRetentionDays を export していない');
  for (const [name, raw, expected] of RETENTION_CASES) assert.equal(guard.parseRetentionDays(raw), expected, name);
});

/** .env に書ける表の行（改行・引用符を含まない文字列と未設定）。値は引用符で囲んで空白を保つ */
const envLine = (key, raw) => (raw === undefined || raw === null ? '' : `${key}="${raw}"\n`);
const ENV_CASES = RETENTION_CASES.filter(([, raw]) => raw === undefined || raw === null || (typeof raw === 'string' && !/["\r\n]/.test(raw)));

for (const [name, raw, expected] of ENV_CASES) {
  test(`T-P8 サイトマップ internal + 配線あり + AI_SITEMAP_RETENTION_DAYS ${name} → ${expected === null ? '拒否' : '通す'}`, () => {
    withDesign(`AI_SITEMAP_MODE=internal\n${envLine('AI_SITEMAP_RETENTION_DAYS', raw)}`, WIRED, null, (o) => {
      if (expected === null) {
        rejects(() => checkAiSitemapLegalClearance('p1', o), /AI_SITEMAP_RETENTION_DAYS/);
        rejects(() => checkAiLegalClearance('p1', o), /AI_SITEMAP_RETENTION_DAYS/);
        // 日数は env だけで判定するので、ビルド前の早い検査（purgeWiring:false）でも止める
        rejects(() => checkAiLegalClearance('p1', { ...o, purgeWiring: false }), /AI_SITEMAP_RETENTION_DAYS/);
      } else {
        assert.equal(checkAiSitemapLegalClearance('p1', o), 'internal');
        assert.equal(checkAiLegalClearance('p1', o), '');
      }
    });
  });
  test(`T-P8 デザイン internal + 配線あり + AI_DESIGN_RETENTION_DAYS ${name} → ${expected === null ? '拒否' : '通す'}`, () => {
    withDesign(`AI_DESIGN_MODE=internal\n${envLine('AI_DESIGN_RETENTION_DAYS', raw)}`, WIRED, null, (o) => {
      if (expected === null) {
        rejects(() => checkAiDesignLegalClearance('p1', o), /AI_DESIGN_RETENTION_DAYS/);
        rejects(() => checkAiLegalClearance('p1', o), /AI_DESIGN_RETENTION_DAYS/);
      } else {
        assert.equal(checkAiDesignLegalClearance('p1', o), 'internal');
        assert.equal(checkAiLegalClearance('p1', o), '');
      }
    });
  });
}

test('T-P8 日数は対象ごと: サイトマップの日数だけでデザインは通さない・デザインの日数だけでサイトマップは通さない', () => {
  withDesign('AI_SITEMAP_MODE=internal\nAI_DESIGN_RETENTION_DAYS=30\n', WIRED, null, (o) =>
    rejects(() => checkAiSitemapLegalClearance('p1', o), /AI_SITEMAP_RETENTION_DAYS/));
  withDesign('AI_DESIGN_MODE=internal\nAI_SITEMAP_RETENTION_DAYS=30\n', WIRED, null, (o) =>
    rejects(() => checkAiDesignLegalClearance('p1', o), /AI_DESIGN_RETENTION_DAYS/));
});

test('T-P8 サイトマップ on: 行「AI-SCOPE: sitemap」があっても配線なし → 拒否・日数が不正 → 拒否。全部そろえば通す', () => {
  withDesign('AI_SITEMAP_MODE=on\nAI_SITEMAP_RETENTION_DAYS=30\n', {}, 'AI-SCOPE: sitemap\n', (o) =>
    rejects(() => checkAiLegalClearance('p1', o), /AI_SITEMAP_MODE=on ですが削除の配線/));
  withDesign('AI_SITEMAP_MODE=on\nAI_SITEMAP_RETENTION_DAYS=30\n', { ...WIRED, 'lib/ai/purge.js': LIB_PURGE_DESIGN_ONLY }, 'AI-SCOPE: sitemap\n', (o) =>
    rejects(() => checkAiSitemapLegalClearance('p1', o), /lib\/ai\/purge\.js/));
  withDesign('AI_SITEMAP_MODE=on\nAI_SITEMAP_RETENTION_DAYS=0\n', WIRED, 'AI-SCOPE: sitemap\n', (o) =>
    rejects(() => checkAiSitemapLegalClearance('p1', o), /AI_SITEMAP_RETENTION_DAYS/));
  withDesign('AI_SITEMAP_MODE=on\nAI_SITEMAP_RETENTION_DAYS=30\n', WIRED, 'AI-SCOPE: sitemap\n', (o) =>
    assert.equal(checkAiSitemapLegalClearance('p1', o), 'on'));
});

test('T-P8 サイトマップ off・未設定・不明な値は、配線も日数も無くても（日数が不正でも）通す（今の挙動）', () => {
  for (const env of ['AI_SITEMAP_MODE=off\n', 'AI_SITEMAP_MODE=off\nAI_SITEMAP_RETENTION_DAYS=0\n', '', 'AI_SITEMAP_MODE=yes\nAI_SITEMAP_RETENTION_DAYS=abc\n']) {
    withDesign(env, {}, null, (o) => {
      assert.doesNotThrow(() => checkAiSitemapLegalClearance('p1', o), env);
      assert.doesNotThrow(() => checkAiLegalClearance('p1', o), env);
    });
  }
  withDesign('AI_DESIGN_MODE=off\nAI_DESIGN_RETENTION_DAYS=0\n', {}, null, (o) => assert.equal(checkAiDesignLegalClearance('p1', o), 'off'));
});

test('G-4: main() のログに AI_SITEMAP_MODE と保持日数（サイトマップ・デザイン）を出す', () => {
  const src = readFileSync(new URL('../../scripts/deploy-firebase.mjs', import.meta.url), 'utf8');
  const main = guard.stripJsComments(src.slice(src.indexOf('function main()')));
  const logs = [...main.matchAll(/console\.log\(([^\n]*)\);/g)].map((m) => m[1]).join('\n');
  assert.match(logs, /AI_SITEMAP_MODE/);
  assert.match(logs, /AI_SITEMAP_RETENTION_DAYS/);
  assert.match(logs, /AI_DESIGN_RETENTION_DAYS/);
});

test('C3 (0.61.0): functions を出す前に knowledge:check を通す。終了コード 0 以外・起動失敗・結果なしは止める（fail-closed）', () => {
  assert.doesNotThrow(() => guard.checkKnowledgeBeforeDeploy(() => ({ status: 0 })));
  assert.throws(() => guard.checkKnowledgeBeforeDeploy(() => ({ status: 1 })), /knowledge:check/);
  assert.throws(() => guard.checkKnowledgeBeforeDeploy(() => ({ status: null, error: new Error('ENOENT') })), /knowledge:check/);
  assert.throws(() => guard.checkKnowledgeBeforeDeploy(() => undefined), /knowledge:check/);
  // main() の functions の枝で test:functions より前に呼ぶ
  const src = readFileSync(new URL('../../scripts/deploy-firebase.mjs', import.meta.url), 'utf8');
  const main = guard.stripJsComments(src.slice(src.indexOf('function main()')));
  const k = main.indexOf('checkKnowledgeBeforeDeploy()');
  assert.ok(k > main.indexOf("targets.includes('functions')") && k < main.indexOf('checkFunctionsBeforeDeploy()'), 'functions の枝で test:functions の前');
  // 既定の実行は本物の knowledge:check（今の生成物は最新）
  assert.doesNotThrow(() => guard.checkKnowledgeBeforeDeploy());
});
