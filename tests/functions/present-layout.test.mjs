// 1210 案ごとの段組み（STC-001@1.8.0。本番の確認 12-10: aigran-recruit.net の 3 案が配色以外同じ）。エミュレータ不要（functions/lib の純関数だけ）
// - 案1 の文はフラグの有無で 1 バイトも同じ（1.7.0 のまま）
// - 案2・案3: 段組みの型の行・構成の行・d5=pc の行が役割どおり（表で縛る）。Art direction の節があれば型の行は出さない
// - フラグ off（variantLayouts:false）は 1.7.0 の文（present-answers.test.mjs の 1.7.0 の sha256 も off で縛る）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const P = req(join(libDir, 'present/prompts.js'));
const { MOCK_ART_VARIANTS } = req(join(libDir, 'present/fixtures/mockData.js'));
const {
  buildStitchPrompt, PRESENT_PROMPT_VERSIONS, PRESENT_PROMPT_CAPS, STC_VARIANT_LAYOUTS, STC_VARIANT_LAYOUT_EN, STC_ANSWER_DEVICE_EN, STC_ANSWER_DEVICE_PRIORITY_EN,
  stitchVariantLayoutLine, stitchSectionsLine,
} = P;

const SS = { bg: '#FFFFFF', text: '#333333', primary: '#3AA6DD', accent: '#F5A623', fontKind: 'sans' };
/** aigran に似た brief（求人サイトのリニューアル・PC 重視。架空の値） */
const BRIEF = {
  summary: '保育士の求人サイトのリニューアル', goal: '応募を増やす', audience: '保育士を目指す人', mustKeep: ['求人検索', '職場の雰囲気'], impressions: ['明るい', '安心'],
  colorPolicy: 'keep', brandColor: null, imagery: 'photo', density: 'glance', device: 'pc',
  sections: ['求人を探す', '求人一覧', '職場紹介', '先輩の声', '応募の流れ'], directions: ['今の雰囲気で', '整理して', '大胆に'],
};
const ANS = {
  'r1-action': { choices: ['apply'] }, 'r2-pain': { choices: ['dated'] }, 'r3-audience': { choices: ['job-seeker'] }, 'r4-keep': { text: '求人検索' }, 'r5-timing': { choices: ['undecided'] },
  'd1-impression': { choices: ['bright'] }, 'd2-color': { choices: ['keep'] }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['pc'] },
};
const HEADS = ['求人を探す', '新着求人', '職場紹介', 'よくある質問'];
const KINDS = [{ kind: 'renewal', extra: {} }, { kind: 'new', extra: { newSite: { siteType: 'recruit' } } }];
const sp = (index, extra = {}, opts = {}, answers = ANS) =>
  buildStitchPrompt({ index, brief: BRIEF, outlineText: '求人サイトの本文', siteStyle: SS, currentSections: HEADS, design: { primaryColor: '#3AA6DD', styleNote: '青空' }, ...(answers ? { answers } : {}), ...extra }, opts);
const lines = (p) => p.split('\n');
const has = (p, l) => lines(p).includes(l);
const startsCount = (p, pre) => lines(p).filter((l) => l.startsWith(pre)).length;

test('1210: フラグは既定 true・版は 1.8.0・BRF/ART/CHK は変えない', () => {
  assert.equal(STC_VARIANT_LAYOUTS, true);
  assert.equal(PRESENT_PROMPT_VERSIONS.stitch, 'PRM-PRES-STC-001@1.8.0');
  assert.equal(PRESENT_PROMPT_VERSIONS.brief, 'PRM-PRES-BRF-001@1.1.0');
  assert.equal(PRESENT_PROMPT_VERSIONS.art, 'PRM-PRES-ART-001@1.2.0');
  assert.equal(PRESENT_PROMPT_VERSIONS.check, 'PRM-PRES-CHK-001@1.0.0');
});

