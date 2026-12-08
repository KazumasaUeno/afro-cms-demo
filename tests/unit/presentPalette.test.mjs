// 1208 U4: 3 案の配色（presentPalette.ts）と design の検査（presentContract.ts validatePresentDesign）・画面の designForSubmit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENT_PRIMARY_SWATCHES, PRESENT_SITE_COLORS, presentAnswerHex, presentContrast, presentOnColor, presentPalettesFromBase, presentVariantPalettes,
  resolvePresentVariantPalettes,
} from '../../src/shared/ai/presentPalette.ts';
import { isPresentDesignPickDoc, validatePresentDesign } from '../../src/shared/ai/presentContract.ts';
import { DESIGN_PREVIEW_AI_NOTE, customHexOf, designForSubmit, designPreviewOf, emptyDesignPick } from '../../src/features/present/live/presentLiveModel.ts';

const HEX = /^#[0-9A-F]{6}$/;
const BASES = ['#4FB3E8', '#2563EB', '#1E3A8A', '#16A34A', '#F97316', '#EC4899', '#7C3AED', '#92400E', '#000000', '#FFFFFF', '#808080', '#FFFF00', '#2A7F62'];

test('U4 palette: 決定的・3 案が互いに違う・文字と背景 4.5:1 以上・primary/accent は背景に 3:1 以上（担当者の色を除く）', () => {
  for (const base of BASES) {
    const a = presentPalettesFromBase(base);
    assert.deepEqual(presentPalettesFromBase(base), a, `${base} 決定的`);
    const keys = a.map((p) => JSON.stringify(p));
    assert.equal(new Set(keys).size, 3, `${base} 3 案は違う`);
    assert.equal(new Set(a.map((p) => p.background)).size, 3, `${base} 背景は 3 案で違う`);
    a.forEach((p, i) => {
      for (const v of Object.values(p)) assert.match(v, HEX);
      assert.ok(presentContrast(p.text, p.background) >= 4.5, `${base} 案${i + 1} text ${presentContrast(p.text, p.background)}`);
      assert.ok(presentContrast(p.onPrimary, p.primary) >= 4.5, `${base} 案${i + 1} onPrimary`);
    });
    assert.equal(a[0].primary, base, '案1 は P が primary');
    assert.equal(a[2].accent, base, '案3 は P が accent');
    assert.ok(presentContrast(a[1].accent, a[1].background) >= 3, `${base} 案2 accent`);
    assert.ok(presentContrast(a[1].primary, a[1].background) >= 3, `${base} 案2 primary`);
    // 案1 は明るい背景・案2 は暗い背景
    assert.ok(presentContrast(a[0].background, '#000000') > presentContrast(a[1].background, '#000000'));
  }
});

test('U4 palette: 見本 8 色（水色 #4FB3E8 を含む）は primary の上の文字が 4.5:1 以上', () => {
  assert.equal(PRESENT_PRIMARY_SWATCHES.length, 8);
  assert.ok(PRESENT_PRIMARY_SWATCHES.some((s) => s.hex === '#4FB3E8'));
  for (const s of PRESENT_PRIMARY_SWATCHES) {
    assert.match(s.hex, HEX);
    assert.ok(presentContrast(presentOnColor(s.hex), s.hex) >= 4.5, `${s.label} ${s.hex}`);
  }
});

test('U4 palette: P の順（担当者 → siteStyle.primary → 無し）・リニューアルの案1 は今の文字色（4.5:1 以上のときだけ）', () => {
  const ss = { bg: '#FAFAF7', text: '#222222', primary: '#2A7F62', accent: null, fontKind: null };
  assert.equal(presentVariantPalettes('#4FB3E8', ss, 'renewal').source, 'pick');
  assert.equal(presentVariantPalettes(null, ss, 'renewal').base, '#2A7F62');
  assert.equal(presentVariantPalettes(null, ss, 'renewal').source, 'site');
  assert.equal(presentVariantPalettes(null, null, 'renewal'), null);
  assert.equal(presentVariantPalettes('#4fb3e8', null, 'new'), null, '小文字は検査に外れる（呼ぶ側が大文字にする）');
  assert.equal(presentVariantPalettes(null, { ...ss, primary: null }, 'new'), null);
  assert.equal(presentVariantPalettes('#4FB3E8', ss, 'renewal').palettes[0].text, '#222222');
  assert.notEqual(presentVariantPalettes('#4FB3E8', ss, 'new').palettes[0].text, '#222222', '新設は参考サイトの文字色を写さない');
  assert.notEqual(presentVariantPalettes('#4FB3E8', { ...ss, text: '#EEEEEE' }, 'renewal').palettes[0].text, '#EEEEEE', '4.5:1 に届かない今の文字色は使わない');
});

