// 手直しの画面の文言と純関数・静的な検査（IMPL_PLAN_STUDIO_HTML_IO U9・U10。AC-HIO-12・16・21・24（単体側）・SO-SEC-HIO-02・03・16）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { REFINE_REASONS } from '../../src/shared/ai/studioRefine.ts';
import {
  REFINE_CODE_TEXT, REFINE_FIXED_TEXT, REFINE_REASON_TEXT, REFINE_TEXT, buildRefineGate, refineAckList, refineAreaOn, refineButtons, refineFailureLines, refineFileNameOk, refineMarkCheck,
  refinePageRows, refinePrecheck, refineReasonText, refineReasonsMissingText, refineRequestBlocks, refineRevLabel, refineRevisionsLeftNote, refineViewerOf,
} from '../../src/features/studioAi/refine/refineUi.ts';
import { studioAiFrameAttrs } from '../../src/features/studioAi/studioAiUi.ts';
import { frameAttrs } from '../../src/features/present/live/presentLiveModel.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const enc = (s) => new TextEncoder().encode(s);
const H = 'a'.repeat(64);
const H2 = 'b'.repeat(64);

test('reason の全語彙に文言がある（押せない理由を文字で出す）', () => {
  assert.deepEqual(refineReasonsMissingText(), []);
  for (const r of REFINE_REASONS) assert.ok(REFINE_REASON_TEXT[r].length > 0, r);
  assert.equal(refineReasonText('refine-pending'), 'お客様の確認待ちです。取り下げてから手直ししてください');
  assert.equal(refineReasonText('design-refine-pending'), 'デザインの変更をお客様が確認中です');
  assert.equal(refineReasonText(null), null);
  assert.equal(refineReasonText('unknown-x'), null);
});

test('検査の詳細コード・自動で直した点にも文言がある', () => {
  const saved = read('src/shared/ai/studioAiSaved.ts');
  const union = /export type StudioSavedCode =([\s\S]*?);/.exec(saved)[1];
  for (const c of [...union.matchAll(/'([a-z-]+)'/g)].map((m) => m[1])) assert.ok(REFINE_CODE_TEXT[c], c);
  const html = read('src/shared/ai/studioRefineHtml.ts');
  const fixed = /export type RefineFixed =([\s\S]*?);/.exec(html)[1];
  for (const c of [...fixed.matchAll(/'([a-z-]+)'/g)].map((m) => m[1])) assert.ok(REFINE_FIXED_TEXT[c], c);
});

test('役割: admin と社内の担当開発者は write・協力会社の担当開発者は view・お客様は none（D-1）', () => {
  assert.equal(refineViewerOf('admin', 'internal'), 'write');
  assert.equal(refineViewerOf('admin', undefined), 'write');
  assert.equal(refineViewerOf('developer', 'internal'), 'write');
  assert.equal(refineViewerOf('developer', 'partner'), 'view');
  assert.equal(refineViewerOf('developer', undefined), 'view');
  assert.equal(refineViewerOf('client', 'internal'), 'none');
});

test('協力会社（view）にはボタンが 1 つも無い・依頼中は取り込み・戻す・依頼が無く取り下げが出る・代理承認は admin だけ', () => {
  const none = refineButtons({ viewer: 'view', admin: false, pending: false });
  assert.deepEqual(Object.values(none), [false, false, false, false, false, false]);
  assert.deepEqual(Object.values(refineButtons({ viewer: 'view', admin: false, pending: true })), [false, false, false, false, false, false]);
  assert.deepEqual(refineButtons({ viewer: 'write', admin: false, pending: false }), { export: true, import: true, revert: true, request: true, withdraw: false, proxy: false });
  assert.deepEqual(refineButtons({ viewer: 'write', admin: false, pending: true }), { export: true, import: false, revert: false, request: false, withdraw: true, proxy: false });
  assert.equal(refineButtons({ viewer: 'write', admin: true, pending: true }).proxy, true);
});

