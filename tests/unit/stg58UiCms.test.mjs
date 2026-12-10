// W2-C: live の CMS 編集ページと公開承認ページ（src/live/pages/LiveCmsPage.tsx・LivePublishApprovalsPage.tsx）の配線を静的に検査する。
// AC: O02 O04 O05 O06 O10-O14 X02。React を描画せず、ソースの import・呼び出しを見る（liveNoDemoStore.test.mjs と同じ流儀）。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/stg58UiCms*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = {
  cms: 'src/live/pages/LiveCmsPage.tsx',
  appr: 'src/live/pages/LivePublishApprovalsPage.tsx',
};
const read = (rel) => {
  const f = path.join(root, rel);
  assert.ok(existsSync(f), `${rel} が存在しない（W2-C 未実装）`);
  return readFileSync(f, 'utf8');
};
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const code = (rel) => strip(read(rel));

for (const [name, rel] of Object.entries(P)) {
  test(`${name}: default export のコンポーネント（親が route に配線する。LiveApp/liveNav は触らない）`, () => {
    assert.match(code(rel), /export\s+default\s+(function|const|class)?\s*\w*/, `${rel} に default export が無い`);
    assert.match(code(rel), /export\s+default\s+function\s+\w+|export\s+default\s+\w+\s*;?/);
  });
  test(`${name}: demo の store・DemoStore を使わない（live は自前の読み書き）`, () => {
    const c = code(rel);
    assert.doesNotMatch(c, /useDemo\s*\(|store\/DemoStore/, 'DemoStore を使っている');
  });
  test(`${name}: getDownloadURL・sanitize.ts（DOMParser）に頼らない（ST-09・F-4）`, () => {
    const c = code(rel);
    assert.doesNotMatch(c, /getDownloadURL/);
    assert.doesNotMatch(c, /cms\/sanitize|DOMParser/);
  });
}

test('LiveCmsPage: phase-0 の View（CmsEditorView）と live/cms・cmsActions を使う（demo と同じ見た目・AC-X02）', () => {
  const c = code(P.cms);
  assert.match(c, /CmsEditorView/);
  assert.match(c, /from\s+['"](@\/live\/cms|\.\.\/cms)['"]/, 'src/live/cms.ts を import していない');
  assert.match(c, /from\s+['"](@\/live\/cmsActions|\.\.\/cmsActions)['"]/, 'cmsActions を import していない');
  assert.match(c, /saveCmsPage/);
  assert.match(c, /transitionCmsPage/);
});

test('LiveCmsPage: 下書き保存は requestId（newRequestId）と baseEditSeq を送る（AC-O12 の再送・競合）', () => {
  const c = code(P.cms);
  assert.match(c, /newRequestId\s*\(/);
  assert.match(c, /baseEditSeq/);
});

test('LiveCmsPage: 承認依頼・公開・予約・予約取消・取り消し・削除の action を transition で送る（AC-O04 O05 O10 O11）', () => {
  const c = code(P.cms);
  for (const a of ['requestReview', 'publish', 'schedule', 'cancelSchedule', 'unpublish', 'delete']) {
    assert.ok(c.includes(a), `action ${a} が無い`);
  }
  assert.match(c, /allowedCmsActions\s*\(/, '出し分けに allowedCmsActions を使っていない');
  assert.match(c, /hasPublished/, '公開版の有無（AC-O10 O11）を渡していない');
});

test('LiveCmsPage: 運用・改善でない案件は公開系を出さず案内（AC-O02）', () => {
  const c = code(P.cms);
  assert.match(c, /stage/);
  assert.match(c, /SiteNotLive|isSiteLive/, '段階が運用前のときの案内（demo と同じ SiteNotLive）が無い');
});

test('LiveCmsPage: 管理者の代理は note 必須（proxyArgs）で送る（代理承認の記録）', () => {
  const c = code(P.cms);
  assert.match(c, /proxyArgs\s*\(/);
});

test('LiveCmsPage: editSeq の競合（aborted/conflict）は「ほかで更新された」旨の文言で出し、上書きしない（AC-O12）', () => {
  const c = code(P.cms);
  assert.match(c, /conflict|aborted/);
  assert.match(c, /他の(タブ|端末|人)|別の(タブ|端末)|ほかで|内容が変わりました|更新されました/);
});

test('LiveCmsPage: 画像は finalizeCmsAsset（callable）で確定し、URL は getDownloadURL を使わない（ST-09）', () => {
  const c = code(P.cms);
  assert.match(c, /finalizeCmsAsset/);
  assert.match(c, /ImagePickerDialogView|ImagePicker/);
  assert.doesNotMatch(c, /<img[^>]*src=\{?[`'"]?https?:/, '外部 src を直接描いている');
});

test('LiveCmsPage: プレビューは renderCmsHtml の出力だけ（自前の HTML 組み立て・sanitize なし。AC-O13）', () => {
  const c = code(P.cms);
  assert.match(c, /renderCmsHtml/);
  assert.match(c, /PreviewDialogView|SitePreviewView/);
  assert.doesNotMatch(c, /innerHTML\s*=/);
  const dsih = c.match(/dangerouslySetInnerHTML/g) ?? [];
  assert.ok(dsih.length <= 1, 'dangerouslySetInnerHTML が複数箇所');
});

test('LiveCmsPage: 履歴の比較・復元（AC-O14）は transition の restore（versionSeq）を使う', () => {
  const c = code(P.cms);
  assert.match(c, /restore/);
  assert.match(c, /versionSeq/);
});

test('LivePublishApprovalsPage: PublishApprovalsView を使い、承認は approveArgs（見た版の editSeq・draftHash。AC-O05 O06）', () => {
  const c = code(P.appr);
  assert.match(c, /PublishApprovalsView/);
  assert.match(c, /approveArgs\s*\(/);
  assert.match(c, /approvePublish/);
  assert.match(c, /from\s+['"](@\/live\/cmsActions|\.\.\/cmsActions)['"]/);
  assert.match(c, /transitionCmsPage/);
});

test('LivePublishApprovalsPage: 差し戻し（reject＋コメント）と管理者の代理（proxyArgs）', () => {
  const c = code(P.appr);
  assert.match(c, /reject/);
  assert.match(c, /comment/);
  assert.match(c, /proxyArgs\s*\(/);
});

test('LivePublishApprovalsPage: 承認時に本文が変わっていたら「内容が変わりました」で送らない（AC-O06）', () => {
  const c = code(P.appr);
  assert.match(c, /内容が変わりました/);
  assert.match(c, /conflict|aborted/);
});

test('LivePublishApprovalsPage: プレビューと比較は renderCmsHtml の出力だけ（AC-O13）', () => {
  const c = code(P.appr);
  assert.match(c, /renderCmsHtml/);
  assert.match(c, /CompareDialog/);
  assert.match(c, /renderPreview/);
});

test('INT: LiveApp.tsx が LivePublishApprovalsPage・LiveCmsPage を配線している（portal/publish・portal/pages・portal/news・cms・dev/cms・dev/news）', () => {
  const app = readFileSync(path.join(root, 'src/live/LiveApp.tsx'), 'utf8');
  assert.match(app, /import\('\.\/pages\/LivePublishApprovalsPage'\)/);
  assert.match(app, /import\('\.\/pages\/LiveCmsPage'\)/);
  for (const p of ['portal/publish', 'portal/pages', 'portal/news', 'cms', 'cms/news', 'dev/cms', 'dev/news']) {
    assert.ok(app.includes(`path: '${p}'`), `${p} の route が無い`);
  }
});
