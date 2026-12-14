// U-R0: お客様の版の読み取りが拒否（permission-denied）されたときの扱い（designVersionDeniedView）。
// useLiveDesign（versionDenied・error に混ぜない）・PortalApprovalPage・LiveDesignPreviewPage が同じ関数を呼ぶ。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { designVersionDeniedView } from '../../src/live/design.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const denied = { code: 'permission-denied' };
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('お客様・要約 requested/approved・permission-denied → 社内で確認中（true）', () => {
  for (const s of ['requested', 'approved']) {
    assert.equal(designVersionDeniedView('client', s, denied), true, s);
    assert.equal(designVersionDeniedView('client', s, { code: 'firestore/permission-denied' }), true, `${s} prefixed`);
  }
});

test('対象外は false（今までどおりエラー・通常表示）: 担当・下書き・要約なし・別のエラー・エラーなし', () => {
  assert.equal(designVersionDeniedView('admin', 'requested', denied), false);
  assert.equal(designVersionDeniedView('developer', 'approved', denied), false);
  assert.equal(designVersionDeniedView('client', 'draft', denied), false);
  assert.equal(designVersionDeniedView('client', null, denied), false);
  assert.equal(designVersionDeniedView('client', undefined, denied), false);
  assert.equal(designVersionDeniedView('client', 'requested', { code: 'unavailable' }), false);
  assert.equal(designVersionDeniedView('client', 'requested', new Error('x')), false);
  assert.equal(designVersionDeniedView('client', 'requested', null), false);
});

test('画面の配線: 3 か所が同じ関数を使い、denied を「社内で確認中」にする（承認ボタン・reader・トーストを出さない）', () => {
  const repo = read('src/live/repositories.tsx');
  assert.match(repo, /designVersionDeniedView\(client \? 'client' : 'staff', summary\?\.status, v\.error\)/);
  assert.match(repo, /error: p\.error \?\? \(versionDenied \? null : v\.error\)/, '版の拒否は error に混ぜない（案件の拒否 p.error は今までどおり）');
  const portal = read('src/live/pages/PortalApprovalPage.tsx');
  assert.match(portal, /designVersionDeniedView\('client', dz\.summary\?\.status, man\.error\)/);
  assert.match(portal, /const internalOnly = versionDenied \|\|/);
  assert.match(portal, /useAiVersionManifest\(pid, denied \|\| dz\.versionDenied \? null : rev\)/, '拒否された版の目録を読み直さない');
  assert.match(portal, /useAiVersionReader\(pid, aiView && !internalOnly \? rev : null\)/, 'HTML の reader を張らない');
  const prev = read('src/live/pages/LiveDesignPreviewPage.tsx');
  assert.match(prev, /if \(q\.versionDenied\)/);
  assert.match(prev, /PORTAL_AI_TEXT\.internalReview/);
});
