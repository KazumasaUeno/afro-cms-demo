// 最終修正（stages 5-8）: laterStageOf 共有・未保存の判定・overlay の重複・履歴ラベル・基本チェックの表記・提案書の空文言・品質の件数・承認の確認
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/finalFix58.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { laterStageOf } from '../../src/shared/stage58/stage.ts';
import { projectStageOf } from '../../functions/src/cms/common.ts';
import { eventLabel, EVENT_LABEL, liveSamePage, mergeOverlayPages, pageIdOfSave, rekeyOverlay, resolvePageId } from '../../src/live/cmsIds.ts';
import { serverSlug, viewSlug } from '../../src/live/pages/LiveCms/slug.ts';
import { liveQualityProgress } from '../../src/live/quality.ts';
import { toDemoReport } from '../../src/live/pages/LiveInsights/reportMap.ts';
import { approvalSteps } from '../../src/features/portal/portalSteps.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const ap = { status: 'approved' };

test('M1: 案件の段階の導出はクライアント（toProject）とサーバー（projectStageOf）で同じ。壊れた要約は無いものとして扱う', () => {
  const doc = { requirements: ap, design: ap, quality: { status: 'completed', done: 1, total: 1 }, operation: { acceptedAt: '2026-12-01T00:00:00Z', diagnosis: { count: 0 } } };
  assert.equal(laterStageOf(doc)?.stage, 'operation');
  assert.equal(projectStageOf(doc), 'operation');
  assert.equal(projectStageOf({ ...doc, operation: { acceptedAt: '2026-12-01T00:00:00Z', diagnosis: { count: 2 } } }), 'improvement');
  assert.equal(projectStageOf({ requirements: ap, design: ap }), '', '要約が無ければ運用ではない');
  assert.equal(projectStageOf({ requirements: ap, design: { status: 'requested' }, quality: { status: 'completed' } }), '', 'デザイン未承認');
  assert.equal(projectStageOf({ requirements: ap, design: ap, build: { status: 'bogus' } }), '', '壊れた build は無いもの');
  assert.equal(projectStageOf({ requirements: ap, design: ap, build: ap, quality: { status: 'requested', done: 1, total: 3 } }), 'quality');
  const m = strip(read('src/live/model.ts'));
  assert.match(m, /laterStageOf\(p\)/);
  assert.match(strip(read('functions/src/cms/common.ts')), /laterStageOf\(p\)/);
});

const page = (o = {}) => ({ id: 'p', type: 'news', title: 'T', slug: '/journal/a', content: '<p>x</p>', seoTitle: '', seoDescription: '', status: 'draft', updatedAt: 'x', authorId: 'm1', ...o });
test('M2: 保存直後に「未保存の変更」と出ない（parentPath はサーバーが持たない・slug・本文の正規化）', () => {
  const draft = page({ parentPath: '/journal', newsCategory: 'お知らせ' });
  const stored = page({ newsCategory: 'お知らせ' }); // サーバーの値には parentPath が無い
  assert.equal(liveSamePage(draft, stored, serverSlug), true);
  assert.equal(liveSamePage(draft, { ...stored, title: 'U' }, serverSlug), false, '題名の変更は検出する');
  assert.equal(liveSamePage(draft, { ...stored, newsCategory: '別' }, serverSlug), false);
  assert.equal(liveSamePage(page({ type: 'page', slug: '/about' }), page({ type: 'page', slug: 'about' }), serverSlug), true, 'slug は「/」の有無を揃えて比べる');
  assert.equal(liveSamePage(page(), page({ slug: '/journal/b' }), serverSlug), false);
  const norm = (h) => h.replace(/<p><\/p>/g, '<p></p>').replace(/\s+/g, '');
  assert.equal(liveSamePage(page({ content: '<p> x </p>' }), page({ content: '<p>x</p>' }), serverSlug, norm), true, '正規化後に同じなら未保存ではない');
  assert.equal(liveSamePage(page({ content: '<p>y</p>' }), page({ content: '<p>x</p>' }), serverSlug, norm), false);
  assert.equal(viewSlug({ slug: 'a', type: 'news', isTop: false }), '/journal/a');
  const e = strip(read('src/features/cms/CmsEditorView.tsx'));
  assert.match(e, /!isSamePage\(draft, stored\)/);
  assert.match(strip(read('src/live/pages/LiveCmsPage.tsx')), /isSamePage=\{isSamePage\}/);
  assert.match(strip(read('src/features/cms/cmsUtils.ts')), /parentPath/, 'demo の samePage は変えない');
});

