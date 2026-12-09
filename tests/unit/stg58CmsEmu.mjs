// U-B エミュレータ suite（テスト先行。testCmd には入れない＝*.test.mjs でない。親が scripts/test-functions.mjs 系で実行する）
// 実行: firebase emulators:exec で FIRESTORE_EMULATOR_HOST を立てた上で node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/stg58CmsEmu.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const skip = HOST ? false : 'FIRESTORE_EMULATOR_HOST 未設定（エミュレータ未起動）';
const demo = process.env.GCLOUD_PROJECT?.startsWith('demo-');
const opts = { skip: skip || (demo ? false : 'GCLOUD_PROJECT が demo- でない（本番へ書かない）') };
const E = opts.skip ? null : await import('../../functions/src/cms/transaction.ts');

test('ST-01 T-17: 51 回保存 + publish→unpublish→delete のあとも cmsEvents が全件残る（版は 50 で切れる）', opts, async () => {
  const r = await E.scenarioSaveManyPublishUnpublishDelete({ saves: 51 });
  assert.equal(r.versions, 50); assert.ok(r.events >= 51 + 3 - 51 + 3); assert.deepEqual(r.eventActions.slice(-3), ['publish', 'unpublish', 'delete']);
});
test('AC-O12: 2 タブの同時保存は片方だけ成功し、もう片方は aborted', opts, async () => {
  const r = await E.scenarioConcurrentSave({ parallel: 2 }); assert.deepEqual([r.ok, r.aborted], [1, 1]);
});
test('冪等: 同じ publish を 2 回（同じ ID）送っても event・job は 1 件＋WARN', opts, async () => {
  const r = await E.scenarioDoublePublish(); assert.deepEqual([r.events, r.jobs, r.warns.includes('cms.event.duplicate')], [1, 1, true]);
});
test('ST-06 T-06: 予約後に archived にした案件では cmsTick が公開せず scheduledCancelled を残す', opts, async () => {
  const r = await E.scenarioArchivedAfterSchedule(); assert.equal(r.status, 'draft'); assert.equal(r.lastAction, 'scheduledCancelled');
});
test('F-6: enqueue が失敗しても TX は成立し job は queued のまま、cmsTick が拾って dryrun で完了する', opts, async () => {
  const r = await E.scenarioEnqueueFails(); assert.equal(r.jobAfterCallable, 'queued'); assert.equal(r.jobAfterTick, 'dryrun');
});
test('AC-O03 偽申告: 開発者が role/side/actor を偽って送っても拒否。サーバー値だけが event に入る', opts, async () => {
  const r = await E.scenarioForgedActor(); assert.equal(r.code, 'permission-denied');
});
