// 2026-12-15 ライブ提案 ④「なぜこのデザインにしたか」: brief の rationales（BRF-001@1.3.0・BRF-NEW-001@1.2.0）。
// Schema・ルール層（崩れていても brief は落とさない）・check/art/Stitch へは送らない・max_tokens と最悪値・mock
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const claude = req(join(libDir, 'present/claude.js'));
const prompts = req(join(libDir, 'present/prompts.js'));
const mock = req(join(libDir, 'present/mock.js'));
const { claudeWorstJpy } = req(join(libDir, 'present/cost.js'));
const { validateBrief, BRIEF_SCHEMA, PRESENT_CLAUDE_CONFIG, PRESENT_BRIEF_MAX_TOKENS, PRESENT_RATIONALE_MAX_CHARS, createClaudeAdapter } = claude;
const { BRIEF_SYSTEM, BRIEF_SYSTEM_NEW, briefForPrompt, briefForArt, buildStitchPrompt, PRESENT_PROMPT_VERSIONS } = prompts;

const GOOD = {
  summary: '予約を増やす', goal: '予約', audience: '近所の人', mustKeep: ['営業時間'], impressions: ['上品'],
  colorPolicy: 'keep', brandColor: null, imagery: 'minimal', density: 'rich', device: 'pc',
  sections: ['ヒーロー', '商品', 'アクセス'], directions: ['a', 'b', 'c'],
};
const WHY = ['藍色と生成りを基調にした配色で、老舗の信頼感を伝えます', '写真を大きく使い、店の雰囲気を伝える構成です', '明るい色と大きな見出しで親しみを大胆に'];
const ANSWERS = {};

test('版: BRF-001@1.4.0・BRF-NEW-001@1.3.0。STC・ART・CHK は変えない', () => {
  assert.equal(PRESENT_PROMPT_VERSIONS.brief, 'PRM-PRES-BRF-001@1.4.0');
  assert.equal(PRESENT_PROMPT_VERSIONS.briefNew, 'PRM-PRES-BRF-NEW-001@1.3.0');
  assert.equal(PRESENT_PROMPT_VERSIONS.stitch, 'PRM-PRES-STC-001@1.8.0');
  assert.equal(PRESENT_PROMPT_VERSIONS.art, 'PRM-PRES-ART-001@1.3.0');
  assert.equal(PRESENT_PROMPT_VERSIONS.check, 'PRM-PRES-CHK-001@1.0.0');
});

test('Schema と system: rationales は必須の文字列の配列。system（リニューアル・新設）に「なぜこのデザインにしたか」の行', () => {
  assert.ok(BRIEF_SCHEMA.required.includes('rationales'));
  assert.deepEqual(BRIEF_SCHEMA.properties.rationales, { type: 'array', items: { type: 'string' } });
  for (const sys of [BRIEF_SYSTEM, BRIEF_SYSTEM_NEW]) {
    const l = sys.split('\n').find((x) => x.startsWith('- rationales:'));
    assert.ok(l, 'rationales の行');
    assert.ok(l.includes('なぜこのデザインにしたか') && l.includes('ちょうど 3 件') && l.includes('200〜280 字'));
    assert.ok(l.includes('<client_request>'), '自由設計を理由に結び付ける');
    assert.ok(l.includes('入力に無い事実'), '捏造しない');
  }
});

test('ルール層: 3 件そろえば付ける（≤320 字に切る）。無い・件数違い・形違いは brief を落とさず付けない', () => {
  const b = validateBrief({ ...GOOD, rationales: WHY }, ANSWERS);
  assert.deepEqual(b.rationales, WHY);
  assert.equal(PRESENT_RATIONALE_MAX_CHARS, 320);
  const long = validateBrief({ ...GOOD, rationales: ['あ'.repeat(300), 'b', 'c'] }, ANSWERS);
  assert.ok(long.rationales[0].length <= 320);
  const without = validateBrief(GOOD, ANSWERS);
  assert.ok(without, 'rationales の無い出力も受け付ける');
  assert.equal('rationales' in without, false, 'キーを付けない（Firestore に undefined を書かない）');
  for (const bad of [['a', 'b'], ['a', '', 'c'], 'abc', [1, 2, 3], null]) {
    const r = validateBrief({ ...GOOD, rationales: bad }, ANSWERS);
    assert.ok(r, `brief は落とさない: ${JSON.stringify(bad)}`);
    assert.equal('rationales' in r, false);
  }
  assert.equal(validateBrief({ ...GOOD, rationales: WHY, extra: 1 }, ANSWERS), null, '知らないキーは今までどおり拒否');
});

