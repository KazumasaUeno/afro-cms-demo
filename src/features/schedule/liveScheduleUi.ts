import type { DevTask, ProjectSchedule, WbsId, WbsItem } from '@/types';
import type { TaskDoc } from '@/live/model';
import { defaultWbs, wbsOf } from '@/data/schedule';
import { formatDateTime } from '@/services/time';
import {
  MARK_IDS, sameDates, scheduleForSave, wbsProgressLive,
  type LiveWbsItem, type ScheduleCurrent, type ScheduleDates, type ScheduleInternal, type ScheduleStatus, type WbsMark,
} from '@/live/schedule';
import type { WbsDone } from './scheduleSource';
import type { WbsRow } from './wbsProgress';
import type { ScheduleDraft } from '@/data/schedule';

/**
 * live のスケジュールの画面（src/live/pages/LiveSchedulePage.tsx）の判定（LIVE_SCHEDULE_PLAN U3-b）。
 * React・Firebase の実体を import しない（tests/unit/liveScheduleUi.test.mjs が直接読む）。demo の部品からは import しない
 * （@/live/schedule を demo の bundle に入れない）。権限の実体は firestore.rules
 */

/* ---------- WBS のデータ源 ---------- */

/** WBS の行（保存済みの行＋読めない・無い行は予定日から導いた初期値。完了印の日時は外す＝下書きの比較に入れない） */
export function liveWbsItems(schedule: ProjectSchedule | undefined, startYmd: string): WbsItem[] {
  if (!schedule) return [];
  return wbsOf(schedule, startYmd).map((w) => ({ id: w.id, start: w.start, end: w.end, ...(w.assignee ? { assignee: w.assignee } : {}) }));
}

/** 保存済みの完了印（current.wbs の doneAt がある行。build は持たない） */
export function liveWbsDone(current: ScheduleCurrent | null): WbsDone {
  const out: WbsDone = {};
  for (const w of current?.wbs ?? []) if (w.doneAt && w.id !== 'build') out[w.id] = true;
  return out;
}

const devTask = (t: TaskDoc): DevTask => ({
  id: t.id, page: t.page, title: t.title, assigneeId: t.assigneeUids[0] ?? '', assigneeIds: t.assigneeUids, status: t.status, updatedAt: t.updatedAt,
});

/**
 * 実績に渡す構築タスク。読めない人（お客様＝afro でない・読み取りの失敗）は null（構築の行は％を出さない）。
 * 空配列で判定しない（お客様の useLiveTasks(null) も [] を返す。アフロ側の 0 件は 0% のまま。QA D-1）
 */
export function wbsTaskListOf(afro: boolean, tasks: { data: readonly TaskDoc[]; error?: unknown }): readonly TaskDoc[] | null {
  return afro && !tasks.error ? tasks.data : null;
}

/** 実績（構築の行は構築タスク、他の行は下書きの完了印）。tasks が null（読めない）なら構築の行は後の行の完了印か日付だけで状態を出し、割合は出さない（wbsProgressLive） */
export function liveWbsRows(items: readonly WbsItem[], done: WbsDone, tasks: readonly TaskDoc[] | null, today: string): WbsRow[] {
  const marked: LiveWbsItem[] = items.map((w) => (w.id !== 'build' && done[w.id] ? { ...w, doneAt: 'marked' } : { ...w }));
  return wbsProgressLive(marked, tasks, today).map((r) => {
    const row: WbsRow = {
      id: r.id, start: r.start, end: r.end, ...(r.assignee ? { assignee: r.assignee } : {}), percent: r.percent, done: r.done, status: r.status,
      ...(r.percentUnknown ? { percentUnknown: true as const } : {}),
    };
    if (r.id === 'build' && tasks) row.tasks = { done: r.tasks?.done ?? 0, total: r.tasks?.total ?? 0, list: tasks.map(devTask) };
    return row;
  });
}