test('1210: 足した文は固定の英文だけ（ASCII・利用者の文字を含まない）', () => {
  for (const s of [...Object.values(STC_VARIANT_LAYOUT_EN), ...Object.values(STC_ANSWER_DEVICE_PRIORITY_EN)]) assert.match(s, /^[\x20-\x7E]+$/);
  for (const k of ['renewal', 'new']) for (const r of ['middle', 'bold']) assert.match(stitchSectionsLine(r, k, [], true), /^[\x20-\x7E]+$/);
  // 2 つの型は互いに違い、どちらも案1 の型（左右に分けた 1 画面目）を禁じる
  assert.notEqual(STC_VARIANT_LAYOUT_EN.middle, STC_VARIANT_LAYOUT_EN.bold);
  for (const s of Object.values(STC_VARIANT_LAYOUT_EN)) assert.ok(s.includes('Do not use a split first view'));
  // mobile・both は形を決めないので 1.7.0 と同じ文。pc だけ「優先する画面」の文
  assert.equal(STC_ANSWER_DEVICE_PRIORITY_EN.mobile, STC_ANSWER_DEVICE_EN.mobile);
  assert.equal(STC_ANSWER_DEVICE_PRIORITY_EN.both, STC_ANSWER_DEVICE_EN.both);
  assert.ok(!/two or three columns|horizontal global navigation|wide first view/.test(STC_ANSWER_DEVICE_PRIORITY_EN.pc));
});

test('1210: 案1 の文はフラグの有無で 1 バイトも同じ（リニューアル・新設 × 回答あり/なし × art あり/なし）', () => {
  for (const { extra } of KINDS) for (const answers of [ANS, null]) for (const art of [undefined, MOCK_ART_VARIANTS[0]]) {
    const e = { ...extra, ...(art ? { art } : {}) };
    assert.equal(sp(0, e, {}, answers), sp(0, e, { variantLayouts: false }, answers));
  }
});

test('1210: 役割ごとの行（表）: 型の行・構成の行・d5=pc の行', () => {
  const sectionsList = BRIEF.sections.join(' / ');
  const table = [
    // [index, 型の行, 構成の行の頭, 一覧を送るか, d5 の行]
    [1, STC_VARIANT_LAYOUT_EN.middle, 'Sections to include (arrange them in the order that best serves the goal', true, STC_ANSWER_DEVICE_PRIORITY_EN.pc],
    [2, STC_VARIANT_LAYOUT_EN.bold, 'Sections: choose your own sections and their order to serve the goal', false, STC_ANSWER_DEVICE_PRIORITY_EN.pc],
  ];
  for (const { kind, extra } of KINDS) for (const [i, layout, secHead, withList, device] of table) {
    const p = sp(i, extra);
    const label = `${kind} 案${i + 1}`;
    assert.equal(startsCount(p, 'Layout of this variant:'), 1, label);
    assert.ok(has(p, layout), label);
    // 型の行は役割の行（と Mood/Tone の行）の直後
    const ls = lines(p);
    const ri = ls.findIndex((l) => l.startsWith('Role for this variant'));
    const li = ls.indexOf(layout);
    assert.ok(li === ri + 2 && /^(Mood|Tone of this variant):/.test(ls[ri + 1]), `${label} ${ri} ${li}`);
    assert.equal(startsCount(p, 'Sections in order:'), 0, label);
    const sec = ls.find((l) => l.startsWith(secHead));
    assert.ok(sec, label);
    assert.equal(sec.includes(sectionsList), withList, label);
    assert.equal(sec.includes('do not follow the section order of the current page'), kind === 'renewal', label);
    assert.ok(has(p, `- ${device}`), label);
    assert.ok(!has(p, `- ${STC_ANSWER_DEVICE_EN.pc}`), label);
    assert.ok(p.length <= PRESENT_PROMPT_CAPS.stitchPromptChars && p.endsWith('</content>'), label);
  }
  // 案1: 型の行なし・今の見出しの順（リニューアル）／Sections in order（新設）・d5=pc は 1.7.0 の文
  const r0 = sp(0);
  assert.equal(startsCount(r0, 'Layout of this variant:'), 0);
  assert.ok(has(r0, 'Keep the current section order exactly as listed in <current_sections>.'));
  assert.ok(has(r0, `- ${STC_ANSWER_DEVICE_EN.pc}`));
  const n0 = sp(0, { newSite: { siteType: 'recruit' } });
  assert.equal(startsCount(n0, 'Layout of this variant:'), 0);
  assert.ok(has(n0, `Sections in order: ${sectionsList}`));
  assert.ok(has(n0, `- ${STC_ANSWER_DEVICE_EN.pc}`));
});

