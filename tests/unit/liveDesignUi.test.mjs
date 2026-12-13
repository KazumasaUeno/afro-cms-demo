// live のデザイン要件定義・デザインスタジオ（LIVE_DESIGN_IMPL_PLAN U3b）の判定と文言（src/features/design/liveDesignUi.ts）。React・Firebase を import しない。
// 画面の配線（AI ボタン・バッジ・全ページ構築を出さない・理由の注意書き）は LiveDesignStudioPage の静的な検査で見る。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  designLiveButtons, designReqNotices, designReqEditable, designReqLockedNote, designLiveDescription, designRequestBlock, designAiBadge,
  designAiCopyUsable, designCurrentBasis, designProxyBlock, designProxyStale, designApprovedText, designSitemapNote, designShowsVersion, liveDesignNext,
  DESIGN_TEXT, DESIGN_REQUEST_CONFIRM,
} from '../../src/features/design/liveDesignUi.ts';

const OFFERED = ['minimal', 'creative', 'premium'];
const flags = (o = {}) => ({
  role: 'developer', affiliation: 'internal', archived: false, reqApproved: true, sitemapApproved: true, status: 'draft', aiRunning: false,
  hasVersion: true, aiMode: 'on', missingA: 0, hasAiCopy: false, ...o,
});
const none = { aiCreate: false, aiRegenerate: false, request: false, withdraw: false, proxy: false, reopen: false };

test('designLiveButtons: 下書きは AI 作成と依頼、AI の文言があれば作り直し、依頼中は取り下げ（＋管理者は代理）、承認済みは下書きに戻す', () => {
  assert.deepEqual(designLiveButtons(flags()), { ...none, aiCreate: true, request: true });
  assert.deepEqual(designLiveButtons(flags({ status: null })), { ...none, aiCreate: true, request: true });
  assert.deepEqual(designLiveButtons(flags({ hasAiCopy: true })), { ...none, aiRegenerate: true, request: true });
  assert.deepEqual(designLiveButtons(flags({ status: 'requested' })), { ...none, withdraw: true });
  assert.deepEqual(designLiveButtons(flags({ status: 'requested', role: 'admin' })), { ...none, withdraw: true, proxy: true });
  assert.deepEqual(designLiveButtons(flags({ status: 'approved' })), { ...none, reopen: true });
});

test('designLiveButtons: お客様・アーカイブ・要件定義書が未承認は何も出さない', () => {
  for (const status of [null, 'draft', 'requested', 'approved']) {
    assert.deepEqual(designLiveButtons(flags({ status, role: 'client' })), none, `client ${status}`);
    assert.deepEqual(designLiveButtons(flags({ status, role: 'admin', archived: true })), none, `archived ${status}`);
    assert.deepEqual(designLiveButtons(flags({ status, role: 'admin', reqApproved: false })), none, `req ${status}`);
  }
});

test('AI button only when aiEnabled: off は出さない、internal は管理者だけ、必須の未回答・AI 実行中・サイトマップ未承認は出さない', () => {
  assert.equal(designLiveButtons(flags({ aiMode: 'off', role: 'admin' })).aiCreate, false);
  assert.equal(designLiveButtons(flags({ aiMode: 'off' })).request, true, 'AI が off でも規則の文言で依頼できる');
  assert.equal(designLiveButtons(flags({ aiMode: 'internal' })).aiCreate, false);
  assert.equal(designLiveButtons(flags({ aiMode: 'internal', role: 'admin' })).aiCreate, true);
  assert.equal(designLiveButtons(flags({ missingA: 1 })).aiCreate, false);
  assert.equal(designLiveButtons(flags({ aiRunning: true })).aiCreate, false);
  assert.equal(designLiveButtons(flags({ aiRunning: true })).request, false);
  const noSitemap = designLiveButtons(flags({ sitemapApproved: false }));
  assert.equal(noSitemap.aiCreate, false);
  assert.equal(noSitemap.request, false);
});

