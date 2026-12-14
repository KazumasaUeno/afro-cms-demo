// スタジオ AI 版だけ（IMPL_PLAN_STUDIO_AI_ONLY U8・U9。AC-SO-01・02・03・07・13・17／SO-SEC-01・03・08／SO-TEST-13）。
// 画面の配線は静的に、判定は純関数で固定する。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STUDIO_APPROVAL_TEXT, studioAiWorkHash, studioPageBlocks, studioPageNotReady, studioRequestBlocks, studioSubmitErrorText, studioVersionDiffers, parseStudioAiPage,
} from '../../src/features/studioAi/studioAiUi.ts';
import { aiManifestView, loadAiVersionPage } from '../../src/features/design/aiVersionRead.ts';
import { aiDesignShown, clientAiDesignView, clientDesignStep, clientDesignVariants, designVersionText } from '../../src/live/portalDesign.ts';
import { designVersionDoc } from '../../src/live/design.ts';
import { designVersionFrames } from '../../src/features/design/liveDesignUi.ts';
import { sha256Hex } from '../../src/shared/ai/answersHash.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const code = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

/* ---------- AC-SO-01・02: 旧スタジオを外す・承認の区画はいつも出る ---------- */

test('AC-SO-01: スタジオの画面は DesignStudioView を import しない（0 件）。工程ナビ・承認の区画・メモは残る', () => {
  const page = code('src/live/pages/LiveDesignStudioPage.tsx');
  assert.ok(!/DesignStudioView/.test(page));
  assert.ok(!/AI_DESIGN_FLAG|VITE_FEATURE_AI_DESIGN|requestCopy|DESIGN_REQUEST_CONFIRM/.test(page), '旧の AI 文言・旧の依頼');
  assert.match(page, /<BuildFlowNavView done=/);
  assert.match(page, /<LiveStudioAiSection/);
  assert.match(page, /<PastMemosView/); // U10: メモ欄は読むだけの「以前のメモ」へ
  assert.ok(!/<StudioMemoSection/.test(page));
  assert.match(page, /submitStudioDesign\(/);
  assert.ok(!/actions\.submit\(/.test(page), '旧の依頼口（submitDesign）を呼ばない');
  // DesignStudioView 本体は demo のため残す
  assert.ok(fs.existsSync(path.join(root, 'src/features/design/DesignStudioView.tsx')));
});

test('AC-SO-02: AI の状態取得が失敗・off・許可リスト外でも承認の区画を出す（出さないのは生成の区画だけ）', () => {
  const sec = code('src/live/LiveStudioAiSection.tsx');
  assert.match(sec, /if \(!usable\) return <>\{renderApproval\(approvalCtx\)\}<\/>/);
  assert.match(sec, /\{renderApproval\(approvalCtx\)\}\s*<\/>/);
  assert.ok(!/if \(!on \|\| sec\.error\) return null/.test(sec), '承認の区画ごと消す分岐が残っていない');
});

/* ---------- 依頼できない理由（ページ名つき。SO-TEST-13・REQ §5.2） ---------- */

const page = (over = {}) => parseStudioAiPage('a-job', {
  status: 'ready', runSeq: 1, basis: {},
  variants: Object.fromEntries(['minimal', 'creative', 'premium'].map((id) => [id, { cur: 'a', curGen: 3, curSha: 'c'.repeat(64), last: 'ready', checkStatus: 'ok', ...(over[id] ?? {}) }])), ...(over.top ?? {}),
});
const row = (pageKey, label, target = 'on') => ({ pageKey, label, path: '/', kind: 'page', target });
const st = (status, stale = false) => ({ status, stale, expired: false });

test('SO-TEST-13: ページ名つきの理由を文字で出す（none / partial / failed / stale / running / チェック未完了）', () => {
  const r = row('a-job', '求人ページ');
  assert.equal(studioPageNotReady(r, st('ready'), page()), null);
  assert.equal(studioPageNotReady(r, st('none'), null), '求人ページ: まだ AI 案を作っていません');
  assert.equal(studioPageNotReady(r, st('running'), page()), '求人ページ: いま AI が作っています');
  assert.equal(studioPageNotReady(r, st('failed'), page()), '求人ページ: 作れませんでした（作り直してください）');
  assert.equal(studioPageNotReady(r, st('partial'), page({ creative: { cur: null } })), '求人ページ: 2 案しかありません');
  assert.match(studioPageNotReady(r, st('ready', true), page()), /前提が変わっています/);
  assert.match(studioPageNotReady(r, st('ready'), page({ premium: { checkStatus: 'failed' } })), /Claude チェックが終わっていません/);
  assert.match(studioPageNotReady(r, st('ready'), page({ premium: { checkStatus: null } })), /Claude チェック/);
});

test('REQ §5.2: 印 on が 0 件・対象外のページは理由に入れない。on のページだけ集める', () => {
  const rows = [row('a-home', 'トップ'), row('a-job', '求人ページ'), row('a-x', '対象外', 'off')];
  const p = page();
  const pages = [{ ...p, pageKey: 'a-home' }];
  const blocks = studioPageBlocks(rows, (k) => (k === 'a-home' ? st('ready') : st('none')), pages);
  assert.deepEqual(blocks, ['求人ページ: まだ AI 案を作っていません']);
  assert.equal(studioPageBlocks([row('a-x', 'x', 'off')], () => st('none'), []).length, 1);
});

test('studioRequestBlocks: 上から順（権限 → アーカイブ → 要件 → サイトマップ）。AI が使えないときは理由を出し、依頼を止める', () => {
  const ok = { role: 'admin', archived: false, reqApproved: true, sitemapApproved: true, missingA: 0, aiEnabled: true, aiLoading: false, pageBlocks: [] };
  assert.deepEqual(studioRequestBlocks(ok), []);
  assert.equal(studioRequestBlocks({ ...ok, role: 'client' }).length, 1);
  // BUG-1: developer は社内所属だけ（partner・未指定は止める）
  assert.deepEqual(studioRequestBlocks({ ...ok, role: 'developer', affiliation: 'internal' }), []);
  for (const affiliation of ['partner', undefined, null]) assert.equal(studioRequestBlocks({ ...ok, role: 'developer', affiliation }).length, 1, String(affiliation));
  assert.match(studioRequestBlocks({ ...ok, archived: true })[0], /アーカイブ/);
  assert.match(studioRequestBlocks({ ...ok, reqApproved: false })[0], /要件定義書/);
  assert.match(studioRequestBlocks({ ...ok, sitemapApproved: false })[0], /サイトマップ/);
  assert.match(studioRequestBlocks({ ...ok, missingA: 2 })[0], /あと 2 件/);
  assert.deepEqual(studioRequestBlocks({ ...ok, aiEnabled: false }), [STUDIO_APPROVAL_TEXT.aiOff]);
  assert.deepEqual(studioRequestBlocks({ ...ok, aiEnabled: false, aiLoading: true }), [STUDIO_APPROVAL_TEXT.aiLoading]);
  assert.deepEqual(studioRequestBlocks({ ...ok, pageBlocks: ['求人ページ: 2 案しかありません'] }), ['求人ページ: 2 案しかありません']);
});

test('依頼の失敗の文言: reason ごと。pages-not-ready は details のページをページ名で（本文・コードを出さない）', () => {
  const label = (k) => ({ 'a-job': '求人ページ' }[k] ?? k);
  const e = (reason, extra = {}) => ({ code: 'functions/failed-precondition', details: { reason, ...extra }, message: 'secret internal text' });
  assert.match(studioSubmitErrorText(e('checks-unacknowledged'), label), /指摘の確認/);
  assert.match(studioSubmitErrorText(e('pages-not-ready', { pages: [{ pageKey: 'a-job', why: 'partial' }] }), label), /求人ページ（3 案そろっていません）/);
  assert.match(studioSubmitErrorText(e('ai-version-disabled'), label), /今は使えません/);
  assert.match(studioSubmitErrorText({ code: 'functions/permission-denied' }, label), /管理者または社内の担当者/);
  const unknown = studioSubmitErrorText(e('weird'), label);
  assert.ok(!unknown.includes('weird') && !unknown.includes('secret'));
});

test('workHash: 印 on のページの cur 世代から（pageKey 順・そろっていなければ null）。作り直せば変わる', async () => {
  const rows = [row('a-job', '求人'), row('a-home', 'トップ')];
  const pages = [{ ...page(), pageKey: 'a-home' }, { ...page(), pageKey: 'a-job' }];
  const h1 = await studioAiWorkHash(rows, pages);
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.equal(await studioAiWorkHash([...rows].reverse(), pages), h1);
  const regen = [pages[0], { ...page({ minimal: { curGen: 4, curSha: 'd'.repeat(64) } }), pageKey: 'a-job' }];
  assert.notEqual(await studioAiWorkHash(rows, regen), h1);
  assert.equal(await studioAiWorkHash(rows, [pages[0]]), null);
  assert.equal(await studioAiWorkHash(rows, [pages[0], { ...page({ premium: { cur: null } }), pageKey: 'a-job' }]), null);
  // 依頼後に作り直した → 注意を出す。分からない（undefined）ときは出さない
  assert.equal(studioVersionDiffers(h1, h1), false);
  assert.equal(studioVersionDiffers(h1, await studioAiWorkHash(rows, regen)), true);
  assert.equal(studioVersionDiffers(h1, undefined), false);
});

/* ---------- U9: 目録の見え方・お客様の承認の条件・戻しの互換 ---------- */

const HEX = (c) => c.repeat(64);
const manifest = (over = {}) => ({
  schemaVersion: 1, source: 'studio-ai', revision: 2, offered: ['minimal', 'creative', 'premium'],
  variants: { minimal: { label: 'Design A', name: 'ミニマル', tagline: 't', description: 'd' }, creative: { label: 'Design B', name: 'クリエイティブ', tagline: 't', description: 'd' }, premium: { label: 'Design C', name: 'プレミアム', tagline: 't', description: 'd' } },
  pages: [{ pageKey: 'a-home', label: 'トップ', path: '/', html: {}, srcGen: {} }], htmlHashes: [], pageCount: 1, bytesTotal: 0,
  basis: {}, workHash: HEX('1'), contentHash: HEX('2'), submittedAt: null, submittedBy: 'u', ...over,
});

test('aiManifestView: AI 版だけ見える。旧版・未知の source・壊れた形は null（throw しない）', () => {
  const v = aiManifestView(manifest());
  assert.equal(v.revision, 2);
  assert.deepEqual(v.offered, ['minimal', 'creative', 'premium']);
  assert.equal(v.pages[0].label, 'トップ');
  for (const bad of [null, undefined, 'x', [], {}, manifest({ source: 'other' }), manifest({ source: null }), manifest({ revision: 0 }), manifest({ contentHash: 'zz' }), manifest({ pages: [] }), manifest({ offered: ['x'] })]) {
    assert.equal(aiManifestView(bad), null);
  }
  // source キーが無い（旧版の形）は AI 版として見ない
  const legacy = manifest(); delete legacy.source;
  assert.equal(aiManifestView(legacy), null);
});

test('AC-SO-07・SO-D2: 承認できるのは「依頼中・選んだ案が版にある・全ページ読めた（ok）」のときだけ。未選択・一部読めない・読み込み中・アーカイブは null', () => {
  const view = aiManifestView(manifest());
  const summary = { status: 'requested', revision: 2, contentHash: HEX('2') };
  const cv = clientAiDesignView(summary, view);
  assert.equal(cv.kind, 'shown');
  assert.deepEqual(aiDesignShown(cv, 'creative', false, 'ok'), { revision: 2, contentHash: HEX('2'), variant: 'creative' });
  assert.equal(aiDesignShown(cv, null, false, 'ok'), null);
  for (const r of ['idle', 'loading', 'failed']) assert.equal(aiDesignShown(cv, 'creative', false, r), null, r);
  assert.equal(aiDesignShown(cv, 'creative', true, 'ok'), null);
  assert.equal(aiDesignShown(cv, 'x', false, 'ok'), null);
  assert.equal(aiDesignShown(clientAiDesignView({ ...summary, status: 'approved', approvedRevision: 2, selected: 'creative' }, view), 'creative', false, 'ok'), null);
  // 要約の版と目録の版が違えば none（取り下げ・依頼し直しの途中で別の版を出さない）
  assert.equal(clientAiDesignView({ ...summary, revision: 3 }, view).kind, 'none');
  // 段階の表示は旧版と同じ部品（代理承認の表記・調整中の前回承認版）
  const approved = clientAiDesignView({ status: 'approved', revision: 2, approvedRevision: 2, approvedVia: 'proxy', selected: 'minimal' }, view);
  assert.equal(clientDesignStep({ key: 'design', status: 'approved' }, approved).approvedLabel, '代理で承認済み');
  assert.equal(designVersionText(approved), '第2版のデザイン案です');
});

test('戻しの互換（R3 の戻し）: 旧版用の経路に AI 版の目録を渡しても throw せず、HTML を描かない', () => {
  const m = manifest();
  assert.doesNotThrow(() => designVersionDoc(m));
  assert.equal(designVersionDoc(m), null, '旧版の読み口は AI 版の目録を版として扱わない（variants に ctx が無い）');
  // 旧版の形に近いが ctx が無い版・variants を持たない版を渡しても描画の入力にならない
  const lookalike = { revision: 2, templateVersion: 'x', offered: ['minimal'], variants: { minimal: { meta: m.variants.minimal } }, copySource: 'rule', basis: {}, contentHash: HEX('2') };
  assert.equal(designVersionDoc(lookalike), null);
  assert.doesNotThrow(() => designVersionFrames('p1', lookalike));
  assert.equal(designVersionFrames('p1', lookalike), null);
  assert.deepEqual(clientDesignVariants({ ...lookalike, offered: ['minimal'], variants: {} }, 'p1'), []);
  assert.doesNotThrow(() => designVersionFrames('p1', { ...lookalike, offered: [], variants: {} }));
  // AI 版の目録そのもの（variants[v] が meta そのもの・ctx なし）を旧版用の経路へ直接渡しても throw せず、何も描かない
  assert.doesNotThrow(() => designVersionFrames('p1', m));
  assert.equal(designVersionFrames('p1', m), null);
});

test('AI 版でない目録は読み口が HTML を返さない（旧版・未知の source。SO-SEC-01）', async () => {
  const fetchHtml = async () => { throw new Error('読んではいけない'); };
  for (const man of [{ revision: 1 }, manifest({ source: 'weird' }), null]) {
    const r = await loadAiVersionPage(man, 'a-home', fetchHtml);
    assert.equal(r.allOk, false);
    assert.deepEqual(r.variants, {});
  }
  // only: 読む案を絞る（承認前の確認は選んだ案だけ読む）
  const html = '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="x"></head><body>ok</body></html>';
  const sha = await sha256Hex(html);
  const calls = [];
  const m = manifest({ pages: [{ pageKey: 'a-home', label: 'トップ', path: '/', html: { minimal: { sha, bytes: 1 }, creative: { sha: HEX('9'), bytes: 1 }, premium: { sha: HEX('8'), bytes: 1 } }, srcGen: {} }] });
  const r = await loadAiVersionPage(m, 'a-home', async (s) => { calls.push(s); return null; }, new Map(), ['minimal']);
  assert.deepEqual(calls, [sha]);
  assert.deepEqual(Object.keys(r.variants), ['minimal']);
});

/* ---------- U9: ポータルの配線・PDF ---------- */

test('U9 配線: ポータルは版の種類（source）で分岐し、知らない種類は表示も承認もしない。AI 版は選んだ案の全ページを読めたときだけ承認', () => {
  const p = code('src/live/pages/PortalApprovalPage.tsx');
  assert.match(p, /designVersionSource\(man\.manifest\)/);
  assert.match(p, /const unsupported = /);
  assert.match(p, /<PortalAiDesignSection/);
  assert.match(p, /aiDesignShown\(aiCv, selected, !!doc\.archived/);
  assert.match(p, /useAiVariantAllPages\(/);
  // 旧版の経路は残す
  assert.match(p, /<DesignApprovalSection/);
  assert.match(p, /previewHref=\{`\$\{previewBase\}\?\$\{new URLSearchParams\(\{/);
});

test('SO-TEST-03・P-5・INV-SO-4: お客様向けの PDF の入力にデザインの版（AI 版）が無い。PDF の描画の sandbox は "allow-same-origin" だけ', () => {
  // INV-SO-4 [FACT: Grep]: 要件定義書の PDF（requirementsPdf.ts）・営業の PDF（present/live/pdf）は designVersions を読まない
  for (const f of ['src/features/requirements/requirementsPdf.ts', 'src/features/requirements/requirementsDoc.ts', 'src/features/requirements/reqDocView.ts', 'src/features/present/live/pdf/presentPdfDoc.ts', 'src/features/present/live/pdf/index.ts']) {
    const t = fs.existsSync(path.join(root, f)) ? read(f) : '';
    assert.ok(!/designVersions|aiHtml|aiManifestView|aiVersionRead|studioDesignVersion|useAiVersion/.test(t), `${f} が AI 版を読んでいる`);
  }
  const render = read('src/features/present/live/pdf/presentPdfRender.ts');
  assert.match(render, /setAttribute\('sandbox', 'allow-same-origin'\)/);
  assert.equal((render.match(/setAttribute\('sandbox'/g) ?? []).length, 1, 'sandbox を設定する箇所は 1 つ');
  // コメント（注意書き）には allow-scripts の語があるので、コードだけを見る（行コメント・ブロックコメントを除く）
  const code = render.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/allow-scripts/.test(code), 'コードに allow-scripts が無い');
});

test('workHash: 同じ slot・世代でも保存した HTML の sha256 が違えば変わる（削除→作り直し）。sha が無い（古いページ）なら null', async () => {
  const rows = [{ pageKey: 'a-job', target: 'on' }];
  const mk = (sha) => [{ ...page({ minimal: { curSha: sha } }), pageKey: 'a-job' }];
  const h1 = await studioAiWorkHash(rows, mk('c'.repeat(64)));
  assert.notEqual(h1, await studioAiWorkHash(rows, mk('e'.repeat(64))));
  assert.equal(await studioAiWorkHash(rows, mk(null)), null);
});

test('fillMissingCurShas: curSha の無い古いページは、読んだ HTML の sha256 で補う（依頼できる）。ある案・読めない案は触らない。HTML が変われば workHash も変わる', async () => {
  const { fillMissingCurShas } = await import('../../src/features/studioAi/studioAiUi.ts');
  const { sha256Hex } = await import('../../src/shared/ai/answersHash.ts');
  const rows = [{ pageKey: 'a-job', target: 'on' }];
  const old = [{ ...page({ minimal: { curSha: null }, creative: { curSha: null }, premium: { curSha: null } }), pageKey: 'a-job' }];
  assert.equal(await studioAiWorkHash(rows, old), null, '補う前は依頼できない');
  const html = (v) => `<p>${v}</p>`;
  const fetchHtml = async (pk, id) => html(id);
  const filled = await fillMissingCurShas(old, fetchHtml);
  assert.equal(filled[0].variants.minimal.curSha, await sha256Hex(html('minimal-a')));
  const h1 = await studioAiWorkHash(rows, filled);
  assert.match(h1, /^[0-9a-f]{64}$/);
  const changed = await fillMissingCurShas(old, async (pk, id) => (id === 'creative-a' ? '<p>changed</p>' : html(id)));
  assert.notEqual(await studioAiWorkHash(rows, changed), h1);
  const failed = await fillMissingCurShas(old, async () => { throw new Error('net'); });
  assert.equal(await studioAiWorkHash(rows, failed), null, '読めなければ依頼できない');
  const keep = await fillMissingCurShas([{ ...page({}), pageKey: 'a-job' }], async () => { throw new Error('must not fetch'); });
  assert.equal(keep[0].variants.minimal.curSha, 'c'.repeat(64));
});
