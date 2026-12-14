// デザインスタジオ AI（U6）の画面モデル: 状態の対応・印の権限・sandbox/CSP の固定・印がサイトマップの版・hash に触れないこと（H2・H3・M4）。
// React・Firebase を import しない（純関数と、ファイルの静的な検査）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  STUDIO_AI_FRAME_CSP, STUDIO_AI_FRAME_SANDBOX, STUDIO_AI_STATUS_LABEL, STUDIO_AI_TEXT,
  parseStudioAiLock, parseStudioAiPage, parseStudioAiStyle, parseStudioAiTargets, parseStudioAiVariant, studioAiCheckNote, studioAiTerminalKey, STUDIO_AI_CHECK_CODE_LABEL, STUDIO_AI_CHECK_TEXT,
  saveTargetsInput, startRunInput, studioAiCallError, studioSubmitErrorText, studioAiErrorText, studioAiFrameAttrs, studioAiHtmlRenderable, studioAiNodeOrder,
  studioAiPageRows, studioAiPageState, studioAiRunButtons, studioAiRunExpired, studioAiStale, studioAiTargetAccess, studioAiTargetChange,
} from '../../src/features/studioAi/studioAiUi.ts';
import { PRESENT_AFTER_CSP } from '../../src/shared/ai/presentContract.ts';
import { canonicalSitemapJson } from '../../src/shared/ai/sitemapRules.ts';
import { studioDefaultOn, studioTargetOn } from '../../src/shared/ai/studioAiPage.ts';
import { validateStudioSavedVariant } from '../../src/shared/ai/studioAiSaved.ts';
import { sha256Hex } from '../../src/shared/ai/answersHash.ts';

const readdirSyncDeep = (d) => readdirSync(new URL(`../../${d}`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? readdirSyncDeep(`${d}/${e.name}`) : /\.(ts|tsx)$/.test(e.name) ? [`${d}/${e.name}`] : []));
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const BASIS = { sitemapRevision: 3, nodeHash: 'h1', reqRevision: 2, answersSeq: 5, styleVersion: 1, siteText: 'read' };
const NOW = { sitemapApproved: true, nodeHash: 'h1', reqRevision: 2, answersSeq: 5, styleVersion: 1 };
const page = (o = {}) => ({
  pageKey: 'a-home', status: 'ready', runSeq: 1, basis: BASIS, lastRunJpy: 300,
  variants: Object.fromEntries(['minimal', 'creative', 'premium'].map((id) => [id, { cur: 'a', prev: null, last: 'ready', errorCode: null, leaseUntil: null }])),
  ...o,
});

// ---------- 文書の読み取り（知らない項目・欠けた項目は既定で扱う） ----------
test('parse: 印・案の型・lock・ページ・案の文書。壊れた値は既定に倒す', () => {
  assert.deepEqual(parseStudioAiTargets(undefined), { overrides: {}, seq: 0 });
  assert.deepEqual(parseStudioAiTargets({ overrides: { 'a-x': false, 'b-bad': true, 'a-y': 'yes' }, seq: 4, future: 1 }), { overrides: { 'a-x': false }, seq: 4 });
  assert.equal(parseStudioAiStyle({ version: 2 })?.version, 2);
  assert.equal(parseStudioAiStyle({}), null);
  assert.deepEqual(parseStudioAiLock({ lockUntil: 1000 }), { lockUntil: 1000 });
  assert.deepEqual(parseStudioAiLock({ lockUntil: { toMillis: () => 5 } }), { lockUntil: 5 });
  assert.deepEqual(parseStudioAiLock(null), { lockUntil: null });
  const p = parseStudioAiPage('a-home', { status: 'partial', runSeq: 2, basis: { nodeHash: 'x', siteText: 'failed' }, variants: { minimal: { cur: 'b', last: 'ready' }, creative: { last: 'weird' } }, extra: 1 });
  assert.equal(p.status, 'partial');
  assert.equal(p.basis.nodeHash, 'x');
  assert.equal(p.basis.siteText, 'failed');
  assert.equal(p.variants.minimal.cur, 'b');
  assert.equal(p.variants.creative.last, 'failed'); // 知らない状態は失敗扱い（成功に見せない）
  assert.equal(p.variants.premium, undefined);
  assert.equal(parseStudioAiPage('a-home', { status: 'weird' }), null);
  assert.equal(parseStudioAiPage('bad', { status: 'ready' }), null);
  assert.equal(parseStudioAiVariant({ variant: 'minimal', slot: 'a', html: '<p>', bytes: 3, htmlSha256: 'x' })?.slot, 'a');
  assert.equal(parseStudioAiVariant({ variant: 'minimal', slot: 'c', html: '<p>', bytes: 3, htmlSha256: 'x' }), null);
  assert.equal(parseStudioAiVariant({ variant: 'other', slot: 'a', html: '<p>', bytes: 3, htmlSha256: 'x' }), null);
});

// ---------- 状態の対応（none / running / ready / partial / failed ＋ stale の印） ----------
test('状態: 文書なし=none・各 status がそのまま出る・全部の表示名がある', () => {
  assert.deepEqual(studioAiPageState(null, 0, null, NOW), { status: 'none', stale: false, expired: false });
  for (const s of ['running', 'ready', 'partial', 'failed']) {
    assert.equal(studioAiPageState(page({ status: s, variants: {} }), 0, null, NOW).status, s);
  }
  for (const s of ['none', 'running', 'ready', 'partial', 'failed']) assert.ok(STUDIO_AI_STATUS_LABEL[s], s);
});