test('代理承認: 管理者だけ・版を読めた・サイトマップの前提が合うときだけ', () => {
  const req = { status: 'requested', role: 'admin' };
  assert.equal(designLiveButtons(flags(req)).proxy, true);
  assert.equal(designLiveButtons(flags({ ...req, role: 'developer' })).proxy, false);
  assert.equal(designLiveButtons(flags({ ...req, hasVersion: false })).proxy, false);
  assert.equal(designLiveButtons(flags({ ...req, sitemapApproved: false })).proxy, false);
  assert.equal(designLiveButtons(flags({ ...req, archived: true })).proxy, false);
});

test('proxy needs variant+note (DS-11): 案と理由が無ければ送れない、提示していない案も拒む', () => {
  assert.match(designProxyBlock(null, OFFERED, '電話で確認'), /案を選んで/);
  assert.match(designProxyBlock('bold', OFFERED, '電話で確認'), /案を選んで/);
  assert.match(designProxyBlock('minimal', OFFERED, ''), /理由を入力/);
  assert.match(designProxyBlock('minimal', OFFERED, ''), /お客様にも表示/);
  assert.equal(designProxyBlock('creative', OFFERED, '電話で確認'), null);
});

test('proxy by same requester shows 依頼と同じ人 (L-2)・代理でなければ文言なし', () => {
  const summary = { status: 'approved', revision: 2, approvedRevision: 2, approvedVia: 'proxy', approvalId: 'a1', selected: 'minimal' };
  const log = (sameAsRequester) => [{ id: 'a1', proxy: { note: '電話で確認', sameAsRequester } }];
  assert.equal(designApprovedText(summary, log(true), 'ミニマル'), '代理で承認済み（案: ミニマル・依頼と同じ人が代理で承認）');
  assert.equal(designApprovedText(summary, log(false), 'ミニマル'), '代理で承認済み（案: ミニマル）');
  assert.equal(designApprovedText(summary, [], undefined), '代理で承認済み（案: —）');
  assert.equal(designApprovedText({ ...summary, approvedVia: undefined }, log(true), 'ミニマル'), undefined);
  assert.equal(designApprovedText({ ...summary, status: 'requested' }, log(true), 'ミニマル'), undefined);
  assert.equal(designApprovedText(null, [], 'ミニマル'), undefined);
});

test('注意書き（DS-4・DS-15）: お客様に見える旨はいつも、外部 AI へ送る旨は AI を使える人にだけ', () => {
  assert.deepEqual(designReqNotices('off', 'admin'), [DESIGN_TEXT.customerVisible]);
  assert.deepEqual(designReqNotices('internal', 'developer'), [DESIGN_TEXT.customerVisible]);
  assert.deepEqual(designReqNotices('internal', 'admin'), [DESIGN_TEXT.customerVisible, DESIGN_TEXT.external]);
  assert.deepEqual(designReqNotices('on', 'developer'), [DESIGN_TEXT.customerVisible, DESIGN_TEXT.external]);
  assert.match(DESIGN_TEXT.customerVisible, /お客様に見せる/);
  assert.match(DESIGN_TEXT.customerVisible, /社内向けのメモは書かない/);
  assert.match(DESIGN_TEXT.external, /外部の AI/);
  assert.match(DESIGN_TEXT.aiExternal, /国外/);
  assert.equal(DESIGN_TEXT.noteVisible, 'この理由はお客様に見えます');
});

test('依頼の確認文（DS-4・DT-07）: お客様に出る旨・社内向けの記述の確認を求める', () => {
  assert.match(DESIGN_REQUEST_CONFIRM.title, /承認を依頼/);
  assert.match(DESIGN_REQUEST_CONFIRM.body, /お客様ポータルに出ます/);
  assert.match(DESIGN_REQUEST_CONFIRM.body, /社内向けの記述が入っていないか/);
  assert.match(DESIGN_REQUEST_CONFIRM.body, /3 案（各 2 画面）/);
  assert.equal(DESIGN_REQUEST_CONFIRM.go, '確認したので依頼する');
});

