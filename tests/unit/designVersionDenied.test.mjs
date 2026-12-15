// U-R0: お客様の版の読み取りが拒否（permission-denied）されたときの扱い（designVersionDeniedView）。
// useLiveDesign（versionDenied・error に混ぜない）・PortalApprovalPage・LiveDesignPreviewPage が同じ関数を呼ぶ。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { designOldVersionDenied, designVersionDeniedView } from '../../src/live/design.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const denied = { code: 'permission-denied' };
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('お客様・要約 requested/approved/draft・permission-denied → 社内で確認中（true）', () => {
  for (const s of ['requested', 'approved', 'draft']) {
    assert.equal(designVersionDeniedView('client', s, denied), true, s);
    assert.equal(designVersionDeniedView('client', s, { code: 'firestore/permission-denied' }), true, `${s} prefixed`);
  }
});

test('対象外は false（今までどおりエラー・通常表示）: 担当・知らない状態・要約なし・別のエラー・エラーなし', () => {
  assert.equal(designVersionDeniedView('admin', 'requested', denied), false);
  assert.equal(designVersionDeniedView('developer', 'approved', denied), false);
  assert.equal(designVersionDeniedView('client', 'withdrawn', denied), false, '知らない状態は対象外');
  assert.equal(designVersionDeniedView('admin', 'draft', denied), false, '担当の下書きは今までどおり');
  assert.equal(designVersionDeniedView('client', null, denied), false);
  assert.equal(designVersionDeniedView('client', undefined, denied), false);
  assert.equal(designVersionDeniedView('client', 'requested', { code: 'unavailable' }), false);
  assert.equal(designVersionDeniedView('client', 'requested', new Error('x')), false);
  assert.equal(designVersionDeniedView('client', 'requested', null), false);
});

test('B: 前の承認版の拒否は再承認の版へ持ち込まない（承認版 false/再承認 true の組み合わせ）。再承認の版の可否はその版の目録の結果だけ', () => {
  assert.equal(designOldVersionDenied(null, true), true, '通常: 今の承認版の拒否はそのまま');
  assert.equal(designOldVersionDenied(null, false), false);
  assert.equal(designOldVersionDenied(3, true), false, '再承認の版を読むときは、前の承認版の拒否を使わない（旧実装は true で再承認の目録を読まなかった）');
  assert.equal(designOldVersionDenied(3, false), false);
  assert.equal(designVersionDeniedView('client', 'approved', denied), true, '再承認の版の目録自体が拒否されたら社内で確認中');
  assert.equal(designVersionDeniedView('client', 'approved', null), false, '再承認の版が読めれば表示する');
});

test('画面の配線: 3 か所が同じ関数を使い、denied を「社内で確認中」にする（承認ボタン・reader・トーストを出さない）', () => {
  const repo = read('src/live/repositories.tsx');
  assert.match(repo, /designVersionDeniedView\(client \? 'client' : 'staff', summary\?\.status, v\.error\)/);
  assert.match(repo, /error: p\.error \?\? \(versionDenied \? null : v\.error\)/, '版の拒否は error に混ぜない（案件の拒否 p.error は今までどおり）');
  const portal = read('src/live/pages/PortalApprovalPage.tsx');
  assert.match(portal, /designVersionDeniedView\('client', dz\.summary\?\.status, man\.error\)/);
  assert.match(portal, /const internalOnly = versionDenied \|\|/);
  assert.match(portal, /const oldDenied = designOldVersionDenied\(refRev, dz\.versionDenied\);/, '今の承認版の拒否は、再承認の版（別の版）の読み取りに持ち込まない（B）');
  assert.match(portal, /useAiVersionManifest\(pid, denied \|\| oldDenied \? null : rev\)/, '拒否された版の目録を読み直さない');
  assert.match(portal, /const versionDenied = oldDenied \|\| designVersionDeniedView/);
  assert.match(portal, /useAiVersionReader\(pid, aiView && !internalOnly \? rev : null\)/, 'HTML の reader を張らない');
  const prev = read('src/live/pages/LiveDesignPreviewPage.tsx');
  assert.match(prev, /if \(q\.versionDenied\)/);
  assert.match(prev, /PORTAL_AI_TEXT\.internalReview/);
});
