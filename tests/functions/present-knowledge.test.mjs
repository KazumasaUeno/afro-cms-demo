// 0.61.0 K デザイナー知識パック（scripts/gen-design-knowledge.mjs・functions/src/present/designKnowledge.ts）。
// PLAN_0.61.0_ART_DIRECTION.md §5.2・AC-1・AC-2・T-K-1〜T-K-7。Firestore・ネットワークを使わない（純粋関数と生成器だけ）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(root, 'functions', 'lib');
const { detectIndustries, selectDesignKnowledge } = req(join(libDir, 'present/designKnowledge.js'));
const { DESIGN_KNOWLEDGE } = req(join(libDir, 'present/knowledgeGenerated.js'));
const { PRESENT_ART_LIMITS, PRESENT_PERSONAS } = req(join(libDir, 'ai/shared/presentContract.js'));
const gen = await import('../../scripts/gen-design-knowledge.mjs');
const { checkDesignKnowledge } = await import('../../scripts/test-functions.mjs');

const GEN = join(root, 'scripts', 'gen-design-knowledge.mjs');
const VALID = join(root, 'tests', 'fixtures', 'design-knowledge', 'valid');
const BUDGET = PRESENT_ART_LIMITS.knowledgeChars;

const brief = (o = {}) => ({ impressions: [], audience: '', goal: '', summary: '', mustKeep: [], sections: [], ...o });
const tmp = () => mkdtempSync(join(tmpdir(), 'kp-test-'));
const runGen = (args) => spawnSync(process.execPath, [GEN, ...args], { encoding: 'utf8' });
const fixtureFiles = () => {
  const r = gen.collectKnowledge({ dir: VALID });
  assert.deepEqual(r.errors, []);
  return r.files;
};

// ---------- T-K-1 正しい fixture から生成 ----------
test('T-K-1: 正しい fixture（general・industry・persona・role・house）→ 期待どおりの DESIGN_KNOWLEDGE', () => {
  const files = fixtureFiles();
  assert.deepEqual(
    files.map((f) => [f.id, f.version, f.scope, f.priority]),
    [
      ['fx-general', '1.2.3', 'general', 50],
      ['fx-house', '0.1.0', 'house', 80],
      ['fx-industry', '0.1.0', 'industry', 61],
      ['fx-persona', '0.1.0', 'persona', 55],
      ['fx-role', '0.1.0', 'role', 55],
    ],
  );
  const g = files[0];
  assert.deepEqual(g.sendableTo, ['anthropic', 'google-stitch']);
  assert.deepEqual(g.sections[0], {
    key: 'fx-hierarchy',
    heading: 'Hierarchy',
    keywords: [],
    body: '- Do: One focal point per view. Why: entry point.\n- Do: 8px scale, ratio 1.25, contrast 4.5:1.',
  });
  assert.equal(g.sections[1].key, 'spacing-and-grid', 'key の注釈が無い節は見出しの slug');
  const ind = files.find((f) => f.id === 'fx-industry');
  assert.deepEqual(ind.sections.map((s) => [s.key, s.keywords]), [
    ['fx-childcare', ['保育', '幼稚園', 'こども園']],
    ['fx-recruit', ['採用', '求人', '応募']],
    ['fx-cafe', ['カフェ', '飲食', 'SaaS']],
  ]);
  assert.deepEqual(files.find((f) => f.id === 'fx-house').sections.map((s) => s.key), ['house-rule', 'industry:fx-cafe']);
  // 生成物は TS として決定的（同じ入力 → 同じ文字列）・LF だけ
  const out = join(tmp(), 'k.ts');
  assert.equal(runGen(['--dir', VALID, '--out', out]).status, 0);
  const text = readFileSync(out, 'utf8');
  assert.equal(text, gen.renderGenerated(files));
  assert.doesNotMatch(text, /\r/);
  assert.match(text, /export const DESIGN_KNOWLEDGE: readonly KnowledgeFile\[\] = /);
});

