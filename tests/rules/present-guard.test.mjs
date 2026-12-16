// ライブ営業プレゼンのデプロイ関門（PRESENT_LIVE_PLAN §4・§5・§8 U5・NC-1・NC-3）。何もデプロイしない・gcloud を実行しない（exec は偽物）。一時ディレクトリだけを使う
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PRESENT_TTL_GROUPS, checkPresentGuard, parsePresentProviderStrict, missingActiveTtlGroups, parsePresentModeStrict, parsePresentPositive, parsePresentTtlHours, readFunctionsEnvValue,
} from '../../scripts/deploy-firebase.mjs';

const P = 'afro-test-proj';
const FLAGS_SRC = "export function presentWorkerSecretNames(env) { return on ? ['ANTHROPIC_API_KEY', 'STITCH_API_KEY'].concat(gemini ? ['GEMINI_API_KEY'] : []) : []; }\n";
const LEGAL_OK = '# 法務\nAI-SCOPE: requirements, present\n';
const LEGAL_GEM = '# 法務\nAI-SCOPE: requirements, present, present-gemini\n';
const ON_ENV = 'PRESENT_AI_MODE=on\nPRESENT_RUN_TTL_HOURS=48\nPRESENT_JPY_PER_USD=160\nPRESENT_STITCH_JPY_PER_SCREEN=50\n';
const ttlField = (g, state = 'ACTIVE', field = 'expireAt') => ({ name: `projects/${P}/databases/(default)/collectionGroups/${g}/fields/${field}`, ttlConfig: { state } });
const ALL_ACTIVE = PRESENT_TTL_GROUPS.map((g) => ttlField(g));

/** 偽の gcloud（呼ばれた引数を記録する。answers: 'secrets' | 'ttls' → { status, stdout } ） */
function fakeExec(answers = {}) {
  const calls = [];
  const exec = (args) => {
    calls.push(args);
    const kind = args[0] === 'secrets' ? 'secrets' : args[0] === 'firestore' ? 'ttls' : 'other';
    const a = answers[kind];
    if (typeof a === 'function') return a(args);
    return a ?? { status: 0, stdout: kind === 'secrets' ? JSON.stringify([{ name: 'v1', state: 'ENABLED' }]) : JSON.stringify(ALL_ACTIVE) };
  };
  return { exec, calls };
}

function withDir({ env = ON_ENV, legal = LEGAL_OK, flags = FLAGS_SRC } = {}, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'afro-present-guard-'));
  try {
    if (env !== null) writeFileSync(join(dir, `.env.${P}`), env);
    if (flags !== null) {
      mkdirSync(join(dir, 'src', 'present'), { recursive: true });
      writeFileSync(join(dir, 'src', 'present', 'flags.ts'), flags);
    }
    const legalFile = join(dir, 'legal.md');
    if (legal !== null) writeFileSync(legalFile, legal);
    return fn({ functionsDir: dir, legalFile });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('mode: 未設定・空は off、off/mock/on は大文字・空白も可、それ以外は拒否', () => {
  for (const [raw, v] of [[undefined, 'off'], ['', 'off'], [' OFF ', 'off'], ['Mock', 'mock'], ['on', 'on']]) assert.equal(parsePresentModeStrict(raw), v);
  for (const raw of ['onn', 'internal', 'true', '1']) assert.throws(() => parsePresentModeStrict(raw), /不正/);
});

test('TTL 時間と費用 params の解釈は flags.ts・cost.ts と同じ（境界）', () => {
  for (const [raw, v] of [['1', 1], ['48', 48], [' 72 ', 72], ['0', null], ['73', null], ['4.5', null], ['-1', null], ['', null], [undefined, null], ['1e1', null], ['none', 'none'], [' None ', 'none'], ['forever', null]]) assert.equal(parsePresentTtlHours(raw), v, String(raw));
  for (const [raw, v] of [['160', 160], ['0.5', 0.5], ['0', null], ['-1', null], ['', null], [undefined, null], ['1e3', null], ['abc', null]]) assert.equal(parsePresentPositive(raw), v, String(raw));
});

test('TTL の 5 group は shared の PRESENT_TTL_GROUPS と同じ（presentContract.ts の本文から読む）', () => {
  const src = readFileSync(new URL('../../src/shared/ai/presentContract.ts', import.meta.url), 'utf8');
  const cols = Object.fromEntries([...src.slice(src.indexOf('PRESENT_COLLECTIONS = {')).matchAll(/^\s+(\w+): '(\w+)',$/gm)].slice(0, 6).map((m) => [m[1], m[2]]));
  const body = src.slice(src.indexOf('PRESENT_TTL_GROUPS = ['), src.indexOf('] as const;', src.indexOf('PRESENT_TTL_GROUPS = [')));
  const groups = [...body.matchAll(/PRESENT_COLLECTIONS\.(\w+)/g)].map((m) => cols[m[1]]);
  assert.deepEqual(groups, PRESENT_TTL_GROUPS);
  assert.equal(PRESENT_TTL_GROUPS.length, 5);
});

test('off・未設定: 何も検査しない・gcloud を呼ばない（params・法務・flags が無くても通す）', () => {
  for (const env of [null, 'PRESENT_AI_MODE=off\n', 'PRESENT_AI_MODE=\n']) {
    withDir({ env, legal: null, flags: null }, (o) => {
      const f = fakeExec();
      assert.equal(checkPresentGuard(P, { ...o, exec: f.exec }), 'off');
      assert.equal(f.calls.length, 0);
    });
  }
});

test('綴り違いの mode は拒否（黙って off で出さない）', () => {
  withDir({ env: 'PRESENT_AI_MODE=onn\n' }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /不正/));
});

