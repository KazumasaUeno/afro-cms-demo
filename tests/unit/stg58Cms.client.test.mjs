// U-B テスト先行: クライアント側のデータ配線（src/live/cms.ts の純関数・src/live/cmsActions.ts の callable ラッパー）。
// 画面（UI）の配線は W2。ここは writeScope 内の 2 ファイルだけを読む。
// 契約: cms.ts は React・firebase を import しない純関数のモジュール（単体テストが直接読む。proxyApproval.ts と同じ流儀）
//   allowedCmsActions({role, assigned, stage, archived, status, hasPublished, isTop}) -> string[]（サーバーの権限表 REQ §4.2 と同じ。UI の出し分け用で、境界はサーバー）
//   approveArgs(meta, draftHash) -> {editSeq, draftHash}（承認は「見た版」だけ。AC-O06）
//   proxyArgs(note) -> {proxy:true, note} ／ note は cleanProxyNote 後 1〜200 字、空は throw
//   newRequestId() -> 毎回違う文字列（保存の再送判定。同じ操作の再送では呼び出し側が同じ値を使う）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read, exists } from './stg58Cms/_f.mjs';
const C = await import('../../src/live/cms.ts');

const ctx = (o = {}) => ({ role: 'client', assigned: false, stage: 'operation', archived: false, status: 'draft', hasPublished: false, isTop: false, ...o });

test('O03 UI: 開発者の出せる操作に公開系（publish/schedule/cancelSchedule/unpublish/approvePublish）が無い', () => {
  const a = C.allowedCmsActions(ctx({ role: 'developer', assigned: true, status: 'review' }));
  for (const x of ['publish', 'schedule', 'cancelSchedule', 'unpublish', 'approvePublish', 'reject']) assert.ok(!a.includes(x), x);
  assert.ok(a.includes('requestReview') || a.includes('withdrawReview'));
});

test('O05 UI: お客様は draft から publish / schedule / requestReview が出せ、review では approvePublish / reject が出せる', () => {
  const d = C.allowedCmsActions(ctx());
  for (const x of ['publish', 'schedule']) assert.ok(d.includes(x), x);
  const r = C.allowedCmsActions(ctx({ status: 'review' }));
  for (const x of ['approvePublish', 'reject']) assert.ok(r.includes(x), x);
});

test('O02 UI: 段階が運用・改善でない／archived では公開系を 1 つも出さない', () => {
  for (const o of [{ stage: 'build' }, { stage: 'quality' }, { archived: true }]) {
    const a = C.allowedCmsActions(ctx(o));
    for (const x of ['publish', 'schedule', 'approvePublish', 'unpublish']) assert.ok(!a.includes(x), `${JSON.stringify(o)} ${x}`);
  }
});

test('O11 UI: トップ・公開版ありのページに delete を出さない。公開版ありは unpublish を出す', () => {
  assert.ok(!C.allowedCmsActions(ctx({ isTop: true })).includes('delete'));
  assert.ok(!C.allowedCmsActions(ctx({ hasPublished: true, status: 'published' })).includes('delete'));
  assert.ok(C.allowedCmsActions(ctx({ hasPublished: true, status: 'published' })).includes('unpublish'));
  assert.ok(C.allowedCmsActions(ctx()).includes('delete'));
});

test('O09 UI: scheduled のときだけ cancelSchedule', () => {
  assert.ok(C.allowedCmsActions(ctx({ status: 'scheduled' })).includes('cancelSchedule'));
  assert.ok(!C.allowedCmsActions(ctx({ status: 'draft' })).includes('cancelSchedule'));
});

test('O16 UI: 管理者は代理（proxy）で公開系を出せる。note は必須（空は throw・201 字は throw・制御文字は除く）', () => {
  const a = C.allowedCmsActions(ctx({ role: 'admin', status: 'review' }));
  assert.ok(a.includes('approvePublish'));
  assert.throws(() => C.proxyArgs('  '));
  assert.throws(() => C.proxyArgs('あ'.repeat(201)));
  assert.deepEqual(C.proxyArgs('電話で承諾\n'), { proxy: true, note: '電話で承諾' });
  assert.equal(C.proxyArgs('あ'.repeat(200)).note.length, 200);
});

test('O06: approveArgs は「画面で見ていた版」の editSeq と draftHash をそのまま送る（今の値で上書きしない）', () => {
  assert.deepEqual(C.approveArgs({ editSeq: 7 }, 'h-seen'), { editSeq: 7, draftHash: 'h-seen' });
  assert.throws(() => C.approveArgs({ editSeq: 7 }, ''), 'draftHash 無しの承認は作れない');
});

test('O12: newRequestId は毎回違う', () => {
  const s = new Set(Array.from({ length: 50 }, () => C.newRequestId()));
  assert.equal(s.size, 50);
});

test('cms.ts は React / firebase を import しない（純関数。単体テストで直接読める）', () => {
  assert.doesNotMatch(read('src/live/cms.ts'), /from\s+['"](react|firebase|@\/live\/firebase)/);
});

test('cmsActions.ts: 全関数が httpsCallable。9 つのうちユーザー向け 6 つ（save/transition/finalize/deleteAsset/setPublishTarget/retry）と runCmsTickNow を呼ぶ。東京リージョン', () => {
  assert.ok(exists('src/live/cmsActions.ts'), 'src/live/cmsActions.ts が無い（0 件 = 未実装）');
  const s = read('src/live/cmsActions.ts');
  for (const n of ['saveCmsPage', 'transitionCmsPage', 'finalizeCmsAsset', 'deleteCmsAsset', 'setPublishTarget', 'retryPublish', 'runCmsTickNow']) {
    assert.match(s, new RegExp(`httpsCallable[^;]*'${n}'`), n);
    assert.match(s, new RegExp(`export\\s+(async\\s+)?(const|function)\\s+${n}\\b`), `${n} を export`);
  }
  assert.doesNotMatch(s, /deliverCmsPublishTask|cmsTick'/, '配信関数・Scheduler はクライアントから呼ばない');
  assert.match(s, /functionsRegion|FUNCTIONS_REGION/);
});
