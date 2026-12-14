// 手直し（HTML 書き出し → 取り込み → 再承認）の共有契約（IMPL_PLAN_STUDIO_HTML_IO U0。REQ §5.1・§5.2・§9A.3・§9A.7、THREAT SO-SEC-HIO-09・11）。React・Firebase を import しない。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REFINE_LIMITS, REFINE_REASONS, REFINE_SUMMARY_KEYS, buildExportMark, designRefineIsRequested, designRefineOf, expectedRevisionBase, isRefineReason, nextDesignRevision,
  parseExportMark, refineExportFileName, refinePolicy, refineRevisionsLeft, refineRootOf, versionPinStatus,
} from '../../src/shared/ai/studioRefine.ts';

const H = 'a'.repeat(64);
const none = (revision) => ({ status: 'none', revision });
const req = (revision) => ({ status: 'requested', revision, requestedAt: 'T', contentHash: H, changedPages: ['a-home'] });
const base = (o = {}) => ({ op: 'import', role: 'developer', affiliation: 'internal', assigned: true, mode: 'internal', studioMode: 'internal', archived: false, design: { status: 'approved' }, approvedSource: 'studio-ai', buildStatus: 'declared', ...o });
const reason = (o) => { const r = refinePolicy(base(o)); return r.ok ? 'ok' : r.reason; };

test('語彙: reason は REQ §5.1・§7.5・§9A.3・§12.1 と history-full・too-complex・disabled・request-reuse を含む', () => {
  for (const r of ['not-approved', 'legacy-version', 'base-not-approved', 'refine-pending', 'archived', 'build-locked', 'permission-denied', 'state-moved', 'disabled', 'rate-limited', 'shape', 'too-large', 'too-complex',
    'not-confirmed', 'unsafe-html', 'no-csp', 'image-new', 'image-missing', 'no-changes', 'pages-not-ready', 'checks-unacknowledged', 'sitemap-changed', 'revision-limit', 'design-refine-pending', 'history-full', 'request-reuse']) assert.ok(isRefineReason(r), r);
  assert.equal(new Set(REFINE_REASONS).size, REFINE_REASONS.length);
  assert.equal(isRefineReason('nope'), false);
  assert.equal(REFINE_LIMITS.maxHistory, 50); assert.equal(REFINE_LIMITS.maxRevision, 50); assert.equal(REFINE_LIMITS.fileBytes, 10 * 1024 * 1024); assert.equal(REFINE_LIMITS.htmlBytes, 300 * 1024);
  assert.equal(REFINE_LIMITS.rateMax, 20); assert.equal(REFINE_LIMITS.rateWindowMs, 600000); assert.equal(REFINE_LIMITS.parseTargetMs, 2000);
});

test('refinePolicy 権限（§5.2）: admin・社内の担当だけが export/import/revert/submit/withdraw。協力会社・担当外・お客様・無効・不明は permission-denied（偽の assigned/affiliation でも通らない）', () => {
  for (const op of ['export', 'import', 'revert', 'submit', 'withdraw']) {
    assert.notEqual(reason({ op, role: 'admin', assigned: false, affiliation: undefined, design: { status: 'approved', refine: req(3) }, ...(op === 'withdraw' ? {} : {}) }), 'permission-denied', `${op} admin`);
    for (const [name, o] of [['協力会社', { affiliation: 'partner' }], ['所属なし', { affiliation: undefined }], ['担当外', { assigned: false }], ['お客様', { role: 'client' }], ['none', { role: 'none' }], ['不明', { role: 'x' }]]) {
      assert.equal(reason({ op, ...o }), 'permission-denied', `${op} × ${name}`);
    }
  }
  assert.equal(reason({ op: 'proxyApprove', role: 'developer' }), 'permission-denied'); assert.equal(reason({ op: 'approve', role: 'admin' }), 'permission-denied');
  assert.equal(reason({ op: 'status', role: 'developer', affiliation: 'partner' }), 'ok', '協力会社も状態は読める（見るだけ）');
  assert.equal(reason({ op: 'status', role: 'client' }), 'permission-denied');
});

test('refinePolicy 関門（P-21）: off と STUDIO_AI_MODE off は disabled。withdraw だけは off でも通る。status は関門で止まらない', () => {
  for (const op of ['export', 'import', 'revert', 'submit']) {
    assert.equal(reason({ op, mode: 'off' }), 'disabled', `${op} mode off`); assert.equal(reason({ op, studioMode: 'off' }), 'disabled', `${op} studio off`);
  }
  assert.equal(reason({ op: 'withdraw', mode: 'off', studioMode: 'off', design: { status: 'approved', refine: req(3) } }), 'ok');
  assert.equal(reason({ op: 'approve', role: 'client', mode: 'off', design: { status: 'approved', refine: req(3) }, customerVisible: true }), 'disabled');
  assert.equal(reason({ op: 'proxyApprove', role: 'admin', mode: 'off', design: { status: 'approved', refine: req(3) } }), 'disabled');
  assert.equal(reason({ op: 'status', mode: 'off', studioMode: 'off' }), 'ok');
  assert.equal(reason({ op: 'import', mode: 'on', studioMode: 'on' }), 'ok');
});