test('CR m3: 4 件以上（空が混じる）は付けない（案と理由がずれない）', () => {
  const r = validateBrief({ ...GOOD, rationales: ['', ...WHY] }, ANSWERS);
  assert.ok(r, 'brief は落とさない');
  assert.equal(r.rationales, undefined, '件数が 3 でなければ付けない');
});

test('check・art・Stitch へは rationales を送らない（文は rationales の有無で 1 バイトも変わらない）', () => {
  const a = validateBrief(GOOD, ANSWERS);
  const b = validateBrief({ ...GOOD, rationales: WHY }, ANSWERS);
  assert.equal(briefForPrompt(b), briefForPrompt(a));
  assert.equal(briefForArt(b), briefForArt(a));
  assert.ok(!briefForPrompt(b).includes('rationales'));
  for (const index of [0, 1, 2]) {
    assert.equal(buildStitchPrompt({ index, brief: b, outlineText: '紹介文', siteStyle: null }), buildStitchPrompt({ index, brief: a, outlineText: '紹介文', siteStyle: null }));
  }
});

test('max_tokens 4,000 → 5,500（12-16: 4,500 → 5,500）・system +200 トークン。予約の最悪値の差は +2〜3 円（Sonnet・160 円/$）', () => {
  assert.equal(PRESENT_BRIEF_MAX_TOKENS, 5_500);
  assert.equal(PRESENT_CLAUDE_CONFIG.maxTokens.brief, 5_500);
  const w = createClaudeAdapter({ client: { create() { throw new Error('no'); } } }).worstCase('brief');
  assert.equal(w.outputTokens, 5_500);
  // system が rationales の行の分だけ長くなり、systemTokensOf の下限 2,000 を超える（リニューアル・新設の大きい方）
  const sys = Math.max(prompts.systemTokensOf(BRIEF_SYSTEM), prompts.systemTokensOf(BRIEF_SYSTEM_NEW));
  assert.equal(sys, BRIEF_SYSTEM_NEW.length + 500);
  assert.equal(w.inputTokens, 15_000 + sys + prompts.CLIENT_REQUEST_PROMPT_CHARS);
  const P = { jpyPerUsd: 160, stitchJpyPerScreen: 50 };
  const now = claudeWorstJpy(w, P);
  const before = claudeWorstJpy({ ...w, inputTokens: 15_000 + 2_000 + prompts.CLIENT_REQUEST_PROMPT_CHARS, outputTokens: 4_000 }, P);
  assert.equal(now - before, 2, `最悪値 ${before} → ${now} 円`);
});

test('adapter: Schema の rationales を受け取り、brief に入れて返す', async () => {
  const calls = [];
  const client = { async create(params) { calls.push(params); return { message: { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ...GOOD, rationales: WHY }) }], usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }; } };
  const r = await createClaudeAdapter({ client }).brief({ outline: null, answers: ANSWERS });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.rationales, WHY);
  assert.equal(calls[0].max_tokens, 5_500);
});

test('mock: 見本の brief に 3 案の理由（各 ≤320 字）', async () => {
  const b = mock.mockBrief({});
  assert.equal(b.rationales.length, 3);
  for (const t of b.rationales) assert.ok(t.length > 0 && t.length <= 320, t);
});

test('0.68.1: over-long rationale is cut back to the last 。 (never mid-sentence); short or no-。 text unchanged', () => {
  const { cutAtSentence } = req(join(libDir, 'present/claude.js'));
  const max = 320;
  const long = ('配色は落ち着いた青です。'.repeat(40)).slice(0, max);
  const cut = cutAtSentence(long);
  assert.ok(cut.endsWith('。') && cut.length <= max && cut.length > max - 15);
  assert.equal(cutAtSentence('短い文です。途中'), '短い文です。途中');
  const noStop = 'あ'.repeat(max);
  assert.equal(cutAtSentence(noStop), noStop);
});
