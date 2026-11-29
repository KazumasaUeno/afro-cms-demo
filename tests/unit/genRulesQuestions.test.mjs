// scripts/gen-rules-questions.mjs の複数区間（LIVE_DESIGN_IMPL_PLAN Q-8・§4 U1-1・code m-2）。
// requirements の区間は design を足す前と 1 バイトも変えない（sha256 を定数で固定）。design の区間は DESIGN_QUESTIONS から作る。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const gen = await import(pathToFileURL(join(root, 'scripts/gen-rules-questions.mjs')).href);
const imp = (p) => import(pathToFileURL(join(root, p)).href);
const sources = {
  validation: await imp('src/features/requirements/validation.ts'),
  reqData: await imp('src/data/requirements.ts'),
  projectForm: await imp('src/features/projects/projectForm.ts'),
  taskLimits: await imp('src/data/devTaskLimits.ts'),
  chatLimits: await imp('src/data/chatLimits.ts'),
  designData: await imp('src/data/designRequirements.ts'),
};
const RULES = readFileSync(join(root, 'firestore.rules'), 'utf8');
const sha = (s) => createHash('sha256').update(s).digest('hex');
// 改修前（6247a66。design の区間を足す前）の firestore.rules の <GENERATED:requirements> 区間（LF に揃えた BEGIN〜END）の sha256
const REQUIREMENTS_SHA256 = '7521cfdf4fff5f1b4eac45da7ea8f685b27d15977a4df7009beadf0ebb87b379';

test('requirements section byte-identical (sha256)', () => {
  const region = gen.buildRegion(sources);
  assert.equal(sha(region), REQUIREMENTS_SHA256, '生成した requirements の区間が改修前と違う');
  const { text, b, e } = gen.findRegion(RULES, 'requirements');
  assert.equal(sha(text.slice(b, e)), REQUIREMENTS_SHA256, 'firestore.rules の requirements の区間が改修前と違う');
  assert.equal(gen.buildRegions(sources).requirements, region);
});

test('design section generated from DESIGN_QUESTIONS', () => {
  const { DESIGN_QUESTIONS } = sources.designData;
  const region = gen.buildDesignRegion(sources);
  const { text, b, e } = gen.findRegion(RULES, 'design');
  assert.equal(text.slice(b, e), region, 'firestore.rules の design の区間が生成結果と違う（npm run rules:gen）');
  const ids = DESIGN_QUESTIONS.map((x) => x.id);
  assert.equal(ids.length, 6);
  assert.ok(region.includes(`a.keys().hasOnly([${ids.map((x) => `'${x}'`).join(', ')}])`));
  for (const x of DESIGN_QUESTIONS) {
    const v = `a['${x.id}']`;
    // 文字数は requirements と同じ生成関数（textClause）、制御文字は text＝改行も不可・longtext＝改行だけ可
    const expect = `(!('${x.id}' in a) || (${gen.textClause(x.kind, v)} && !${v}.matches(${x.kind === 'text' ? 'reNoteControl()' : 'reChatControl()'})))`;
    assert.ok(region.includes(expect), `${x.id} の検査式`);
    assert.ok(region.includes(`dsgnMetaOk(d, bm, ch, '${x.id}')`), `${x.id} の answerMeta`);
  }
  // requirements の validAnswers も同じ textClause を使う
  assert.ok(gen.buildRegion(sources).includes(`(!('q-issue' in a) || ${gen.textClause('longtext', "a['q-issue']")})`));
  // text / longtext 以外の質問は生成で止める
  assert.throws(() => gen.buildDesignRegion({ designData: { DESIGN_QUESTIONS: [{ id: 'q-x', kind: 'single', options: ['a'] }] } }), /text \/ longtext/);
  assert.throws(() => gen.buildDesignRegion({ designData: { DESIGN_QUESTIONS: [{ id: 'q-x', kind: 'text' }, { id: 'q-x', kind: 'text' }] } }), /重複/);
});

test('two sections parsed', () => {
  assert.deepEqual(gen.SECTIONS, ['requirements', 'design']);
  // 今の firestore.rules は生成結果と一致（rules:check と同じ判定）。CRLF のままでも同じ
  assert.equal(gen.applyRegions(RULES, gen.buildRegions(sources)), RULES);
  const lf = RULES.replace(/\r\n/g, '\n');
  assert.equal(gen.applyRegions(lf, gen.buildRegions(sources)), lf);
  // 片方の区間が無い・2 つある → throw
  const { text, b, e } = gen.findRegion(RULES, 'design');
  assert.throws(() => gen.applyRegions(text.slice(0, b) + text.slice(e), gen.buildRegions(sources)), /<GENERATED:design> の区間がありません/);
  const dup = text.slice(0, e) + '\n' + text.slice(b, e) + text.slice(e);
  assert.throws(() => gen.applyRegions(dup, gen.buildRegions(sources)), /<GENERATED:design> が 2 つあります/);
  // 区間の生成結果が欠ける → throw
  assert.throws(() => gen.applyRegions(RULES, { requirements: gen.buildRegion(sources) }), /design/);
  // 区間を書き換えると design だけが直る（requirements は不変）
  const broken = text.slice(0, b) + gen.beginOf('design') + '\n' + gen.endOf('design') + text.slice(e);
  const fixed = gen.applyRegions(broken, gen.buildRegions(sources));
  assert.equal(fixed, lf);
});