test('stale: 該当ページの前提の変化だけ。全体の revision・hash の違い・他ページの変更では stale にしない（AC-13）', () => {
  assert.equal(studioAiStale(BASIS, NOW), false);
  assert.equal(studioAiStale(BASIS, { ...NOW, nodeHash: 'h2' }), true);
  assert.equal(studioAiStale(BASIS, { ...NOW, reqRevision: 3 }), true);
  assert.equal(studioAiStale(BASIS, { ...NOW, answersSeq: 6 }), true);
  assert.equal(studioAiStale(BASIS, { ...NOW, styleVersion: 2 }), true);
  assert.equal(studioAiStale(BASIS, { ...NOW, sitemapApproved: false }), true);
  // サイトマップの版が進んでも（sitemapRevision は記録だけ）、そのページが同じなら stale ではない
  assert.equal(studioAiStale({ ...BASIS, sitemapRevision: 1 }, NOW), false);
  // 今の値が未読み込み（null）・生成時に値が無い項目は比べない
  assert.equal(studioAiStale(BASIS, { ...NOW, nodeHash: null, answersSeq: null }), false);
  assert.equal(studioAiStale({ ...BASIS, styleVersion: null }, { ...NOW, styleVersion: 4 }), false);
  assert.equal(studioAiPageState(page(), 0, null, { ...NOW, nodeHash: 'zz' }).stale, true);
});

test('lease 切れ: 実行中のまま期限を過ぎたら、文書が変わらなくても失敗で出す（AC-21）', () => {
  const run = (leases) => page({ status: 'running', variants: Object.fromEntries(['minimal', 'creative', 'premium'].map((id, i) => [id, { cur: null, prev: null, last: 'generating', errorCode: null, leaseUntil: leases[i] }])) });
  assert.equal(studioAiRunExpired(run([1000, 2000, 3000]), 2500, null), false); // 最大の lease（3000）までは実行中
  assert.equal(studioAiRunExpired(run([1000, 2000, 3000]), 3001, null), true);
  const s = studioAiPageState(run([1, 1, 1]), 10, null, NOW);
  assert.deepEqual({ status: s.status, expired: s.expired }, { status: 'failed', expired: true });
  // 案に lease が無い（brief 段）ときは案件の lock
  const brief = page({ status: 'running', variants: {} });
  assert.equal(studioAiRunExpired(brief, 100, 200), false);
  assert.equal(studioAiRunExpired(brief, 300, 200), true);
  assert.equal(studioAiRunExpired(brief, 300, null), false);
  // 実行中でなければ対象外
  assert.equal(studioAiRunExpired(page({ status: 'ready' }), 9e15, 1), false);
});

test('失敗コードと callable エラーの文言', () => {
  assert.match(studioAiErrorText('lease-expired'), /時間内/);
  assert.match(studioAiErrorText('anything-else'), /作れませんでした/);
  assert.match(studioAiErrorText(null), /作れませんでした/);
  assert.match(studioAiCallError({ code: 'functions/failed-precondition', message: 'page-running' }), /作成中/);
  assert.match(studioAiCallError({ code: 'functions/permission-denied', message: 'x' }), /管理者/);
  assert.match(studioAiCallError({ details: { reason: 'project-busy' } }), /他のページ/);
  assert.match(studioAiCallError({ code: 'functions/invalid-argument', message: 'invalid', details: { field: 'scope', code: 'nothing-to-retry', count: 1 } }), /やり直す案はありません/);
  assert.match(studioAiCallError({ code: 'functions/resource-exhausted', details: { reason: 'cap-stitch-month' } }), /上限/);
  assert.match(studioAiCallError(new Error('boom')), /接続/);
  assert.match(studioAiCallError(null), /接続/);
});

// ---------- 印の権限（H3・AC-03） ----------
test('印の権限: 管理者と社内の担当開発者だけ編集。協力会社は見るだけ。お客様・無効のとき・フラグ off は出さない', () => {
  const a = (o) => studioAiTargetAccess({ role: 'admin', archived: false, enabled: true, canEditTargets: true, ...o });
  assert.equal(a({}), 'edit');
  assert.equal(a({ role: 'developer', affiliation: 'internal' }), 'edit');
  assert.equal(a({ role: 'developer' }), 'edit'); // affiliation 未設定は社内（session の型どおり）
  assert.equal(a({ role: 'developer', affiliation: 'partner' }), 'view');
  assert.equal(a({ role: 'client' }), 'hidden');
  assert.equal(a({ role: 'unknown' }), 'hidden');
  assert.equal(a({ enabled: false }), 'hidden');
  assert.equal(a({ role: 'developer', enabled: false }), 'hidden');
  assert.equal(a({ canEditTargets: false }), 'view'); // サーバーの応答が編集不可なら見るだけ
  assert.equal(a({ archived: true }), 'view');
  assert.equal(a({ role: 'developer', archived: true }), 'view');
});

test('印の変更: 既定と同じ値は null（既定へ戻す）。既定と違う値だけ送る', () => {
  assert.deepEqual(studioAiTargetChange('page', 'a-x', true), { pageKey: 'a-x', on: true });
  assert.deepEqual(studioAiTargetChange('page', 'a-x', false), { pageKey: 'a-x', on: null });
  assert.deepEqual(studioAiTargetChange('home', 'a-home', false), { pageKey: 'a-home', on: false });
  assert.deepEqual(studioAiTargetChange('cta', 'a-c', true), { pageKey: 'a-c', on: null });
  assert.deepEqual(studioAiTargetChange('weird', 'a-c', true), { pageKey: 'a-c', on: true }); // 知らない kind の既定は off
  // 既定は kind から（共有の関数）。overrides が無ければ既定
  assert.equal(studioTargetOn('home', 'a-home', {}), true);
  assert.equal(studioTargetOn('page', 'a-x', { 'a-x': true }), true);
  assert.equal(studioDefaultOn('page'), false);
});

