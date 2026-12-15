// トップデザインの承認の記録を履歴に出す（docs/design/LIVE_DESIGN_IMPL_PLAN.md U2-0・影響分析 穴 1・回帰 1）。
// 段 0: kind 'design' を「トップデザイン（第N版）」と出す・「最後の確認」に数えない・依頼者の突き合わせは kind＋版。
// 純粋関数だけ（React・Firebase を import しない）。権限は tests/rules/。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalKindOf, approvalLogFrom, approvalLogsFrom, countsAsLastCheck } from '../../src/live/model.ts';

const ts = (iso) => ({ toDate: () => new Date(iso) });
const rec = (over = {}) => ({
  schemaVersion: 1, kind: 'design', action: 'submit', revision: 1, side: 'afro', actorUid: 'devB', actorName: '開発 B', actorEmail: 'b@x', at: ts('2026-11-29T01:00:00.000Z'), ...over,
});

test('kind design reads as design', () => {
  assert.equal(approvalKindOf({ kind: 'design' }), 'design');
  assert.equal(approvalLogFrom('p1', 'design-r1-submit', rec()).kind, 'design');
});

test('label トップデザイン（第N版）', () => {
  const t = (action, over = {}) => approvalLogFrom('p1', `design-r3-${action}`, rec({ action, revision: 3, ...over }));
  assert.equal(t('submit').action, 'トップデザインの承認を依頼');
  assert.equal(t('approve', { side: 'client', variant: 'minimal' }).action, 'トップデザインを承認');
  assert.equal(t('withdraw', { note: '配色を見直します' }).action, 'トップデザインの承認の依頼を取り下げ');
  assert.equal(t('reopen', { note: '写真を差し替え' }).action, 'トップデザインをやり直し');
  for (const a of ['submit', 'approve', 'withdraw', 'reopen']) {
    const l = t(a);
    assert.equal(l.target, 'トップデザイン（第3版）', a);
    assert.doesNotMatch(`${l.action}${l.target}`, /要件定義|スケジュール|サイトマップ|不明な記録/, a);
  }
  // 取り下げ・やり直しの理由はお客様にも見える（submit・approve には付けない）
  assert.equal(t('withdraw', { note: '配色を見直します' }).note, '配色を見直します');
  assert.equal(t('reopen', { note: '写真を差し替え' }).note, '写真を差し替え');
  assert.equal('note' in t('submit', { note: 'x' }), false);
  assert.equal('note' in t('approve', { side: 'client', note: 'x' }), false);
  // 代理承認は「アフロ（名前）が代理で承認」・対象はトップデザイン
  const p = t('approve', { proxy: true, note: '電話で承認', actorUid: 'admin1', actorName: '管理 一郎', actorRole: 'admin' });
  assert.equal(p.action, 'アフロ（管理 一郎）が代理で承認');
  assert.equal(p.target, 'トップデザイン（第3版）');
  assert.equal('note' in p, false);
});

test('countsAsLastCheck excludes design', () => {
  const l = approvalLogFrom('p1', 'design-r1-approve', rec({ action: 'approve', side: 'client' }));
  assert.equal(l.side, 'client');
  assert.equal(countsAsLastCheck(l), false);
  assert.equal(countsAsLastCheck({ side: 'client', kind: 'design' }), false);
  assert.equal(countsAsLastCheck({ side: 'client', kind: 'requirements' }), true);
});

test('keyOf separates design r1 from requirements r1', () => {
  const reqSubmitA = { id: 'requirements-r1-submit', data: { kind: 'requirements', action: 'submit', revision: 1, side: 'afro', actorUid: 'admin1' } };
  const legacySubmitA = { id: 'legacy-r1-submit', data: { action: 'submit', revision: 1, side: 'afro', actorUid: 'admin1' } };
  const dsgnSubmitB = { id: 'design-r1-submit', data: rec({ actorUid: 'devB' }) };
  const proxyBy = (uid) => ({ id: 'design-r1-approve', data: rec({ action: 'approve', proxy: true, note: 'n', actorUid: uid, actorName: '管理', actorRole: 'admin' }) });
  assert.equal(approvalLogsFrom('p1', [proxyBy('admin1'), dsgnSubmitB, reqSubmitA, legacySubmitA])[0].proxy.sameAsRequester, false);
  assert.equal(approvalLogsFrom('p1', [proxyBy('devB'), dsgnSubmitB, reqSubmitA, legacySubmitA])[0].proxy.sameAsRequester, true);
  // 逆向き: 要件定義書の代理承認はデザインの依頼者と突き合わせない
  const reqProxy = { id: 'requirements-r1-approve', data: { kind: 'requirements', action: 'approve', revision: 1, side: 'afro', proxy: true, note: 'n', actorUid: 'devB' } };
  assert.equal(approvalLogsFrom('p1', [reqProxy, dsgnSubmitB])[0].proxy.sameAsRequester, false);
});

test('missing kind stays requirements', () => {
  assert.equal(approvalKindOf({}), 'requirements');
  assert.equal(approvalKindOf({ kind: null }), 'requirements');
  const l = approvalLogFrom('p1', 'old', { action: 'approve', revision: 2, side: 'client', actorName: 'お客様' });
  assert.equal(l.kind, 'requirements');
  assert.equal(l.target, '要件定義（第2版）');
  assert.equal(l.action, '要件定義書を承認');
  assert.equal(countsAsLastCheck(l), true);
});

test('unknown kind build stays unknown', () => {
  assert.equal(approvalKindOf({ kind: 'bogus' }), 'unknown');
  assert.equal(approvalKindOf({ kind: 'Design' }), 'unknown');
  const l = approvalLogFrom('p1', 'build-r1-reopen', { kind: 'bogus', action: 'reopen', revision: 1, side: 'afro', actorName: 'x', note: '内部' });
  assert.equal(l.kind, 'unknown');
  assert.equal(l.action, '不明な記録');
  assert.equal(l.target, '不明な記録');
  assert.equal('note' in l, false);
  assert.equal(countsAsLastCheck({ side: 'client', kind: l.kind }), false);
});

test('12-15 QA: 手直しの再承認の記録（versionKind:refine）は「デザインの変更」と出す。通常の記録は今までどおり', async () => {
  const { approvalLogFrom } = await import('../../src/live/model.ts');
  const at = '2026-12-15T00:00:00.000Z';
  const sub = approvalLogFrom('p1', 'design-r3-submit', { kind: 'design', action: 'submit', revision: 3, versionKind: 'refine', actorName: 'A', at });
  assert.equal(sub.action, 'デザインの変更の確認を依頼');
  assert.equal(sub.target, 'デザインの変更（第3版）');
  assert.equal(approvalLogFrom('p1', 'x', { kind: 'design', action: 'approve', revision: 3, versionKind: 'refine', side: 'client', at }).action, 'デザインの変更を承認');
  assert.equal(approvalLogFrom('p1', 'x', { kind: 'design', action: 'withdraw', revision: 3, versionKind: 'refine', at }).action, 'デザインの変更の確認の依頼を取り下げ');
  const plain = approvalLogFrom('p1', 'design-r2-submit', { kind: 'design', action: 'submit', revision: 2, at });
  assert.equal(plain.action, 'トップデザインの承認を依頼');
  assert.equal(plain.target, 'トップデザイン（第2版）');
  assert.equal(approvalLogFrom('p1', 'x', { kind: 'sitemap', action: 'submit', revision: 1, versionKind: 'refine', at }).action, 'サイトマップの承認を依頼', 'design 以外は versionKind を見ない');
});