test('refinePolicy 状態（REQ §5.1 の 1〜8）', () => {
  assert.equal(reason({ design: { status: 'draft' } }), 'not-approved'); assert.equal(reason({ design: {} }), 'not-approved');
  assert.equal(reason({ approvedSource: 'template' }), 'legacy-version'); assert.equal(reason({ approvedSource: 'unknown' }), 'legacy-version'); assert.equal(reason({ approvedSource: null }), 'legacy-version');
  assert.equal(reason({ baseApproved: false }), 'base-not-approved'); assert.equal(reason({ op: 'export', baseApproved: false }), 'ok', '古い系列も書き出しは可');
  assert.equal(reason({ design: { status: 'approved', refine: req(3) } }), 'refine-pending'); assert.equal(reason({ op: 'export', design: { status: 'approved', refine: req(3) } }), 'ok');
  assert.equal(reason({ design: { status: 'approved', refine: none(3) } }), 'ok', 'status none は依頼中でない');
  assert.equal(reason({ archived: true }), 'archived'); assert.equal(reason({ op: 'export', archived: true }), 'ok');
  for (const b of ['requested', 'approved']) { assert.equal(reason({ buildStatus: b }), 'build-locked', b); assert.equal(reason({ op: 'export', buildStatus: b }), 'ok'); }
  for (const b of ['declared', undefined, 'none']) assert.equal(reason({ buildStatus: b }), 'ok', String(b));
  assert.equal(reason({ pageKnown: false }), 'permission-denied'); assert.equal(reason({ op: 'export', pageKnown: false }), 'permission-denied');
  assert.equal(reason({ historyFull: true }), 'history-full'); assert.equal(reason({ expectCurMatches: false }), 'state-moved'); assert.equal(reason({ rateLimited: true }), 'rate-limited');
});

test('refinePolicy 再承認の依頼（§9A.3 の 1〜9）と遷移（§9A.7）', () => {
  const s = (o = {}) => reason({ op: 'submit', changedCount: 2, pagesReady: true, allAcked: true, sitemapSame: true, revisionsLeft: 10, ...o });
  assert.equal(s(), 'ok'); assert.equal(s({ changedCount: 0 }), 'no-changes'); assert.equal(s({ pagesReady: false }), 'pages-not-ready'); assert.equal(s({ allAcked: false }), 'checks-unacknowledged');
  assert.equal(s({ sitemapSame: false }), 'sitemap-changed'); assert.equal(s({ buildStatus: 'approved' }), 'build-locked'); assert.equal(s({ design: { status: 'approved', refine: req(3) } }), 'refine-pending');
  assert.equal(s({ revisionsLeft: 0 }), 'revision-limit'); assert.equal(s({ archived: true }), 'archived'); assert.equal(s({ approvedSource: 'template' }), 'legacy-version');
  const rq = { status: 'approved', refine: req(3) };
  assert.equal(reason({ op: 'approve', role: 'client', design: rq, customerVisible: true }), 'ok'); assert.equal(reason({ op: 'approve', role: 'client', design: rq, customerVisible: false }), 'not-customer-visible');
  assert.equal(reason({ op: 'approve', role: 'client', design: { status: 'approved' }, customerVisible: true }), 'state'); assert.equal(reason({ op: 'proxyApprove', role: 'admin', design: rq }), 'ok');
  assert.equal(reason({ op: 'withdraw', design: { status: 'approved' } }), 'state'); assert.equal(reason({ op: 'withdraw', design: rq, archived: true }), 'archived');
});

test('版の番号（DF-1・P-7・P-19）: refine が無ければ今と同じ・refine の番号を越える・再送の判定の基準・残数', () => {
  assert.equal(nextDesignRevision({ revision: 3 }), 4); assert.equal(nextDesignRevision({}), 1); assert.equal(nextDesignRevision(undefined), 1);
  assert.equal(nextDesignRevision({ revision: 3, refine: none(5) }), 6); assert.equal(nextDesignRevision({ revision: 3, refine: req(4) }), 5); assert.equal(nextDesignRevision({ revision: 6, refine: none(5) }), 7);
  assert.equal(nextDesignRevision({ revision: 3, refine: { status: 'none', revision: 'x' } }), 4);
  assert.equal(expectedRevisionBase({ revision: 3 }, 3), 3); assert.equal(expectedRevisionBase({ revision: 3, refine: none(5) }, 3), 5);
  assert.equal(refineRevisionsLeft({ revision: 3 }), 47); assert.equal(refineRevisionsLeft({ revision: 49 }), 1); assert.equal(refineRevisionsLeft({ revision: 50 }), 0); assert.equal(refineRevisionsLeft({ revision: 3, refine: none(50) }), 0);
});

