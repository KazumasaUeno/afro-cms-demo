// live のスケジュール画面（U3-b）の判定（src/features/schedule/liveScheduleUi.ts・scheduleSource.ts）。React・Firebase を import しない。
// 実行: npm run test:unit
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  liveDetailNext, liveWbsDone, liveWbsItems, liveWbsRows, markNotes, scheduleButtons, scheduleOpened, scheduleSaveKind, scheduleTokenOf, SCHEDULE_REQUESTED_WBS_NOTE, wbsOpened, wbsTaskListOf, wbsTokenOf, pendingSaveFailed, SCHEDULE_SAVE_FAILED_BEFORE_SUBMIT, wbsRegenRetryOpened, SCHEDULE_WBS_REGEN_FAILED_TEXT,
  wbsRegenNotice, wbsRegenRetryPlan, pendingRegenAfterRegen, pendingRegenAfterSave, regeneratedWbs, SCHEDULE_WBS_REGEN_STALE_TEXT,
} from '../../src/features/schedule/liveScheduleUi.ts';
import { changedDone, sameDone } from '../../src/features/schedule/scheduleSource.ts';
import { validateScheduleInput } from '../../src/live/schedule.ts';

const sched = { buildDue: '2027-01-10', deliveryDate: '2027-01-20', releaseDate: '2027-01-31', savedAt: '2026-12-01T00:00:00.000Z', savedBy: 'x' };
const internal = (over = {}) => ({ draft: { buildDue: '2027-01-10', deliveryDate: '2027-01-20', releaseDate: '2027-01-31' }, note: '', assignees: {}, marks: {}, savedByName: 'a', editSeq: 3, updatedBy: 'u', ...over });
const draft = (over = {}) => ({ buildDue: '2027-01-10', deliveryDate: '2027-01-20', releaseDate: '2027-01-31', note: '', ...over });

test('changedDone / sameDone: 保存済みと違う行だけ（付ける true・外す false）', () => {
  assert.deepEqual(changedDone({ sitemap: true, design: false }, { design: true }), { sitemap: true, design: false });
  assert.deepEqual(changedDone({ sitemap: true }, { sitemap: true }), {});
  assert.ok(sameDone({ sitemap: false }, {}));
});

test('liveWbsItems / liveWbsDone: 保存済みの行は doneAt を外し、無い行は予定日から導く', () => {
  const s = { ...sched, wbs: [{ id: 'sitemap', start: '2026-12-02', end: '2026-12-05', doneAt: '2026-12-04T00:00:00Z', assignee: '黒田' }] };
  const items = liveWbsItems(s, '2026-12-02');
  assert.equal(items.length, 6);
  assert.deepEqual(items[0], { id: 'sitemap', start: '2026-12-02', end: '2026-12-05', assignee: '黒田' });
  assert.deepEqual(liveWbsItems(undefined, '2026-12-02'), []);
  assert.deepEqual(liveWbsDone({ wbs: [{ id: 'sitemap', start: 'a', end: 'b', doneAt: 'x' }, { id: 'build', start: 'a', end: 'b', doneAt: 'x' }] }), { sitemap: true });
});

test('liveWbsRows（構築タスクが読めない）: 構築は％不明、後の行の完了印（下書き）があれば完了 100%（CR Major 1）', () => {
  const its = liveWbsItems(sched, '2026-12-01');
  const unknown = liveWbsRows(its, {}, null, '2026-12-01').find((r) => r.id === 'build');
  assert.equal(unknown.percentUnknown, true);
  assert.equal(unknown.tasks, undefined);
  const done = liveWbsRows(its, { quality: true }, null, '2026-12-01').find((r) => r.id === 'build');
  assert.deepEqual([done.done, done.percent, done.status, done.percentUnknown], [true, 100, 'done', undefined]);
  assert.equal(liveWbsRows(its, {}, [], '2026-12-01').find((r) => r.id === 'build').percentUnknown, undefined, 'アフロ側（読める）は従来どおり');
});

