// スタジオ AI のフラグ（IMPL_PLAN_STUDIO_AI_ONLY U0 ②・SO-D0・SO-TEST-06）。値の表: off / internal / on / 不明値→off。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freq } from './design-fixture.mjs';

const { parseStudioMode, studioAiEnabled, studioAiCustomerEnabled, studioAiGenerationAllowed } = freq('./lib/studioAi/flags.js');
const { studioWorkerSecretNames } = freq('./lib/studioAi/index.js');

test('parseStudioMode: off / internal / on（前後の空白・大文字小文字は吸収）。未設定・空・不明値は off', () => {
  assert.equal(parseStudioMode('off'), 'off'); assert.equal(parseStudioMode('internal'), 'internal'); assert.equal(parseStudioMode('on'), 'on');
  assert.equal(parseStudioMode(' ON '), 'on'); assert.equal(parseStudioMode('Internal'), 'internal');
  for (const v of [undefined, null, '', 'true', '1', 'enabled', 'onn', 'internal,on', 5, {}]) assert.equal(parseStudioMode(v), 'off', String(v));
});
test('表: 生成の可否（studioAiEnabled）と お客様への AI 版（studioAiCustomerEnabled）', () => {
  const f = (mode, allowlist = []) => ({ mode, allowlist });
  // off: どちらも不可（許可リストに入っていても）
  assert.equal(studioAiEnabled(f('off', ['p1']), 'p1'), false); assert.equal(studioAiCustomerEnabled(f('off', ['p1'])), false);
  // internal（SO-INT 12-13）: 全案件で生成・社内確認。許可リストは見ない。お客様には出さない
  assert.equal(studioAiEnabled(f('internal', ['p1']), 'p1'), true);
  assert.equal(studioAiEnabled(f('internal', ['p1']), 'p2'), true);
  assert.equal(studioAiEnabled(f('internal', []), 'p1'), true);
  assert.equal(studioAiCustomerEnabled(f('internal', ['p1'])), false);
  // on: 全案件（許可リストは見ない・空でもよい）。お客様へ AI 版を依頼できる
  assert.equal(studioAiEnabled(f('on', []), 'anything'), true); assert.equal(studioAiEnabled(f('on', ['p1']), 'p2'), true);
  assert.equal(studioAiCustomerEnabled(f('on')), true);
  // 不明値は parse で off になるので両方不可
  assert.equal(studioAiEnabled(f(parseStudioMode('maybe'), ['p1']), 'p1'), false); assert.equal(studioAiCustomerEnabled(f(parseStudioMode('maybe'))), false);
});
test('生成の可否は admin だけ（on でも開発者・お客様は不可）', () => {
  const on = { mode: 'on', allowlist: [] };
  assert.equal(studioAiGenerationAllowed(on, 'admin', 'p9'), true);
  for (const r of ['developer', 'client', 'none', 'partner']) assert.equal(studioAiGenerationAllowed(on, r, 'p9'), false, r);
});
test('Secret の結び付け: off・未設定・不明値は無し／internal・on は 2 本', () => {
  const two = ['ANTHROPIC_API_KEY', 'STITCH_API_KEY'];
  for (const e of [{}, { STUDIO_AI_MODE: 'off' }, { STUDIO_AI_MODE: 'maybe' }, { STUDIO_AI_MODE: '' }]) assert.deepEqual(studioWorkerSecretNames(e), [], JSON.stringify(e));
  for (const m of ['internal', 'on']) assert.deepEqual(studioWorkerSecretNames({ STUDIO_AI_MODE: m }), two, m);
});

// ---- STUDIO_AI_IMAGES（IMPL_PLAN_STUDIO_IMAGES_PINS U0。AC-I-20・SO2-TEST-15） ----
const { parseStudioImages, studioImagesEnabled } = freq('./lib/studioAi/flags.js');
test('parseStudioImages: on だけが on（空白・大文字小文字は吸収）。未設定・空・不明値は off', () => {
  assert.equal(parseStudioImages('on'), 'on'); assert.equal(parseStudioImages(' ON '), 'on'); assert.equal(parseStudioImages('off'), 'off');
  for (const v of [undefined, null, '', 'true', '1', 'enabled', 'onn', 'internal', 5, {}]) assert.equal(parseStudioImages(v), 'off', String(v));
});
test('studioImagesEnabled: 画像 on かつ スタジオ AI の mode が internal / on のときだけ true（mode off・画像 off・不明は false）', () => {
  for (const mode of ['internal', 'on']) assert.equal(studioImagesEnabled({ mode }, 'on'), true, mode);
  for (const mode of ['off', 'maybe', undefined]) assert.equal(studioImagesEnabled({ mode }, 'on'), false, String(mode));
  for (const img of ['off', undefined, 'x']) assert.equal(studioImagesEnabled({ mode: 'on' }, img), false, String(img));
  assert.equal(studioImagesEnabled(undefined, 'on'), false);
});