// ---------- 生成・削除ボタン（admin だけ。押せない理由） ----------
test('生成ボタン: 管理者だけ。出す・押せない理由・作り直し・失敗だけやり直し・削除', () => {
  const none = { status: 'none', stale: false, expired: false };
  const base = { role: 'admin', archived: false, enabled: true, canGenerate: true, sitemapApproved: true, targetOn: true, state: none, anyRunning: false, busy: false, nodeExists: true };
  const f = (o) => studioAiRunButtons({ ...base, ...o });
  assert.deepEqual({ show: f({}).show, disabled: f({}).disabled, kind: f({}).kind, del: f({}).canDelete }, { show: true, disabled: false, kind: 'create', del: false });
  assert.equal(f({ role: 'developer' }).show, false);
  assert.equal(f({ role: 'client' }).show, false);
  assert.equal(f({ enabled: false }).show, false);
  assert.match(f({ archived: true }).reason, /保管/);
  assert.equal(f({ canGenerate: false }).disabled, true);
  assert.match(f({ sitemapApproved: false }).reason, /承認/);
  assert.match(f({ targetOn: false }).reason, /オン/);
  assert.match(f({ nodeExists: false }).reason, /サイトマップにない/);
  assert.match(f({ anyRunning: true }).reason, /他のページ/);
  assert.equal(f({ busy: true }).disabled, true);
  const ready = { status: 'ready', stale: false, expired: false };
  assert.deepEqual({ kind: f({ state: ready }).kind, del: f({ state: ready }).canDelete, retry: f({ state: ready }).canRetryFailed }, { kind: 'recreate', del: true, retry: false });
  assert.equal(f({ state: { status: 'partial', stale: false, expired: false } }).canRetryFailed, true);
  assert.equal(f({ state: { status: 'partial', stale: true, expired: false } }).canRetryFailed, false); // 前提が変わったら全部作り直し
  const running = f({ state: { status: 'running', stale: false, expired: false } });
  assert.equal(running.disabled, true);
  assert.equal(running.canDelete, false);
  assert.equal(f({ state: { status: 'failed', stale: false, expired: true } }).disabled, false); // lease 切れは作り直せる
  // 印 off のページの既存の案は見られる・消せる（AC-09）
  assert.equal(f({ targetOn: false, state: ready }).canDelete, true);
});

test('callable の入力の形: startStudioAiRun・saveStudioAiTargets', () => {
  assert.deepEqual(startRunInput({ projectId: 'p', pageKey: 'a-x', requestId: 'r'.repeat(16), scope: 'failed', sitemapRevision: 3, styleVersion: null }),
    { projectId: 'p', pageKey: 'a-x', requestId: 'r'.repeat(16), scope: 'failed', expect: { sitemapRevision: 3, styleVersion: null } });
  assert.deepEqual(Object.keys(saveTargetsInput('p', 2, [{ pageKey: 'a-x', on: null }])), ['projectId', 'expectSeq', 'changes']);
  assert.ok(/^[A-Za-z0-9_-]{16,64}$/.test(crypto.randomUUID())); // requestId に使う UUID が契約の形
});

// ---------- ページ一覧 ----------
const AFTER = {
  nodes: [
    { id: 'a-p1', data: { label: 'サービス', path: '/service', kind: 'section' } },
    { id: 'a-home', data: { label: 'トップ', path: '/', kind: 'home' } },
    { id: 'a-p2', data: { label: '会社概要', path: '/about', kind: 'page' } },
    { id: 'a-p3', data: { label: 'お問い合わせ', path: '/contact', kind: 'cta' } },
    { id: 'a-p4', data: { label: '詳細', path: '/service/x', kind: 'page' } },
  ],
  edges: [{ source: 'a-home', target: 'a-p1' }, { source: 'a-p1', target: 'a-p4' }, { source: 'a-home', target: 'a-p2' }, { source: 'a-home', target: 'a-p3' }],
};
test('ページ一覧: トップから接続順・印 on だけ。対象外・マップ外は既存の AI 案があるものだけ', () => {
  assert.deepEqual(studioAiNodeOrder(AFTER), ['a-home', 'a-p1', 'a-p4', 'a-p2', 'a-p3']);
  const rows = studioAiPageRows(AFTER, {}, []);
  assert.deepEqual(rows.map((r) => r.pageKey), ['a-home', 'a-p1', 'a-p3']); // page（a-p2・a-p4）は既定 off
  assert.ok(rows.every((r) => r.target === 'on'));
  const rows2 = studioAiPageRows(AFTER, { 'a-p2': true, 'a-p1': false }, ['a-p1', 'a-gone']);
  assert.deepEqual(rows2.map((r) => [r.pageKey, r.target]), [['a-home', 'on'], ['a-p1', 'off'], ['a-p2', 'on'], ['a-p3', 'on'], ['a-gone', 'orphan']]);
  // 承認版が無い（null）: 既存の AI 案だけをマップ外として出す
  assert.deepEqual(studioAiPageRows(null, {}, ['a-home']).map((r) => [r.pageKey, r.target]), [['a-home', 'orphan']]);
  assert.deepEqual(studioAiPageRows(null, {}, []), []);
});