/** 完了印の最後の操作（入力画面に出す文）。名前が読めなければ「—」 */
export function markNotes(internal: ScheduleInternal | null, names: Record<string, string | undefined>): Partial<Record<WbsId, string>> {
  const out: Partial<Record<WbsId, string>> = {};
  for (const id of MARK_IDS) {
    const m: WbsMark | undefined = internal?.marks[id];
    if (!m) continue;
    out[id] = `${m.state === 'done' ? '完了印を付けた' : '完了印を外した'}: ${formatDateTime(m.at)}・${names[m.by] ?? '—'}`;
  }
  return out;
}

/** 依頼中に WBS を変えるときの注意（アフロ側の画面だけ。依頼中も WBS は変えられる＝2026-11-27 lead 判断） */
export const SCHEDULE_REQUESTED_WBS_NOTE = '依頼中に WBS を変えると、お客様は画面を開き直してから承認することになります';

/* ---------- 版（開いた時点の値。競合の検出。L-4・AC-08） ---------- */

/** WBS に関わる internal の中身（担当・完了印）。ほかの保存（メモ・予定日）で internal の editSeq が進んでも、WBS の下書きは競合にしない */
const wbsInternalKey = (i: ScheduleInternal | null) =>
  i ? JSON.stringify([Object.entries(i.assignees).sort(), Object.entries(i.marks).map(([k, m]) => [k, m?.state, m?.at, m?.by]).sort()]) : null;

export function wbsTokenOf(current: ScheduleCurrent | null, internal: ScheduleInternal | null): string {
  return JSON.stringify({ c: current?.editSeq ?? null, i: wbsInternalKey(internal) });
}

/**
 * saveWbs に渡す開いた時点の editSeq。current は下書きを始めた時点の値、internal は WBS に関わる中身が変わっていなければいまの値
 * （変わっていれば -1＝必ず競合）
 */
export function wbsOpened(token: string, internal: ScheduleInternal | null): { current: number; internal: number } {
  const t = JSON.parse(token || '{}') as { c?: number | null; i?: string | null };
  return {
    current: typeof t.c === 'number' ? t.c : -1,
    internal: internal && t.i === wbsInternalKey(internal) ? internal.editSeq : -1,
  };
}

/** 予定日・メモに関わる internal の中身 */
const datesKey = (i: ScheduleInternal | null) => (i ? JSON.stringify([i.draft ?? null, i.note]) : null);

export function scheduleTokenOf(internal: ScheduleInternal | null): string {
  return JSON.stringify({ k: datesKey(internal) });
}

/** save / reopenAndSave に渡す開いた時点の editSeq（未作成なら null。開いた後に予定日・メモが変わっていれば -1＝必ず競合） */
export function scheduleOpened(token: string, internal: ScheduleInternal | null): number | null {
  const t = JSON.parse(token || '{}') as { k?: string | null };
  if ((t.k ?? null) !== datesKey(internal)) return -1;
  return internal ? internal.editSeq : null;
}

/* ---------- 予定日の保存の種類・ボタンの出し分け ---------- */

/**
 * 予定日の保存の種類: 承認済みで予定日を変える → 再計画（理由が要る）／ 依頼中に予定日を変える → 止める（先に取り下げ）／ それ以外 → 保存
 */
export function scheduleSaveKind(status: ScheduleStatus | undefined, internal: ScheduleInternal | null, draft: ScheduleDraft): 'save' | 'reopen' | 'blocked' {
  if (!status || !internal?.draft) return 'save';
  const changed = !sameDates(internal.draft, scheduleForSave(draft).draft);
  if (!changed || status === 'draft') return 'save';
  return status === 'approved' ? 'reopen' : 'blocked';
}

/* ---------- 予定日を変えたときの WBS の作り直し（LIVE_SCHEDULE_AI_REQUIREMENTS §8.2・C-03・AC-08） ---------- */

/** 保存済みの WBS（current.wbs）があり、保存済みの予定日から変わる保存か（作り直すかを聞く） */
export function askWbsRegen(current: ScheduleCurrent | null, internal: ScheduleInternal | null, draft: ScheduleDraft): boolean {
  if (!current?.wbs?.length || !internal?.draft) return false;
  return !sameDates(internal.draft, scheduleForSave(draft).draft);
}

