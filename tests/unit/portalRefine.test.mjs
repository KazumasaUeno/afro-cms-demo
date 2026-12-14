// お客様ポータルの再承認（デザインの変更の確認。IMPL_PLAN_STUDIO_HTML_IO U11。AC-HIO-23・31・37）。純関数と配線の固定。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiManifestView } from '../../src/features/design/aiVersionRead.ts';
import { refineVersionToRead } from '../../src/live/design.ts';
import { clientRefineDesignView, refineApproveCheck, refineApproveShown, refineChangedPages, clientAiDesignView, REFINE_PORTAL_TEXT } from '../../src/live/portalDesign.ts';
import { versionPinStatus } from '../../src/shared/ai/studioRefine.ts';

const H = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const manifest = (over = {}) => ({
  source: 'studio-ai', kind: 'refine', revision: 3, rootRevision: 2, contentHash: H, customerVisible: true, offered: ['creative'],
  variants: { creative: { label: 'Design B', name: 'クリエイティブ', tagline: 't' } },
  pages: [{ pageKey: 'a-home', label: 'トップ', path: '/', html: { creative: { sha: H, bytes: 1 } } }, { pageKey: 'a-menu', label: 'メニュー', path: '/menu', html: { creative: { sha: H2, bytes: 1 } } }],
  ...over,
});
const summary = (over = {}) => ({ status: 'approved', revision: 2, approvedRevision: 2, selected: 'creative', refine: { status: 'requested', revision: 3, requestedAt: null, contentHash: H, changedPages: ['a-menu'] }, ...over });

test('clientRefineDesignView: 依頼中の再承認の版だけ shown（requested・採用案 1 つ）。前の承認版は none（D-4）', () => {
  const v = aiManifestView(manifest());
  const cv = clientRefineDesignView(summary(), v);
  assert.equal(cv.kind, 'shown');
  assert.equal(cv.status, 'requested');
  assert.equal(cv.selected, 'creative');
  // 前の承認版（r2）の目録は渡されても none
  assert.equal(clientRefineDesignView(summary(), aiManifestView(manifest({ revision: 2 }))).kind, 'none');
  // 依頼が無い・取り下げ後・承認前
  assert.equal(clientRefineDesignView(summary({ refine: { status: 'none', revision: 3 } }), v).kind, 'none');
  assert.equal(clientRefineDesignView(summary({ refine: undefined }), v).kind, 'none');
  assert.equal(clientRefineDesignView(summary({ status: 'requested' }), v).kind, 'none');
  assert.equal(clientRefineDesignView(null, v).kind, 'none');
  assert.equal(clientRefineDesignView(summary(), null).kind, 'none');
});

test('clientRefineDesignView: 社内確認用（customerVisible でない）・hash 不一致・案が 1 つでない版は none（HTML を読まない）', () => {
  assert.equal(clientRefineDesignView(summary(), aiManifestView(manifest({ customerVisible: false }))).kind, 'none');
  assert.equal(clientRefineDesignView(summary(), aiManifestView(manifest({ customerVisible: undefined }))).kind, 'none');
  assert.equal(clientRefineDesignView(summary(), aiManifestView(manifest({ contentHash: H2 }))).kind, 'none');
  assert.equal(clientRefineDesignView(summary(), aiManifestView(manifest({ offered: ['creative', 'minimal'], variants: { creative: {}, minimal: {} } }))).kind, 'none');
});

test('refineVersionToRead の版と、通常の AI 版の見え方（clientAiDesignView）は別: 通常は承認版を見せ、再承認は refine の版だけ', () => {
  assert.equal(refineVersionToRead(summary()), 3);
  const prev = aiManifestView(manifest({ revision: 2, kind: undefined }));
  assert.equal(clientAiDesignView(summary(), prev).kind, 'shown'); // 承認版の読み先は変わらない
});

test('refineChangedPages: 要約の changedPages ∩ 目録のページ（目録の順・未知のキーは出さない）', () => {
  const v = aiManifestView(manifest());
  assert.deepEqual(refineChangedPages(summary(), v), [{ pageKey: 'a-menu', label: 'メニュー' }]);
  assert.deepEqual(refineChangedPages(summary({ refine: { status: 'requested', revision: 3, requestedAt: null, contentHash: H, changedPages: ['zzz', 'a-menu', 'a-home'] } }), v).map((x) => x.pageKey), ['a-home', 'a-menu']);
  assert.deepEqual(refineChangedPages(summary({ refine: { status: 'none', revision: 3 } }), v), []);
  assert.deepEqual(refineChangedPages(null, v), []);
});