test('依頼できない理由: AI 実行中・必須の未回答（件数）', () => {
  assert.equal(designRequestBlock({ missingA: 0, aiRunning: false }), null);
  assert.match(designRequestBlock({ missingA: 0, aiRunning: true }), /AI が作成/);
  assert.equal(designRequestBlock({ missingA: 2, aiRunning: false }), 'デザイン要件定義の必須の質問が2件未回答です');
});

test('デザイン要件定義の入力: 担当・管理者の下書きだけ。archived read only・依頼中・承認済みは理由を出す', () => {
  const o = (x) => ({ role: 'developer', archived: false, status: 'draft', ...x });
  assert.equal(designReqEditable(o()), true);
  assert.equal(designReqEditable(o({ status: null, role: 'admin' })), true);
  assert.equal(designReqLockedNote(o()), null);
  for (const x of [{ archived: true }, { role: 'client' }, { status: 'requested' }, { status: 'approved' }]) {
    assert.equal(designReqEditable(o(x)), false, JSON.stringify(x));
    assert.ok(designReqLockedNote(o(x)), JSON.stringify(x));
  }
  assert.match(designReqLockedNote(o({ archived: true, status: 'requested' })), /アーカイブ/, 'アーカイブを先に出す');
  assert.match(designReqLockedNote(o({ status: 'requested' })), /取り下げ/);
  assert.match(designLiveDescription('draft', true, 'rule'), /見るだけ/);
  assert.match(designLiveDescription('requested', false, 'rule'), /取り下げ/);
  assert.match(designLiveDescription('approved', false, 'ai'), /下書きに戻/);
});

test('AiBadge only copySource ai (AC-28)・版で描くのは依頼中と承認済みだけ', () => {
  assert.equal(designAiBadge('ai'), true);
  assert.equal(designAiBadge('rule'), false);
  assert.equal(designAiBadge(null), false);
  assert.equal(designShowsVersion('requested'), true);
  assert.equal(designShowsVersion('approved'), true);
  assert.equal(designShowsVersion('draft'), false);
  assert.equal(designShowsVersion(null), false);
});

test('AI の文言を使えるか: 前提（サイトマップの版・hash・要件定義書の版・回答の seq）が 1 つでも違えば使わない', () => {
  const sitemap = { status: 'approved', revision: 3, approvedRevision: 3, contentHash: 'h3' };
  const basis = designCurrentBasis({ sitemap, reqStatus: 'approved', reqRevision: 2, answersSeq: 5 });
  assert.deepEqual(basis, { sitemapRevision: 3, sitemapContentHash: 'h3', reqRevision: 2, answersSeq: 5 });
  assert.equal(designCurrentBasis({ sitemap: { ...sitemap, status: 'draft' }, reqStatus: 'approved', reqRevision: 2, answersSeq: 5 }), null);
  assert.equal(designCurrentBasis({ sitemap, reqStatus: 'draft', reqRevision: 2, answersSeq: 5 }), null);
  assert.equal(designCurrentBasis({ sitemap, reqStatus: 'approved', reqRevision: 2, answersSeq: null }), null);
  const internal = { aiCopy: { minimal: {} }, basis: { ...basis } };
  assert.equal(designAiCopyUsable(internal, basis), true);
  for (const k of Object.keys(basis)) {
    assert.equal(designAiCopyUsable({ ...internal, basis: { ...basis, [k]: k === 'sitemapContentHash' ? 'x' : 99 } }, basis), false, k);
  }
  assert.equal(designAiCopyUsable({ basis }, basis), false, 'AI の文言が無い');
  assert.equal(designAiCopyUsable(internal, null), false);
  assert.equal(designAiCopyUsable(null, basis), false);
});

test('サイトマップとの関係: 依頼中に前提が合わなければ承認待ちの案内、承認後に変われば作り直しの案内', () => {
  const sm = { status: 'approved', revision: 3, approvedRevision: 3, contentHash: 'h' };
  assert.equal(designSitemapNote({ status: 'requested', revision: 1, sitemapRevision: 3 }, sm), null);
  assert.equal(designSitemapNote({ status: 'requested', revision: 1, sitemapRevision: 3 }, { ...sm, status: 'draft' }), DESIGN_TEXT.sitemapWaiting);
  assert.equal(designSitemapNote({ status: 'approved', revision: 1, sitemapRevision: 2 }, sm), DESIGN_TEXT.sitemapChanged);
  assert.equal(designSitemapNote({ status: 'approved', revision: 1, sitemapRevision: 3 }, sm), null);
  assert.equal(designSitemapNote(null, null), null);
});