test('1210: 3 案の 1 画面目の型と構成の行が互いに違う（aigran に似た brief）', () => {
  for (const { kind, extra } of KINDS) {
    const ps = [0, 1, 2].map((i) => sp(i, extra));
    const layoutOf = (p) => lines(p).find((l) => l.startsWith('Layout of this variant:')) ?? 'none';
    const sectionOf = (p) => lines(p).find((l) => /^(Sections|Keep the current section order)/.test(l));
    assert.equal(new Set(ps.map(layoutOf)).size, 3, kind);
    assert.equal(new Set(ps.map(sectionOf)).size, 3, kind);
  }
});

test('1210: フラグ off と比べて変わるのは型の行（足す）・構成の行・d5=pc の行だけ', () => {
  for (const { kind, extra } of KINDS) for (const i of [1, 2]) {
    const on = lines(sp(i, extra));
    const off = lines(sp(i, extra, { variantLayouts: false }));
    const removed = off.filter((l) => !on.includes(l));
    const added = on.filter((l) => !off.includes(l));
    assert.deepEqual(removed.sort(), [`- ${STC_ANSWER_DEVICE_EN.pc}`, `Sections in order: ${BRIEF.sections.join(' / ')}`].sort(), `${kind} ${i}`);
    assert.equal(added.length, 3, `${kind} ${i}`);
    assert.equal(on.length, off.length + 1, `${kind} ${i}`);
  }
});

test('1210: フラグ off は 1.7.0 の行（Sections in order・d5=pc の 2〜3 列の文・型の行なし）', () => {
  for (const { extra } of KINDS) for (const i of [0, 1, 2]) {
    const p = sp(i, extra, { variantLayouts: false });
    assert.equal(startsCount(p, 'Layout of this variant:'), 0);
    assert.ok(has(p, `- ${STC_ANSWER_DEVICE_EN.pc}`));
    if (i > 0 || extra.newSite) assert.ok(has(p, `Sections in order: ${BRIEF.sections.join(' / ')}`));
  }
});

test('1210: 回答なし（1.6.0 の経路）でも案2・案3 の型と構成の行は付く・d5 の行は無いので Layout: desktop-first のまま', () => {
  for (const { extra } of KINDS) for (const i of [1, 2]) {
    const p = sp(i, extra, {}, null);
    assert.equal(startsCount(p, 'Layout of this variant:'), 1);
    assert.equal(startsCount(p, 'Sections in order:'), 0);
    assert.ok(p.includes('Layout: desktop-first.'));
  }
});

test('1210: Art direction の節があるときは型の行を出さない（first view は art が決める）・構成の行は替える', () => {
  for (const { extra } of KINDS) for (const i of [1, 2]) {
    const p = sp(i, { ...extra, art: MOCK_ART_VARIANTS[i] });
    assert.ok(p.includes('- First view: '), 'art の節がある前提');
    assert.equal(startsCount(p, 'Layout of this variant:'), 0);
    assert.equal(startsCount(p, 'Sections in order:'), 0);
  }
  assert.equal(stitchVariantLayoutLine('middle', true, true), null);
  assert.equal(stitchVariantLayoutLine('resemble', true, false), null);
  assert.equal(stitchVariantLayoutLine('bold', false, false), null);
  assert.equal(stitchVariantLayoutLine('bold', true, false), STC_VARIANT_LAYOUT_EN.bold);
});

test('1210: 最大の入力でも上限内・末尾は </content>', () => {
  const long = 'あ'.repeat(200);
  const brief = { ...BRIEF, sections: Array(10).fill(long), mustKeep: Array(12).fill(long), summary: long, goal: long, audience: long };
  for (const { extra } of KINDS) for (const i of [0, 1, 2]) {
    const p = buildStitchPrompt({ index: i, brief, outlineText: 'い'.repeat(50_000), siteStyle: SS, currentSections: Array(40).fill(long), design: { primaryColor: '#3AA6DD', styleNote: 'あ'.repeat(80) }, answers: ANS, ...extra });
    assert.ok(p.length <= PRESENT_PROMPT_CAPS.stitchPromptChars, `${p.length}`);
    assert.ok(p.endsWith('</content>'));
  }
});