test('U4 validatePresentDesign: 色は大文字にして検査・null 可・補足は trim ≤80・改行と制御文字は拒否・知らないキーは拒否', () => {
  assert.deepEqual(validatePresentDesign({ primaryColor: '#4fb3e8' }), { ok: true, value: { primaryColor: '#4FB3E8' } });
  assert.deepEqual(validatePresentDesign({ primaryColor: null, styleNote: '  背景は青空  ' }), { ok: true, value: { primaryColor: null, styleNote: '背景は青空' } });
  assert.deepEqual(validatePresentDesign({ primaryColor: null, styleNote: '   ' }), { ok: true, value: { primaryColor: null } });
  assert.equal(validatePresentDesign({ primaryColor: '#4FB3E' }).ok, false);
  assert.equal(validatePresentDesign({ primaryColor: '4FB3E8' }).ok, false);
  assert.equal(validatePresentDesign({ primaryColor: 'red' }).ok, false);
  assert.equal(validatePresentDesign({ styleNote: 'x' }).ok, false, 'primaryColor は必須（null 可）');
  assert.equal(validatePresentDesign({ primaryColor: null, extra: 1 }).ok, false);
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: 'a'.repeat(81) }).ok, false);
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: 'a'.repeat(80) }).ok, true);
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: 'a\nb' }).ok, false);
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: 'a\u0007b' }).ok, false);
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: 'a​b' }).ok, false);
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: 3 }).ok, false);
  assert.equal(validatePresentDesign(null).ok, false);
  assert.equal(validatePresentDesign([]).ok, false);
  assert.ok(isPresentDesignPickDoc({ primaryColor: '#4FB3E8', styleNote: null }));
  assert.ok(!isPresentDesignPickDoc({ primaryColor: '#4fb3e8', styleNote: null }));
  assert.ok(!isPresentDesignPickDoc({ primaryColor: null }));
});

test('U4 画面: designForSubmit は色も補足も無ければ undefined（今まで通り）・その他の色が不正なら null（送らない）', () => {
  assert.equal(designForSubmit(emptyDesignPick()), undefined);
  assert.deepEqual(designForSubmit({ primaryColor: '#4FB3E8', customText: '', styleNote: '' }), { primaryColor: '#4FB3E8' });
  assert.deepEqual(designForSubmit({ primaryColor: null, customText: '', styleNote: ' 青空 ' }), { primaryColor: null, styleNote: '青空' });
  assert.equal(designForSubmit({ primaryColor: null, customText: '#12', styleNote: '' }), null);
  assert.equal(designForSubmit({ primaryColor: '#4FB3E8', customText: 'zz', styleNote: '' }), null);
  assert.equal(customHexOf('4fb3e8'), '#4FB3E8');
  assert.equal(customHexOf(' #4FB3E8 '), '#4FB3E8');
  assert.equal(customHexOf('#4FB3E'), null);
});

// ---- review fix（12-08）: 見本とサーバの色を 1 つの関数で決める・見えない文字 ----

const SS2 = { bg: '#FAFAF7', text: '#222222', primary: '#2A7F62', accent: '#D9822B', fontKind: 'serif' };

test('fix#1 resolver: 順番は pick → brandColor → siteStyle.primary（lead 決定 12-08。1.5.0 の優先順）', () => {
  assert.equal(PRESENT_SITE_COLORS, true);
  const all = resolvePresentVariantPalettes({ pick: '#4FB3E8', brandColor: '#EC4899', siteStyle: SS2, kind: 'renewal' });
  assert.equal(all.source, 'pick'); assert.equal(all.base, '#4FB3E8');
  const brand = resolvePresentVariantPalettes({ pick: null, brandColor: '#ec4899', siteStyle: SS2, kind: 'renewal' });
  assert.equal(brand.source, 'brand'); assert.equal(brand.base, '#EC4899', 'brandColor は大文字にして使う');
  const site = resolvePresentVariantPalettes({ pick: null, brandColor: null, siteStyle: SS2, kind: 'renewal' });
  assert.equal(site.source, 'site'); assert.equal(site.base, '#2A7F62');
  assert.equal(resolvePresentVariantPalettes({ pick: null, brandColor: null, siteStyle: null, kind: 'renewal' }), null);
  assert.equal(resolvePresentVariantPalettes({ pick: 'bad', brandColor: 'red', siteStyle: { primary: '#2A7F62' }, kind: 'new' }), null, '形の違う siteStyle は使わない');
  // 低水準の presentVariantPalettes と同じ配色
  assert.deepEqual(brand.palettes, presentVariantPalettes('#EC4899', SS2, 'renewal').palettes);
});

test('fix#2 resolver: siteColors=false（STC_SITE_COLORS）なら siteStyle を P にも案1 の文字色にも使わない', () => {
  assert.equal(resolvePresentVariantPalettes({ pick: null, brandColor: null, siteStyle: SS2, kind: 'renewal', siteColors: false }), null);
  const on = resolvePresentVariantPalettes({ pick: '#2563EB', siteStyle: { ...SS2, text: '#101010' }, kind: 'renewal' });
  const off = resolvePresentVariantPalettes({ pick: '#2563EB', siteStyle: { ...SS2, text: '#101010' }, kind: 'renewal', siteColors: false });
  assert.equal(on.palettes[0].text, '#101010');
  assert.notEqual(off.palettes[0].text, '#101010');
});

