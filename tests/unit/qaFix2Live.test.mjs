// QA 再検証 2026-12-09: live の作成（仮 id → サーバーの pageId）・承認依頼・お客様に開発者向け文言を出さない・品質の見本を出さない。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/qaFix2Live.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { doneText, pageIdOfSave, rekeyOverlay, resolvePageId } from '../../src/live/cmsIds.ts';
import { buildLead } from '../../src/live/build.ts';
import { resolveChecklist } from '../../src/shared/quality/registry.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const pg = (id) => ({ id, type: 'page', title: 'T', slug: 'a', content: '<p></p>', status: 'draft' });

test('Q2-1: 作成の保存が通ったら、overlay の仮 id を実 id へ移す（仮 id の項目は残らない＝一覧に 2 件出ない）', () => {
  const o = { tmp: { page: pg('tmp'), base: 0 }, other: { page: pg('other'), base: 3 } };
  const n = rekeyOverlay(o, 'tmp', 'pgREAL');
  assert.deepEqual(Object.keys(n).sort(), ['other', 'pgREAL']);
  assert.equal(n.pgREAL.page.id, 'pgREAL');
  assert.equal(n.pgREAL.base, 0);
  assert.equal(o.tmp.page.id, 'tmp', '元は変えない');
});
test('Q2-1: 同じ id・項目が無いときは何もしない。実 id に既に項目があればそちらを残す', () => {
  const o = { a: { page: pg('a'), base: 1 } };
  assert.equal(rekeyOverlay(o, 'a', 'a'), o);
  assert.equal(rekeyOverlay(o, 'zzz', 'b'), o);
  const both = { tmp: { page: pg('tmp'), base: 0 }, real: { page: { ...pg('real'), title: 'newer' }, base: 2 } };
  assert.equal(rekeyOverlay(both, 'tmp', 'real').real.page.title, 'newer');
});
test('Q2-1: 応答の pageId を採用する。無ければ送った id', () => {
  assert.equal(pageIdOfSave({ pageId: 'pgABC', editSeq: 1 }, 'tmp'), 'pgABC');
  assert.equal(pageIdOfSave({ editSeq: 1 }, 'tmp'), 'tmp');
  assert.equal(pageIdOfSave({ pageId: '' }, 'tmp'), 'tmp');
  assert.equal(resolvePageId({ tmp: 'pgABC' }, 'tmp'), 'pgABC');
  assert.equal(resolvePageId({ tmp: 'pgABC' }, 'other'), 'other');
});
test('Q2-1: LiveCmsPage は応答の pageId を採用し、2 回目の保存と承認依頼は実 id へ送る。editor は付け替える', () => {
  const c = strip(read('src/live/pages/LiveCmsPage.tsx'));
  assert.match(c, /pageIdOfSave\(res, sendId\)/);
  assert.match(c, /rekeyOverlay\(o, id, realId\)/);
  assert.match(c, /const realId = resolvePageId\(aliasRef\.current, id\);\s*\n\s*const editSeq/, 'transition は実 id へ');
  assert.match(c, /pageId: sendId,/, 'save も実 id へ');
  assert.match(c, /idAlias=\{alias\}/);
  const e = strip(read('src/features/cms/CmsEditorView.tsx'));
  assert.match(e, /idAlias\?\.\[selectedId\]/);
  assert.match(e, /setDraft\(\(d\) => \(d && d\.id === selectedId \? \{ \.\.\.d, id: realId \}/);
});

test('Q2-2: 承認依頼の完了の知らせは、通ったあとだけ（live の editor は送る前に出さない）。失敗は error の toast', () => {
  assert.equal(doneText('requestReview', true), 'お客様に承認を依頼しました');
  assert.equal(doneText('requestReview', false), '承認を依頼しました');
  assert.equal(doneText('publish', false), '公開しました');
  assert.equal(doneText('delete', true), null);
  const c = strip(read('src/live/pages/LiveCmsPage.tsx'));
  const send = c.slice(c.indexOf('const send = '), c.indexOf('const markSaved'));
  assert.ok(send.indexOf('await transitionCmsPage') < send.indexOf('doneText(action, dev)'), '成功の知らせは await のあと');
  assert.match(send, /catch \(e\) \{ fail\(e\)/);
  assert.match(c, /cmsErrorText\(e\), 'error'\)/);
  const e = strip(read('src/features/cms/CmsEditorView.tsx'));
  assert.match(e, /onSetStatus\(draft\.id, status, scheduledAt\);\s*if \(live\) return;/, 'live は editor 側で知らせない');
});
test('Q2-2: demo の承認依頼の知らせは変えない（live でないとき従来の文）', () => {
  const e = read('src/features/cms/CmsEditorView.tsx');
  assert.match(e, /お客様に承認を依頼しました' : '承認を依頼しました'/);
});

test('Q2-3: 制作の完了の案内は、お客様に開発者向けの手順（URL 登録・承認依頼）を出さない', () => {
  const afro = buildLead(true);
  const client = buildLead(false);
  assert.match(afro, /staging/);
  assert.doesNotMatch(client, /staging|URL を登録|依頼します/);
  assert.notEqual(afro, client);
  assert.match(strip(read('src/live/pages/LiveBuildPanel.tsx')), /buildLead\(afro\)/);
});

test('Q2-4: 項目の登録簿が空なら、live の品質は demo の見本（QUALITY_ITEMS）を出さず「110問が未登録」を出す', () => {
  assert.equal(resolveChecklist(2).ok, false); // v1 は登録済み（QUALITY_CHECKLIST_V1）。未登録の版で見本を出さないことを見る
  for (const f of ['src/live/pages/LiveQualityPage.tsx', 'src/live/pages/LivePortalQualityPage.tsx']) {
    const c = strip(read(f));
    assert.match(c, /checklistMissing\(version\)/, f);
    assert.match(c, /CHECKLIST_MISSING_TITLE/, f);
  }
  const q = strip(read('src/live/pages/LiveQualityPage.tsx'));
  assert.ok(q.indexOf('checklistMissing(version)') < q.indexOf('<QualityView'), '見本の一覧を描く前に return');
  assert.match(read('src/live/pages/LiveQualityData.tsx'), /品質チェック項目（110問）が未登録のため、品質チェックを開始できません/);
});