// ---------- 表示の固定（H2・T-08 C-08d/e・T-09 C-09c） ----------
test('案の iframe: sandbox は空文字・CSP は PRESENT_AFTER_CSP・allow-* が無い', () => {
  assert.equal(STUDIO_AI_FRAME_SANDBOX, '');
  assert.equal(STUDIO_AI_FRAME_CSP, PRESENT_AFTER_CSP);
  const a = studioAiFrameAttrs('<!doctype html><html><head></head><body><p>x</p></body></html>', 't');
  assert.equal(a.sandbox, '');
  assert.equal(a.referrerPolicy, 'no-referrer');
  assert.ok(a.srcDoc.includes(`<meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`));
  assert.ok(!/allow-/.test(a.sandbox));
  // CSP: スクリプトも外部への接続も許さない
  assert.ok(/default-src 'none'/.test(PRESENT_AFTER_CSP));
  assert.ok(!/script-src/.test(PRESENT_AFTER_CSP) || !/script-src[^;]*('unsafe-inline'|https:)/.test(PRESENT_AFTER_CSP));
  assert.ok(/connect-src 'none'/.test(PRESENT_AFTER_CSP));
  assert.ok(/img-src data:/.test(PRESENT_AFTER_CSP));
});

test('案の表示の経路: LiveFrame（kind="after"）だけ。allow-scripts・allow-same-origin・dangerouslySetInnerHTML を使わない', () => {
  const files = ['src/features/studioAi/StudioAiSectionView.tsx', 'src/live/LiveStudioAiSection.tsx', 'src/features/studioAi/StudioAiTargetToggle.tsx', 'src/features/studioAi/studioAiUi.ts', 'src/live/studioAiApi.ts'];
  for (const f of files) {
    const t = read(f);
    assert.ok(!/allow-scripts|allow-same-origin|allow-popups|allow-top-navigation/.test(t), `${f}: allow-*`);
    assert.ok(!/dangerouslySetInnerHTML|innerHTML|document\.write/.test(t), `${f}: DOM へ直接入れない`);
    assert.ok(!/<iframe|component="iframe"/.test(t), `${f}: iframe は LiveFrame だけ`);
  }
  assert.match(read('src/features/studioAi/StudioAiSectionView.tsx'), /<LiveFrame html=\{v\.html\} kind="after"/);
  // LiveFrame 自身は frameAttrs 経由（sandbox の値は FRAME_SANDBOX）
  const lf = read('src/features/present/live/LiveFrame.tsx');
  assert.match(lf, /frameAttrs\(kind, html, title\)/);
  assert.match(lf, /sandbox=\{a\.sandbox\}/);
  assert.ok(!/allow-/.test(lf));
});