test('refineApproveShown: 全ページを読めたときだけ。依頼中でない・アーカイブ・読み込み中は null。送る値は revision・contentHash・採用案', () => {
  const cv = clientRefineDesignView(summary(), aiManifestView(manifest()));
  assert.deepEqual(refineApproveShown(cv, false, 'ok'), { revision: 3, contentHash: H, variant: 'creative' });
  for (const st of ['idle', 'loading', 'failed']) assert.equal(refineApproveShown(cv, false, st), null, st);
  assert.equal(refineApproveShown(cv, true, 'ok'), null);
  assert.equal(refineApproveShown({ kind: 'none' }, false, 'ok'), null);
});

test('refineApproveCheck: 確認の間に取り下げ・依頼し直し・承認済みになったら送らない', () => {
  const shown = { revision: 3, contentHash: H, variant: 'creative' };
  assert.equal(refineApproveCheck(shown, summary()), null);
  assert.equal(refineApproveCheck(shown, summary({ refine: { status: 'none', revision: 3 } })), REFINE_PORTAL_TEXT.conflict);
  assert.equal(refineApproveCheck(shown, summary({ refine: { status: 'requested', revision: 4, requestedAt: null, contentHash: H, changedPages: [] } })), REFINE_PORTAL_TEXT.conflict);
  assert.equal(refineApproveCheck(shown, summary({ refine: { status: 'requested', revision: 3, requestedAt: null, contentHash: H2, changedPages: [] } })), REFINE_PORTAL_TEXT.conflict);
  assert.equal(refineApproveCheck(shown, summary({ status: 'requested' })), REFINE_PORTAL_TEXT.conflict);
  assert.equal(refineApproveCheck(shown, null), REFINE_PORTAL_TEXT.conflict);
});

test('ピン（U5p）: 再承認の版はお客様にとって requested・current', () => {
  assert.deepEqual(versionPinStatus(summary(), 3), { status: 'requested', current: true });
  assert.equal(versionPinStatus(summary(), 2).status, 'approved');
});

test('文言: 「デザインの変更」を使い「手直し」を出さない。連絡先は [連絡先]（D-2）', () => {
  const all = JSON.stringify([REFINE_PORTAL_TEXT.title, REFINE_PORTAL_TEXT.ask, REFINE_PORTAL_TEXT.heading(2), REFINE_PORTAL_TEXT.contacts, REFINE_PORTAL_TEXT.confirmTitle, REFINE_PORTAL_TEXT.confirmBody, REFINE_PORTAL_TEXT.done, REFINE_PORTAL_TEXT.conflict]);
  assert.ok(!all.includes('手直し'));
  assert.ok(REFINE_PORTAL_TEXT.contacts.includes('[連絡先]'));
});

test('配線の固定（AC-HIO-37）: ポータルは系列・監査を読まず、HTML を DOM に入れない（dangerouslySetInnerHTML なし）。再承認は transitionDesignRefine approve', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const page = read('../../src/live/pages/PortalApprovalPage.tsx');
  const sec = read('../../src/features/portal/PortalAiDesignSection.tsx');
  for (const src of [page, sec]) {
    assert.ok(!/dangerouslySetInnerHTML/.test(src));
    assert.ok(!/designRefine\//.test(src) && !/useRefineStatus|useRefineHtmlReader|fetchRefineRevs|designRefineApi'.*(import|Refine(Status|Revs))/.test(src.replace(/import \{ transitionDesignRefine \} from '..\/designRefineApi';/, '')));
  }
  assert.match(page, /transitionDesignRefine\(pid, 'approve', shown, null\)/);
  assert.match(page, /refineVersionToRead\(dz\.summary\)/);
  assert.match(sec, /kind="after"/);
});

test('I: 再承認の版（kind refine）の workHash は 3 案の作業状態と比べない（null）＝「依頼後に作り直したページがあります」が常に出ない。3 案の版は今までどおり', async () => {
  const { studioVersionDiffers } = await import('../../src/features/studioAi/studioAiUi.ts');
  const wh = 'c'.repeat(64);
  assert.equal(aiManifestView(manifest({ workHash: wh })).workHash, null);
  assert.equal(studioVersionDiffers(aiManifestView(manifest({ workHash: wh })).workHash, 'd'.repeat(64)), false);
  const plain = aiManifestView(manifest({ kind: undefined, workHash: wh }));
  assert.equal(plain.workHash, wh);
  assert.equal(studioVersionDiffers(plain.workHash, 'd'.repeat(64)), true);
});