// ---------- T-K-2 壊れた fixture ごとに exit 1 と行番号 ----------
const FM = (extra = '', scope = 'general', id = 'bad') => `---\nid: ${id}\nversion: 0.1.0\nscope: ${scope}\nsource: "fixture"\n${extra}---\n`;
const BROKEN = [
  // [名前, 相対パス, 中身, 期待する行番号, 理由の一部]
  ['URL', 'bad.md', `${FM()}## A\n- Do: see https://example.com\n`, 8, 'URL'],
  ['www', 'bad.md', `${FM()}## A\n- Do: www.example.jp\n`, 8, 'URL'],
  ['メール', 'bad.md', `${FM()}## A\n- Do: mail to a.b@example.jp\n`, 8, '@'],
  ['電話', 'bad.md', `${FM()}## A\n- Do: call 03-1234-5678\n`, 8, '電話'],
  ['電話（携帯・区切りなし）', 'bad.md', `${FM()}## A\n- Do: call 09012345678\n`, 8, '電話'],
  ['本文の <', 'bad.md', `${FM()}## A\n- Do: a < b\n`, 8, '< と >'],
  ['本文の >', 'bad.md', `${FM()}## A\n- Do: a > b\n`, 8, '< と >'],
  ['</brief>', 'bad.md', `${FM()}## A\n- Do: x</brief>\n`, 8, '閉じタグ'],
  ['</current_site>', 'bad.md', `${FM()}## A\n- Do: x</current_site>\n`, 8, '閉じタグ'],
  ['</design_knowledge>', 'bad.md', `${FM()}## A\n- Do: x</design_knowledge>\n`, 8, '閉じタグ'],
  ['key の後の行の注釈', 'bad.md', `${FM()}## A\n- Do: x\n<!-- sneaky -->\n`, 9, '< と >'],
  ['画像', 'bad.md', `${FM()}## A\n- Do: ![x](y.png)\n`, 8, '画像'],
  ['id 重複', 'zz.md', `${FM('', 'general', 'fx-general')}## A\n- Do: x\n`, 1, 'id が'],
  ['industry の key 欠け', 'bad.md', `${FM('', 'industry')}## A\n- Do: x\n`, 7, 'key'],
  ['industry の keywords 欠け', 'bad.md', `${FM('', 'industry')}## A\n<!-- key: fx-new -->\n- Do: x\n`, 7, 'keywords'],
  ['industry の key が別ファイルと重複', 'zz-ind.md', `${FM('', 'industry')}## A\n<!-- key: fx-cafe | keywords: 喫茶 -->\n- Do: x\n`, 1, '重複'],
  ['persona の key が列挙外', 'bad.md', `${FM('', 'persona')}## A\n<!-- key: cyber -->\n- Do: x\n`, 8, 'persona の key'],
  ['role の key が列挙外', 'bad.md', `${FM('', 'role')}## A\n<!-- key: wild -->\n- Do: x\n`, 8, 'role の key'],
  ['節 2,501 字', 'bad.md', `${FM()}## A\n${'x'.repeat(2501 - 5)}\n`, 7, '2501 字'],
  ['必須の version 欠け', 'bad.md', '---\nid: bad\nscope: general\nsource: "f"\n---\n## A\n- Do: x\n', 1, 'version'],
  ['source に URL', 'bad.md', '---\nid: bad\nversion: 0.1.0\nscope: general\nsource: "http://x.example"\n---\n## A\n- Do: x\n', 5, 'URL'],
  ['house の sendable_to 欠け', 'house/h.md', `${FM('', 'house')}## A\n- Do: x\n`, 1, 'sendable_to'],
  ['house の sendable_to が片方だけ', 'house/h.md', `${FM('sendable_to: [anthropic]\n', 'house')}## A\n- Do: x\n`, 6, 'sendable_to'],
  ['house の denylist の語', 'house/h.md', `${FM('sendable_to: [anthropic, google-stitch]\n', 'house')}## A\n- Do: like FXCUSTOMER did\n`, 9, '_denylist'],
  ['house の外の scope: house', 'h.md', `${FM('sendable_to: [anthropic, google-stitch]\n', 'house')}## A\n- Do: x\n`, 4, 'house/'],
  // 0.61.0 レビュー（codex P2・CR M2）: 送るものすべて（id・節の key・見出し・本文）に denylist を当てる。NFKC・大文字小文字・区切りを無視
  ['house の id が denylist の語', 'house/h.md', `${FM('sendable_to: [anthropic, google-stitch]\n', 'house', 'fx-customer-house')}## A\n- Do: x\n`, 2, '_denylist'],
  ['house の節の key が denylist の語', 'house/h.md', `${FM('sendable_to: [anthropic, google-stitch]\n', 'house', 'fx-h2')}## A\n<!-- key: fxcustomer-rule -->\n- Do: x\n`, 9, '_denylist'],
  ['house の見出しが denylist の語（全角）', 'house/h.md', `${FM('sendable_to: [anthropic, google-stitch]\n', 'house', 'fx-h3')}## Notes for ＦＸＣＵＳＴＯＭＥＲ\n- Do: x\n`, 8, '_denylist'],
  // CR M5: house の industry:<key> の業種が無い
  ['house の industry:<key> が無い業種', 'house/h.md', `${FM('sendable_to: [anthropic, google-stitch]\n', 'house', 'fx-h4')}## A\n<!-- key: industry:fx-nowhere -->\n- Do: x\n`, 9, 'industry の資料にありません'],
  // CR M4: sendable_to は house だけ（選ぶ側は見ないので、house 以外に書いても効かない値を許さない）
  ['house 以外の sendable_to', 'bad.md', `${FM('sendable_to: [anthropic]\n')}## A\n- Do: x\n`, 6, 'sendable_to は house だけ'],
];