test('mock: TTL 時間だけ要求・Secret / 法務 / gcloud は見ない', () => {
  withDir({ env: 'PRESENT_AI_MODE=mock\nPRESENT_RUN_TTL_HOURS=48\n', legal: null, flags: null }, (o) => {
    const f = fakeExec();
    assert.equal(checkPresentGuard(P, { ...o, exec: f.exec }), 'mock');
    assert.equal(f.calls.length, 0);
  });
  withDir({ env: 'PRESENT_AI_MODE=mock\n' }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /PRESENT_RUN_TTL_HOURS/));
  withDir({ env: 'PRESENT_AI_MODE=mock\nPRESENT_RUN_TTL_HOURS=0\n' }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /PRESENT_RUN_TTL_HOURS/));
});

test('on: すべてそろえば通す。gcloud は必ず --project <ID> つきの読み取りだけ', () => {
  withDir({}, (o) => {
    const f = fakeExec();
    assert.equal(checkPresentGuard(P, { ...o, exec: f.exec }), 'on');
    assert.equal(f.calls.length, 2);
    for (const args of f.calls) {
      const i = args.indexOf('--project');
      assert.ok(i >= 0 && args[i + 1] === P, args.join(' '));
      assert.ok(args.includes('--format=json'));
      assert.ok(['list'].some((verb) => args.includes(verb)), 'list 以外の操作をしない');
    }
    assert.deepEqual(f.calls[0].slice(0, 4), ['secrets', 'versions', 'list', 'STITCH_API_KEY']);
    assert.deepEqual(f.calls[1].slice(0, 4), ['firestore', 'fields', 'ttls', 'list']);
  });
});

test('on: .env.<project> の値は .env より優先（firebase CLI と同じ）', () => {
  withDir({}, (o) => {
    writeFileSync(join(o.functionsDir, '.env'), 'PRESENT_AI_MODE=off\n');
    assert.equal(readFunctionsEnvValue('PRESENT_AI_MODE', P, o.functionsDir), 'on');
    assert.equal(checkPresentGuard(P, { ...o, exec: fakeExec().exec }), 'on');
  });
});

test('on: 費用 params が無い・0・不正なら拒否（gcloud を呼ぶ前）', () => {
  for (const env of [
    'PRESENT_AI_MODE=on\nPRESENT_RUN_TTL_HOURS=48\nPRESENT_STITCH_JPY_PER_SCREEN=50\n',
    'PRESENT_AI_MODE=on\nPRESENT_RUN_TTL_HOURS=48\nPRESENT_JPY_PER_USD=160\nPRESENT_STITCH_JPY_PER_SCREEN=0\n',
    'PRESENT_AI_MODE=on\nPRESENT_RUN_TTL_HOURS=48\nPRESENT_JPY_PER_USD=abc\nPRESENT_STITCH_JPY_PER_SCREEN=50\n',
  ]) {
    withDir({ env }, (o) => {
      const f = fakeExec();
      assert.throws(() => checkPresentGuard(P, { ...o, exec: f.exec }), /費用の params/);
      assert.equal(f.calls.length, 0);
    });
  }
  withDir({ env: 'PRESENT_AI_MODE=on\nPRESENT_JPY_PER_USD=160\nPRESENT_STITCH_JPY_PER_SCREEN=50\n' }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /PRESENT_RUN_TTL_HOURS/));
});