test('wbsTaskListOf → liveWbsRows（配線。QA D-1）: お客様は useLiveTasks が [] でも null 扱いで％不明、アフロの 0 件は 0%', () => {
  const its = liveWbsItems(sched, '2026-12-01');
  const build = (afro, tasks) => liveWbsRows(its, {}, wbsTaskListOf(afro, tasks), '2026-12-01').find((r) => r.id === 'build');
  // お客様: useLiveTasks(null) は { data: [] }（NO_TASKS）を返す
  const client = build(false, { data: [], error: null });
  assert.deepEqual([client.percentUnknown, client.tasks], [true, undefined]);
  assert.equal(liveWbsRows(its, { release: true }, wbsTaskListOf(false, { data: [], error: null }), '2026-12-01').find((r) => r.id === 'build').percent, 100);
  // アフロ側: 0 件は 0%（％を出す）・読み取りの失敗は％不明
  const afro0 = build(true, { data: [], error: null });
  assert.deepEqual([afro0.percentUnknown, afro0.percent, afro0.tasks.total], [undefined, 0, 0]);
  assert.equal(build(true, { data: [], error: new Error('x') }).percentUnknown, true);
  // useLiveWbsSource が判定を通っている（空配列で判定する式に戻っていない）
  const page = readFileSync(new URL('../../src/live/pages/LiveSchedulePage.tsx', import.meta.url), 'utf8');
  assert.match(page, /const taskList = wbsTaskListOf\(afro, tasks\);/);
  assert.match(page, /const afro = account\.role === 'admin' \|\| account\.role === 'developer';/);
  assert.doesNotMatch(page, /tasks\.error \? null : tasks\.data/);
});

test('SCHEDULE_REQUESTED_WBS_NOTE: 依頼中に WBS を変えるときの注意（CR Minor 4。文言は lead 判断）', () => {
  assert.equal(SCHEDULE_REQUESTED_WBS_NOTE, '依頼中に WBS を変えると、お客様は画面を開き直してから承認することになります');
});

test('liveWbsRows: 完了印は下書きから、構築は構築タスク（一覧つき）', () => {
  const items = liveWbsItems(sched, '2026-12-02');
  const tasks = [{ id: 't1', title: 'A', page: 'top', assigneeUids: ['u1'], status: 'done', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '' },
    { id: 't2', title: 'B', page: 'top', assigneeUids: [], status: 'todo', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '' }];
  const rows = liveWbsRows(items, { sitemap: true, build: true }, tasks, '2026-12-01');
  assert.equal(rows.find((r) => r.id === 'sitemap').status, 'done');
  const build = rows.find((r) => r.id === 'build');
  assert.equal(build.percent, 50);
  assert.equal(build.tasks.list.length, 2);
  assert.equal(build.tasks.list[0].assigneeId, 'u1');
  assert.equal(liveWbsRows(items, {}, null, '2026-12-01').find((r) => r.id === 'build').tasks, undefined);
  assert.equal(rows.some((r) => 'doneAt' in r), false);
});

test('markNotes: 最後の操作と人', () => {
  const n = markNotes(internal({ marks: { sitemap: { state: 'undone', at: '2026-12-04T03:00:00.000Z', by: 'u1' } } }), { u1: '黒田' });
  assert.match(n.sitemap, /^完了印を外した: .*・黒田$/);
  assert.equal(markNotes(null, {}).sitemap, undefined);
});

test('版: WBS は current の editSeq を開いた時点で固定し、担当・完了印が変わったら必ず競合（-1）', () => {
  const cur = { revision: 0, editSeq: 5, updatedBy: '', copy: {} };
  const i = internal();
  const tok = wbsTokenOf(cur, i);
  assert.deepEqual(wbsOpened(tok, i), { current: 5, internal: 3 });
  // メモの保存で internal の editSeq が進んでも WBS の下書きは競合にしない
  assert.deepEqual(wbsOpened(tok, internal({ editSeq: 4, note: 'x' })), { current: 5, internal: 4 });
  assert.equal(wbsOpened(tok, internal({ editSeq: 4, assignees: { sitemap: '黒田' } })).internal, -1);
});

