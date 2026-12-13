// サイトのアバター（REQ_SITE_AVATAR §4.2 V-01〜V-06・AC-AV-05・06）の入力検査と描画時の再検査。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAvatarInput, avatarIdOf, isAvatarId, AVATAR_TEXT, AVATAR_FRAME_SANDBOX, FRAME_ORIGIN_PROD, ABS_ORIGIN } from '../../src/shared/ai/siteAvatar.ts';

test('正しい 10 文字は前後の空白を除いて通る', () => {
  assert.deepEqual(checkAvatarInput('  Ab3dEf7hIj \n'), { ok: true, publicId: 'Ab3dEf7hIj' });
});

test('空・空白のみ・null は解除（null）', () => {
  for (const v of ['', '   ', '\t\n', null, undefined]) assert.deepEqual(checkAvatarInput(v), { ok: true, publicId: null });
});

test('形式不正は V-06 の文言で拒否（9・11 文字・全角・記号・数値）', () => {
  for (const v of ['Ab3dEf7hI', 'Ab3dEf7hIjK', 'Ａｂ３ｄＥｆ７ｈＩｊ', 'Ab3dEf7h-j', 'Ab3d Ef7hI', 1234567890]) {
    assert.deepEqual(checkAvatarInput(v), { ok: false, message: AVATAR_TEXT.invalid }, String(v));
  }
});

test('埋め込みタグを貼ったら「10 文字だけ」の案内（中から取り出さない。A-04）', () => {
  const r = checkAvatarInput('<script src="https://agent-base-single.vercel.app/widget.js" data-agent-id="Ab3dEf7hIj"></script>');
  assert.deepEqual(r, { ok: false, message: AVATAR_TEXT.tag });
});

test('描画時の再検査: 壊れた値・型違いはタグを作らない（AC-AV-06）', () => {
  assert.equal(avatarIdOf({ avatar: { publicId: 'Ab3dEf7hIj', by: 'u', at: 1 } }), 'Ab3dEf7hIj');
  for (const d of [null, undefined, {}, { avatar: null }, { avatar: 'Ab3dEf7hIj' }, { avatar: { publicId: '<script>' } }, { avatar: { publicId: 'Ab3dEf7hI' } }, { avatar: { publicId: 1 } }]) {
    assert.equal(avatarIdOf(d), null, JSON.stringify(d));
  }
  assert.equal(isAvatarId('Ab3dEf7hIj"'), false);
});

test('枠の sandbox に same-origin / top-navigation / forms / modals が無い（AC-AV-09）', () => {
  for (const bad of ['allow-same-origin', 'allow-top-navigation', 'allow-forms', 'allow-modals']) assert.ok(!AVATAR_FRAME_SANDBOX.includes(bad), bad);
  assert.ok(AVATAR_FRAME_SANDBOX.split(' ').includes('allow-scripts'));
});

test('オリジンは https の定数（P-1）', () => {
  assert.equal(FRAME_ORIGIN_PROD, 'https://afro-cms-4a6ff-frame.web.app');
  assert.equal(ABS_ORIGIN, 'https://agent-base-single.vercel.app');
});