test('on: 法務の行「AI-SCOPE: present」が無い・散文・コードブロック・別の語なら拒否', () => {
  for (const legal of [null, '# 法務\nAI-SCOPE: requirements, sitemap\n', 'present を AI-SCOPE: present に入れる予定\n', '```\nAI-SCOPE: present\n```\n', 'AI-SCOPE: present-live\n']) {
    withDir({ legal }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /AI-SCOPE: present/));
  }
});

test('on: flags.ts が STITCH_API_KEY を結んでいない（コメントだけ・ファイル無し）なら拒否', () => {
  for (const flags of [null, "// 'STITCH_API_KEY'\nexport const x = [];\n"]) {
    withDir({ flags }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /結んでいません/));
  }
});

test('on: Secret の有効な版が 0 件・gcloud 失敗・gcloud が無い・JSON でないなら拒否（fail closed）', () => {
  const cases = [
    [{ status: 0, stdout: '[]' }, /有効な版がありません/],
    [{ status: 1, stdout: '' }, /確認できません/],
    [{ status: null, stdout: '', error: 'ENOENT' }, /確認できません.*ENOENT/],
    [() => { throw new Error('boom'); }, /確認できません/],
    [{ status: 0, stdout: 'not json' }, /JSON ではありません/],
    [{ status: 0, stdout: '{}' }, /一覧ではありません/],
  ];
  for (const [secrets, re] of cases) {
    withDir({}, (o) => {
      const f = fakeExec({ secrets });
      assert.throws(() => checkPresentGuard(P, { ...o, exec: f.exec }), re);
      assert.equal(f.calls.filter((a) => a[0] === 'firestore').length, 0, 'Secret で止まったら TTL は見ない');
    });
  }
});

test('on: TTL policy が 5 件 ACTIVE でなければ拒否（CREATING・NEEDS_REPAIR・欠け・別フィールド）。gcloud 失敗も拒否', () => {
  const variants = [
    ALL_ACTIVE.slice(0, 4),
    [...ALL_ACTIVE.slice(0, 4), ttlField('presentReservations', 'CREATING')],
    [...ALL_ACTIVE.slice(1), ttlField('presentRuns', 'NEEDS_REPAIR')],
    [...ALL_ACTIVE.slice(0, 4), ttlField('presentReservations', 'ACTIVE', 'createdAt')],
    [],
  ];
  for (const fields of variants) {
    withDir({}, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec({ ttls: { status: 0, stdout: JSON.stringify(fields) } }).exec }), /ACTIVE ではない/));
  }
  withDir({}, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec({ ttls: { status: 2, stdout: '' } }).exec }), /TTL policy を確認できません/));
  // 他の collection group の TTL が増えても、5 件そろっていれば通す
  withDir({}, (o) => assert.equal(checkPresentGuard(P, { ...o, exec: fakeExec({ ttls: { status: 0, stdout: JSON.stringify([...ALL_ACTIVE, ttlField('aiDrafts')]) } }).exec }), 'on'));
});

test('missingActiveTtlGroups: 名前の形が違うものは数えない', () => {
  assert.deepEqual(missingActiveTtlGroups([{ name: 'presentRuns/expireAt', ttlConfig: { state: 'ACTIVE' } }]), PRESENT_TTL_GROUPS);
  assert.deepEqual(missingActiveTtlGroups(ALL_ACTIVE), []);
  assert.deepEqual(missingActiveTtlGroups([{ name: ALL_ACTIVE[0].name }]), PRESENT_TTL_GROUPS);
});