for (const [name, rel, body, line, why] of BROKEN) {
  test(`T-K-2: ${name} → exit 1・行番号つき`, () => {
    const dir = tmp();
    try {
      cpSync(VALID, dir, { recursive: true });
      mkdirSync(join(dir, 'house'), { recursive: true });
      writeFileSync(join(dir, rel), body);
      const out = join(dir, 'out.ts');
      const r = runGen(['--dir', dir, '--out', out]);
      assert.equal(r.status, 1, r.stdout + r.stderr);
      const lines = r.stderr.split(/\r?\n/).filter((l) => l.startsWith(`${rel}:`));
      assert.ok(lines.some((l) => l.startsWith(`${rel}:${line}: `) && l.includes(why)), `期待 ${rel}:${line} ${why}\n${r.stderr}`);
      // 拒否したら生成物を書かない（黙って捨てない）
      assert.throws(() => readFileSync(out));
      // 理由の文に denylist の語そのものを出さない
      assert.doesNotMatch(r.stderr, /fxcustomer/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('T-K-2: house があるのに _denylist.txt が無い → exit 1（CR M3。house が無ければ要らない）', () => {
  const dir = tmp();
  try {
    cpSync(VALID, dir, { recursive: true });
    rmSync(join(dir, '_denylist.txt'));
    const out = join(dir, 'out.ts');
    const r = runGen(['--dir', dir, '--out', out]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /^house\/house\.md:1: .*_denylist\.txt/m);
    assert.throws(() => readFileSync(out));
    rmSync(join(dir, 'house'), { recursive: true, force: true });
    const r2 = runGen(['--dir', dir, '--out', out]);
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('T-K-2: key の注釈（見出しの直後）の < > は拒否しない／本文の電話番号でない数字（8/16/24・40-48px・1.333・4.5:1）は通す', () => {
  const r = gen.parseKnowledgeFile(`${FM()}## A\n<!-- key: a -->\n- Do: 8/16/24/32/48, hero 40-48px, ratio 1.333, contrast 4.5:1, 2-4 reasons, 3-5 steps.\n`, 'ok.md');
  assert.deepEqual(r.errors, []);
  assert.equal(r.file.sections[0].key, 'a');
});

// ---------- T-K-3 読まないもの・house の追加 ----------
test('T-K-3: README.md・_draft-x.md・status: draft は読まない／house/ にファイルを足すと生成物に入る（コード変更なし）', () => {
  const ids = fixtureFiles().map((f) => f.id);
  assert.ok(!ids.includes('fx-underscore') && !ids.includes('fx-drafty'), ids.join(','));
  const dir = tmp();
  try {
    cpSync(VALID, dir, { recursive: true });
    writeFileSync(join(dir, 'house', 'extra.md'), `${FM('sendable_to: [anthropic, google-stitch]\n', 'house', 'fx-house-extra')}## Extra\n- Do: added by our designer.\n`);
    const out = join(dir, 'out.ts');
    assert.equal(runGen(['--dir', dir, '--out', out]).status, 0);
    const files = gen.collectKnowledge({ dir }).files;
    assert.ok(files.some((f) => f.id === 'fx-house-extra'));
    assert.match(readFileSync(out, 'utf8'), /fx-house-extra/);
    const sel = selectDesignKnowledge(brief(), 'natural', files);
    assert.ok(sel.text.includes('[fx-house-extra#extra] Extra'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- T-K-4 knowledge:check ----------
test('T-K-4: knowledge:check は今の docs/design/knowledge/ と生成物の一致で 0／test-functions.mjs の検査は古い生成物で止まる', async () => {
  const r = runGen(['--check']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  await checkDesignKnowledge();
  const dir = tmp();
  try {
    const stale = join(dir, 'stale.ts');
    writeFileSync(stale, '// old\n');
    assert.equal(runGen(['--check', '--out', stale]).status, 1);
    await assert.rejects(() => checkDesignKnowledge({ out: stale }), /古い/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // test:functions の main がビルドの前にこの検査を呼ぶ
  const src = readFileSync(join(root, 'scripts', 'test-functions.mjs'), 'utf8').replace(/\r\n/g, '\n'); // core.autocrlf=true の checkout でも同じ
  assert.ok(src.indexOf('await checkDesignKnowledge()') > 0 && src.indexOf('await checkDesignKnowledge()') < src.indexOf('buildFunctions();\n  const cli'));
});

test('生成器の persona の key は PRESENT_PERSONAS と同じ', () => {
  assert.deepEqual([...gen.PERSONA_KEYS].sort(), [...PRESENT_PERSONAS].sort());
});

// ---------- T-K-5 detectIndustries ----------
test('T-K-5: 保育の求人の brief → recruiting-page と recruiting-childcare（v0.2.0 の実物）', () => {
  const b = brief({ impressions: ['あたたかい'], audience: '保育士を目指す学生', goal: '求人への応募を増やす', summary: '保育園の採用ページ', sections: ['募集要項'] });
  assert.deepEqual([...detectIndustries(b)].sort(), ['recruiting-childcare', 'recruiting-page']);
});

test('T-K-5: 語なし → []／3 業種当たり → 上位 2・同点は key の辞書順／Latin は大文字小文字を無視', () => {
  const files = fixtureFiles();
  assert.deepEqual(detectIndustries(brief({ summary: '特に業種の語はない' }), files), []);
  assert.deepEqual(detectIndustries(brief(), files), []);
  // childcare 2 語・recruit 1 語・cafe 1 語 → childcare、同点 1 は辞書順で fx-cafe
  const b = brief({ summary: '保育と幼稚園', goal: '採用', mustKeep: ['カフェ'] });
  assert.deepEqual(detectIndustries(b, files), ['fx-childcare', 'fx-cafe']);
  assert.deepEqual(detectIndustries(brief({ sections: ['saas の紹介'] }), files), ['fx-cafe']);
  // outline の本文など brief の他の項目は見ない
  assert.deepEqual(detectIndustries({ ...brief(), outline: '保育 採用 カフェ' }, files), []);
});

// ---------- T-K-6 selectDesignKnowledge ----------
test('T-K-6: house が先頭 → industry → role 3 節 → persona 1 節 → general・[id#key] の見出し・同じ入力で同じ hash', () => {
  const files = fixtureFiles();
  const b = brief({ summary: 'カフェの採用' });
  const s = selectDesignKnowledge(b, 'storybook', files);
  const heads = s.text.split('\n').filter((l) => l.startsWith('['));
  assert.deepEqual(heads, [
    '[fx-house#house-rule] House rule',
    '[fx-house#industry:fx-cafe] House cafe',
    '[fx-industry#fx-cafe] Cafe',
    '[fx-industry#fx-recruit] Recruiting',
    '[fx-role#resemble] Variant 1 - resemble',
    '[fx-role#middle] Variant 2 - middle',
    '[fx-role#bold] Variant 3 - bold',
    '[fx-persona#storybook] Storybook',
    '[fx-general#fx-hierarchy] Hierarchy',
    '[fx-general#spacing-and-grid] Spacing and grid',
  ]);
  assert.deepEqual(s.industries, ['fx-cafe', 'fx-recruit']);
  assert.deepEqual(s.ids, ['fx-house@0.1.0', 'fx-industry@0.1.0', 'fx-role@0.1.0', 'fx-persona@0.1.0', 'fx-general@1.2.3']);
  assert.equal(s.droppedSections, 0);
  assert.match(s.hash, /^kp-[0-9a-f]{12}$/);
  assert.deepEqual(selectDesignKnowledge(b, 'storybook', files), s, '決定的');
  assert.notEqual(selectDesignKnowledge(b, 'luxe', files).hash, s.hash);
  // 業種が当たらなければ house の業種の節も industry の節も入らない
  const none = selectDesignKnowledge(brief(), 'natural', files);
  assert.ok(!none.text.includes('fx-cafe') && !none.text.includes('[fx-industry#'));
  assert.deepEqual(none.industries, []);
});

test('T-K-6: 予算を超えたら priority の低い節から節ごと落とす（同じ priority は後ろから）・合計 ≤ 12,000', () => {
  const sec = (key, n) => ({ key, heading: key, keywords: [], body: 'x'.repeat(n) });
  const files = [
    { id: 'g-low', version: '1.0.0', scope: 'general', priority: 10, sendableTo: [], sections: [sec('a', 3000), sec('b', 3000)] },
    { id: 'g-mid', version: '1.0.0', scope: 'general', priority: 50, sendableTo: [], sections: [sec('c', 3000)] },
    { id: 'roles', version: '1.0.0', scope: 'role', priority: 55, sendableTo: [], sections: [sec('resemble', 1000), sec('middle', 1000), sec('bold', 1000)] },
    { id: 'h', version: '1.0.0', scope: 'house', priority: 80, sendableTo: [], sections: [sec('hh', 3000)] },
  ];
  const s = selectDesignKnowledge(brief(), 'natural', files);
  assert.ok(s.text.length <= BUDGET, String(s.text.length));
  assert.equal(s.droppedSections, 2);
  assert.ok(!s.text.includes('[g-low#'), 'priority 10 の 2 節が落ちる');
  assert.ok(s.text.includes('[g-mid#c]') && s.text.includes('[h#hh]') && s.text.includes('[roles#bold]'));
  assert.ok(!s.ids.includes('g-low@1.0.0'));
  assert.ok(s.text.startsWith('[h#hh]'));
  // 節の途中で切らない
  for (const block of s.text.split('\n\n')) assert.match(block, /^\[[a-z-]+#[a-z-]+\] [a-z-]+\nx+$/);
});

// ---------- T-K-7 v0.2.0 の実物 ----------
test('T-K-7: v0.2.0 の実物で、業種 2 つ・どの persona でも droppedSections 0・text ≤ 12,000', () => {
  const ind = DESIGN_KNOWLEDGE.find((f) => f.scope === 'industry');
  assert.ok(ind && ind.sections.length >= 2);
  let worst = { len: 0 };
  for (const a of ind.sections) {
    for (const b of ind.sections) {
      if (a.key >= b.key) continue;
      for (const p of PRESENT_PERSONAS) {
        const s = selectDesignKnowledge(brief({ summary: `${a.keywords.join(' ')} ${b.keywords.join(' ')}` }), p);
        assert.deepEqual([...s.industries].sort(), [a.key, b.key].sort());
        assert.equal(s.droppedSections, 0, `${a.key}+${b.key}/${p}`);
        assert.ok(s.text.length <= BUDGET, `${a.key}+${b.key}/${p}: ${s.text.length}`);
        if (s.text.length > worst.len) worst = { len: s.text.length, pair: `${a.key}+${b.key}`, p };
      }
    }
  }
  console.log(`[T-K-7] v0.2.0 worst case ${worst.len} chars (${worst.pair} / ${worst.p})`);
  // 実物が全部入る（role 3・persona 1・general すべて）
  const all = selectDesignKnowledge(brief(), 'dynamic');
  for (const f of DESIGN_KNOWLEDGE.filter((x) => x.scope === 'general')) for (const s of f.sections) assert.ok(all.text.includes(`[${f.id}#${s.key}]`));
  assert.equal((all.text.match(/^\[roles#/gm) ?? []).length, 3);
  assert.equal((all.text.match(/^\[personas#/gm) ?? []).length, 1);
  // 送る本文に < > が無い（S5）
  assert.doesNotMatch(all.text, /[<>]/);
});