test('版: 予定日・メモは開いた後に変わっていれば -1、未作成は null', () => {
  assert.equal(scheduleOpened(scheduleTokenOf(null), null), null);
  const i = internal();
  assert.equal(scheduleOpened(scheduleTokenOf(i), i), 3);
  assert.equal(scheduleOpened(scheduleTokenOf(i), internal({ editSeq: 4, note: 'x' })), -1);
  assert.equal(scheduleOpened(scheduleTokenOf(null), i), -1);
});

test('scheduleSaveKind: 承認済みで予定日を変える → 再計画、依頼中 → 止める、メモだけ → 保存', () => {
  const i = internal();
  assert.equal(scheduleSaveKind('approved', i, draft({ releaseDate: '2027-02-01' })), 'reopen');
  assert.equal(scheduleSaveKind('requested', i, draft({ releaseDate: '2027-02-01' })), 'blocked');
  assert.equal(scheduleSaveKind('approved', i, draft({ note: 'メモ' })), 'save');
  assert.equal(scheduleSaveKind('draft', i, draft({ releaseDate: '2027-02-01' })), 'save');
  assert.equal(scheduleSaveKind(undefined, null, draft()), 'save');
});

test('scheduleButtons: 依頼中は取り下げ（アフロ）・代理承認（管理者だけ）、アーカイブ等で canEdit=false なら表示だけ', () => {
  assert.deepEqual(scheduleButtons('requested', 'admin', true, true), { requested: true, request: false, withdraw: true, proxy: true, approved: false });
  assert.equal(scheduleButtons('requested', 'developer', true, true).proxy, false);
  assert.deepEqual(scheduleButtons('requested', 'admin', false, true), { requested: true, request: false, withdraw: false, proxy: false, approved: false });
  assert.equal(scheduleButtons('draft', 'developer', true, true).request, true);
  assert.equal(scheduleButtons('draft', 'developer', true, false).request, false);
  assert.equal(scheduleButtons('draft', 'admin', false, true).request, false);
  assert.equal(scheduleButtons('approved', 'admin', true, true).approved, true);
  assert.equal(scheduleButtons(undefined, 'admin', true, true).request, false);
});

test('liveDetailNext: 要件定義書の承認後はスケジュールへ（影響分析 3）', () => {
  const work = { next: 'ヒアリング', to: '/dev/hearing' };
  assert.deepEqual(liveDetailNext('approved', 'スケジュールを入力する', '/schedule', work), { label: 'スケジュールを入力する', to: '/schedule' });
  assert.deepEqual(liveDetailNext('analyzed', 'x', '/schedule', work), { label: 'ヒアリング', to: '/dev/hearing' });
});

test('画面の日付の検査: 暦に無い日（2/30）・範囲外の年を止める', () => {
  assert.ok(validateScheduleInput(draft({ deliveryDate: '2027-02-30' })).deliveryDate);
  assert.ok(validateScheduleInput(draft({ buildDue: '1999-12-31' })).buildDue);
  assert.deepEqual(validateScheduleInput(draft()), {});
});