test('M3: snapshot が応答より先に届いても、同じ種類・slug の実在のページがあれば overlay を出さない（一覧に 2 件出ない）', () => {
  const server = [page({ id: 'pgREAL', slug: '/journal/new' })];
  const overlay = { tmp: { page: page({ id: 'tmp', slug: '/journal/new' }), base: 0 } };
  assert.deepEqual(mergeOverlayPages(server, overlay, { pgREAL: 1 }).map((p) => p.id), ['pgREAL']);
  // 別の slug なら出す・既存ページの保存直後の overlay は従来どおり（同じ id は overlay を優先）
  assert.deepEqual(mergeOverlayPages(server, { tmp: { page: page({ id: 'tmp', slug: '/journal/other' }), base: 0 } }, {}).map((p) => p.id), ['tmp', 'pgREAL']);
  const ex = { pgREAL: { page: page({ id: 'pgREAL', title: 'edited', slug: '/journal/new' }), base: 1 } };
  assert.deepEqual(mergeOverlayPages(server, ex, { pgREAL: 1 }).map((p) => p.title), ['edited']);
  assert.deepEqual(mergeOverlayPages(server, ex, { pgREAL: 2 }).map((p) => p.title), ['T'], 'snapshot が追いついたら overlay は外す');
  // 既存ページ A を別の実在ページ B と同じ slug で保存した直後も、A は一覧から消えない（slug で隠すのは仮 id だけ。レビュー Minor 1）
  const two = [page({ id: 'pgA', slug: '/a' }), page({ id: 'pgB', slug: '/b' })];
  assert.deepEqual(mergeOverlayPages(two, { pgA: { page: page({ id: 'pgA', slug: '/b' }), base: 1 } }, { pgA: 1 }).map((p) => p.id).sort(), ['pgA', 'pgB']);
});

