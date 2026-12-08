// 0.63.0 ライブ提案の新設サイト（docs/design/PLAN_0.63.0_NEW_SITE.md §4.2・§7）。エミュレータを使わない部分（プロンプト・検査・site.ts の images）。
// 通信は全部 Stub。本物の Claude / Stitch・キーは使わない。PRESENT_TEST_LIB_DIR があればそこから読む（既定は functions/lib）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const prompts = req(join(libDir, 'present/prompts.js'));
const { createClaudeAdapter, validateBrief } = req(join(libDir, 'present/claude.js'));
const { ANALYZE_SYSTEM, BRIEF_SYSTEM, CHECK_SYSTEM, ART_SYSTEM, buildStitchPrompt, buildArtMessage, briefForArt, siteSummaryForArt } = prompts;

const sha = (s) => createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------------------
// リニューアルの出力は 1 バイトも変えない（AC1・§4.2。値は 0.63.0 の変更の前の functions/lib で計算した）
// ---------------------------------------------------------------------------

const OUTLINE = { title: '架空のパン屋', headings: ['焼きたて', 'アクセス'], nav: ['トップ'], body: '毎朝 7 時に開店します。' };
const ANSWERS = {
  'r1-action': { choices: ['reserve'] },
  'r2-pain': { choices: ['dated', 'mobile'], text: '古い' },
  'r3-audience': { choices: ['local'] },
  'r4-keep': { choices: [], text: '営業時間とアクセス' },
  'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['warm', 'bright'] },
  'd2-color': { choices: ['change'], text: '#1e88e5 がいい' },
  'd3-imagery': { choices: ['photo'] },
  'd4-density': { choices: ['glance'] },
  'd5-device': { choices: ['mobile'] },
};
const GOOD_BRIEF = {
  summary: '予約を増やす', goal: '予約', audience: '近所の人', mustKeep: ['営業時間'], impressions: ['上品'],
  colorPolicy: 'keep', brandColor: null, imagery: 'minimal', density: 'rich', device: 'pc',
  sections: ['ヒーロー', '商品', 'アクセス'], directions: ['a', 'b', 'c'],
};
const BRIEF = validateBrief(GOOD_BRIEF, ANSWERS);
const SS = { bg: '#FAFAF7', text: '#222222', primary: '#2A7F62', accent: '#D9822B', fontKind: 'serif' };

function message(obj) {
  return { message: { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }], usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } };
}
function stubClient(respond) {
  const calls = [];
  return { calls, client: { async create(params) { calls.push(params); return respond(params); } } };
}

/** 送った要求（system と user メッセージ）を 1 本の文字列に */
const sent = (params) => JSON.stringify({ system: params.system, messages: params.messages });

/** リニューアルの要求・指示文の指紋（同じ入力の組み合わせ） */
async function renewalDigests() {
  const b = stubClient(() => message(GOOD_BRIEF));
  await createClaudeAdapter({ client: b.client }).brief({ outline: OUTLINE, answers: ANSWERS });
  await createClaudeAdapter({ client: b.client }).brief({ outline: null, answers: ANSWERS });
  const c = stubClient(() => message({ reflects: 'ok', concerns: [], unknownFacts: [] }));
  await createClaudeAdapter({ client: c.client }).check({ brief: BRIEF, visibleText: '見える文字 7 時', knownText: '毎朝 7 時' });
  const stitch = [];
  for (const index of [0, 1, 2]) for (const siteStyle of [SS, null]) stitch.push(buildStitchPrompt({ index, brief: BRIEF, outlineText: '紹介文', siteStyle, currentSections: OUTLINE.headings }));
  const art = buildArtMessage(briefForArt(BRIEF), siteSummaryForArt({ fontKind: 'serif', hasSiteColors: true, headings: OUTLINE.headings, images: null }), 'natural');
  return {
    systems: sha([ANALYZE_SYSTEM, BRIEF_SYSTEM, CHECK_SYSTEM, ART_SYSTEM].join('\u0000')),
    brief: sha(b.calls.map(sent).join('\u0000')),
    check: sha(c.calls.map(sent).join('\u0000')),
    stitch: sha(stitch.join('\u0000')),
    art: sha(art),
  };
}

test('0.63.0 AC1: リニューアルの system・brief / check の要求・Stitch の指示文・ART のメッセージは 0.63.0 の前と 1 バイトも同じ', async () => {
  const d = await renewalDigests();
  assert.deepEqual(d, {
    systems: '48e05558fae6c10b1ebb49d801ed4c7067971b6f65acf241f65dc47d95ea423b',
    brief: '6deb60731c06c289d09e8443e980b480beb570119f72d3bb763970b3aef6ad61',
    check: 'd8d66b18440f45b660891862ec7c683408f8e8d0c2b9f84be7b60e87d5b8d253',
    stitch: '11b3372a4807b3067fb47e47b61e02951da5063de0993ddde1c0c84ab84712f3',
    art: 'f8934d7e27b777dd11dca1cf049be019d2b77c9156de3f371c0eae777e649921',
  });
});
