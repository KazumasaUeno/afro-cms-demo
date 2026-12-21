// プライバシーポリシーの文面（src/live/privacyPolicy.ts。2026-12-21 ユーザー提供の Word 初版）の構造確認。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRIVACY_POLICY } from '@/live/privacyPolicy';

test('第1条〜第19条＋附則が順に入っている', () => {
  const h = PRIVACY_POLICY.sections.map((s) => s.heading);
  assert.equal(h.length, 20);
  for (let n = 1; n <= 19; n++) assert.ok(h[n - 1].startsWith(`第${n}条（`), h[n - 1]);
  assert.equal(h[19], '附則');
});

test('表題・副題・第18条の窓口・附則の空欄がそのまま', () => {
  assert.equal(PRIVACY_POLICY.title, 'プライバシーポリシー');
  assert.deepEqual(PRIVACY_POLICY.subtitles, ['アフロAi-CMS', '株式会社アフロフェアーインターネット']);
  const s18 = PRIVACY_POLICY.sections[17];
  assert.equal(s18.heading, '第18条（お問い合わせ窓口）');
  assert.ok(s18.paragraphs.includes('お問い合わせ窓口：https://www.afrofair.jp/'));
  assert.ok(PRIVACY_POLICY.sections[19].paragraphs[0].startsWith('制定日：'));
});

test('第14条に Google の URL 3 件', () => {
  const urls = PRIVACY_POLICY.sections[13].paragraphs.flatMap((p) => p.match(/https:\/\/\S+/g) ?? []);
  assert.equal(urls.length, 3);
});