test('9: 作成 → 承認依頼の通し（画面の仮 id → 応答の pageId → 承認依頼は実 id へ）', () => {
  // LiveCmsPage の流れ: onSavePage（仮 id・overlay）→ 応答 → alias・rekey → onSetStatus('review') → send は resolvePageId で宛先を決める
  const alias = {};
  let overlay = { tmp: { page: page({ id: 'tmp' }), base: 0 } };
  const realId = pageIdOfSave({ pageId: 'pgSRV', editSeq: 1 }, 'tmp');
  alias.tmp = realId;
  overlay = rekeyOverlay(overlay, 'tmp', realId);
  assert.deepEqual(Object.keys(overlay), ['pgSRV']);
  assert.equal(resolvePageId(alias, 'tmp'), 'pgSRV', '承認依頼の宛先は実 id');
  assert.equal(mergeOverlayPages([], overlay, {}).length, 1);
  const c = strip(read('src/live/pages/LiveCmsPage.tsx'));
  assert.match(c, /const realId = resolvePageId\(aliasRef\.current, id\);\s*\n\s*const editSeq/);
  assert.match(c, /transitionCmsPage\(\{ projectId: pid, pageId: realId, action, editSeq/);
  assert.match(strip(read('src/features/cms/CmsEditorView.tsx')), /idAlias\?\.\[selectedId\]/);
});

test('M4: 履歴のラベル。functions/src/cms が書く action はすべて日本語になる（システムの予約公開を含む）', () => {
  assert.equal(eventLabel('scheduledPublish'), '予約した日時になったので自動で公開');
  assert.equal(eventLabel('scheduledCancelled'), '予約公開を自動で取り消し');
  assert.equal(eventLabel('delete'), 'ページを削除');
  assert.equal(eventLabel('unknownThing'), '操作', '知らない値を英語のまま出さない');
  const actions = new Set();
  for (const f of readdirSync(path.join(root, 'functions/src/cms')).filter((x) => x.endsWith('.ts'))) {
    for (const m of read(`functions/src/cms/${f}`).matchAll(/action: '([A-Za-z]+)'/g)) actions.add(m[1]);
  }
  for (const a of actions) assert.ok(EVENT_LABEL[a], `ラベルが無い action: ${a}`);
  assert.match(strip(read('src/live/pages/LiveCms/useCmsData.ts')), /eventLabel\(str\(e\.action\)\)/);
});

test('M5: AI の分析が無い診断は「基本チェック」。AI ありは従来どおり', () => {
  const basic = toDemoReport({ id: 'd1-1', cycle: 1, seq: 1, at: '2026-12-01T00:00:00Z', basic: { total: 10, passed: 7 } });
  assert.equal(basic.basicOnly, true);
  assert.equal(basic.score, 70);
  const withAi = toDemoReport({ id: 'd1-2', cycle: 1, seq: 2, at: '2026-12-01T00:00:00Z', basic: { total: 10, passed: 7 }, ai: { score: 80, categories: [], findings: [] } });
  assert.equal(withAi.basicOnly, undefined);
  const v = read('src/features/insights/DiagnosisReportView.tsx');
  assert.match(v, /report\.basicOnly \? '基本チェックのレポート'/);
  assert.match(v, /\{!report\.basicOnly && <AiBadge \/>\}/);
  assert.match(v, /reportKindLabel\(report\)/);
});

test('M6: 提案書が無いときの文言は、お客様向けと担当向けで違う', () => {
  const s = strip(read('src/features/requirements/ProposalView.tsx'));
  assert.match(s, /client \? '提案書はまだ共有されていません' : '提案書はまだ作成されていません'/);
  assert.match(s, /作成するまでお客様には共有されません/);
});

test('M7: 案件詳細の品質の件数は、サーバーの登録簿・要約から。無ければ件数なし（0/110 を出さない）', () => {
  assert.equal(liveQualityProgress(null, undefined, {}), null);
  assert.equal(liveQualityProgress([], 0, {}), null);
  assert.deepEqual(liveQualityProgress(['a', 'b', 'c'], undefined, { a: { client: { at: 'x' } } }), { done: 1, total: 3 });
  assert.deepEqual(liveQualityProgress(null, 25, { a: { client: { at: 'x' } }, b: {} }), { done: 1, total: 25 });
  assert.deepEqual(liveQualityProgress(null, 1, { a: { client: { at: 'x' } }, b: { client: { at: 'y' } } }), { done: 1, total: 1 }, 'done は total を超えない（レビュー Minor 2）');
  // null を渡すと progress を持たない（demo の項目数へ戻らない）。未指定は demo と同じ
  const st = { requirements: { status: 'approved' }, design: {}, sitemap: {}, qualityChecks: {}, projects: [], approvalRequests: {} };
  const q = (o) => approvalSteps(st, o).find((s) => s.key === 'quality');
  assert.equal(q({ qualityProgress: null }).progress, undefined);
  assert.deepEqual(q({ qualityProgress: { done: 2, total: 5 } }).progress, { done: 2, total: 5 });
  assert.ok(q({}).progress.total > 0, 'demo は変えない');
  assert.doesNotMatch(strip(read('src/live/pages/LiveProjectDetailPage.tsx')), /QUALITY_ITEMS/);
});

test('M8: お客様本人の「承認して公開」は確認を挟む（管理者の代理は理由の入力が確認）', () => {
  const c = strip(read('src/live/pages/LivePublishApprovalsPage.tsx'));
  assert.match(c, /if \(role === 'admin'\) \{ setAsk/);
  assert.match(c, /if \(action === 'approvePublish'\) \{ setConfirm\(page\); return; \}/);
  assert.match(c, /<ConfirmDialog[\s\S]*?void send\(page, 'approvePublish', undefined\)/);
  // 確認の前に send を呼ばない: start の中の send は reject だけ
  const start = c.slice(c.indexOf('const start = '), c.indexOf('const renderPreview'));
  assert.ok(start.indexOf('setConfirm(page)') < start.indexOf('void send(page, action, comment)'));
});
