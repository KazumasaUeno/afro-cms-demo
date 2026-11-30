import { Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material';
import { BadgeCheck, Undo2, UserCheck } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { DemoState } from '@/types';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { StatusPill } from '@/components/ui';
import { useToast } from '@/hooks/useToast';
import { useRepositories } from '@/repositories';
import { formatDateTime } from '@/services/time';
import { blankWork } from '@/store/projectWork';
import type { ScheduleDraft } from '@/data/schedule';
import type { WbsItem } from '@/types';
import { todayYmd } from '@/features/projects/projectForm';
import { proposeSchedule } from '@/features/schedule/proposeSchedule';
import { ScheduleView } from '@/features/schedule/ScheduleView';
import { changedDone, type WbsSource } from '@/features/schedule/scheduleSource';
import { wbsStartOf } from '@/features/schedule/wbsProgress';
import {
  askWbsRegen, liveWbsDone, liveWbsItems, liveWbsRows, markNotes, pendingRegenAfterRegen, pendingRegenAfterSave, regeneratedWbs, scheduleButtons, scheduleOpened,
  scheduleSaveKind, scheduleTokenOf, SCHEDULE_BLOCKED_TEXT, SCHEDULE_REQUESTED_WBS_NOTE, SCHEDULE_WBS_REGEN_FAILED_TEXT, SCHEDULE_WBS_REGEN_STALE_TEXT,
  SCHEDULE_WBS_REGEN_TEXT, wbsOpened, wbsRegenNotice, wbsRegenRetryPlan, wbsTaskListOf, wbsTokenOf,
} from '@/features/schedule/liveScheduleUi';
import { ApprovalRequestedPill, RequestApprovalAction } from '@/features/portal/RequestApprovalButtonView';
import { cleanProxyNote, PROXY_NOTE_MAX, proxyNoteLength, validateProxyNote } from '../proxyApproval';
import {
  cleanScheduleReason, liveScheduleState, scheduleForSave, validateScheduleInput, validateScheduleReason, validateWbsInput, type ScheduleCurrent, type ScheduleDates,
} from '../schedule';
import { toProject, type ProjectDoc } from '../model';
import { useAccountPeople, useLiveProjects, useLiveSchedule, useLiveScheduleActions, useLiveTasks, type LiveScheduleQuery } from '../repositories';
import { liveProjectView } from '../projectView';
import { useLiveSession } from '../session';
import { LoadError } from './shared';

/**
 * live のスケジュール（管理者 /schedule・担当の開発者 /dev/schedule。LIVE_SCHEDULE_PLAN U3-b）。
 * 見た目は demo と同じ部品（ScheduleView・WbsSection。L-13）に Firestore の値と操作を渡す。管理者は全案件で開発者と同じ操作（L-14）。
 * アーカイブ中・要件定義書の承認前は見るだけ。取り下げ・再計画の理由は必須でお客様にも見える（L-8）。表示の出し分けで、権限の実体は firestore.rules。
 * HearingGate の内側に置く（選んでいる案件。再読み込みしても保たれる。L-20）
 */
export default function LiveSchedulePage() {
  const currentId = useRepositories().projects.useCurrentId();
  const doc = useLiveProjects().data.find((p) => p.id === currentId);
  if (!doc) return null;
  return <LiveSchedule key={doc.id} doc={doc} />;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : '保存できませんでした。接続を確かめてください');

/** アフロ側（管理者・担当の開発者）が変えられるか（要件定義書の承認後・アーカイブでない） */
export function useCanEditSchedule(doc: ProjectDoc): boolean {
  const { account } = useLiveSession();
  return (account.role === 'admin' || account.role === 'developer') && doc.requirements.status === 'approved' && !doc.archived;
}

/** WBS のデータ源（スケジュールの画面と案件詳細で共用）。保存は canEdit のときだけ */
export function useLiveWbsSource(pid: string, sch: LiveScheduleQuery, view: DemoState, canEdit: boolean): WbsSource {
  const { account } = useLiveSession();
  const afro = account.role === 'admin' || account.role === 'developer';
  const tasks = useLiveTasks(afro ? pid : null);
  const actions = useLiveScheduleActions(pid);
  const toast = useToast();
  const markUids = Object.values(sch.internal?.marks ?? {}).map((m) => m?.by ?? '').filter(Boolean);
  const people = useAccountPeople(markUids);
  const start = wbsStartOf(view);
  const items = useMemo(() => liveWbsItems(view.schedule, start), [view.schedule, start]);
  const done = useMemo(() => liveWbsDone(sch.current), [sch.current]);
  const taskList = wbsTaskListOf(afro, tasks);
  return useMemo<WbsSource>(() => ({
    items, done,
    rows: (list, today, d) => liveWbsRows(list, d, taskList, today),
    validate: validateWbsInput,
    markNote: markNotes(sch.internal, Object.fromEntries(Object.entries(people).map(([uid, p]) => [uid, p.name]))),
    token: wbsTokenOf(sch.current, sch.internal),
    ...(canEdit ? {
      save: async (list, d, token) => {
        try {
          await actions.saveWbs(list, changedDone(d, done), wbsOpened(token, sch.internal));
          return true;
        } catch (e) {
          toast(errText(e), 'error');
          return false;
        }
      },
    } : {}),
  }), [items, done, taskList, sch.internal, sch.current, people, canEdit, actions, toast]);
}

/** 予定日の保存の後に作り直す WBS（日付だけ新しい予定日から。opened は保存の後の editSeq＝internal は保存で 1 進む。dates は保存した予定日） */
type WbsRegen = { items: WbsItem[]; opened: { current: number; internal: number }; dates: ScheduleDates };
type NoteDialog = {
  kind: 'withdraw' | 'reopen' | 'proxy'; shown?: ScheduleCurrent; requestedAt?: string; draft?: ScheduleDraft; opened?: number | null;
  resolve?: (ok: boolean) => void; regen?: WbsRegen | null;
};

function LiveSchedule({ doc }: { doc: ProjectDoc }) {
  const { account } = useLiveSession();
  const toast = useToast();
  const pid = doc.id;
  const { requirements } = useRepositories();
  const req = requirements.useCurrent(pid);
  const sch = useLiveSchedule(pid);
  const actions = useLiveScheduleActions(pid);
  const canEdit = useCanEditSchedule(doc);
  const project = useMemo(() => toProject(doc), [doc]);
  const st = useMemo(() => liveScheduleState(sch.summary, sch.current, sch.internal), [sch.summary, sch.current, sch.internal]);
  const view = useMemo(() => liveProjectView(project, req.data, [], blankWork(pid), st), [project, req.data, pid, st]);
  const wbsBase = useLiveWbsSource(pid, sch, view, canEdit);
  // 依頼中も WBS は変えられる（2026-11-27 lead 判断）。変えるとお客様は開き直してから承認することになる（L-18）ので、その旨を出す
  const requested = sch.summary?.status === 'requested';
  const wbs = useMemo<WbsSource>(() => (canEdit && requested ? { ...wbsBase, notice: SCHEDULE_REQUESTED_WBS_NOTE } : wbsBase), [wbsBase, canEdit, requested]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [note, setNote] = useState<NoteDialog | null>(null);
  const [noteText, setNoteText] = useState('');
  // 予定日を変える保存で、保存済みの WBS を作り直すか（LIVE_SCHEDULE_AI_REQUIREMENTS §8.2・C-03）。null＝保存をやめる
  const [wbsAsk, setWbsAsk] = useState<((regen: boolean | null) => void) | null>(null);
  // 予定日は保存済みで WBS の作り直しだけ失敗した（別の Transaction）。再実行の入口を残す（同じ予定日で保存し直しても聞かれないため）
  const [pendingRegen, setPendingRegen] = useState<ScheduleDates | null>(null);
  const status = sch.summary?.status;
  const start = wbsStartOf(view);
  // 予定日の案（案 B・ルール。§6.1）。入力画面の初期値だけで、案を作っても何も書かない（AC-02）。依頼中・アーカイブ中は入口を出さない（§8.1）
  const today = todayYmd();
  const scheduleAnswer = view.requirements.answers['q-schedule'];
  const proposal = useMemo(() => (canEdit && status !== 'requested'
    ? proposeSchedule({
      approvedAt: view.requirements.approvedAt, today, launchDate: project.launchDate,
      scheduleText: typeof scheduleAnswer === 'string' ? scheduleAnswer : undefined,
    })
    : undefined), [canEdit, status, view.requirements.approvedAt, today, project.launchDate, scheduleAnswer]);

  /** 1 操作ずつ（二重送信しない）。失敗は文言を出して false */
  const run = async (fn: () => Promise<void>, done: string, failText?: (e: unknown) => string): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
      toast(done);
      return true;
    } catch (e) {
      toast(failText ? failText(e) : errText(e), 'error');
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (sch.loading || req.loading) return <RouteLoader label="スケジュール" />;
  if (sch.error || req.error) return <LoadError what="スケジュール" />;

  const saved = st?.schedule;
  /** 予定日の保存が終わった後に WBS の日付を作り直す（完了印は変更なし＝残す・担当はいまの行のまま） */
  const regenWbs = async (r: WbsRegen): Promise<void> => {
    const ok = await run(() => actions.saveWbs(r.items, {}, r.opened), '作業ごとの予定（WBS）を新しい予定日に合わせました', () => SCHEDULE_WBS_REGEN_FAILED_TEXT.toast);
    setPendingRegen(pendingRegenAfterRegen(ok, r.dates));
  };
  /** 作り直しの再実行（いま読んでいる版・保存済みの予定日で。他の端末が予定日を変えていたら書かずに開き直しを促す） */
  const retryRegen = () => {
    const plan = wbsRegenRetryPlan(pendingRegen, sch.current, sch.internal, wbsBase.items, start);
    if (plan.kind === 'stale') { setPendingRegen(null); toast(SCHEDULE_WBS_REGEN_STALE_TEXT, 'error'); return; }
    if (plan.kind === 'retry') void regenWbs({ items: plan.items, opened: plan.opened, dates: plan.dates });
  };
  // 作り直しの失敗は WBS の注意（demo と同じ部品の中）に出し、再実行の操作を添える
  const regenNotice = wbsRegenNotice(pendingRegen, canEdit, busy, sch.current, sch.internal);
  const wbsShown: WbsSource = regenNotice.shown
    ? {
      ...wbs,
      notice: wbs.notice ? `${SCHEDULE_WBS_REGEN_FAILED_TEXT.banner} ${wbs.notice}` : SCHEDULE_WBS_REGEN_FAILED_TEXT.banner,
      noticeAction: { label: SCHEDULE_WBS_REGEN_FAILED_TEXT.retry, onClick: retryRegen, disabled: regenNotice.disabled },
    }
    : wbs;
  const save = async (draft: ScheduleDraft, token: string): Promise<boolean> => {
    const kind = scheduleSaveKind(status, sch.internal, draft);
    if (kind === 'blocked') { toast(SCHEDULE_BLOCKED_TEXT, 'error'); return false; }
    const opened = scheduleOpened(token, sch.internal);
    let regen: WbsRegen | null = null;
    if (askWbsRegen(sch.current, sch.internal, draft) && sch.current && sch.internal) {
      const answer = await new Promise<boolean | null>((resolve) => setWbsAsk(() => resolve));
      setWbsAsk(null);
      if (answer === null) return false;
      if (answer) regen = { items: regeneratedWbs(wbsBase.items, draft, start), opened: { current: sch.current.editSeq, internal: sch.internal.editSeq + 1 }, dates: scheduleForSave(draft).draft };
    }
    if (kind === 'reopen') {
      // 承認済みの予定日を変える＝再計画（理由が要る）。理由の入力が終わるまで入力画面は開いたまま
      return new Promise<boolean>((resolve) => { setNoteText(''); setNote({ kind: 'reopen', draft, opened, resolve, regen }); });
    }
    const ok = await run(() => actions.save(draft, opened), saved ? 'スケジュールを変更しました' : 'スケジュールを保存しました。お客様へスケジュールの承認を依頼できます');
    setPendingRegen((prev) => pendingRegenAfterSave(prev, ok, scheduleForSave(draft).draft));
    if (ok && regen) await regenWbs(regen);
    return ok;
  };

  const b = scheduleButtons(status, account.role, canEdit, !!sch.internal?.draft);
  const approval = (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
      {b.requested && sch.summary?.requestedAt && <ApprovalRequestedPill requestedAt={sch.summary.requestedAt} />}
      {b.approved && (
        <StatusPill tone="success" icon={<BadgeCheck size={13} />}>
          {sch.summary?.approvedVia === 'proxy' ? '代理で承認済み' : 'お客様が承認済み'}（{formatDateTime(sch.summary?.approvedAt)}）
        </StatusPill>
      )}
      {b.withdraw && (
        <Button variant="outlined" startIcon={<Undo2 size={16} />} disabled={busy} onClick={() => { setNoteText(''); setNote({ kind: 'withdraw' }); }}>
          依頼を取り下げる
        </Button>
      )}
      {b.proxy && sch.current && (
        <Button
          variant="outlined" startIcon={<UserCheck size={16} />} disabled={busy}
          onClick={() => { setNoteText(''); setNote({ kind: 'proxy', shown: sch.current ?? undefined, requestedAt: sch.summary?.requestedAt }); }}
        >
          代理で承認
        </Button>
      )}
      {b.request && <RequestApprovalAction busy={busy} onClick={() => { void run(() => actions.submit(), 'お客様へ承認を依頼しました'); }} />}
    </Stack>
  );

  const closeNote = (ok: boolean) => {
    note?.resolve?.(ok);
    setNote(null);
  };
  const proxy = note?.kind === 'proxy';
  const cleaned = proxy ? cleanProxyNote(noteText) : cleanScheduleReason(noteText);
  const noteError = proxy ? validateProxyNote(cleaned) : validateScheduleReason(cleaned);
  const submitNote = async () => {
    if (!note || noteError) return;
    // 開いた時点の版が無い再計画は送らない（-1 で代用しない。internal が無い＝記録が読めていない）
    if (note.kind === 'reopen' && typeof note.opened !== 'number') {
      toast('スケジュールの記録を読み込めませんでした。画面を開き直してください', 'error');
      closeNote(false);
      return;
    }
    const ok = note.kind === 'withdraw'
      ? await run(() => actions.withdraw(cleaned), 'お客様への承認の依頼を取り下げました')
      : note.kind === 'reopen' && note.draft && typeof note.opened === 'number'
        ? await run(() => actions.reopenAndSave(note.draft!, cleaned, note.opened as number), '予定日を変えました（再計画）。もう一度お客様へ承認を依頼してください')
        : note.shown
          ? await run(() => actions.proxyApprove({ ...note.shown!, requestedAt: note.requestedAt }, cleaned), 'スケジュールを代理で承認しました')
          : false;
    if (note.kind === 'reopen' && note.draft) { const d = scheduleForSave(note.draft).draft; setPendingRegen((prev) => pendingRegenAfterSave(prev, ok, d)); }
    if (ok && note.kind === 'reopen' && note.regen) await regenWbs(note.regen);
    if (ok) closeNote(true);
  };
  const TEXT = {
    withdraw: { title: '承認の依頼を取り下げますか？', body: 'お客様の承認待ちを取り下げ、下書きに戻します。直した後にもう一度依頼してください。', label: '取り下げる理由', go: '取り下げる' },
    reopen: { title: '承認済みの予定日を変えますか？', body: 'お客様が承認した予定日を変えると、承認が外れて下書きに戻ります（再計画）。変えた後にもう一度お客様へ承認を依頼してください。', label: '予定日を変える理由', go: '予定日を変える' },
    proxy: { title: 'お客様の代わりに承認しますか？', body: '承認すると、表示している予定日と WBS でお客様の承認済みになります。「アフロ（あなたの名前）が代理で承認」と理由・日時が承認の履歴に残り、お客様ポータルにも表示されます。', label: '代理で承認する理由', go: '代理で承認する' },
  } as const;
  const t = note ? TEXT[note.kind] : null;

  return (
    <>
      <ScheduleView
        source={{
          projectId: pid, saved, approved: doc.requirements.status === 'approved', editable: canEdit,
          ...(doc.archived ? { readOnlyNote: 'アーカイブ中のプロジェクトのため、スケジュールは見るだけです。' } : {}),
          validate: validateScheduleInput, save, token: scheduleTokenOf(sch.internal), approval, wbs: wbsShown, view,
          ...(proposal ? { proposal } : {}),
        }}
      />
      {wbsAsk && (
        <Dialog open onClose={() => wbsAsk(null)} maxWidth="xs" fullWidth aria-labelledby="sched-wbs-regen-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="sched-wbs-regen-title" variant="h3" sx={{ mb: 1 }}>{SCHEDULE_WBS_REGEN_TEXT.title}</Typography>
            <Typography variant="body2" color="text.secondary">{SCHEDULE_WBS_REGEN_TEXT.body}</Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" onClick={() => wbsAsk(false)}>作り直さない</Button>
            <Button variant="contained" onClick={() => wbsAsk(true)}>作り直す</Button>
          </DialogActions>
        </Dialog>
      )}
      {note && t && (
        <Dialog open onClose={() => !busy && closeNote(false)} maxWidth="xs" fullWidth aria-labelledby="sched-note-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="sched-note-title" variant="h3" sx={{ mb: 1 }}>{t.title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t.body}</Typography>
            <TextField
              label={t.label} required fullWidth size="small" autoFocus value={noteText} disabled={busy}
              onChange={(e) => setNoteText(e.target.value)} error={!!noteText && !!noteError}
              helperText={noteText && noteError ? noteError : `${proxy ? '例：11/26 の打ち合わせで口頭で承認をいただいた' : '理由を入力してください（お客様にも表示されます）'}（${proxyNoteLength(cleaned)}/${PROXY_NOTE_MAX}字）`}
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" disabled={busy} onClick={() => closeNote(false)}>キャンセル</Button>
            <Button variant="contained" disabled={busy || !!noteError} onClick={() => { void submitNote(); }}>{busy ? '送っています…' : t.go}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