test('案の HTML: 保存形の検査を通らないもの・script を含むものは出さない', async () => {
  const good = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><style>p{color:#333}</style></head><body><p>こんにちは</p></body></html>`;
  const doc = async (html, over = {}) => ({ variant: 'minimal', slot: 'a', html, bytes: new TextEncoder().encode(html).length, htmlSha256: await sha256Hex(html), ...over });
  assert.equal((await validateStudioSavedVariant(await doc(good))).ok, true);
  assert.equal(studioAiHtmlRenderable(good), true);
  const bad = good.replace('<p>', '<script>alert(1)</script><p>');
  assert.equal(studioAiHtmlRenderable(bad), false);
  const r = await validateStudioSavedVariant(await doc(bad));
  assert.equal(r.ok, false);
  assert.ok(r.codes.includes('script'));
  // 保存後に改ざんされた（hash が合わない）
  assert.ok((await validateStudioSavedVariant(await doc(good, { htmlSha256: 'x' }))).codes.includes('hash-mismatch'));
  // 外部への接続先・on* 属性
  assert.equal((await validateStudioSavedVariant(await doc(good.replace('<p>', '<img src="https://evil.example/x.png" onerror="x()"><p>')))).ok, false);
  assert.equal(studioAiHtmlRenderable(''), false);
});

// ---------- 印はサイトマップの版・hash に触れない（H3） ----------
test('印の切り替えの前後で、サイトマップの文書・contentHash は同じ（印は別の文書。送る値にサイトマップは入らない）', () => {
  const sitemap = { before: { nodes: [], edges: [] }, after: AFTER.nodes.length ? { nodes: AFTER.nodes.map((n, i) => ({ id: n.id, position: { x: i, y: i }, data: n.data })), edges: AFTER.edges.map((e) => ({ id: `${e.source}-${e.target}`, ...e })) } : { nodes: [], edges: [] }, devComment: { text: 'c', at: '2026-12-11T00:00:00.000Z', byName: 'x' } };
  const hash = () => createHash('sha256').update(canonicalSitemapJson(sitemap)).digest('hex');
  const snapshot = JSON.stringify(sitemap);
  const before = hash();
  // 印の切り替え: 変更の値と送る入力を作り、overrides を更新する（サイトマップの文書は引数に取らない）
  let overrides = {};
  for (const [kind, key, next] of [['page', 'a-p2', true], ['home', 'a-home', false], ['page', 'a-p2', false]]) {
    const ch = studioAiTargetChange(kind, key, next);
    const input = saveTargetsInput('p', 0, [ch]);
    assert.deepEqual(Object.keys(input), ['projectId', 'expectSeq', 'changes']);
    assert.ok(!('sitemap' in input) && !('after' in input) && !('revision' in input) && !('contentHash' in input));
    overrides = ch.on === null ? Object.fromEntries(Object.entries(overrides).filter(([k]) => k !== key)) : { ...overrides, [key]: ch.on };
  }
  assert.deepEqual(overrides, { 'a-home': false });
  assert.equal(JSON.stringify(sitemap), snapshot);
  assert.equal(hash(), before);
});

test('印の部品はサイトマップの保存経路を import しない。書き込みは saveStudioAiTargets だけ（静的）', () => {
  for (const f of ['src/live/studioAiTargets.tsx', 'src/features/studioAi/StudioAiTargetToggle.tsx', 'src/live/studioAiApi.ts', 'src/live/LiveStudioAiSection.tsx']) {
    const t = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // コメントは除く
    assert.ok(!/setSitemap|sitemapSig|saveSitemapEdits|useLiveSitemapActions|useLiveSitemap\b|SitemapConflictError|'\.\/repositories'|'\.\.\/repositories'/.test(t), `${f}: サイトマップの保存経路`);
  }
  const hook = read('src/live/studioAiTargets.tsx');
  assert.match(hook, /saveStudioAiTargets\(saveTargetsInput\(/);
  // 承認でロックされていても動く: 印は locked を見ない（SitemapView の locked は図の編集用で、印の部品は locked の分岐の外）
  const view = read('src/features/sitemap/SitemapView.tsx');
  assert.match(view, /\{source\.pageAiToggle\?\.\(variant, selected\.id, selected\.data\.kind\)\}/);
  assert.ok(!/locked[^\n]*pageAiToggle|pageAiToggle[^\n]*locked/.test(view));
  // Firestore へ直接書かない
  assert.ok(!/setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction/.test(read('src/live/studioAiApi.ts')));
});

// ---------- demo は変えない（M4） ----------
test('demo: 印・AI 区画を渡さない（pageAiToggle は live のサイトマップ画面だけ。demo の画面は studioAi を import しない）', () => {
  assert.ok(!/pageAiToggle|studioAi|StudioAi/.test(read('src/features/sitemap/SitemapPage.tsx')));
  assert.ok(!/studioAi|StudioAi/.test(read('src/features/design/DesignStudioView.tsx')));
  // NC-SO-7（仕様変更 2026-12-13）: demo のデザインスタジオは本番と同じ AI 区画・承認の区画の部品を、見本のデータで描く（通信しない）。
  // 旧スタジオの View は studioAi を知らないまま。demo の入れ物は Firebase・live・callable を import しない
  const demoStudio = read('src/features/design/DesignStudioPage.tsx');
  assert.match(demoStudio, /StudioAiSectionView/);
  assert.match(demoStudio, /StudioApprovalArea/);
  assert.ok(!/@\/live\/|firebase|httpsCallable|studioAiApi/.test(demoStudio));
  assert.match(read('src/live/pages/LiveSitemapPage.tsx'), /pageAiToggle,/);
  // 仕様変更（AC-SO-01）: スタジオは旧スタジオ（DesignStudioView）を持たない。AI 区画と承認の区画（renderApproval）を LiveStudioAiSection が出す
  assert.match(read('src/live/pages/LiveDesignStudioPage.tsx'), /<LiveStudioAiSection/);
  assert.match(read('src/live/pages/LiveDesignStudioPage.tsx'), /renderApproval=\{renderApproval\}/);
  // SitemapView 側は slot が無ければ何も描かない（optional chaining）
  assert.match(read('src/features/sitemap/SitemapView.tsx'), /pageAiToggle\?: \(/);
});

test('文言: Stitch 側のデータは消えないことを出す（C-13d・AC-45）', () => {
  assert.match(STUDIO_AI_TEXT.stitchRemains, /Stitch/);
  assert.match(STUDIO_AI_TEXT.stitchRemains, /消えません/);
  assert.ok(read('src/live/LiveStudioAiSection.tsx').includes('T.stitchRemains'));
  assert.ok(read('src/features/studioAi/StudioAiSectionView.tsx').includes('T.stitchRemains'));
});

// ---------- 案件の AI 案の一括削除（MEDIUM-1）: 入口は管理者だけ・案件の ID を入力したときだけ実行できる ----------
import { studioAiCanPurge, studioAiPurgeConfirmOk } from '../../src/features/studioAi/studioAiUi.ts';
test('purge UI: 管理者だけ・ID の完全一致（前後の空白は無視）だけ実行できる・文言と配線', () => {
  assert.equal(studioAiCanPurge('admin'), true);
  for (const r of ['developer', 'client', 'none', '']) assert.equal(studioAiCanPurge(r), false, r);
  assert.equal(studioAiPurgeConfirmOk('p1', 'p1'), true);
  assert.equal(studioAiPurgeConfirmOk('  p1 ', 'p1'), true);
  for (const t of ['', 'p', 'P1', 'p12', 'p1 x', 'はい']) assert.equal(studioAiPurgeConfirmOk(t, 'p1'), false, t);
  assert.equal(studioAiPurgeConfirmOk('', ''), false);
  assert.equal(STUDIO_AI_TEXT.purgeButton, 'この案件の AI デザイン案をすべて削除');
  const api = read('src/live/studioAiApi.ts');
  assert.match(api, /call<unknown>\('purgeStudioAiProject', \{ projectId, confirm \}\)/);
  const sec = read('src/live/LiveStudioAiSection.tsx');
  assert.match(sec, /studioAiCanPurge\(role\)/); assert.match(sec, /studioAiPurgeConfirmOk\(typed, pid\)/);
  assert.match(sec, /purgeStudioAiProject\(pid, typed\.trim\(\)\)/);
});

// ---- AC-29: 今月の使用量（parse・80%/100% の閾値・生成ボタンの無効） ----
import { parseStudioAiUsage, studioAiStitchLevel } from '../../src/features/studioAi/studioAiUi.ts';

test('AC-29 parseStudioAiUsage: monthJpy・stitch を読む。形が違えば null。天井が無ければ定数 300', () => {
  assert.deepEqual(parseStudioAiUsage({ monthJpy: 1234, stitch: { month: '2026-12', total: 10, studio: 4, ceiling: 300 } }), { monthJpy: 1234, stitch: { total: 10, studio: 4, ceiling: 300 } });
  assert.deepEqual(parseStudioAiUsage({ monthJpy: 0, stitch: { total: 1, studio: 0 } }), { monthJpy: 0, stitch: { total: 1, studio: 0, ceiling: 300 } });
  assert.deepEqual(parseStudioAiUsage({ monthJpy: null, stitch: null }), { monthJpy: null, stitch: null });
  assert.deepEqual(parseStudioAiUsage(null), { monthJpy: null, stitch: null });
  assert.deepEqual(parseStudioAiUsage({ monthJpy: -1, stitch: { total: '5', studio: 1 } }), { monthJpy: null, stitch: null });
  assert.equal(parseStudioAiUsage({ stitch: { total: 1, studio: 0, ceiling: 0 } }).stitch.ceiling, 300);
});

test('AC-29 閾値: 79=ok / 80=warn / 99=warn / 100=full / 超過=full / 値なし=ok', () => {
  const lv = (total) => studioAiStitchLevel({ total, studio: 0, ceiling: 100 });
  assert.equal(lv(79), 'ok'); assert.equal(lv(80), 'warn'); assert.equal(lv(99), 'warn'); assert.equal(lv(100), 'full'); assert.equal(lv(150), 'full');
  assert.equal(studioAiStitchLevel({ total: 239, studio: 0, ceiling: 300 }), 'ok');
  assert.equal(studioAiStitchLevel({ total: 240, studio: 0, ceiling: 300 }), 'warn');
  assert.equal(studioAiStitchLevel({ total: 300, studio: 0, ceiling: 300 }), 'full');
  assert.equal(studioAiStitchLevel(null), 'ok');
});

test('AC-29 生成ボタン: stitchFull で無効＋理由、通常は有効、admin 以外は出さない', () => {
  const base = { role: 'admin', archived: false, enabled: true, canGenerate: true, sitemapApproved: true, targetOn: true, state: { status: 'none', stale: false, expired: false }, anyRunning: false, busy: false, nodeExists: true };
  const full = studioAiRunButtons({ ...base, stitchFull: true });
  assert.equal(full.show, true); assert.equal(full.disabled, true); assert.equal(full.reason, STUDIO_AI_TEXT.usageFullReason);
  const ok = studioAiRunButtons({ ...base, stitchFull: false });
  assert.equal(ok.disabled, false); assert.equal(ok.reason, null);
  assert.equal(studioAiRunButtons({ ...base }).disabled, false);
  assert.equal(studioAiRunButtons({ ...base, role: 'developer', stitchFull: true }).show, false);
  assert.equal(STUDIO_AI_TEXT.usageStitch(12, 300, 5), '今月の Stitch 使用 12 / 300（うちスタジオ 5）');
});

// ---------- Claude チェックの指摘（REQ §11.8）・使用量の取り直しの合図（AC-29） ----------
const VD = { variant: 'minimal', slot: 'a', html: '<p>', bytes: 3, htmlSha256: 'x' };
test('parseStudioAiVariant: worker が保存した checkStatus / checkCodes / check を読む。無ければ「未実施」', () => {
  const v = parseStudioAiVariant({ ...VD, checkStatus: 'ok', checkCodes: ['partial', 'unknown-facts', 5], check: { reflects: 'partial', concerns: ['c1'], unknownFacts: ['月給30万円'] } });
  assert.equal(v.checkStatus, 'ok'); assert.deepEqual(v.checkCodes, ['partial', 'unknown-facts']);
  assert.deepEqual(v.check, { reflects: 'partial', concerns: ['c1'], unknownFacts: ['月給30万円'] });
  const f = parseStudioAiVariant({ ...VD, checkStatus: 'failed', checkCodes: [], check: null });
  assert.equal(f.checkStatus, 'failed'); assert.equal(f.check, null);
  const old = parseStudioAiVariant(VD);
  assert.equal(old.checkStatus, null); assert.deepEqual(old.checkCodes, []); assert.equal(old.check, null);
  assert.equal(parseStudioAiVariant({ ...VD, checkStatus: 'weird' }).checkStatus, null);
});
test('studioAiCheckNote: 失敗・未実施は warn（成功に見せない）／指摘なしだけ ok／コードは日本語の文言', () => {
  assert.deepEqual(studioAiCheckNote({ checkStatus: 'failed', checkCodes: [], check: null }), { tone: 'warn', summary: [STUDIO_AI_CHECK_TEXT.failed], items: [], toggle: null, lines: [STUDIO_AI_CHECK_TEXT.failed] });
  assert.deepEqual(studioAiCheckNote({ checkStatus: null, checkCodes: [], check: null }), { tone: 'warn', summary: [STUDIO_AI_CHECK_TEXT.notDone], items: [], toggle: null, lines: [STUDIO_AI_CHECK_TEXT.notDone] });
  assert.equal(studioAiCheckNote({ checkStatus: 'ok', checkCodes: [], check: { reflects: 'ok', concerns: [], unknownFacts: [] } }).tone, 'ok');
  const n = studioAiCheckNote({ checkStatus: 'ok', checkCodes: ['partial', 'unknown-facts', 'zzz'], check: { reflects: 'partial', concerns: ['a'], unknownFacts: ['b'] } });
  assert.equal(n.tone, 'warn');
  assert.ok(n.lines.includes(STUDIO_AI_CHECK_CODE_LABEL.partial) && n.lines.includes(STUDIO_AI_CHECK_CODE_LABEL['unknown-facts']));
  assert.ok(n.lines.includes(STUDIO_AI_CHECK_TEXT.unknownCode), '知らないコードは汎用の文言（コード文字列を見せない）');
  assert.ok(!n.lines.some((l) => l.includes('zzz')));
  assert.ok(n.lines.includes('気になる点：a') && n.lines.includes('入力に無い内容：b'));
  assert.deepEqual(n.items, ['気になる点：a', '入力に無い内容：b'], '個別の指摘は折りたたみ側');
  assert.equal(n.toggle, '気になる点 1 件・入力に無い内容 1 件を見る');
  assert.ok(n.summary.includes(STUDIO_AI_CHECK_CODE_LABEL['unknown-facts']) && !n.summary.includes('気になる点：a'), '要約だけ常に見せる');
  assert.match(STUDIO_AI_CHECK_CODE_LABEL['unknown-facts'], /^入力に無い内容（数字・制度・連絡先など）.*公開前に事実か確認/);
  assert.ok(!Object.values(STUDIO_AI_CHECK_CODE_LABEL).join('').includes('数字・連絡先（給与'));
  assert.equal(studioAiCheckNote({ checkStatus: 'ok', checkCodes: [], check: { reflects: 'ok', concerns: [], unknownFacts: ['x'] } }).toggle, '入力に無い内容 1 件を見る');
  for (const l of Object.values(STUDIO_AI_CHECK_CODE_LABEL)) assert.match(l, /[ぁ-ん]/);
});
test('studioAiTerminalKey: 作成中は含めず、runSeq・状態が変わると変わる（取り直しの合図）', () => {
  const a = [{ pageKey: 'a-home', runSeq: 1, status: 'running' }];
  const k0 = studioAiTerminalKey(a);
  assert.equal(k0, '');
  const k1 = studioAiTerminalKey([{ pageKey: 'a-home', runSeq: 1, status: 'ready' }]);
  assert.notEqual(k1, k0);
  assert.notEqual(studioAiTerminalKey([{ pageKey: 'a-home', runSeq: 2, status: 'ready' }]), k1);
  assert.notEqual(studioAiTerminalKey([{ pageKey: 'a-home', runSeq: 1, status: 'failed' }]), k1);
  assert.equal(studioAiTerminalKey([{ pageKey: 'b', runSeq: 1, status: 'ready' }, { pageKey: 'a', runSeq: 1, status: 'ready' }]), studioAiTerminalKey([{ pageKey: 'a', runSeq: 1, status: 'ready' }, { pageKey: 'b', runSeq: 1, status: 'ready' }]));
});
test('useStudioAiStatus: タブが見える状態に戻る・窓にフォーカスが戻るときも取り直す（間引きあり・定期の取得なし。静的検査）', () => {
  const api = readFileSync(new URL('../../src/live/studioAiApi.ts', import.meta.url), 'utf8');
  const body = api.slice(api.indexOf('export function useStudioAiStatus'), api.indexOf('const EMPTY_TARGETS'));
  assert.match(body, /addEventListener\('visibilitychange'/); assert.match(body, /visibilityState === 'visible'/);
  assert.match(body, /addEventListener\('focus'/); assert.match(body, /setTimeout\(/);
  assert.match(body, /removeEventListener\('visibilitychange'/); assert.match(body, /removeEventListener\('focus'/);
  assert.match(body, /\[projectId, wanted, refreshKey, visitKey\]/);
  assert.doesNotMatch(body, /setInterval/);
});
test('useStudioAiStatus: refreshKey（月＋作成の終わり）で取り直す・失敗は前の値を残す（静的検査）', () => {
  const api = readFileSync(new URL('../../src/live/studioAiApi.ts', import.meta.url), 'utf8');
  assert.match(api, /useStudioAiStatus\(projectId: string, wanted: boolean, refreshKey = ''\)/);
  assert.match(api, /\[projectId, wanted, refreshKey, visitKey\]/);
  const sec = readFileSync(new URL('../../src/live/LiveStudioAiSection.tsx', import.meta.url), 'utf8');
  assert.match(sec, /presentMonthKey\(Date\.now\(\)\)/);
  assert.match(sec, /useStudioAiStatus\(pid, wanted, refreshKey\)/);
});

test('U7/U8: 失敗コード ai-names-unavailable は専用の文言（汎用に落とさない・コードは出さない）。design-locked の理由も文言がある', () => {
  const t = studioAiErrorText('ai-names-unavailable');
  assert.notEqual(t, studioAiErrorText('anything-else'));
  assert.match(t, /登録|名前|確認/);
  assert.doesNotMatch(t, /ai-names-unavailable/);
  assert.match(studioSubmitErrorText({ code: 'functions/failed-precondition', details: { reason: 'design-locked' } }), /承認を依頼中または承認済み/);
});

// ---------- U7: 画像の配線（AC-I-12・AC-I-18。ラベルは 3 か所・imageNotes は社内だけ） ----------
import { STUDIO_AI_IMAGE_LABEL, studioImageView } from '../../src/features/studioAi/studioImages.ts';
import { STUDIO_AI_IMAGE_NOTE_TEXT, studioAiImageNoteLines } from '../../src/features/studioAi/studioAiUi.ts';

const SHA_A = 'a'.repeat(64), SHA_B = 'b'.repeat(64);
const loadedImg = (sha, source) => ({ sha, dataUrl: 'data:image/png;base64,AAAA', mime: 'image/png', w: 10, h: 10, role: 'photo', source });
const IMG_HTML = (sha) => `<html><body><img data-pimg="${sha}" src="data:," alt="x"></body></html>`;

test('U7 AC-I-12: ラベルは読めて検査を通った source=stitch の画像を使う案だけ（site だけ・読めない・画像なしは出ない）', () => {
  assert.equal(studioImageView(IMG_HTML(SHA_A), new Map([[SHA_A, loadedImg(SHA_A, 'stitch')]])).label, STUDIO_AI_IMAGE_LABEL);
  assert.equal(STUDIO_AI_IMAGE_LABEL, 'イメージ画像（AI 生成）を含みます');
  assert.equal(studioImageView(IMG_HTML(SHA_A), new Map([[SHA_A, loadedImg(SHA_A, 'site')]])).label, null);
  assert.equal(studioImageView(IMG_HTML(SHA_A), new Map()).label, null, '読めていない間は出さない');
  assert.equal(studioImageView(IMG_HTML(SHA_A), undefined).label, null);
  assert.equal(studioImageView('<html><body><p>x</p></body></html>', new Map([[SHA_B, loadedImg(SHA_B, 'stitch')]])).label, null, '参照が無い案');
});

test('U7 AC-I-18: 画像の参照が無い既存の案・版は HTML がそのまま（差し込みで変わらない）', () => {
  const old = '<!DOCTYPE html><html><body><h1>既存</h1><img src="data:," alt="x"></body></html>';
  assert.equal(studioImageView(old, new Map()).html, old);
  const v = studioImageView(IMG_HTML(SHA_A), new Map([[SHA_A, loadedImg(SHA_A, 'stitch')]]));
  assert.ok(v.html.includes('data:image/png;base64,AAAA'), '読めた画像は差し込まれる');
  assert.ok(!v.html.includes('data-pimg="' + SHA_B));
});

test('U7: 3 か所（作業中・承認欄・ポータル）が同じ入り口 studioImageView でラベルを出す', () => {
  const work = read('src/features/studioAi/StudioAiSectionView.tsx');
  const ver = read('src/features/studioAi/StudioApprovalArea.tsx');
  const portal = read('src/features/portal/PortalAiDesignSection.tsx');
  assert.match(work, /studio-ai-image-label-/);
  assert.match(ver, /studioImageView\(/); assert.match(ver, /studio-version-image-label-/);
  assert.match(portal, /studioImageView\(/); assert.match(portal, /portal-ai-image-label-/);
  assert.match(read('src/live/LiveStudioAiSection.tsx'), /studioImageView\(/);
});

test('U7: imageNotes は社内の作業中の案だけ。承認欄・ポータル・お客様の経路に無い。知らないコードは捨てる', () => {
  const v = parseStudioAiVariant({ variant: 'minimal', slot: 'a', html: '<p>x</p>', bytes: 8, htmlSha256: 'h', imageNotes: ['site-partial', 'evil<script>', 7, 'site-partial', 'save-failed'] });
  assert.deepEqual(v.imageNotes, ['site-partial', 'save-failed']);
  assert.deepEqual(parseStudioAiVariant({ variant: 'minimal', slot: 'a', html: '<p>x</p>', bytes: 8, htmlSha256: 'h' }).imageNotes, []);
  assert.deepEqual(studioAiImageNoteLines(['site-failed']), [STUDIO_AI_IMAGE_NOTE_TEXT['site-failed']]);
  assert.deepEqual(studioAiImageNoteLines(undefined), []);
  for (const f of ['src/features/studioAi/StudioApprovalArea.tsx', 'src/features/portal/PortalAiDesignSection.tsx', 'src/live/pages/PortalApprovalPage.tsx', 'src/features/portal/PortalApprovalParts.tsx', 'src/live/aiVersionApi.ts']) {
    assert.equal(/imageNotes|studioAiImageNoteLines|STUDIO_AI_IMAGE_NOTE_TEXT/.test(read(f)), false, f);
  }
  assert.match(read('src/features/studioAi/StudioAiSectionView.tsx'), /studioAiImageNoteLines\(v\.imageNotes\)/);
});

test('U7 AC-I-13: 画像を足しても srcdoc は LiveFrame kind="after" だけ（dangerouslySetInnerHTML・innerHTML を新規コードに持たない）', () => {
  for (const f of ['src/features/studioAi/studioImages.ts', 'src/features/studioAi/pins/PinsSection.tsx', 'src/features/studioAi/pins/pinDocs.ts', 'src/live/designPinsApi.ts']) {
    assert.equal(/dangerouslySetInnerHTML|innerHTML/.test(read(f)), false, f);
  }
  assert.match(read('src/features/studioAi/StudioApprovalArea.tsx'), /kind="after"/);
});

test('U10 AC-P-01: メモ欄（StudioMemoSection）と saveDesignMemo の口は src/ に無い。「以前のメモ（読むだけ）」は折りたたみ', () => {
  const grep = (dir) => readdirSyncDeep(dir).filter((f) => /saveDesignMemo|saveMemo\b|StudioMemoSection/.test(read(f)));
  assert.deepEqual(grep('src'), []);
  assert.match(read('src/features/studioAi/StudioApprovalArea.tsx'), /以前のメモ（読むだけ）/);
  assert.match(read('src/features/studioAi/StudioApprovalArea.tsx'), /component="details"/);
  for (const f of ['src/live/pages/LiveDesignStudioPage.tsx', 'src/features/design/DesignStudioPage.tsx']) assert.match(read(f), /<PastMemosView\b/);
});

test('U10: ポータルはお客様の版が customerVisible かつ依頼中・承認済みの間だけピンを渡す。未解決の件数（stats）は社内だけ', () => {
  const pp = read('src/live/pages/PortalApprovalPage.tsx');
  assert.match(pp, /aiView\.customerVisible && \(aiCv\.status === 'requested' \|\| aiCv\.status === 'approved'\)/);
  assert.equal(/usePinStats|unresolved/.test(pp), false, 'お客様に件数の購読を張らない');
  assert.match(read('src/live/pages/LiveDesignStudioPage.tsx'), /usePinStats\(pid, true\)/);
});