test('区画を出す条件: 承認済みの AI 版・役割あり・mode が off でない（AC-HIO-01 の画面側）', () => {
  const ok = { viewer: 'write', approved: true, aiVersion: true, mode: 'internal' };
  assert.equal(refineAreaOn(ok), true);
  assert.equal(refineAreaOn({ ...ok, mode: 'on' }), true);
  assert.equal(refineAreaOn({ ...ok, mode: 'off' }), false);
  assert.equal(refineAreaOn({ ...ok, mode: null }), false);
  assert.equal(refineAreaOn({ ...ok, approved: false }), false);
  assert.equal(refineAreaOn({ ...ok, aiVersion: false }), false); // 旧方式（AC-HIO-25）
  assert.equal(refineAreaOn({ ...ok, viewer: 'none' }), false);
  assert.equal(refineAreaOn({ ...ok, viewer: 'view' }), true); // 協力会社は見るだけで出す
});

test('取り込みの事前の検査 B-1〜B-4', () => {
  assert.equal(refineFileNameOk('a.HTML'), true);
  assert.equal(refineFileNameOk('a.htm'), true);
  assert.equal(refineFileNameOk('a.txt'), false);
  assert.equal(refinePrecheck('a.txt', enc('<html></html>')).message, 'HTML ファイル（.html）を選んでください');
  assert.equal(refinePrecheck('a.html', new Uint8Array(10 * 1024 * 1024 + 1)).message, 'ファイルが大きすぎます（10MB まで）');
  assert.equal(refinePrecheck('a.html', Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d])).message, 'HTML として読めません');
  assert.equal(refinePrecheck('a.html', Uint8Array.from([0x89, 0x50, 0x4e, 0x47])).message, 'HTML として読めません');
  assert.equal(refinePrecheck('a.html', enc('<p>a\u0000b</p>')).message, 'HTML として読めません');
  assert.equal(refinePrecheck('a.html', Uint8Array.from([0xff, 0xfe, 0x3c, 0])).message, '文字コードは UTF-8 で保存してください');
  assert.equal(refinePrecheck('a.html', Uint8Array.from([0x3c, 0x70, 0x3e, 0x82, 0xa0])).message, '文字コードは UTF-8 で保存してください'); // Shift_JIS 等
  assert.equal(refinePrecheck('a.html', enc('<html><head><meta charset="Shift_JIS"></head></html>')).message, '文字コードは UTF-8 で保存してください');
  const ok = refinePrecheck('a.html', Uint8Array.from([0xef, 0xbb, 0xbf, ...enc('<meta charset="utf-8"><p>あ</p>')]));
  assert.equal(ok.ok, true);
  assert.equal(ok.text, '<meta charset="utf-8"><p>あ</p>'); // BOM は外す
});

test('書き出しの印 B-6: 別のページ・別の版は拒否・印が無い／元の sha が違うなら確認', () => {
  const now = { rootRevision: 3, pageKey: 'a-home', curSha: H };
  assert.equal(refineMarkCheck({ rootRevision: 3, pageKey: 'a-home', sha: H }, now), 'ok');
  assert.equal(refineMarkCheck({ rootRevision: 3, pageKey: 'a-home', sha: H2 }, now), 'confirm');
  assert.equal(refineMarkCheck(null, now), 'confirm');
  assert.equal(refineMarkCheck({ rootRevision: 3, pageKey: 'a-about', sha: H }, now), 'reject-page');
  assert.equal(refineMarkCheck({ rootRevision: 4, pageKey: 'a-home', sha: H }, now), 'reject-root');
});

test('ページ一覧: 第 0 版は「承認のまま」・戻して同じ sha になれば変更なし', () => {
  const rows = refinePageRows([
    { pageKey: 'a-home', cur: 0, curSha: H, rootSha: H, prevSha: H },
    { pageKey: 'a-about', cur: 2, curSha: H2, rootSha: H, prevSha: H },
    { pageKey: 'a-faq', cur: 3, curSha: H, rootSha: H, prevSha: H },
    { pageKey: 'a-back', cur: 4, curSha: H, rootSha: H, prevSha: H2 }, // 承認版が再承認の版（H2）で、根の版（H）へ戻した＝変わったページ
  ], (k) => k.toUpperCase());
  assert.deepEqual(rows.map((r) => [r.pageKey, r.changed, r.text]), [
    ['a-home', false, '承認のまま'], ['a-about', true, '手直し 2 版'], ['a-faq', false, '手直し 3 版（承認と同じ内容）'], ['a-back', true, '手直し 4 版'],
  ]);
});