test('on: gcloud に渡せない形の project ID は gcloud を呼ばずに拒否', () => {
  const dir = mkdtempSync(join(tmpdir(), 'afro-present-guard-'));
  try {
    const bad = 'Bad;rm';
    writeFileSync(join(dir, `.env.${bad}`), ON_ENV);
    mkdirSync(join(dir, 'src', 'present'), { recursive: true });
    writeFileSync(join(dir, 'src', 'present', 'flags.ts'), FLAGS_SRC);
    writeFileSync(join(dir, 'legal.md'), LEGAL_OK);
    const f = fakeExec();
    assert.throws(() => checkPresentGuard(bad, { functionsDir: dir, legalFile: join(dir, 'legal.md'), exec: f.exec }), /ID の形/);
    assert.equal(f.calls.length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('本番の functions/.env.afro-cms-4a6ff は PRESENT_AI_MODE=on（2026-12-02 NC-4 の段 6・NC-1 の値）。on は Secret（0.67.0: provider=gemini なので STITCH と GEMINI の 2 つ）と TTL を gcloud で 1 回ずつ確かめる', () => {
  const f = fakeExec();
  // 実際の法務の記録には「AI-SCOPE: present-gemini」がまだ無い（ユーザーの承認後に書く。それまで本番へ gemini は出ない＝意図どおり）ので、記録は一時ファイルで代える
  const dir = mkdtempSync(join(tmpdir(), 'afro-present-legal-'));
  const legalFile = join(dir, 'legal.md');
  writeFileSync(legalFile, LEGAL_GEM);
  try { assert.equal(checkPresentGuard('afro-cms-4a6ff', { exec: f.exec, legalFile }), 'on'); } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(f.calls.filter((a) => a[0] === 'secrets').map((a) => a[3]), ['STITCH_API_KEY', 'GEMINI_API_KEY']);
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls.every((a) => a.includes('afro-cms-4a6ff')));
});

test('main(): checkPresentGuard はビルド・テストの前（早く止める）で 1 回だけ、ログに mode を出す', () => {
  const src = readFileSync(new URL('../../scripts/deploy-firebase.mjs', import.meta.url), 'utf8');
  const main = src.slice(src.indexOf('function main()'));
  const guardAt = main.indexOf('checkPresentGuard(project)');
  const build = main.indexOf('checkFunctionsBeforeDeploy();');
  assert.ok(guardAt > 0 && build > guardAt, `guard=${guardAt} build=${build}`);
  assert.equal(main.split('checkPresentGuard(').length - 1, 1);
  assert.match(main, /PRESENT_AI_MODE=\$\{presentMode\}/);
});

// ---- 0.67.0: PRESENT_DESIGN_PROVIDER ----
test('provider: 未設定・空・stitch は stitch（Gemini の Secret を見ない）。綴り違いは throw', () => {
  assert.equal(parsePresentProviderStrict(undefined), 'stitch');
  assert.equal(parsePresentProviderStrict(''), 'stitch');
  assert.equal(parsePresentProviderStrict(' Stitch '), 'stitch');
  assert.equal(parsePresentProviderStrict('gemini'), 'gemini');
  assert.throws(() => parsePresentProviderStrict('gemni'), /PRESENT_DESIGN_PROVIDER/);
  withDir({ env: ON_ENV + 'PRESENT_DESIGN_PROVIDER=stitch\n' }, (o) => {
    const f = fakeExec();
    assert.equal(checkPresentGuard(P, { ...o, exec: f.exec }), 'on');
    assert.equal(f.calls.filter((a) => a[0] === 'secrets').length, 1);
  });
});

test('gemini: Secret GEMINI_API_KEY の有効な版を要求する（STITCH も従来どおり）。無い・gcloud 失敗は拒否', () => {
  const env = ON_ENV + 'PRESENT_DESIGN_PROVIDER=gemini\n';
  withDir({ env, legal: LEGAL_GEM }, (o) => {
    const f = fakeExec();
    assert.equal(checkPresentGuard(P, { ...o, exec: f.exec }), 'on');
    const names = f.calls.filter((a) => a[0] === 'secrets').map((a) => a[3]);
    assert.deepEqual(names, ['STITCH_API_KEY', 'GEMINI_API_KEY']);
  });
  withDir({ env, legal: LEGAL_GEM }, (o) => {
    const f = fakeExec({ secrets: (a) => ({ status: 0, stdout: a[3] === 'GEMINI_API_KEY' ? '[]' : JSON.stringify([{ state: 'ENABLED' }]) }) });
    assert.throws(() => checkPresentGuard(P, { ...o, exec: f.exec }), /GEMINI_API_KEY に有効な版がありません/);
    assert.equal(f.calls.filter((a) => a[0] === 'firestore').length, 0);
  });
  withDir({ env, legal: LEGAL_GEM }, (o) => {
    const f = fakeExec({ secrets: (a) => (a[3] === 'GEMINI_API_KEY' ? { status: 1, stdout: '' } : { status: 0, stdout: JSON.stringify([{ state: 'ENABLED' }]) }) });
    assert.throws(() => checkPresentGuard(P, { ...o, exec: f.exec }), /GEMINI_API_KEY を確認できません/);
  });
  withDir({ env: ON_ENV + 'PRESENT_DESIGN_PROVIDER=gemni\n' }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /PRESENT_DESIGN_PROVIDER=gemni は不正/));
});

test('gemini: flags.ts が GEMINI_API_KEY を結んでいなければ拒否（stitch のときは問わない）', () => {
  const noGem = "export function presentWorkerSecretNames(env) { return ['ANTHROPIC_API_KEY', 'STITCH_API_KEY']; }\n";
  withDir({ env: ON_ENV + 'PRESENT_DESIGN_PROVIDER=gemini\n', flags: noGem, legal: LEGAL_GEM }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /GEMINI_API_KEY を結んでいません/));
  withDir({ env: ON_ENV, flags: noGem }, (o) => assert.equal(checkPresentGuard(P, { ...o, exec: fakeExec().exec }), 'on'));
});

test('gemini: 法務の記録に行「AI-SCOPE: present-gemini」が無ければ拒否（「present」だけでは通さない）。stitch のときは問わない', () => {
  const env = ON_ENV + 'PRESENT_DESIGN_PROVIDER=gemini\n';
  withDir({ env, legal: LEGAL_OK }, (o) => {
    const f = fakeExec();
    assert.throws(() => checkPresentGuard(P, { ...o, exec: f.exec }), /AI-SCOPE: present-gemini/);
    assert.equal(f.calls.length, 0, 'gcloud の前に止める');
  });
  withDir({ env, legal: LEGAL_GEM }, (o) => assert.equal(checkPresentGuard(P, { ...o, exec: fakeExec().exec }), 'on'));
  withDir({ env: ON_ENV + 'PRESENT_DESIGN_PROVIDER=stitch\n', legal: LEGAL_OK }, (o) => assert.equal(checkPresentGuard(P, { ...o, exec: fakeExec().exec }), 'on'));
});

test('image2html: 法務の 2 行（present-gemini と present-image2html）と GEMINI Secret を要求する', () => {
  const env = ON_ENV + 'PRESENT_DESIGN_PROVIDER=image2html\n';
  assert.equal(parsePresentProviderStrict('IMAGE2HTML'), 'image2html');
  const LEGAL_I2H = '# 法務\nAI-SCOPE: requirements, present, present-gemini\nAI-SCOPE: present-image2html\n';
  withDir({ env, legal: LEGAL_OK }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /AI-SCOPE: present-gemini/));
  withDir({ env, legal: LEGAL_GEM }, (o) => {
    const f = fakeExec();
    assert.throws(() => checkPresentGuard(P, { ...o, exec: f.exec }), /AI-SCOPE: present-image2html/);
    assert.equal(f.calls.length, 0);
  });
  withDir({ env, legal: LEGAL_I2H }, (o) => {
    const f = fakeExec();
    assert.equal(checkPresentGuard(P, { ...o, exec: f.exec }), 'on');
    assert.deepEqual(f.calls.filter((a) => a[0] === 'secrets').map((a) => a[3]), ['STITCH_API_KEY', 'GEMINI_API_KEY']);
  });
  withDir({ env, legal: LEGAL_I2H, flags: "export function presentWorkerSecretNames(env) { return ['ANTHROPIC_API_KEY', 'STITCH_API_KEY']; }\n" }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /GEMINI_API_KEY を結んでいません/));
  withDir({ env, legal: LEGAL_I2H }, (o) => {
    const f = fakeExec({ secrets: (a) => ({ status: 0, stdout: a[3] === 'GEMINI_API_KEY' ? '[]' : JSON.stringify([{ state: 'ENABLED' }]) }) });
    assert.throws(() => checkPresentGuard(P, { ...o, exec: f.exec }), /GEMINI_API_KEY に有効な版がありません/);
  });
});

test('期限なし（PRESENT_RUN_TTL_HOURS=none。0.68.0）: mock・on とも通す。on は TTL policy 5 件の確認を残す（既存の run のため）。綴り違いは拒否', () => {
  withDir({ env: 'PRESENT_AI_MODE=mock\nPRESENT_RUN_TTL_HOURS=none\n', legal: null, flags: null }, (o) => assert.equal(checkPresentGuard(P, { ...o, exec: fakeExec().exec }), 'mock'));
  withDir({ env: ON_ENV.replace('=48', '=none') }, (o) => {
    const f = fakeExec();
    assert.equal(checkPresentGuard(P, { ...o, exec: f.exec }), 'on');
    assert.equal(f.calls.length, 2, 'Secret の版と TTL policy を見る');
  });
  withDir({ env: ON_ENV.replace('=48', '=forever') }, (o) => assert.throws(() => checkPresentGuard(P, { ...o, exec: fakeExec().exec }), /none/));
});