test('designRefineOf: 許可リストのキーだけ・壊れた形は null（SO-SEC-HIO-11）。依頼者の uid・rootRevision は捨てる', () => {
  assert.deepEqual(designRefineOf(none(4)), none(4));
  assert.deepEqual(designRefineOf({ ...req(4), requestedBy: 'u1', rootRevision: 1, ack: [] }), req(4));
  assert.deepEqual([...REFINE_SUMMARY_KEYS].sort(), ['changedPages', 'contentHash', 'requestedAt', 'revision', 'status']);
  for (const bad of [null, undefined, 5, [], {}, { status: 'none' }, { status: 'none', revision: 0 }, { status: 'x', revision: 3 }, { ...req(3), contentHash: 'zz' }, { ...req(3), changedPages: 'a' }, { ...req(3), changedPages: [1] }]) assert.equal(designRefineOf(bad), null, JSON.stringify(bad));
  assert.equal(designRefineIsRequested({ refine: req(3) }), true); assert.equal(designRefineIsRequested({ refine: none(3) }), false); assert.equal(designRefineIsRequested({ refine: { status: 'requested' } }), true, '壊れていても requested なら閉じる側');
  assert.equal(designRefineIsRequested({}), false);
});

test('versionPinStatus（DF-7）: 今の判定は不変・refine の依頼中の版は requested・current', () => {
  const d = { status: 'approved', revision: 2, approvedRevision: 2 };
  assert.deepEqual(versionPinStatus(d, 2), { status: 'approved', current: true }); assert.deepEqual(versionPinStatus(d, 1), { status: 'other', current: false });
  assert.deepEqual(versionPinStatus({ status: 'requested', revision: 3, approvedRevision: 2 }, 3), { status: 'requested', current: true });
  assert.deepEqual(versionPinStatus({ ...d, refine: req(3) }, 3), { status: 'requested', current: true });
  assert.deepEqual(versionPinStatus({ ...d, refine: req(3) }, 2), { status: 'approved', current: true }, '前の承認版は承認のまま');
  assert.deepEqual(versionPinStatus({ ...d, refine: none(3) }, 3), { status: 'other', current: false });
  assert.deepEqual(versionPinStatus(undefined, 1), { status: 'other', current: false });
});

test('refineRootOf: AI 版（kind 無し）はその番号・refine は rootRevision・旧方式と未知は legacy-version・壊れは not-approved', () => {
  assert.deepEqual(refineRootOf({ source: 'studio-ai', revision: 2 }), { ok: true, root: 2 });
  assert.deepEqual(refineRootOf({ source: 'studio-ai', kind: 'refine', revision: 5, rootRevision: 2 }), { ok: true, root: 2 });
  for (const m of [{ revision: 2 }, { source: 'x', revision: 2 }, null, { source: 'studio-ai', kind: 'zzz', revision: 2 }]) assert.deepEqual(refineRootOf(m), { ok: false, reason: 'legacy-version' }, JSON.stringify(m));
  assert.deepEqual(refineRootOf({ source: 'studio-ai', revision: 0 }), { ok: false, reason: 'not-approved' }); assert.deepEqual(refineRootOf({ source: 'studio-ai', kind: 'refine', revision: 5 }), { ok: false, reason: 'not-approved' });
});

test('書き出しの印とファイル名（SO-SEC-HIO-16）: 往復・不正な値は throw / null・pid や会社名を持たない', () => {
  const m = { rootRevision: 2, pageKey: 'a-home', k: 3, sha: H };
  const tag = buildExportMark(m);
  assert.equal(tag, `<meta name="afro-studio-export" content="v1;r2;a-home;3;${H}">`);
  assert.deepEqual(parseExportMark(`<html><head>${tag}</head></html>`), m);
  assert.deepEqual(parseExportMark(`<META CONTENT='v1;r2;a-home;3;${H}' NAME=afro-studio-export>`), m);
  for (const bad of [{ ...m, rootRevision: 0 }, { ...m, pageKey: 'home' }, { ...m, k: -1 }, { ...m, sha: 'x' }]) assert.throws(() => buildExportMark(bad));
  for (const html of ['', '<p>x</p>', `<meta name="afro-studio-export" content="v2;r2;a-home;3;${H}">`, `<meta name="afro-studio-export" content="v1;r2;a-home;3;${H};p1">`, null]) assert.equal(parseExportMark(html), null);
  const name = refineExportFileName('お問い合わせ/フォーム:*?', 3, new Date(2026, 11, 14));
  assert.equal(name, 'お問い合わせ_フォーム_手直し3_20261214.html'); assert.equal(refineExportFileName('', 0, new Date(2026, 0, 5)), 'page_手直し0_20260105.html');
  assert.ok(!/[\\/:*?"<>|]/.test(refineExportFileName('a\\b<c>"d|e', 1, new Date(2026, 0, 5))));
});