test('ack は {pageKey, sha}: 変わったページ全部を今の sha で確認したときだけ依頼できる（手直しが変われば無効）', () => {
  const changed = [{ pageKey: 'a-home', curSha: H }, { pageKey: 'a-about', curSha: H2 }];
  assert.equal(refineAckList(changed, {}), null);
  assert.equal(refineAckList(changed, { 'a-home': H }), null);
  assert.equal(refineAckList(changed, { 'a-home': H, 'a-about': H }), null); // 古い sha の確認は無効
  assert.deepEqual(refineAckList(changed, { 'a-home': H, 'a-about': H2 }), changed);
  assert.equal(refineAckList([], {}), null);
});

test('依頼を押せない理由を文字で出す（隠さない）', () => {
  const base = { usable: true, reason: null, changedCount: 1, unreadable: [], allAcked: true, revisionsLeft: 10 };
  assert.deepEqual(refineRequestBlocks(base), []);
  assert.deepEqual(refineRequestBlocks({ ...base, usable: false, reason: 'build-locked' }), [REFINE_REASON_TEXT['build-locked']]);
  assert.deepEqual(refineRequestBlocks({ ...base, changedCount: 0, allAcked: false }), [REFINE_TEXT.requestNoChanges]);
  assert.deepEqual(refineRequestBlocks({ ...base, unreadable: ['トップ'] }), ['表示できないページがあります: トップ']);
  assert.deepEqual(refineRequestBlocks({ ...base, allAcked: false }), [REFINE_TEXT.requestAckNeeded]);
  assert.deepEqual(refineRequestBlocks({ ...base, revisionsLeft: 0 }), [REFINE_REASON_TEXT['revision-limit']]);
});

test('残りの版: 5 以下だけ「あと n 回」', () => {
  assert.equal(refineRevisionsLeftNote(6), null);
  assert.equal(refineRevisionsLeftNote(5), '再承認の依頼は、あと 5 回までです');
  assert.equal(refineRevisionsLeftNote(0), '新しい版を作れる上限に達しています');
  assert.equal(refineRevisionsLeftNote(null), null);
});

test('失敗の文: 検査コードがあれば種類ごとに出す・通信失敗は「今の手直しは変わっていません」', () => {
  assert.deepEqual(refineFailureLines({ reason: 'unsafe-html', codes: ['script', 'script', 'external-url'], network: false }), [REFINE_CODE_TEXT.script, REFINE_CODE_TEXT['external-url']]);
  assert.deepEqual(refineFailureLines({ reason: 'image-new', codes: [], network: false }), [REFINE_REASON_TEXT['image-new']]);
  assert.deepEqual(refineFailureLines({ reason: null, codes: [], network: true }), [REFINE_TEXT.importNetwork]);
  assert.deepEqual(refineFailureLines({ reason: null, codes: [], network: false }), [REFINE_TEXT.importFailedFallback]);
  assert.match(REFINE_TEXT.importNetwork, /今の手直しは変わっていません/);
});

test('履歴の 1 行の文言', () => {
  assert.equal(refineRevLabel({ k: 2, origin: 'import' }), '手直し 2 版（取り込み）');
  assert.equal(refineRevLabel({ k: 3, origin: 'revert', revertTo: 1 }), '手直し 3 版（1 版へ戻した）');
  assert.equal(refineRevLabel({ k: 4, origin: 'revert', revertTo: 0 }), '手直し 4 版（承認版へ戻した）');
});

