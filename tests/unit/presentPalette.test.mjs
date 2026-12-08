// 1208 U4: 3 案の配色（presentPalette.ts）と design の検査（presentContract.ts validatePresentDesign）・画面の designForSubmit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENT_PRIMARY_SWATCHES, presentContrast, presentOnColor, presentPalettesFromBase, presentVariantPalettes,
} from '../../src/shared/ai/presentPalette.ts';
import { isPresentDesignPickDoc, validatePresentDesign } from '../../src/shared/ai/presentContract.ts';
import { customHexOf, designForSubmit, emptyDesignPick } from '../../src/features/present/live/presentLiveModel.ts';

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