/** 新しい予定日から導いた WBS（日付だけ defaultWbs の値。担当はいまの行のまま。完了印は saveWbs に変更なしで渡して残す） */
export function regeneratedWbs(items: readonly WbsItem[], draft: ScheduleDraft, startYmd: string): WbsItem[] {
  return regeneratedWbsFromDates(items, scheduleForSave(draft).draft, startYmd);
}

/** 保存済みの予定日（internal.draft の形）から導いた WBS（regeneratedWbs と同じ。再実行は保存済みの予定日から作る） */
export function regeneratedWbsFromDates(items: readonly WbsItem[], dates: ScheduleDates, startYmd: string): WbsItem[] {
  const who = new Map(items.map((w) => [w.id, w.assignee]));
  return defaultWbs(dates, startYmd).map((w) => {
    const a = who.get(w.id);
    return { id: w.id, start: w.start, end: w.end, ...(a ? { assignee: a } : {}) };
  });
}

export const SCHEDULE_WBS_REGEN_TEXT = {
  title: '作業ごとの予定（WBS）も作り直しますか？',
  body: '予定日が変わります。作業ごとの予定（WBS）も新しい予定日に合わせて作り直しますか。完了印と担当はそのまま残ります。作り直さない場合は、いまの WBS をそのまま残します。',
} as const;

/**
 * 予定日の保存は済んだが WBS の作り直しだけ失敗した（別の Transaction。他の端末の先の書き込み・通信の失敗）。
 * 予定日は保存済み・WBS は古いままであることを伝え、画面に「作り直す」の再実行を残す（同じ予定日で保存し直しても askWbsRegen は聞かないため）
 */
export const SCHEDULE_WBS_REGEN_FAILED_TEXT = {
  toast: '予定日は保存しました。作業ごとの予定（WBS）は作り直せていません。画面の「WBS を作り直す」からもう一度試してください',
  banner: '予定日は保存済みですが、作業ごとの予定（WBS）はまだ古い予定日のままです。',
  retry: 'WBS を作り直す',
} as const;

/** 再実行の版（いま読んでいる current・internal の editSeq。保存の後の値なので +1 しない）。current が無い・予定日の下書き（internal.draft）が無いなら null（再実行しない） */
export function wbsRegenRetryOpened(current: ScheduleCurrent | null, internal: ScheduleInternal | null): { current: number; internal: number } | null {
  if (!current || !internal?.draft) return null;
  return { current: current.editSeq, internal: internal.editSeq };
}

/** 再実行の前に他の端末が予定日を変えていた（失敗した時の予定日と保存済みの予定日が違う）。古い予定日の WBS を書かずに開き直してもらう */
export const SCHEDULE_WBS_REGEN_STALE_TEXT = '予定日が他の端末で変わっています。画面を開き直してから、作業ごとの予定（WBS）を確かめてください';

export type WbsRegenRetry =
  | { kind: 'none' }
  | { kind: 'stale' }
  | { kind: 'retry'; items: WbsItem[]; opened: { current: number; internal: number }; dates: ScheduleDates };

/**
 * 「WBS を作り直す」の再実行で何をするか。pending＝作り直しに失敗した時に保存した予定日。
 * 版は いま読んでいる editSeq、日付は保存済みの予定日（internal.draft）から導く。保存済みの予定日が pending と違う＝他の端末が
 * 先に変えた → 書かない（stale。呼び出し側は pending を消して開き直しを促す）。古い予定日の WBS を新しい予定日の上に書かないため
 */
export function wbsRegenRetryPlan(
  pending: ScheduleDates | null, current: ScheduleCurrent | null, internal: ScheduleInternal | null, items: readonly WbsItem[], startYmd: string,
): WbsRegenRetry {
  if (!pending) return { kind: 'none' };
  const opened = wbsRegenRetryOpened(current, internal);
  const saved = internal?.draft;
  if (!opened || !saved) return { kind: 'none' };
  if (!sameDates(saved, pending)) return { kind: 'stale' };
  return { kind: 'retry', items: regeneratedWbsFromDates(items, saved, startYmd), opened, dates: saved };
}