test('pendingSaveFailed（Codex P2 2026-11-28）: 待った保存が 1 つでも失敗なら承認依頼しない。submit がそれを使う', () => {
  assert.equal(pendingSaveFailed([]), false);
  assert.equal(pendingSaveFailed([{ status: 'fulfilled', value: undefined }]), false);
  assert.equal(pendingSaveFailed([{ status: 'fulfilled', value: undefined }, { status: 'rejected', reason: new Error('conflict') }]), true);
  assert.match(SCHEDULE_SAVE_FAILED_BEFORE_SUBMIT, /保存してから依頼/);
  const repo = readFileSync(new URL('../../src/live/repositories.tsx', import.meta.url), 'utf8');
  const wait = repo.indexOf('const pending = await Promise.allSettled([...(schedInflight.get(pid) ?? [])]);');
  const guard = repo.indexOf('if (pendingSaveFailed(pending)) throw new Error(SCHEDULE_SAVE_FAILED_BEFORE_SUBMIT);');
  assert.ok(wait > 0 && guard > wait && guard - wait < 200, 'submit は待った直後に失敗を確かめる');
});

test('WBS の版（token）は編集ダイアログを開いている間は追従しない（Codex P2 2026-11-28）', () => {
  const src = readFileSync(new URL('../../src/features/schedule/WbsSection.tsx', import.meta.url), 'utf8');
  assert.ok(src.includes('if (liveToken !== undefined && !dirty && !editing) setToken(liveToken);'));
  assert.ok(src.includes('}, [liveToken, dirty, editing]);'));
});
test('wbsRegenRetryOpened: 再実行の版はいまの editSeq（+1 しない）・current か予定日の下書きが無いなら null', () => {
  const cur = { revision: 0, editSeq: 4, wbs: [] };
  const int = { editSeq: 7, draft: { buildDue: '2027-01-10', deliveryDate: '2027-01-20', releaseDate: '2027-01-31' } };
  assert.deepEqual(wbsRegenRetryOpened(cur, int), { current: 4, internal: 7 });
  assert.equal(wbsRegenRetryOpened(null, int), null);
  assert.equal(wbsRegenRetryOpened(cur, null), null);
  assert.equal(wbsRegenRetryOpened(cur, { editSeq: 7 }), null, '予定日の下書きが無い');
});

const savedDates = { buildDue: '2027-01-10', deliveryDate: '2027-01-20', releaseDate: '2027-01-31' };
const regenCur = { revision: 0, editSeq: 4, wbs: [{ id: 'sitemap', start: '2026-12-02', end: '2026-12-05' }] };
const regenInt = (over = {}) => ({ editSeq: 7, draft: { ...savedDates }, ...over });
const regenItems = [{ id: 'sitemap', start: '2026-12-02', end: '2026-12-05', assignee: '黒田' }];

test('wbsRegenNotice: 失敗が残っていて canEdit のときだけ出す・busy や版が読めないときは押せない', () => {
  assert.deepEqual(wbsRegenNotice(null, true, false, regenCur, regenInt()), { shown: false });
  assert.deepEqual(wbsRegenNotice(savedDates, false, false, regenCur, regenInt()), { shown: false }, '見るだけの人には出さない');
  assert.deepEqual(wbsRegenNotice(savedDates, true, false, regenCur, regenInt()), { shown: true, disabled: false });
  assert.deepEqual(wbsRegenNotice(savedDates, true, true, regenCur, regenInt()), { shown: true, disabled: true }, '1 操作中');
  assert.deepEqual(wbsRegenNotice(savedDates, true, false, null, regenInt()), { shown: true, disabled: true }, 'current が無い');
  assert.deepEqual(wbsRegenNotice(savedDates, true, false, regenCur, { editSeq: 7 }), { shown: true, disabled: true }, '予定日の下書きが無い');
});

