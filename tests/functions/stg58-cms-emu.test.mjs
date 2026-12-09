// stage-7 CMS サーバーのエミュレータ suite（npm run test:functions からだけ動く。以前は tests/unit/stg58CmsEmu.mjs で *.test.mjs でないため誰も実行していなかった）
// 対応: ST-01（cmsEvents 追記のみ）・AC-O12・冪等・ST-06・F-6・AC-O03 偽申告
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from './stg58-cms-emu-scenarios.mjs';

test('ST-01 T-17: 51 回保存 + publish→unpublish→delete のあと、cmsEvents は「その 3 件ちょうど」が全件残る（版は 50 で切れ、page は消える）', async () => {
  const r = await S.scenarioSaveManyPublishUnpublishDelete({ saves: 51 });
  assert.equal(r.versions, 50);
  // 保存だけでは event は出ない（review・scheduled を保存で外したときだけ）。だから残るのは操作の 3 件だけで、ID は世代つきの決定的な値
  assert.deepEqual(r.eventActions, ['publish', 'unpublish', 'delete']);
  assert.deepEqual(r.eventIds, [`${r.pageId}-p1-publish`, `${r.pageId}-p2-unpublish`, `${r.pageId}-e1-delete`]);
  assert.deepEqual(r.jobs, [`${r.pageId}-p1`, `${r.pageId}-p2`]);
  assert.equal(r.pageAfter, false, 'page は消える'); assert.equal(r.versionsAfter, 0, '版も消える（event だけが残る）');
});
test('AC-O12: 2 タブの同時保存は片方だけ成功し、もう片方は aborted', async () => {
  const r = await S.scenarioConcurrentSave({ parallel: 2 }); assert.deepEqual([r.ok, r.aborted], [1, 1]);
});
test('冪等: 同じ publish を 2 回（同じ ID）送っても event・job は 1 件。2 回目は duplicate（WARN）', async () => {
  const r = await S.scenarioDoublePublish(); assert.deepEqual([r.events, r.jobs, r.dups], [1, 1, [false, true]]);
});
test('ST-06 T-06: 予約後に archived にした案件では cmsTick が公開せず、schedule → scheduledCancelled の 2 件が残る', async () => {
  const r = await S.scenarioArchivedAfterSchedule();
  assert.equal(r.status, 'draft'); assert.deepEqual(r.actions, ['schedule', 'scheduledCancelled']);
});
test('F-6: enqueue が失敗しても TX は成立し job は queued のまま、cmsTick が拾って dryrun で完了する', async () => {
  const r = await S.scenarioEnqueueFails(); assert.equal(r.jobAfterCallable, 'queued'); assert.equal(r.jobAfterTick, 'dryrun');
});
test('AC-O03 偽申告: 開発者が role/side/actor を偽って送っても拒否。event は 1 件も増えない', async () => {
  const r = await S.scenarioForgedActor(); assert.equal(r.code, 'permission-denied'); assert.equal(r.events, 0);
});
test('pageId: 削除→再作成で pageId が変わり、2 つの delete event が別の page を指す（ID 衝突なし）', async () => {
  const r = await S.scenarioDeleteRecreate();
  assert.equal(r.same, false); assert.deepEqual(r.deletes, r.pages);
});
test('最終修正 9: 品質チェック中（draft / requested）の案件は、保存も状態の変更も not-operation で拒否され、ページ・event は 1 件も増えない', async () => {
  for (const status of ['draft', 'requested']) {
    const r = await S.scenarioNotOperationStage(status);
    assert.equal(r.saved, 'failed-precondition:not-operation', status);
    assert.equal(r.moved, 'failed-precondition:not-operation', status);
    assert.deepEqual([r.pages, r.events, r.unchanged], [0, 0, true], status);
  }
});