test('制作パネル: 依頼中は理由を出す・取り下げは admin と社内の担当だけ（mode に依らない＝P-21）', () => {
  assert.deepEqual(buildRefineGate({ refineRequested: false, role: 'admin', affiliation: 'internal' }), { pending: false, text: 'デザインの変更をお客様が確認中です', canWithdraw: false });
  assert.equal(buildRefineGate({ refineRequested: true, role: 'admin', affiliation: undefined }).canWithdraw, true);
  assert.equal(buildRefineGate({ refineRequested: true, role: 'developer', affiliation: 'internal' }).canWithdraw, true);
  assert.equal(buildRefineGate({ refineRequested: true, role: 'developer', affiliation: 'partner' }).canWithdraw, false);
  assert.equal(buildRefineGate({ refineRequested: true, role: 'client', affiliation: undefined }).canWithdraw, false);
  assert.equal(buildRefineGate({ refineRequested: true, role: 'client', affiliation: undefined }).pending, true);
});

/* ---------- 静的な検査（新しい部品が iframe の枠だけで描く） ---------- */

const walk = (d) => readdirSync(new URL(`../../${d}`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.(ts|tsx)$/.test(e.name) ? [`${d}/${e.name}`] : []));
const NEW_FILES = [...walk('src/features/studioAi/refine'), 'src/live/LiveRefineSection.tsx'];
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('iframe は sandbox="" ＋ CSP の LiveFrame だけ（frameAttrs と同一）', () => {
  const a = frameAttrs('after', '<p>x</p>', 't');
  assert.equal(a.sandbox, '');
  assert.deepEqual(studioAiFrameAttrs('<p>x</p>', 't'), a);
  assert.match(a.srcDoc, /Content-Security-Policy/);
  for (const f of NEW_FILES) assert.doesNotMatch(strip(read(f)), /<iframe|sandbox=/, `${f}: 枠は LiveFrame を使う`);
  assert.match(read('src/features/studioAi/refine/RefinePageView.tsx'), /<LiveFrame [^>]*kind="after"/);
  assert.match(read('src/features/studioAi/refine/RefineImportDialog.tsx'), /<LiveFrame [^>]*kind="after"/);
});

test('新しいコードに dangerouslySetInnerHTML・innerHTML =・DOMParser・Blob URL の表示が 0 件（SO-SEC-HIO-02・03）', () => {
  for (const f of NEW_FILES) {
    const s = strip(read(f));
    assert.doesNotMatch(s, /dangerouslySetInnerHTML/, f);
    assert.doesNotMatch(s, /innerHTML\s*=/, f);
    assert.doesNotMatch(s, /DOMParser/, f);
    assert.doesNotMatch(s, /createObjectURL|blob:/, f);
    assert.doesNotMatch(s, /insertAdjacentHTML|document\.write/, f);
  }
});