/** WBS の注意に作り直しの失敗と再実行の操作を出すか（canEdit のときだけ）。操作は 1 操作中（busy）・版が読めないときは押せない */
export function wbsRegenNotice(
  pending: ScheduleDates | null, canEdit: boolean, busy: boolean, current: ScheduleCurrent | null, internal: ScheduleInternal | null,
): { shown: false } | { shown: true; disabled: boolean } {
  if (!pending || !canEdit) return { shown: false };
  return { shown: true, disabled: busy || !wbsRegenRetryOpened(current, internal) };
}

/** 作り直しの後に残す失敗（成功なら null・失敗なら保存した予定日） */
export function pendingRegenAfterRegen(ok: boolean, dates: ScheduleDates): ScheduleDates | null {
  return ok ? null : dates;
}

/**
 * 予定日の保存（再計画を含む）の後に残す失敗。
 * 予定日を変えて保存し直せたら消す（前の失敗の予定日はもう古い。作り直すならこの保存で聞く）。
 * 予定日が同じ保存（メモだけ等）は作り直しを聞かないので、失敗を残す（Codex round 2 P2）
 */
export function pendingRegenAfterSave(prev: ScheduleDates | null, saveOk: boolean, savedDates: ScheduleDates): ScheduleDates | null {
  if (!saveOk || !prev) return prev;
  return sameDates(prev, savedDates) ? prev : null;
}

export const SCHEDULE_BLOCKED_TEXT = 'お客様に承認を依頼している間は予定日を変えられません。依頼を取り下げてから変えてください';

export interface ScheduleButtons {
  /** 「承認依頼済み（日時）」 */
  requested: boolean;
  /** 「承認を依頼する」 */
  request: boolean;
  /** 「依頼を取り下げる」（理由が要る） */
  withdraw: boolean;
  /** 「代理で承認」（管理者だけ） */
  proxy: boolean;
  /** 「お客様が承認済み」 */
  approved: boolean;
}

/**
 * 「保存済み」の行の右に出すもの。canEdit は アフロ側（管理者・担当の開発者）× 要件定義書の承認後 × アーカイブでない（表示の出し分け。実体は Rules）
 */
export function scheduleButtons(status: ScheduleStatus | undefined, role: 'admin' | 'developer' | 'client', canEdit: boolean, hasDraft: boolean): ScheduleButtons {
  const none: ScheduleButtons = { requested: false, request: false, withdraw: false, proxy: false, approved: false };
  if (!status) return none;
  if (status === 'requested') return { ...none, requested: true, withdraw: canEdit, proxy: canEdit && role === 'admin' };
  if (status === 'approved') return { ...none, approved: true };
  return { ...none, request: canEdit && hasDraft };
}

/* ---------- 案件詳細の「次に必要な作業」（影響分析 3: LiveProjectDetailPage:61-63） ---------- */

/** 要件定義書の承認後はスケジュール（文言は toProject の段階の文言＝p.nextAction）。それ前は demo と同じ判定（devNextWork） */
export function liveDetailNext(
  reqStatus: 'draft' | 'analyzed' | 'approved', nextAction: string, scheduleTo: string, work: { next: string; to: string },
): { label: string; to: string } {
  return reqStatus === 'approved' ? { label: nextAction, to: scheduleTo } : { label: work.next, to: work.to };
}

/** 承認依頼の前に待った保存のどれかが失敗したか（失敗していたら依頼しない＝保存前の内容が承認の対象になる。Codex P2 2026-11-28） */
export function pendingSaveFailed(results: readonly PromiseSettledResult<unknown>[]): boolean {
  return results.some((r) => r.status === 'rejected');
}
export const SCHEDULE_SAVE_FAILED_BEFORE_SUBMIT = '直前の保存ができませんでした。内容を確かめて保存してから依頼してください';