test('liveDesignNext: サイトマップ承認前は従来の作業、後は状態に応じたデザインの作業', () => {
  const fb = { label: 'サイトマップを作る', to: '/site' };
  const to = '/ai-studio/design';
  assert.equal(liveDesignNext({ sitemapApproved: false, status: null, designTo: to }, fb), fb);
  assert.deepEqual(liveDesignNext({ sitemapApproved: true, status: null, designTo: to }, fb), { label: 'デザイン案の承認を依頼する', to });
  assert.deepEqual(liveDesignNext({ sitemapApproved: true, status: 'draft', designTo: to }, fb), { label: 'デザイン案の承認を依頼する', to });
  assert.deepEqual(liveDesignNext({ sitemapApproved: true, status: 'requested', designTo: to }, fb), { label: 'お客様のデザイン承認を待つ', to });
  assert.deepEqual(liveDesignNext({ sitemapApproved: true, status: 'approved', designTo: to }, fb), { label: 'デザインを確認する', to });
});

test('画面の配線: no 全ページ構築 in live (OQ-S6)・理由の注意書き（L-3）・依頼の確認文・AI バッジは designAiBadge', () => {
  const page = readFileSync(new URL('../../src/live/pages/LiveDesignStudioPage.tsx', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
  assert.doesNotMatch(page, /全ページ構築/);
  assert.match(page, /DESIGN_TEXT\.noteVisible/);
  // 仕様変更（AC-SO-01）: 旧スタジオ（DesignStudioView・テンプレの 3 案・AI バッジ・旧の依頼の確認文）を外した。依頼の確認文は AI 版用（STUDIO_APPROVAL_TEXT）
  assert.doesNotMatch(page, /DesignStudioView|DESIGN_REQUEST_CONFIRM|aiBadge/);
  assert.match(page, /AT\.confirmBody/);
  const req = readFileSync(new URL('../../src/live/pages/LiveDesignRequirementsPage.tsx', import.meta.url), 'utf8');
  assert.match(req, /designReqNotices\(/);
});

/* ---------- 修正の束（2026-11-29 レビュー・QA の FE） ---------- */

test('QA D-1: 規則の文言の下書き・未依頼の説明に「AI が」を含めない。AI の文言のときだけ AI と書く。live は必ず説明を渡す', () => {
  for (const st of [null, 'draft']) {
    const rule = designLiveDescription(st, false, 'rule');
    assert.equal(typeof rule, 'string');
    assert.doesNotMatch(rule, /AI/, `${st}: 規則の文言`);
    assert.match(designLiveDescription(st, false, 'ai'), /AI が作った文言/);
  }
  // 仕様変更（AC-SO-01）: テンプレの文言の出所（copySource）で説明を書き分けるスタジオは無くなった。live は説明を必ず渡す（状態別の固定文）
  const page = readFileSync(new URL('../../src/live/pages/LiveDesignStudioPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /designLiveDescription|frames\.copySource/);
  assert.match(page, /description=\{description\}/);
  assert.doesNotMatch(page, /\.\.\.\(description \?/);
});

test('CX-F1: 代理承認はダイアログを開いた時点の版で送る。開いている間に版が変わったら送らない', () => {
  const t = { revision: 2, contentHash: 'a'.repeat(64) };
  assert.equal(designProxyStale(t, { revision: 2, contentHash: 'a'.repeat(64) }), false);
  assert.equal(designProxyStale(t, { revision: 3, contentHash: 'a'.repeat(64) }), true);
  assert.equal(designProxyStale(t, { revision: 2, contentHash: 'b'.repeat(64) }), true);
  assert.equal(designProxyStale(t, null), true);
  assert.equal(designProxyStale(null, { revision: 2, contentHash: 'a'.repeat(64) }), true);
  const page = readFileSync(new URL('../../src/live/pages/LiveDesignStudioPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /actions\.proxyApprove\(\{ revision: target\.revision, contentHash: target\.contentHash, variant: proxyVariant \}/);
  assert.doesNotMatch(page, /const v = q\.version;\s*ok = await run/);
  assert.match(page, /actions\.withdraw\(cleaned, target\.revision\)/);
  assert.match(page, /actions\.reopen\(cleaned, target\.revision\)/);
});

test('Nit: 代理承認の記録の ID の既定は -proxyApprove（サーバーの designApprovalId と同じ）', () => {
  const summary = { status: 'approved', revision: 4, approvedRevision: 4, approvedVia: 'proxy', selected: 'minimal' };
  const log = [{ id: 'design-r4-proxyApprove', proxy: { note: '電話で確認', sameAsRequester: true } }];
  assert.equal(designApprovedText(summary, log, 'ミニマル'), '代理で承認済み（案: ミニマル・依頼と同じ人が代理で承認）');
  assert.equal(designApprovedText(summary, [{ ...log[0], id: 'design-r4-approve' }], 'ミニマル'), '代理で承認済み（案: ミニマル）');
});

test('QA O-1: 必須の回答が残る間は「デザイン要件定義を入力する」へ案内し、0 件になってから依頼', () => {
  const fb = { label: 'サイトマップ', to: '/sitemap' };
  const o = { sitemapApproved: true, designTo: '/dev/design', requirementsTo: '/dev/design/requirements' };
  assert.deepEqual(liveDesignNext({ ...o, status: null, missingA: 4 }, fb), { label: 'デザイン要件定義を入力する', to: '/dev/design/requirements' });
  assert.deepEqual(liveDesignNext({ ...o, status: 'draft', missingA: 1 }, fb), { label: 'デザイン要件定義を入力する', to: '/dev/design/requirements' });
  assert.deepEqual(liveDesignNext({ ...o, status: 'draft', missingA: 0 }, fb), { label: 'デザイン案の承認を依頼する', to: '/dev/design' });
  assert.deepEqual(liveDesignNext({ ...o, status: null, missingA: null }, fb), { label: 'デザイン案の承認を依頼する', to: '/dev/design' }, 'まだ読めていない');
  assert.deepEqual(liveDesignNext({ ...o, status: 'requested', missingA: 4 }, fb), { label: 'お客様のデザイン承認を待つ', to: '/dev/design' });
  assert.equal(liveDesignNext({ ...o, sitemapApproved: false, status: null, missingA: 4 }, fb), fb);
  const page = readFileSync(new URL('../../src/live/pages/LiveProjectDetailPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /requirementsTo: routes\.designRequirements/);
  assert.match(page, /useLiveDesignRequirements\(p\.id, designDraftStage\)/);
});

test('BUG-1/2: 協力会社（partner・所属不明）の developer は依頼・取り下げ・下書きに戻すが出ない（fail-closed）。admin・社内の developer は出る。制作が始まったら下書きに戻すは出ない', () => {
  for (const affiliation of ['partner', undefined, null, 'x']) {
    assert.deepEqual(designLiveButtons(flags({ affiliation })), none, `draft ${affiliation}`);
    assert.deepEqual(designLiveButtons(flags({ affiliation, status: 'requested' })), none, `requested ${affiliation}`);
    assert.deepEqual(designLiveButtons(flags({ affiliation, status: 'approved' })), none, `approved ${affiliation}`);
  }
  assert.equal(designLiveButtons(flags({ role: 'admin', affiliation: undefined })).request, true);
  assert.equal(designLiveButtons(flags({ status: 'approved' })).reopen, true);
  assert.equal(designLiveButtons(flags({ status: 'approved', buildStarted: true })).reopen, false);
  assert.equal(designLiveButtons(flags({ role: 'admin', status: 'approved', buildStarted: true })).reopen, false);
});