test('プレビューは normalizeRefineImport を通った html だけ（SO-SEC-HIO-03）・取り込みの入力は許可キーだけ', () => {
  const s = strip(read('src/features/studioAi/refine/RefineImportDialog.tsx'));
  assert.match(s, /normalizeRefineImport\(/);
  assert.match(s, /studioImageView\(norm\.html/);
  assert.doesNotMatch(s, /LiveFrame html=\{(?!afterView|curView)/);
  const live = strip(read('src/live/LiveRefineSection.tsx'));
  assert.doesNotMatch(live, /buildExportMark|buildExportFile/); // 印の組み立ては buildRefineExport（designRefineRead）だけ
  assert.match(live, /buildRefineExport\(/);
});

test('U10: 手直しの区画は承認済みの表示の中にだけ置く（承認の区画の after）・制作パネルは理由つきで残る', () => {
  const area = read('src/features/studioAi/StudioApprovalArea.tsx');
  assert.match(area, /after\?: ReactNode/);
  assert.match(area, /\{p\.after\}/);
  const page = read('src/live/pages/LiveDesignStudioPage.tsx');
  assert.match(page, /LiveRefineSection/);
  assert.match(page, /status === 'approved' && aiView/);
  const panel = read('src/live/pages/LiveBuildPanel.tsx');
  assert.match(panel, /buildRefineGate\(/);
  assert.match(panel, /REFINE_TEXT\.buildPending|gate\.text/);
  const data = read('src/live/pages/LiveQualityData.tsx');
  assert.match(data, /designRefine/);
});

test('G・J: 制作パネル — 依頼中でも URL の変更はできる（宣言だけ止める）・取り下げの失敗は生の message ではなく分類した文言', () => {
  const panel = read('src/live/pages/LiveBuildPanel.tsx');
  assert.match(panel, /disabled=\{!urlOk \|\| busy \|\| \(gate\.pending && !b\.status\)\}/);
  assert.doesNotMatch(panel, /disabled=\{!urlOk \|\| busy \|\| gate\.pending\}/);
  const at = panel.indexOf("ask === 'refine-withdraw'");
  const block = panel.slice(at, panel.indexOf("ask === 'withdraw'", at));
  assert.match(block, /refineFailureLines\(refineCallFailure\(e\)/);
  assert.doesNotMatch(block, /e\.message/);
});

test('12-15 QA: 手直しの承認後は第 0 版を「最初の承認版」、今の承認版の行に印（見た目だけ）', async () => {
  const { refineHistoryRows } = await import('../../src/features/studioAi/refine/refineUi.ts');
  const revs = [{ k: 1, htmlSha: H2, origin: 'import' }, { k: 2, htmlSha: H, origin: 'revert', revertTo: 0 }, { k: 3, htmlSha: H2, origin: 'revert', revertTo: 1 }];
  const before = refineHistoryRows({ rootSha: H, prevSha: H }, revs);
  assert.equal(before[0].label, REFINE_TEXT.historyBase);
  assert.deepEqual(before.map((r) => r.approved), [false, false, false, false], '承認前は印なし（第 0 版は見出しで「承認のまま」）');
  const after = refineHistoryRows({ rootSha: H, prevSha: H2 }, revs);
  assert.equal(after[0].label, REFINE_TEXT.historyFirstApproved);
  assert.deepEqual(after.map((r) => r.approved), [false, false, false, true], '同じ内容の行のうち一番新しい行だけに印');
  assert.deepEqual(after.map((r) => r.k), [0, 1, 2, 3]);
  assert.match(read('src/features/studioAi/refine/RefinePageView.tsx'), /refineHistoryRows\(p\.page, p\.revs\)/);
});

test('12-15 QA: デモの依頼中は「ポータルに出ています」と言わない', () => {
  assert.match(REFINE_TEXT.pendingDemo, /デモ/);
  assert.match(read('src/features/design/DemoRefineSection.tsx'), /customerVisible: true, demo: true/);
  assert.match(read('src/features/studioAi/refine/RefineRequestArea.tsx'), /p\.pending\.demo \? T\.pendingDemo/);
});

test('D&D の取り込み: 1 つだけ受け付ける（0 個・2 個以上は文言）。ドロップもファイル選択と同じ pick を通す', async () => {
  const { refineDroppedFile } = await import('../../src/features/studioAi/refine/refineUi.ts');
  assert.deepEqual(refineDroppedFile(['a.html']), { ok: true, file: 'a.html' });
  assert.deepEqual(refineDroppedFile([]), { ok: false, message: REFINE_TEXT.importDropOne });
  assert.deepEqual(refineDroppedFile(['a.html', 'b.html']), { ok: false, message: REFINE_TEXT.importDropOne });
  assert.deepEqual(refineDroppedFile(null), { ok: false, message: REFINE_TEXT.importDropOne });
  const dlg = read('src/features/studioAi/refine/RefineImportDialog.tsx');
  assert.match(dlg, /if \(r\.ok\) void pick\(r\.file\)/, 'ドロップの中身の検査は選んだときと同じ');
  assert.match(dlg, /onDrop=\{\(e\) => \{\s*e\.preventDefault\(\);/, 'ブラウザがファイルを開かない');
  assert.ok(!/innerHTML|createObjectURL/.test(dlg), 'ファイルの中身を DOM・Blob URL へ出さない');
});
