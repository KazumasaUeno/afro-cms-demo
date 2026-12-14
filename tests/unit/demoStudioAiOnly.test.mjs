// demo のデザインスタジオ・ポータル（ページごとの AI 3 案。NC-SO-7）。見本の案の安全・承認の区画の reducer・画面の組み立て。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importTsxSource } from './tsxBundle.mjs';

const ENTRY = `
export { reducer } from '@/store/reducer';
export { createSeedState } from '@/store/seed';
export { demoVariantHtml, demoManifestView, demoVersionRead, demoAfter } from '@/features/design/demoStudioAi';
export { personalize } from '@/shared/ai/designRules';
export { offeredVariants } from '@/data/designs';
`;
let mod;
const load = async () => (mod ??= await importTsxSource(ENTRY));
const ctx = { logo: '<b>X</b>', nav: ['A&B', '"C"'], ctaLabel: 'CTA', sub: 'sub</style><script>alert(1)</script>', items: [{ name: 'n', note: 'note', meta: 'm' }] };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('見本の案の HTML: 3 案とも script・外部読み込みを含まず、文字列は escape する', async () => {
  const m = await load();
  for (const v of m.offeredVariants(null)) {
    const html = m.demoVariantHtml(m.personalize(v, { ...ctx, accent: undefined }), ctx, 'ペ<ージ', '/p');
    assert.ok(!/<script/i.test(html), `${v.id} に script`);
    assert.ok(!/https?:\/\/|<link|@import|url\(/i.test(html), `${v.id} に外部読み込み`);
    assert.ok(html.includes('&lt;b&gt;X&lt;/b&gt;') && html.includes('ペ&lt;ージ'));
  }
});

test('見本の目録・版の読み: 3 案・ページごと・全案読める', async () => {
  const m = await load();
  const vs = m.offeredVariants(null).map((v) => m.personalize(v, { ...ctx, accent: undefined }));
  const pages = [{ pageKey: 'a-home', label: 'トップ', path: '/' }, { pageKey: 'a-faq', label: 'FAQ', path: '/faq' }];
  const view = m.demoManifestView(vs, pages, 3);
  assert.deepEqual(view.offered, ['minimal', 'creative', 'premium']);
  assert.equal(view.pages.length, 2);
  const r = m.demoVersionRead(vs, ctx, pages[1]);
  assert.equal(r.allOk, true);
  assert.deepEqual(Object.keys(r.variants).sort(), ['creative', 'minimal', 'premium']);
});

test('demo reducer: 承認の依頼の取り下げ・下書きに戻す・代理承認（理由つき）', async () => {
  const { reducer, createSeedState } = await load();
  const s0 = createSeedState();
  const base = { ...s0, sitemap: { ...s0.sitemap, approvedAt: '2026-11-01T00:00:00.000Z' }, design: { ...s0.design, approvedAt: undefined, buildStartedAt: undefined }, approvalRequests: { ...(s0.approvalRequests ?? {}), design: '2026-11-02T00:00:00.000Z' } };
  // 取り下げ: 依頼の印が消え、承認履歴に理由が残る
  const w = reducer(base, { type: 'withdrawDesignRequest', reason: '直します' });
  assert.equal(w.approvalRequests.design, undefined);
  assert.ok(w.approvalLogs[0].target.includes('直します'));
  // 依頼が無いとき・承認済みのときは何もしない
  assert.equal(reducer(w, { type: 'withdrawDesignRequest', reason: 'x' }), w);
  // 代理承認: 案が選ばれ承認済みになる。代理の名前・理由が履歴に残る
  const p = reducer(base, { type: 'proxyApproveDesign', id: 'creative', reason: '電話で確認' });
  assert.equal(p.design.selected, 'creative');
  assert.ok(p.design.approvedAt);
  assert.ok(p.approvalLogs[0].actor.includes('代理') && p.approvalLogs[0].target.includes('電話で確認'));
  assert.equal(reducer(w, { type: 'proxyApproveDesign', id: 'creative', reason: 'x' }), w, '依頼前は代理承認できない');
  assert.equal(reducer(p, { type: 'proxyApproveDesign', id: 'minimal', reason: 'x' }), p, '承認済みへは重ねない');
  // 下書きに戻す: 承認と依頼の印が外れる。構築が始まっていれば戻せない
  const r = reducer(p, { type: 'reopenDesign', reason: '修正' });
  assert.equal(r.design.approvedAt, undefined);
  assert.equal(r.approvalRequests.design, undefined);
  const building = { ...p, design: { ...p.design, buildStartedAt: '2026-11-03T00:00:00.000Z' } };
  assert.equal(reducer(building, { type: 'reopenDesign', reason: 'x' }), building);
});

test('demo の画面: スタジオ・ポータルは本番と同じ部品を使い、旧 3 案比較・Firebase を使わない', () => {
  const studio = read('src/features/design/DesignStudioPage.tsx');
  assert.match(studio, /<StudioAiSectionView\b/);
  assert.match(studio, /<StudioApprovalArea\b/);
  assert.match(studio, /<PastMemosView\b/); // U10: メモ欄は読むだけの「以前のメモ」へ
  assert.ok(!/<StudioMemoSection\b/.test(studio));
  assert.ok(!/<DesignStudioView\b/.test(studio));
  const portal = read('src/features/portal/PortalApprovalsPage.tsx');
  assert.match(portal, /<PortalAiDesignSection\b/);
  assert.ok(!/<DesignApprovalSection\b/.test(portal));
  for (const f of ['src/features/design/DesignStudioPage.tsx', 'src/features/design/demoStudioAi.ts', 'src/features/portal/PortalApprovalsPage.tsx']) {
    assert.ok(!/from '@\/live\/|from 'firebase|httpsCallable/.test(read(f)), `${f} が live・Firebase を import`);
  }
});