test('wbsRegenRetryPlan: 保存済みの予定日（internal.draft）といまの editSeq で作り直す。担当はいまの行のまま', () => {
  const plan = wbsRegenRetryPlan({ ...savedDates }, regenCur, regenInt(), regenItems, '2026-12-02');
  assert.equal(plan.kind, 'retry');
  assert.deepEqual(plan.opened, { current: 4, internal: 7 });
  assert.deepEqual(plan.dates, savedDates);
  assert.deepEqual(plan.items, regeneratedWbs(regenItems, { ...savedDates, note: '' }, '2026-12-02'), '新しい予定日で保存したときと同じ WBS');
  assert.equal(plan.items.find((w) => w.id === 'sitemap')?.assignee, '黒田');
  // buildDue の有無は空と同じ扱い（sameDates）
  const noBuild = { deliveryDate: '2027-01-20', releaseDate: '2027-01-31' };
  assert.equal(wbsRegenRetryPlan(noBuild, regenCur, regenInt({ draft: { ...noBuild } }), regenItems, '2026-12-02').kind, 'retry');
});

test('wbsRegenRetryPlan: 失敗の後に他の端末が予定日を変えていたら書かない（stale）', () => {
  const moved = regenInt({ editSeq: 8, draft: { ...savedDates, releaseDate: '2027-02-28' } });
  assert.deepEqual(wbsRegenRetryPlan({ ...savedDates }, regenCur, moved, regenItems, '2026-12-02'), { kind: 'stale' });
  assert.match(SCHEDULE_WBS_REGEN_STALE_TEXT, /開き直して/);
});

test('wbsRegenRetryPlan: 失敗が無い・版が読めないなら何もしない', () => {
  assert.deepEqual(wbsRegenRetryPlan(null, regenCur, regenInt(), regenItems, '2026-12-02'), { kind: 'none' });
  assert.deepEqual(wbsRegenRetryPlan(savedDates, null, regenInt(), regenItems, '2026-12-02'), { kind: 'none' });
  assert.deepEqual(wbsRegenRetryPlan(savedDates, regenCur, null, regenItems, '2026-12-02'), { kind: 'none' });
  assert.deepEqual(wbsRegenRetryPlan(savedDates, regenCur, { editSeq: 7 }, regenItems, '2026-12-02'), { kind: 'none' });
});

test('pendingRegenAfterRegen / pendingRegenAfterSave: 作り直しの失敗は保存した予定日を残し、成功・保存し直しで消す', () => {
  assert.deepEqual(pendingRegenAfterRegen(false, savedDates), savedDates);
  assert.equal(pendingRegenAfterRegen(true, savedDates), null);
  const moved = { ...savedDates, releaseDate: '2099-12-31' };
  assert.equal(pendingRegenAfterSave(savedDates, true, moved), null, '予定日を変えて保存し直したら消す');
  assert.deepEqual(pendingRegenAfterSave(savedDates, true, { ...savedDates }), savedDates, '予定日が同じ保存（メモだけ）では残す（Codex round 2 P2）');
  assert.deepEqual(pendingRegenAfterSave(savedDates, false, moved), savedDates, '保存できなければ残す');
  assert.equal(pendingRegenAfterSave(null, false, moved), null);
  assert.equal(pendingRegenAfterSave(null, true, moved), null);
  assert.match(SCHEDULE_WBS_REGEN_FAILED_TEXT.toast, /予定日は保存しました/);
  assert.match(SCHEDULE_WBS_REGEN_FAILED_TEXT.toast, /WBS/);
});

test('配線: 画面は上の判定を使い、注意の操作は WbsSection が出す（挙動は上の単体テスト）', () => {
  const page = readFileSync(new URL('../../src/live/pages/LiveSchedulePage.tsx', import.meta.url), 'utf8');
  for (const name of ['wbsRegenRetryPlan(', 'wbsRegenNotice(', 'pendingRegenAfterRegen(', 'pendingRegenAfterSave(', 'SCHEDULE_WBS_REGEN_FAILED_TEXT.toast', 'SCHEDULE_WBS_REGEN_STALE_TEXT', 'wbs: wbsShown']) {
    assert.ok(page.includes(name), name);
  }
  const section = readFileSync(new URL('../../src/features/schedule/WbsSection.tsx', import.meta.url), 'utf8');
  assert.match(section, /source\.noticeAction\.onClick/);
});