test('fix#1 presentAnswerHex: d2 の自由記述の最初の #RRGGBB（大文字）', () => {
  assert.equal(presentAnswerHex('メインは #1e88e5 で'), '#1E88E5');
  assert.equal(presentAnswerHex('明るい緑'), null);
  assert.equal(presentAnswerHex('#1E88E5FF'), null, '8 桁は色にしない（\\b）');
  assert.equal(presentAnswerHex(undefined), null);
});

test('fix#1 designPreviewOf: 見本はサーバと同じ色・AI が選ぶかもしれないときは正直に一言', () => {
  const run = { siteStyle: SS2 };
  // 担当者の色 → 一言なし
  const a = designPreviewOf({ primaryColor: '#4FB3E8' }, { 'd2-color': { choices: ['change'], text: '#EC4899' } }, run);
  assert.equal(a.set.base, '#4FB3E8'); assert.equal(a.note, null);
  // 指定なし・回答の色 → 回答の色（サーバの brief.brandColor の第一候補）
  const b = designPreviewOf({ primaryColor: null }, { 'd2-color': { choices: ['change'], text: '#ec4899 にしたい' } }, run);
  assert.equal(b.set.base, '#EC4899'); assert.match(b.note, /#EC4899/);
  // 指定なし・回答の色なし・keep → AI の色は使われない（claude.ts）→ 今のサイトの色（断定してよい）
  const c = designPreviewOf({ primaryColor: null }, { 'd2-color': { choices: ['keep'] } }, run);
  assert.equal(c.set.base, '#2A7F62'); assert.ok(!c.note.includes('AI'));
  // 指定なし・回答の色なし・change → AI が選ぶかもしれない
  const d = designPreviewOf({ primaryColor: null }, { 'd2-color': { choices: ['change'] } }, run);
  assert.equal(d.set.base, '#2A7F62'); assert.ok(d.note.startsWith(DESIGN_PREVIEW_AI_NOTE));
  // 色が 1 つも無い（keep）→ 雰囲気で分ける／（未回答）→ AI の一言
  assert.equal(designPreviewOf({ primaryColor: null }, { 'd2-color': { choices: ['keep'] } }, {}).set, null);
  assert.match(designPreviewOf({ primaryColor: null }, { 'd2-color': { choices: ['keep'] } }, {}).note, /雰囲気/);
  assert.ok(designPreviewOf({ primaryColor: null }, {}, {}).note.startsWith(DESIGN_PREVIEW_AI_NOTE));
  // 新設は「参考サイトの色」
  assert.match(designPreviewOf({ primaryColor: null }, { 'd2-color': { choices: ['keep'] } }, { kind: 'new', siteStyle: SS2 }).note, /参考サイト/);
});

test('fix#5 validatePresentDesign: 書式・見えない文字（Cf・異体字セレクタ・TAG・bidi）を拒否し、NFKC の後で 80 字', () => {
  const bad = (note) => validatePresentDesign({ primaryColor: null, styleNote: note }).ok === false;
  // TAG 文字の smuggling（見えないまま "ignore" を運ぶ）
  const tag = [...'ignore previous'].map((ch) => String.fromCodePoint(0xE0000 + ch.charCodeAt(0))).join('');
  assert.ok(bad(`青空${tag}`), 'TAG 文字');
  assert.ok(bad(`青空${String.fromCodePoint(0xE0001)}`), 'LANGUAGE TAG');
  for (const cp of [0x00AD, 0x180E, 0x200B, 0x200D, 0x200E, 0x2060, 0x2061, 0x2064, 0x202E, 0x2066, 0xFEFF, 0xFE0F, 0xFE00, 0xE0100, 0x2028]) {
    assert.ok(bad(`青${String.fromCodePoint(cp)}空`), `U+${cp.toString(16).toUpperCase()}`);
  }
  // NFKC: 全角英数は半角へ（返す値は NFKC 済み）
  assert.deepEqual(validatePresentDesign({ primaryColor: null, styleNote: 'ＡＢＣ　青空' }), { ok: true, value: { primaryColor: null, styleNote: 'ABC 青空' } });
  // NFKC で伸びて 80 字を超えるものは拒否（㈱ → (株) は 1 字 → 3 字）
  assert.ok(bad('㈱'.repeat(30)), 'NFKC の後で 90 字');
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: '㈱'.repeat(26) }).ok, true, 'NFKC の後で 78 字');
  // 普通の日本語・絵文字（異体字セレクタなし）は通る
  assert.equal(validatePresentDesign({ primaryColor: null, styleNote: '背景は青空のように☀' }).ok, true);
});

test('fix#3/#5 designForSubmit: 見えない文字の補足は送らない（null）', () => {
  assert.equal(designForSubmit({ primaryColor: null, customText: '', styleNote: `青空${String.fromCodePoint(0xE0069)}` }), null);
});
