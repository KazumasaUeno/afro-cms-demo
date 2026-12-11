import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  arrayRemove, arrayUnion, collection, deleteField, doc, getDoc, getDocFromServer, getDocs, limit, limitToLast, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc,
  Timestamp, updateDoc, where, writeBatch, type DocumentData,
} from 'firebase/firestore';
import { REQUIREMENT_QUESTIONS } from '@/data/requirements';
import { devUserToPerson, type DevPerson } from '@/data/people';
import { normalizeEmail } from '@/data/users';
import { buildProposal } from '@/features/requirements/buildProposal';
import { isAnswered, validateAnswer } from '@/features/requirements/validation';
import { projectFromDraft, siteHost } from '@/features/projects/projectForm';
import type { Query, Repositories } from '@/repositories/types';
import type { AnswerValue, ApprovalLog, ClientAccount, DesignId, DevUser, WbsId, WbsItem } from '@/types';
import { checkMemo, MEMO_CHECK_TEXT, normalizeMemo } from '@/features/design/designMemo';
import { freshCount } from '@/features/design/pins/pinModel';
import { PIN_TEXT } from '@/features/design/pins/pinText';
import type { DesignPin, DesignPinBinding, DesignPinDraft, DesignPinRevStats } from '@/features/design/pins/types';
import type { DesignPinDevice, DesignPinInput, DesignPinSide, DesignPinVariant } from '@/shared/ai/designPins';
import { pinAccess, pinFailReason, pinRequestId, pinsFromDocs, pinSubscriptionKey, pinTarget, pinTextToSend, revStatsFromDoc } from './designPins';
import { isPermissionDenied } from './portalSchedule';
import type { ScheduleDraft } from '@/data/schedule';
import type { AiDraftDoc, AiEditableV3, StoredProposal } from '@/types/aiDraft';
import { REQ_DOC_COPY, reqDocSubmitBlock, submitBlockText } from '@/features/requirements/aiDraft/reqDocView';
import { isJobRunning } from '@/features/requirements/aiDraft/aiDraftState';
import { pendingSaveFailed, SCHEDULE_SAVE_FAILED_BEFORE_SUBMIT } from '@/features/schedule/liveScheduleUi';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, db, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';
import {
  clientVersionToRead, createSitemapSaver, sitemapAiDraftOf, sitemapApprovalIdOf, sitemapApproveRecord, sitemapApproveReplay, sitemapCallableError, SitemapConflictError,
  sitemapConflict, sitemapDraftRequestInput, sitemapSaveInput, createSaverRegistry, sitemapInternalDoc, sitemapVersionDoc, SITEMAP_CONFLICT_TEXT,
  type SitemapAiDraft, type SitemapDraftOptions, type SitemapEdits, type SitemapInternal, type SitemapSaveStatus, type SitemapShown, type SitemapSummary, type SitemapVersion,
} from './sitemap';
import {
  clientFromAccount, clientFromInvite, deepIso, devFromAccount, devFromInvite, INVITE_PREFIX, LIST_LIMIT, MAX_MEMBERS, messageDoc, projectDoc, proposalForSave, proposalV2FromDraft, proposalV3FromDraft, reqDoc, toApprovalLogs, toProject,
  taskDoc, toSession, type MessageDoc, type ProjectDoc, type ReqDoc, type TaskDoc, type TaskStatus,
} from './model';
import { TASK_LIMIT, newestTasksInOrder, type NewTaskInput } from './tasks';
import {
  createDesignAnswersSaver, designAiDraftOf, designBackPlan, designAnswersForSave, designApproveBlock, designApproveInput, designCallableError, DesignConflictError, designConflict,
  designCopyRequestInput, designInternalDoc, designProxyNote, designReasonNote, designRequirementsDoc, designSubmitInput, designTransitionResult, designVersionDoc,
  designVersionToRead, DESIGN_CONFLICT_TEXT, designMemoDoc, EMPTY_DESIGN_MEMO, type DesignMemoDoc,
  type DesignAiDraft, type DesignCopyOptions, type DesignInternal, type DesignRequirements, type DesignSaveStatus, type DesignShown, type DesignSubmitArgs,
  type DesignSummary, type DesignVersion,
} from './design';
import { cleanConsultText, consultBlock, consultSide, seqId, validateConsultText } from './consult';
import { cleanProxyNote, validateProxyNote, proxyVersionOk } from './proxyApproval';
import {
  clientNeedsApprovedCopy, cleanScheduleReason, sameAssignees, scheduleApprovalIdOf, scheduleApproveReplay, sameDates, SCHEDULE_CONFLICT_TEXT, SCHEDULE_REVISION_MAX, scheduleApprovedCopyOf, scheduleConflict,
  scheduleDoc, scheduleForSave, scheduleInternalDoc, validateScheduleInput, validateScheduleReason, validateWbsInput, wbsForSave, wbsWriteChanged,
  type ScheduleApprovedCopy, type ScheduleCurrent, type ScheduleDates, type ScheduleInternal, type ScheduleSummary,
} from './schedule';
import { PendingAnswers } from './pendingAnswers';
import { cancelScheduledWrites, type ScheduledWrite } from './pendingWrites';
import type { LiveSession } from './session';
import { useSnapshot } from './useSnapshot';

/**
 * live（Firestore）の repository（BACKEND_FIREBASE §13.2 の 2 段目）。形は repositories/types.ts、権限の実体は firestore.rules。
 * - 読み取り: onSnapshot（useSnapshot）。案件の一覧は LiveDataProvider で 1 つだけ購読する
 * - 回答: 入力が落ち着いてからまとめて 1 回の update（PendingAnswers）。Rules を通らない途中の値は保存しない
 * - 確認依頼・差し戻し・承認: runTransaction（オンライン必須。状態と証跡を同じ書き込みにする。§7）
 */

const ANSWER_DEBOUNCE_MS = 1200;

interface LiveData {
  session: LiveSession;
  projects: Query<ProjectDoc[]>;
  currentId: string;
  select: (id: string) => void;
  pending: PendingAnswers;
  writes: AnswerWrites;
}

/**
 * 回答の書き込みの待ち合わせ（LiveDataProvider が 1 つ持つ。部品ごとに持つと、別の部品の「保存」が他の部品の予約した書き込みを待てない）
 * - timers: 入力が落ち着くのを待っている案件ごとの予約
 * - inflight: 送信中の書き込み（「保存済み」はこれが終わってから出す）
 */
interface AnswerWrites {
  timers: Map<string, ScheduledWrite>;
  inflight: Set<Promise<void>>;
}

const LiveDataContext = createContext<LiveData | null>(null);

function useLiveData(): LiveData {
  const v = useContext(LiveDataContext);
  if (!v) throw new Error('LiveDataProvider の内側で使う');
  return v;
}

const PROJECT_KEY = 'afro-cms-live:project';

/** 役割ごとの案件の購読（Rules はフィルタではないので、開発者は memberUids の条件を必ず付ける。お客様は自分の 1 件だけ get） */
function useProjectDocs(session: LiveSession): Query<ProjectDoc[]> {
  const { role, projectId } = session.account;
  const key = `${role}:${session.uid}:${projectId ?? ''}`;
  return useSnapshot<ProjectDoc[]>(key, (next, fail) => {
    if (role === 'client') {
      if (!projectId) {
        next([]);
        return () => undefined;
      }
      return onSnapshot(doc(db, 'projects', projectId), (s) => next(s.exists() ? [projectDoc(s)] : []), fail);
    }
    const base = collection(db, 'projects');
    // 新しく更新された順に上限まで（上限を超えた古い案件は出ない。docs/TODO.md）。開発者の条件は firestore.indexes.json の memberUids＋updatedAt
    const newest = [orderBy('updatedAt', 'desc'), limit(LIST_LIMIT)] as const;
    const q = role === 'admin' ? query(base, ...newest) : query(base, where('memberUids', 'array-contains', session.uid), ...newest);
    return onSnapshot(q, (s) => next(s.docs.map(projectDoc)), fail);
  }, NO_PROJECTS);
}
const NO_PROJECTS: ProjectDoc[] = [];

export function LiveDataProvider({ session, children }: { session: LiveSession; children: ReactNode }) {
  const projects = useProjectDocs(session);
  const [chosen, setChosen] = useState<string>(() => {
    try { return window.sessionStorage.getItem(PROJECT_KEY) ?? ''; } catch { return ''; }
  });
  const pendingRef = useRef<PendingAnswers | null>(null);
  pendingRef.current ??= new PendingAnswers();
  const writesRef = useRef<AnswerWrites | null>(null);
  writesRef.current ??= { timers: new Map(), inflight: new Set() };
  // ログアウト（無効化による強制ログアウトを含む）で外れたら、残った予約を止める。signOut の後に送っても Rules が拒否するだけなので、
  // 待っている呼び出し元へ「保存していない」と返す（無音で捨てない）。通常のログアウトは LiveLogoutButton が先に送り切る
  useEffect(() => {
    const writes = writesRef.current!;
    return () => {
      const n = cancelScheduledWrites(writes.timers, (t) => window.clearTimeout(t));
      if (n) console.warn('pending answer writes cancelled on unmount', n);
      // サイトマップの保存のまとめも捨てる（次にログインした人へ前の人の基準・失敗を残さない）
      siteSavers.clear();
      // デザインの回答の保存のまとめも同じ（穴 7）
      designSavers.clear();
    };
  }, []);
  const select = useCallback((id: string) => {
    setChosen(id);
    try { window.sessionStorage.setItem(PROJECT_KEY, id); } catch { /* 保存できなくても画面の状態としては選べる */ }
  }, []);
  // お客様は担当の 1 案件だけ。開発者・管理者は選んだ案件が一覧に無ければ（担当を外れた等）先頭の案件
  const currentId = session.account.role === 'client'
    ? session.account.projectId ?? ''
    : projects.data.some((p) => p.id === chosen) ? chosen : projects.data[0]?.id ?? '';
  const value = useMemo<LiveData>(() => ({ session, projects, currentId, select, pending: pendingRef.current!, writes: writesRef.current! }), [session, projects, currentId, select]);
  return <LiveDataContext.Provider value={value}>{children}</LiveDataContext.Provider>;
}

/** 案件の一覧（memberUids などの保存値つき。live の画面だけが使う） */
export function useLiveProjects(): Query<ProjectDoc[]> {
  return useLiveData().projects;
}

/** 表示中の 1 案件（案件の切り替えは既存の select()。一覧に無ければ null） */
export function useLiveCurrentProject(): ProjectDoc | null {
  const { projects, currentId } = useLiveData();
  return useMemo(() => projects.data.find((p) => p.id === currentId) ?? null, [projects.data, currentId]);
}

/* ---------- 構築タスク（projects/{pid}/tasks。docs/design/LIVE_DASHBOARD_TASKS_CONSULT.md §2.1・U2） ---------- */

const NO_TASKS: TaskDoc[] = [];
const tasksCol = (pid: string) => collection(db, 'projects', pid, 'tasks');

/**
 * 1 案件のタスク（リアルタイム。構築タスク画面とダッシュボードの構築状況が同じ形で購読する。キー t:{pid}）。
 * **新しい順に** TASK_LIMIT 件を取り、画面には古い順で渡す（単一フィールドの並び＝複合 Index 不要。desc も単一フィールドの自動 Index）。
 * 上限を超えたら出なくなるのは最も古いタスク（新しく追加したタスクは必ず出る。2026-11-25 U2 セキュリティレビューの指摘。tasks.ts taskLimitNote）。
 * 「自分の担当のみ」・状態別は画面で絞る。お客様は Rules で読めないので購読しない（null）
 */
export function useLiveTasks(projectId: string | null): Query<TaskDoc[]> {
  const role = useLiveData().session.account.role;
  const key = projectId && role !== 'client' ? `t:${projectId}` : null;
  return useSnapshot<TaskDoc[]>(key, (next, fail) =>
    onSnapshot(query(tasksCol(projectId!), orderBy('createdAt', 'desc'), limit(TASK_LIMIT)), (s) => next(newestTasksInOrder(s.docs.map(taskDoc))), fail), NO_TASKS);
}

/** タスクの追加・状態の変更（担当の開発者と admin。Rules の taskCreateOk / taskUpdateOk と同じ形。削除は無い） */
export function useLiveTaskActions(): {
  create: (projectId: string, input: NewTaskInput) => Promise<void>;
  setStatus: (projectId: string, taskId: string, status: TaskStatus) => Promise<void>;
} {
  const { session } = useLiveData();
  const uid = session.uid;
  const role = session.account.role;
  return useMemo(() => {
    // 担当の開発者と admin（全案件。2026-11-26 ADMIN_FULL_RIGHTS_PLAN U5）。担当かどうかの実体は Rules（taskCreateOk / taskUpdateOk）
    const guard = () => {
      if (role !== 'developer' && role !== 'admin') throw new Error('構築タスクを変更できるのは、担当の開発者と管理者だけです');
    };
    return {
      create: async (projectId, input) => {
        guard();
        // 書く値は prepareNewTask（tasks.ts）で検査・trim 済みのもの
        await setDoc(doc(tasksCol(projectId)), {
          schemaVersion: 1, title: input.title, page: input.page, assigneeUids: input.assigneeUids, status: 'todo',
          createdAt: serverTimestamp(), createdBy: uid, ...stamp(uid),
        });
      },
      setStatus: async (projectId, taskId, status) => {
        guard();
        await updateDoc(doc(db, 'projects', projectId, 'tasks', taskId), { status, ...stamp(uid) });
      },
    };
  }, [role, uid]);
}

/* ---------- 相談（projects/{pid}/messages と projects/{pid}.consult。docs/design/LIVE_DASHBOARD_TASKS_CONSULT.md §2.2・U3） ---------- */

const NO_MESSAGES: MessageDoc[] = [];
const msgsCol = (pid: string) => collection(db, 'projects', pid, 'messages');

/**
 * 1 案件の会話（リアルタイム。開いている会話 1 本だけ）。seq の古い順で、新しい方から max 件（orderBy('seq') limitToLast。単一フィールド＝複合 Index 不要）。
 * 「さらに読む」は max を増やして購読し直す（届くまで前の会話を出す。useSnapshot の keep）。一覧・未対応・バッジは案件一覧の consult（追加 Read 0）
 */
export function useLiveMessages(projectId: string | null, max: number): Query<MessageDoc[]> {
  const key = projectId ? `m:${projectId}:${max}` : null;
  return useSnapshot<MessageDoc[]>(key, (next, fail) =>
    onSnapshot(query(msgsCol(projectId!), orderBy('seq'), limitToLast(max)), (s) => next(s.docs.map(messageDoc)), fail), NO_MESSAGES,
    // 件数を増やして購読し直す間は、同じ案件の今の会話を出し続ける（読み込み中に空の表示へ戻さない）
    projectId ? `m:${projectId}` : undefined);
}

/**
 * 相談を 1 件送る（お客様＝自分の案件、担当の開発者と admin＝返信（admin は全案件。L-6））。
 * runTransaction: 案件を読む → seq = count + 1 → メッセージの作成と consult の更新を同じ書き込みにする（Rules の consultOk / msgCreateOk が両方の一致を強制）。
 * 同時に送られたら片方が競合でやり直し、次の番号になる。通信が切れて結果が分からないまま再送すると二重になりうる（設計 §2.2。送信中はボタンを無効にする）
 */
export function useLiveConsultActions(): { send: (projectId: string, text: string) => Promise<void> } {
  const { session } = useLiveData();
  return useMemo(() => ({
    send: async (projectId, raw) => {
      // 向きの制御・制御文字を除いてから検査して送る（Rules も同じ文字を拒否する。consult.ts cleanConsultText）
      const text = cleanConsultText(raw);
      const err = validateConsultText(text);
      if (err) throw new ConsultError(err);
      const { uid, account } = session;
      try {
        await runTransaction(db, async (tx) => {
          const ps = await tx.get(projRef(projectId));
          if (!ps.exists()) throw new ConsultError('プロジェクトが見つかりません');
          const p = projectDoc(ps);
          const side = consultSide(account.role, uid, account.projectId, p);
          if (!side) throw new ConsultError('このプロジェクトの相談には送信できません（閲覧のみ）');
          const block = consultBlock(p, Date.now());
          if (block) throw new ConsultError(block);
          const seq = (p.consult?.count ?? 0) + 1;
          tx.set(doc(msgsCol(projectId), seqId(seq)), {
            schemaVersion: 1, seq, text: text.trim(), side, authorUid: uid, authorName: account.name, at: serverTimestamp(),
          });
          // updatedAt は変えない（一覧の並びを相談で動かさない。consultOk は changed().hasOnly(['consult'])）
          tx.update(projRef(projectId), { consult: { count: seq, lastAt: serverTimestamp(), lastSide: side, lastName: account.name } });
        });
      } catch (e) {
        if (e instanceof ConsultError) throw e;
        // Rules の拒否（連投・名前の変更直後・担当を外れた等）。理由はサーバーから分からないので、よくある原因を案内する（ログには残す）
        console.warn('consult send failed', { projectId }, e);
        if (String((e as { code?: string }).code ?? '').endsWith('permission-denied')) {
          throw new ConsultError('送信できませんでした。少し時間をおいてから、もう一度お試しください（続けて送信した・担当が変わった可能性があります）');
        }
        throw e;
      }
    },
  }), [session]);
}

/** 画面にそのまま出せる理由つきの送信エラー */
export class ConsultError extends Error {}

/**
 * 担当の名前（accounts を uid ごとに 1 回 get。最大 20 件）。admin は全員、社内の開発者は社内・協力会社とも、
 * 協力会社の開発者は社内の人と自分だけ読める（firestore.rules accounts の get）。読めない人は「担当者（協力会社）」と出す
 */
export function useAccountPeople(uids: readonly string[]): Record<string, DevPerson> {
  const key = [...new Set(uids)].sort().join(',');
  const [people, setPeople] = useState<Record<string, DevPerson>>({});
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    const ids = key.split(',');
    Promise.all(ids.map(async (id): Promise<[string, DevPerson]> => {
      try {
        const s = await getDoc(doc(db, 'accounts', id));
        if (s.exists()) return [id, devUserToPerson(devFromAccount(s))];
      } catch (e) {
        // 権限で読めない（協力会社の開発者から他社の人）のは想定内。それ以外も名前の表示だけなので画面は止めない（ログには残す）
        if (!String((e as { code?: string }).code ?? '').endsWith('permission-denied')) console.warn('account name read failed', id, e);
      }
      return [id, unknownPerson(id)];
    })).then((entries) => { if (alive) setPeople(Object.fromEntries(entries)); });
    return () => { alive = false; };
  }, [key]);
  return people;
}

function unknownPerson(id: string): DevPerson {
  return devUserToPerson({ id, name: '担当者（協力会社）', role: '', email: '', affiliation: 'partner', status: 'active', createdAt: '' });
}

/* ---------- スケジュール（projects/{pid}.schedule・schedule/current・internal・approvals schedule-r{rev}-*。LIVE_SCHEDULE_PLAN §2・U2-2） ---------- */

const schedRef = (pid: string, sid: 'current' | 'internal') => doc(db, 'projects', pid, 'schedule', sid);
const schedApprRef = (pid: string, rev: number, action: 'submit' | 'approve' | 'withdraw' | 'reopen') =>
  doc(db, 'projects', pid, 'approvals', `schedule-r${rev}-${action}`);

/** 競合（ほかの人が先に保存した・表示した後に内容が変わった）。画面は最新を読み込んだ旨を出す（AC-08・L-18） */
export class ScheduleConflictError extends Error {}

export interface LiveScheduleQuery {
  summary: ScheduleSummary | null;
  current: ScheduleCurrent | null;
  /** 管理者・担当の開発者だけ（お客様は購読しない＝常に null） */
  internal: ScheduleInternal | null;
  /** お客様だけ: 下書き中で current の版が最後に承認された版と違うときの承認の記録の写し（clientScheduleView に渡す） */
  approvedCopy: ScheduleApprovedCopy | null;
  loading: boolean;
  error: Error | null;
}

/**
 * 1 案件のスケジュール（リアルタイム）。要約は案件文書（p:{pid}）。
 * 管理者・開発者: 要約があるときだけ current と internal を購読。お客様: current だけ、revision >= 1 のときだけ（S-1）。internal は購読しない
 */
export function useLiveSchedule(projectId: string | null): LiveScheduleQuery {
  const client = useLiveData().session.account.role === 'client';
  const p = useSnapshot<ProjectDoc | null>(projectId ? `p:${projectId}` : null, (next, fail) =>
    onSnapshot(projRef(projectId!), (s) => next(s.exists() ? projectDoc(s) : null), fail), null);
  const summary = p.data?.schedule ?? null;
  const readCurrent = !!projectId && !!summary && (!client || summary.revision >= 1);
  const c = useSnapshot<ScheduleCurrent | null>(readCurrent ? `sc:${projectId}` : null, (next, fail) =>
    onSnapshot(schedRef(projectId!, 'current'), (s) => next(s.exists() ? scheduleDoc(s.data({ serverTimestamps: 'estimate' }), s.data()) : null), fail), null);
  const readInternal = !!projectId && !!summary && !client;
  const i = useSnapshot<ScheduleInternal | null>(readInternal ? `si:${projectId}` : null, (next, fail) =>
    onSnapshot(schedRef(projectId!, 'internal'), (s) => next(s.exists() ? scheduleInternalDoc(s.data({ serverTimestamps: 'estimate' })) : null), fail), null);
  const copyRev = client && !c.loading ? clientNeedsApprovedCopy(summary, c.data) : null;
  const a = useSnapshot<ScheduleApprovedCopy | null>(projectId && copyRev !== null ? `sa:${projectId}:${copyRev}` : null, (next, fail) =>
    onSnapshot(schedApprRef(projectId!, copyRev!, 'approve'), (s) => next(s.exists() ? scheduleApprovedCopyOf(s.data()) : null), fail), null);
  return useMemo(() => ({
    summary, current: c.data, internal: i.data, approvedCopy: a.data,
    loading: p.loading || c.loading || i.loading || a.loading,
    error: p.error ?? c.error ?? i.error ?? a.error,
  }), [summary, c.data, i.data, a.data, p.loading, c.loading, i.loading, a.loading, p.error, c.error, i.error, a.error]);
}

/** 表示した版（承認の引数。ScheduleCurrent をそのまま渡せる。copy があればそれを写す＝L-18） */
export interface ScheduleShown { revision: number; editSeq: number; copy?: Record<string, unknown> }

export interface LiveScheduleActions {
  /** 予定日の下書きとメモ（初回は init）。openedEditSeq は開いた時点の internal.editSeq（未作成なら null） */
  save: (draft: ScheduleDraft, openedEditSeq: number | null) => Promise<void>;
  /** WBS の日付・担当・完了印。done は変えた行だけ（true＝付ける・false＝外す）。opened は開いた時点の current・internal の editSeq */
  saveWbs: (wbs: readonly WbsItem[], done: Partial<Record<WbsId, boolean>>, opened: { current: number; internal: number }) => Promise<void>;
  submit: () => Promise<void>;
  withdraw: (note: string) => Promise<void>;
  /** 承認済みの予定日を変える（再計画。理由は必須でお客様にも見える） */
  reopenAndSave: (draft: ScheduleDraft, note: string, openedEditSeq: number) => Promise<void>;
  approve: (shown: ScheduleShown) => Promise<void>;
  proxyApprove: (shown: ScheduleShown & { requestedAt: string | undefined }, note: string) => Promise<void>;
}

const isDenied = (e: unknown) => String((e as { code?: string }).code ?? '').endsWith('permission-denied');

/** 送信中の保存（submit は先に待つ＝要件定義書の flushNow 相当） */
const schedInflight = new Map<string, Set<Promise<unknown>>>();
function trackSched<T>(pid: string, run: Promise<T>): Promise<T> {
  const set = schedInflight.get(pid) ?? new Set();
  schedInflight.set(pid, set);
  set.add(run);
  const done = () => { set.delete(run); };
  run.then(done, done);
  return run;
}

/**
 * スケジュールの操作（1 操作＝1 runTransaction。形は firestore.rules の sched* の述語どおり）。
 * 楽観的排他: 開いた時点の editSeq ≠ TX 内 → ScheduleConflictError（Rules も editSeq == 前 + 1。L-4）。
 * 承認: 表示した版で送り写しは表示した値（L-18）。二重送信は WARN＋成功扱い、本人と代理がぶつかれば例外。permission-denied は「権限がありません」
 */
export function useLiveScheduleActions(projectId: string): LiveScheduleActions {
  const { session } = useLiveData();
  return useMemo<LiveScheduleActions>(() => {
    const { uid, account } = session;
    const pid = projectId;
    const afro = () => {
      if (account.role !== 'admin' && account.role !== 'developer') throw new Error('スケジュールを変更できるのは、担当の開発者と管理者だけです');
    };
    const denied = (e: unknown): never => {
      if (e instanceof ScheduleConflictError) throw e;
      if (isDenied(e)) {
        console.warn('schedule write denied', { projectId: pid });
        throw new Error('権限がありません（担当が変わった・アーカイブされた・ほかの人が先に操作した可能性があります）');
      }
      throw e;
    };
    /** 書ける状態か（要件定義書の承認後・アーカイブでない）を画面側でも見る */
    const gate = (ps: { exists: () => boolean }): ProjectDoc => {
      if (!ps.exists()) throw new Error('案件が見つかりません');
      const p = projectDoc(ps as Parameters<typeof projectDoc>[0]);
      if (p.archived) throw new Error('アーカイブ中の案件は変更できません');
      if (p.requirements.status !== 'approved') throw new Error('要件定義書の承認の後にスケジュールを入れられます');
      return p;
    };
    const checkDraft = (draft: ScheduleDraft) => {
      const first = Object.values(validateScheduleInput(draft))[0];
      if (first) throw new Error(first);
      return scheduleForSave(draft);
    };
    const reason = (raw: string) => {
      const note = cleanScheduleReason(raw);
      const err = validateScheduleReason(note);
      if (err) throw new Error(err);
      return note;
    };
    const internalFields = (draft: ScheduleDates, note: string) => ({ draft, note: note || deleteField(), savedByName: account.name });

    const save: LiveScheduleActions['save'] = async (input, openedEditSeq) => {
      afro();
      const { draft, note } = checkDraft(input);
      await trackSched(pid, runTransaction(db, async (tx) => {
        const ps = await tx.get(projRef(pid));
        const is = await tx.get(schedRef(pid, 'internal'));
        const sum = gate(ps).schedule ?? null;
        const before = is.exists() ? scheduleInternalDoc(is.data()) : null;
        if (scheduleConflict({ editSeq: openedEditSeq }, { editSeq: before?.editSeq ?? null })) throw new ScheduleConflictError(SCHEDULE_CONFLICT_TEXT.save);
        if (!sum) {
          // init（なし → draft）: 要約・current・internal を同じ書き込みで作る。WBS と完了印は持たない（L-23）
          const cs = await tx.get(schedRef(pid, 'current'));
          if (cs.exists() || is.exists()) throw new ScheduleConflictError(SCHEDULE_CONFLICT_TEXT.save);
          tx.update(projRef(pid), { schedule: { status: 'draft', revision: 0 }, ...stamp(uid) });
          tx.set(schedRef(pid, 'current'), { schemaVersion: 1, revision: 0, editSeq: 0, ...stamp(uid) });
          tx.set(schedRef(pid, 'internal'), { schemaVersion: 1, draft, ...(note ? { note } : {}), savedByName: account.name, editSeq: 0, ...stamp(uid) });
          return;
        }
        if (!before) throw new Error('スケジュールの記録が見つかりません');
        const datesChanged = !sameDates(before.draft, draft);
        if (datesChanged && sum.status === 'requested') throw new Error('お客様に承認を依頼している間は予定日を変えられません。依頼を取り下げてから変えてください');
        if (datesChanged && sum.status === 'approved') throw new Error('承認済みの予定日を変えるには、理由を入れて再計画してください');
        const f = internalFields(draft, note);
        tx.update(schedRef(pid, 'internal'), {
          ...(datesChanged ? f : { note: f.note, savedByName: f.savedByName }), editSeq: before.editSeq + 1, ...stamp(uid),
        });
      })).catch(denied);
    };

    const saveWbs: LiveScheduleActions['saveWbs'] = async (items, done, opened) => {
      afro();
      const row = Object.values(validateWbsInput(items))[0];
      const first = row && Object.values(row)[0];
      if (first) throw new Error(first);
      await trackSched(pid, runTransaction(db, async (tx) => {
        const ps = await tx.get(projRef(pid));
        const cs = await tx.get(schedRef(pid, 'current'));
        const is = await tx.get(schedRef(pid, 'internal'));
        if (!gate(ps).schedule || !cs.exists() || !is.exists()) throw new Error('先に予定日を保存してください');
        const rawCur = cs.data() as DocumentData;
        const cur = scheduleDoc(rawCur);
        const int = scheduleInternalDoc(is.data());
        if (!cur || !int) throw new Error('スケジュールの記録が読めません');
        if (scheduleConflict({ editSeq: opened.current }, { editSeq: cur.editSeq })
          || scheduleConflict({ editSeq: opened.internal }, { editSeq: int.editSeq })) throw new ScheduleConflictError(SCHEDULE_CONFLICT_TEXT.save);
        const now = serverTimestamp();
        const w = wbsForSave(items, rawCur.wbs, done, now, uid);
        if (wbsWriteChanged(w.wbs, rawCur.wbs, w.marks)) {
          tx.update(schedRef(pid, 'current'), { wbs: w.wbs, editSeq: cur.editSeq + 1, ...stamp(uid) });
        }
        const marks = Object.entries(w.marks);
        const asgChanged = !sameAssignees(w.assignees, int.assignees);
        if (marks.length || asgChanged) {
          // 完了印の記録は行ごと（変えない行は読んだまま残す＝Rules の markOk は前の値との等式）
          tx.update(schedRef(pid, 'internal'), {
            ...Object.fromEntries(marks.map(([id, m]) => [`marks.${id}`, m])),
            ...(asgChanged ? { assignees: Object.keys(w.assignees).length ? w.assignees : deleteField() } : {}),
            savedByName: account.name, editSeq: int.editSeq + 1, ...stamp(uid),
          });
        }
      })).catch(denied);
    };

    const submit: LiveScheduleActions['submit'] = async () => {
      afro();
      const pending = await Promise.allSettled([...(schedInflight.get(pid) ?? [])]);
      // 待った保存が失敗していたら依頼しない（保存前の内容が承認の対象になる。Codex P2 2026-11-28）
      if (pendingSaveFailed(pending)) throw new Error(SCHEDULE_SAVE_FAILED_BEFORE_SUBMIT);
      await runTransaction(db, async (tx) => {
        const ps = await tx.get(projRef(pid));
        const cs = await tx.get(schedRef(pid, 'current'));
        const is = await tx.get(schedRef(pid, 'internal'));
        const sum = gate(ps).schedule ?? null;
        if (!sum || !cs.exists() || !is.exists()) throw new Error('先に予定日を保存してください');
        if (sum.status !== 'draft') throw new Error(sum.status === 'requested' ? 'すでに承認を依頼しています' : '承認済みです。予定日を変えるときは再計画してください');
        const rev = sum.revision + 1;
        if (rev > SCHEDULE_REVISION_MAX) throw new Error(`承認の依頼は${SCHEDULE_REVISION_MAX}回までです`);
        const rawCur = cs.data() as DocumentData;
        const cur = scheduleDoc(rawCur);
        const draft = scheduleInternalDoc(is.data())?.draft;
        if (!cur || !draft) throw new Error('予定日を保存してから依頼してください');
        // current の予定日は下書きの写し（schedDraftCopy）。承認の記録はその後の current の写し（schedCopyOk。wbs は読んだまま）
        tx.update(schedRef(pid, 'current'), {
          revision: rev, deliveryDate: draft.deliveryDate, releaseDate: draft.releaseDate,
          ...(draft.buildDue ? { buildDue: draft.buildDue } : rawCur.buildDue !== undefined ? { buildDue: deleteField() } : {}),
          editSeq: cur.editSeq + 1, ...stamp(uid),
        });
        tx.set(schedApprRef(pid, rev, 'submit'), {
          schemaVersion: 1, kind: 'schedule', action: 'submit', revision: rev, side: 'afro', ...actor(session), at: serverTimestamp(),
          ...(draft.buildDue ? { buildDue: draft.buildDue } : {}), deliveryDate: draft.deliveryDate, releaseDate: draft.releaseDate,
          ...(rawCur.wbs !== undefined ? { wbs: rawCur.wbs } : {}),
        });
        tx.update(projRef(pid), {
          'schedule.status': 'requested', 'schedule.revision': rev, 'schedule.requestedAt': serverTimestamp(), 'schedule.releaseDate': draft.releaseDate, ...stamp(uid),
        });
      }).catch(denied);
    };

    const withdraw: LiveScheduleActions['withdraw'] = async (raw) => {
      afro();
      const note = reason(raw);
      await runTransaction(db, async (tx) => {
        const sum = gate(await tx.get(projRef(pid))).schedule ?? null;
        if (sum?.status !== 'requested') throw new Error('取り下げられるのは、お客様の承認待ちの間だけです');
        tx.set(schedApprRef(pid, sum.revision, 'withdraw'), {
          schemaVersion: 1, kind: 'schedule', action: 'withdraw', revision: sum.revision, side: 'afro', ...actor(session), at: serverTimestamp(), note,
        });
        tx.update(projRef(pid), { 'schedule.status': 'draft', ...stamp(uid) });
      }).catch(denied);
    };

    const reopenAndSave: LiveScheduleActions['reopenAndSave'] = async (input, rawNote, openedEditSeq) => {
      afro();
      const { draft, note: memo } = checkDraft(input);
      const note = reason(rawNote);
      await trackSched(pid, runTransaction(db, async (tx) => {
        const ps = await tx.get(projRef(pid));
        const is = await tx.get(schedRef(pid, 'internal'));
        const sum = gate(ps).schedule ?? null;
        if (sum?.status !== 'approved') throw new Error('再計画できるのは、お客様の承認の後だけです');
        const before = is.exists() ? scheduleInternalDoc(is.data()) : null;
        if (!before) throw new Error('スケジュールの記録が見つかりません');
        if (scheduleConflict({ editSeq: openedEditSeq }, { editSeq: before.editSeq })) throw new ScheduleConflictError(SCHEDULE_CONFLICT_TEXT.save);
        tx.update(schedRef(pid, 'internal'), { ...internalFields(draft, memo), editSeq: before.editSeq + 1, ...stamp(uid) });
        tx.set(schedApprRef(pid, sum.revision, 'reopen'), {
          schemaVersion: 1, kind: 'schedule', action: 'reopen', revision: sum.revision, side: 'afro', ...actor(session), at: serverTimestamp(), note,
        });
        tx.update(projRef(pid), { 'schedule.status': 'draft', ...stamp(uid) });
      })).catch(denied);
    };

    /** お客様の承認と代理承認の共通部分（L-18: 表示した版で送る。写しは表示した値） */
    const approveAs = async (shown: ScheduleShown, proxy: { note: string; requestedAt: string | undefined } | null) => {
      let rev = -1;
      const otherText = proxy ? 'お客様がすでに承認しています' : 'アフロがすでに代理で承認しています';
      try {
        const replayed = await runTransaction(db, async (tx) => {
          const ps = await tx.get(projRef(pid));
          const cs = await tx.get(schedRef(pid, 'current'));
          const sum = gate(ps).schedule ?? null;
          if (sum?.status === 'approved' && sum.approvalId === scheduleApprovalIdOf(sum.revision) && shown.revision === sum.revision) {
            // 別タブで同じ版を先に承認した（二重押し）。記録の種類（お客様・代理）が押した側と同じなら成功として扱う
            const ex = await tx.get(schedApprRef(pid, sum.revision, 'approve'));
            const replay = scheduleApproveReplay(sum, shown.revision, ex.exists() ? ex.data() : null, !!proxy);
            if (replay === 'other') throw new Error(otherText);
            if (replay === 'same') return ex.id;
          }
          if (sum?.status !== 'requested') throw new Error('いまは承認できる状態ではありません');
          rev = sum.revision;
          if (proxy && !proxyVersionOk(proxy.requestedAt, sum.requestedAt)) {
            throw new ScheduleConflictError('スケジュールが更新されました。内容を確認し直してから代理で承認してください');
          }
          const cur = cs.exists() ? scheduleDoc(cs.data() as DocumentData) : null;
          if (!cur || cur.revision !== sum.revision || scheduleConflict(shown, { editSeq: cur.editSeq, revision: sum.revision })) {
            throw new ScheduleConflictError(SCHEDULE_CONFLICT_TEXT.approve);
          }
          tx.set(schedApprRef(pid, rev, 'approve'), {
            schemaVersion: 1, kind: 'schedule', action: 'approve', revision: rev, side: proxy ? 'afro' : 'client', ...actor(session), at: serverTimestamp(),
            ...(proxy ? { proxy: true, note: proxy.note } : {}),
            ...(shown.copy ?? cur.copy),
          });
          tx.update(projRef(pid), {
            'schedule.status': 'approved', 'schedule.approvedRevision': rev, 'schedule.approvedAt': serverTimestamp(), 'schedule.approvedBy': uid,
            'schedule.approvalId': scheduleApprovalIdOf(rev), 'schedule.approvedVia': proxy ? 'proxy' : deleteField(), ...stamp(uid),
          });
          return null;
        });
        if (replayed) console.warn('schedule approval already done (double press)', { projectId: pid, aid: replayed });
      } catch (e) {
        // 二重承認（2 タブ・再送）は Rules が拒否する。同じ種類の記録が既にあれば承認済みとして扱う（無音にしない。§4）
        if (rev >= 0 && isDenied(e)) {
          const existing = await getDoc(schedApprRef(pid, rev, 'approve')).catch(() => null);
          if (existing?.exists()) {
            if ((existing.data()?.proxy === true) !== !!proxy) throw new Error(otherText);
            console.warn('schedule approval already exists', { projectId: pid, aid: existing.id });
            return;
          }
        }
        denied(e);
      }
    };

    return {
      save, saveWbs, submit, withdraw, reopenAndSave,
      approve: async (shown) => {
        if (account.role !== 'client') throw new Error('スケジュールの承認はお客様ご本人だけが行えます');
        await approveAs(shown, null);
      },
      proxyApprove: async (shown, raw) => {
        if (account.role !== 'admin') throw new Error('代理で承認できるのは管理者だけです');
        const note = cleanProxyNote(raw);
        const err = validateProxyNote(note);
        if (err) throw new Error(err);
        await approveAs(shown, { note, requestedAt: shown.requestedAt });
      },
    };
  }, [session, projectId]);
}

/* ---------- サイトマップ（projects/{pid}.sitemap・sitemap/internal・sitemapVersions/r{N}・aiDrafts/sitemap・approvals sitemap-r{N}-*。LIVE_SITEMAP_IMPL_PLAN §3・U2） ---------- */

const siteInternalRef = (pid: string) => doc(db, 'projects', pid, 'sitemap', 'internal');
const siteVersionRef = (pid: string, rev: number) => doc(db, 'projects', pid, 'sitemapVersions', `r${rev}`);
const siteAiRef = (pid: string) => doc(db, 'projects', pid, 'aiDrafts', 'sitemap');
const siteApprRef = (pid: string, rev: number, action: 'approve' | 'withdraw' | 'reopen') => doc(db, 'projects', pid, 'approvals', sitemapApprovalIdOf(rev, action));

/** callable の待ち時間（aiDraftPort.ts と同じ理由で関数の timeout より長く） */
const SITE_CALL_TIMEOUT_MS = 60_000;
/** 保存をまとめる時間（AC-17: 1 秒以上） */
const SITEMAP_SAVE_DELAY_MS = 1200;

let siteFunctions: Functions | null = null;
function siteFns(): Functions {
  if (!siteFunctions) {
    siteFunctions = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(siteFunctions, '127.0.0.1', 5001);
  }
  return siteFunctions;
}
async function siteCall<O>(name: 'saveSitemapEdits' | 'submitSitemap' | 'requestSitemapDraft', input: Record<string, unknown>): Promise<O> {
  try {
    const { data } = await httpsCallable<Record<string, unknown>, O>(siteFns(), name, { timeout: SITE_CALL_TIMEOUT_MS })(input);
    return data;
  } catch (e) {
    throw sitemapCallableError(e);
  }
}

export interface LiveSitemapQuery {
  summary: SitemapSummary | null;
  /** 管理者・担当だけ（お客様は購読しない＝常に null） */
  internal: SitemapInternal | null;
  /** clientVersionToRead の版（依頼中・承認済み → revision、下書きで承認歴あり → approvedRevision）。お客様が読むのはこれだけ（D-4） */
  version: SitemapVersion | null;
  /** version が最後に承認された版なら同じ値（下書きに戻った後の表示） */
  approvedVersion: SitemapVersion | null;
  /** 管理者・担当だけ */
  aiDraft: SitemapAiDraft | null;
  loading: boolean;
  error: Error | null;
}

/**
 * 1 案件のサイトマップ（リアルタイム）。要約は案件文書。
 * お客様: 版文書 1 つだけ（internal・aiDrafts を購読しない。S-1）。管理者・開発者: internal（要約があるとき）・aiDrafts/sitemap・同じ版文書
 */
export function useLiveSitemap(projectId: string | null): LiveSitemapQuery {
  const client = useLiveData().session.account.role === 'client';
  const p = useSnapshot<ProjectDoc | null>(projectId ? `p:${projectId}` : null, (next, fail) =>
    onSnapshot(projRef(projectId!), (s) => next(s.exists() ? projectDoc(s) : null), fail), null);
  const summary = p.data?.sitemap ?? null;
  const rev = projectId ? clientVersionToRead(summary) : null;
  const v = useSnapshot<SitemapVersion | null>(rev !== null ? `smv:${projectId}:${rev}` : null, (next, fail) =>
    onSnapshot(siteVersionRef(projectId!, rev!), (s) => next(s.exists() ? sitemapVersionDoc(s.data({ serverTimestamps: 'estimate' })) : null), fail), null);
  const i = useSnapshot<SitemapInternal | null>(projectId && summary && !client ? `smi:${projectId}` : null, (next, fail) =>
    onSnapshot(siteInternalRef(projectId!), (s) => next(s.exists() ? sitemapInternalDoc(s.data({ serverTimestamps: 'estimate' })) : null), fail), null);
  const a = useSnapshot<SitemapAiDraft | null>(projectId && !client ? `sma:${projectId}` : null, (next, fail) =>
    onSnapshot(siteAiRef(projectId!), (s) => next(s.exists() ? sitemapAiDraftOf(s.data()) : null), fail), null);
  const approvedVersion = v.data && summary?.approvedRevision === v.data.revision ? v.data : null;
  return useMemo(() => ({
    summary, internal: i.data, version: v.data, approvedVersion, aiDraft: a.data,
    loading: p.loading || v.loading || i.loading || a.loading,
    error: p.error ?? v.error ?? i.error ?? a.error,
  }), [summary, i.data, v.data, approvedVersion, a.data, p.loading, v.loading, i.loading, a.loading, p.error, v.error, i.error, a.error]);
}

/** 案件ごとの保存のまとめ（部品をまたいで 1 つ。依頼は同じ案件の待ちを書き切ってから） */
const siteSavers = createSaverRegistry((pid) => createSitemapSaver({
  delayMs: SITEMAP_SAVE_DELAY_MS,
  write: async (v, baseEditSeq) => {
    const out = await siteCall<{ editSeq?: unknown }>('saveSitemapEdits', sitemapSaveInput(pid, baseEditSeq, v));
    if (!out || typeof out.editSeq !== 'number') throw new Error('saveSitemapEdits: unexpected result');
    return out.editSeq;
  },
  // 応答が失われた書き込みの確かめ（サーバーから読む。キャッシュの値で「書けていた」と決めない）
  readServer: async () => {
    const s = await getDocFromServer(siteInternalRef(pid));
    const i = s.exists() ? sitemapInternalDoc(s.data()) : null;
    return i ? { editSeq: i.editSeq, edits: { before: i.before, after: i.after, ...(i.devComment ? { devComment: { text: i.devComment.text } } : {}) } } : null;
  },
}));
const siteSaver = (uid: string, pid: string) => siteSavers.get(uid, pid);

/** 画面のキャンバスが待っている編集（SitemapView の saveDelayMs の間）を保存のまとめへ渡す関数（ログアウトの前に呼ぶ） */
const siteEditorFlushers = new Set<() => void>();
export function registerSitemapEditorFlush(fn: () => void): () => void {
  siteEditorFlushers.add(fn);
  return () => { siteEditorFlushers.delete(fn); };
}

/** ログアウトの前: キャンバスの待ち → 全案件の保存のまとめを書き切る（true＝失敗が残っていない。requirements.saveNow と同じ形） */
export async function flushSitemapSaves(): Promise<boolean> {
  siteEditorFlushers.forEach((f) => f());
  const results = await Promise.all(siteSavers.all().map((s) => s.saveNow()));
  return results.every(Boolean);
}

const IDLE_SAVE: SitemapSaveStatus = { idle: true, error: null };
const noopSubscribe = () => () => {};
const idleSave = () => IDLE_SAVE;

/** 保存の状態（idle でない間、編集画面は internal ではなく手元の値を出す） */
export function useLiveSitemapSaveStatus(projectId: string | null): SitemapSaveStatus {
  const uid = useLiveData().session.uid;
  const s = projectId ? siteSaver(uid, projectId) : null;
  return useSyncExternalStore(s ? s.subscribe : noopSubscribe, s ? s.status : idleSave, s ? s.status : idleSave);
}

export interface LiveSitemapActions {
  /** 手で作成（none → draft。internal は editSeq 0） */
  createManual: () => Promise<void>;
  /** 編集の保存（まとめて 1 秒以上後に 1 回。失敗は useLiveSitemapSaveStatus の error）。openedEditSeq は開いた時点の internal.editSeq */
  save: (edits: SitemapEdits, openedEditSeq: number) => void;
  /** 待っている保存をすぐ書く */
  flush: () => Promise<void>;
  /** お客様へ承認を依頼（待っている保存を書き切り、失敗が残れば止める）。revision は表示中の要約の revision */
  submit: (openedEditSeq: number, revision: number) => Promise<void>;
  withdraw: (note: string) => Promise<void>;
  /** 承認済みを下書きに戻す（理由は必須でお客様にも見える） */
  reopen: (note: string) => Promise<void>;
  approve: (shown: SitemapShown) => Promise<void>;
  proxyApprove: (shown: SitemapShown & { requestedAt: string | undefined }, note: string) => Promise<void>;
  requestDraft: (o: SitemapDraftOptions) => Promise<{ state: string; requestId: string }>;
}

/**
 * サイトマップの操作。中身（作成・保存・依頼・AI）は callable、状態だけの遷移（取り下げ・再計画・承認・代理）は 1 操作＝1 runTransaction（Rules siteProjOk・siteApprOk）。
 * 失敗の形はスケジュールと同じ（permission-denied → 権限がありません・SitemapConflictError・二重承認は WARN で成功扱い）
 */
export function useLiveSitemapActions(projectId: string): LiveSitemapActions {
  const { session } = useLiveData();
  return useMemo<LiveSitemapActions>(() => {
    const { uid, account } = session;
    const pid = projectId;
    const afro = () => {
      if (account.role !== 'admin' && account.role !== 'developer') throw new Error('サイトマップを変更できるのは、担当の開発者と管理者だけです');
    };
    const denied = (e: unknown): never => {
      if (e instanceof SitemapConflictError) throw e;
      if (isDenied(e)) {
        console.warn('sitemap write denied', { projectId: pid });
        throw new Error('権限がありません（担当が変わった・アーカイブされた・ほかの人が先に操作した可能性があります）');
      }
      throw e;
    };
    const gate = (ps: { exists: () => boolean }): ProjectDoc => {
      if (!ps.exists()) throw new Error('案件が見つかりません');
      const p = projectDoc(ps as Parameters<typeof projectDoc>[0]);
      if (p.archived) throw new Error('アーカイブ中の案件は変更できません');
      if (p.requirements.status !== 'approved') throw new Error('要件定義書の承認の後にサイトマップを作成できます');
      return p;
    };
    const reason = (raw: string) => {
      const note = cleanScheduleReason(raw);
      const err = validateScheduleReason(note);
      if (err) throw new Error(err);
      return note;
    };
    const saver = siteSaver(session.uid, pid);

    /** 取り下げ（requested → draft）・再計画（approved → draft）。要約の差分は status だけ */
    const back = async (action: 'withdraw' | 'reopen', raw: string) => {
      afro();
      const note = reason(raw);
      await runTransaction(db, async (tx) => {
        const sum = gate(await tx.get(projRef(pid))).sitemap ?? null;
        if (action === 'withdraw' && sum?.status !== 'requested') throw new Error('取り下げられるのは、お客様の承認待ちの間だけです');
        if (action === 'reopen' && sum?.status !== 'approved') throw new Error('下書きに戻せるのは、お客様の承認の後だけです');
        tx.set(siteApprRef(pid, sum!.revision, action), {
          schemaVersion: 1, kind: 'sitemap', action, revision: sum!.revision, side: 'afro', ...actor(session), at: serverTimestamp(), note,
        });
        tx.update(projRef(pid), { 'sitemap.status': 'draft', ...stamp(uid) });
      }).catch(denied);
    };

    /** お客様の承認と代理承認の共通部分（P-3: 表示した revision・contentHash で送る） */
    const approveAs = async (shown: SitemapShown, proxy: { note: string; requestedAt: string | undefined } | null) => {
      let rev = -1;
      const otherText = proxy ? 'お客様がすでに承認しています' : 'アフロがすでに代理で承認しています';
      try {
        const replayed = await runTransaction(db, async (tx) => {
          const sum = gate(await tx.get(projRef(pid))).sitemap ?? null;
          if (sum?.status === 'approved' && sum.approvalId === sitemapApprovalIdOf(sum.revision) && shown.revision === sum.revision) {
            // 別タブで同じ版を先に承認した（二重押し）。記録の種類が押した側と同じなら成功として扱う
            const ex = await tx.get(siteApprRef(pid, sum.revision, 'approve'));
            const replay = sitemapApproveReplay(sum, shown.revision, ex.exists() ? ex.data() : null, !!proxy);
            if (replay === 'other') throw new Error(otherText);
            if (replay === 'same') return ex.id;
          }
          if (sum?.status !== 'requested') throw new Error('いまは承認できる状態ではありません');
          rev = sum.revision;
          if (proxy && !proxyVersionOk(proxy.requestedAt, sum.requestedAt)) {
            throw new SitemapConflictError('サイトマップが更新されました。内容を確認し直してから代理で承認してください');
          }
          if (sitemapConflict(shown, sum)) throw new SitemapConflictError(SITEMAP_CONFLICT_TEXT.approve);
          tx.set(siteApprRef(pid, rev, 'approve'), { ...sitemapApproveRecord(shown, proxy ? { note: proxy.note } : null), ...actor(session), at: serverTimestamp() });
          tx.update(projRef(pid), {
            'sitemap.status': 'approved', 'sitemap.approvedRevision': rev, 'sitemap.approvedAt': serverTimestamp(), 'sitemap.approvedBy': uid,
            'sitemap.approvalId': sitemapApprovalIdOf(rev), 'sitemap.approvedVia': proxy ? 'proxy' : deleteField(), ...stamp(uid),
          });
          return null;
        });
        if (replayed) console.warn('sitemap approval already done (double press)', { projectId: pid, aid: replayed });
      } catch (e) {
        // 二重承認（2 タブ・再送）は Rules が拒否する。同じ種類の記録が既にあれば承認済みとして扱う（無音にしない）
        if (rev >= 0 && isDenied(e)) {
          const existing = await getDoc(siteApprRef(pid, rev, 'approve')).catch(() => null);
          if (existing?.exists()) {
            if ((existing.data()?.proxy === true) !== !!proxy) throw new Error(otherText);
            console.warn('sitemap approval already exists', { projectId: pid, aid: existing.id });
            return;
          }
        }
        denied(e);
      }
    };

    return {
      createManual: async () => {
        afro();
        await siteCall('saveSitemapEdits', { projectId: pid, op: 'createManual' });
        saver.reset();
      },
      save: (edits, openedEditSeq) => {
        afro();
        saver.push(edits, openedEditSeq);
      },
      flush: () => saver.flush(),
      submit: async (openedEditSeq, revision) => {
        afro();
        const baseEditSeq = await saver.beforeSubmit(openedEditSeq);
        try {
          await siteCall('submitSitemap', { projectId: pid, baseEditSeq, expectRevision: revision });
        } catch (e) {
          if (e instanceof SitemapConflictError) saver.reset();
          throw e;
        }
      },
      withdraw: (raw) => back('withdraw', raw),
      reopen: (raw) => back('reopen', raw),
      approve: async (shown) => {
        if (account.role !== 'client') throw new Error('サイトマップの承認はお客様ご本人だけが行えます');
        await approveAs(shown, null);
      },
      proxyApprove: async (shown, raw) => {
        if (account.role !== 'admin') throw new Error('代理で承認できるのは管理者だけです');
        const note = cleanProxyNote(raw);
        const err = validateProxyNote(note);
        if (err) throw new Error(err);
        await approveAs(shown, { note, requestedAt: shown.requestedAt });
      },
      requestDraft: async (o) => {
        afro();
        const out = await siteCall<{ state: string; requestId: string }>('requestSitemapDraft', sitemapDraftRequestInput(pid, crypto.randomUUID(), o));
        // AI が internal を置き換える（discardEdits）ので、手元の基準を戻す
        if (o.discardEdits) saver.reset();
        return out;
      },
    };
  }, [session, projectId]);
}

/* ---------- デザイン（projects/{pid}.design・design/requirements・design/internal・designVersions/r{N}・aiDrafts/design。LIVE_DESIGN_IMPL_PLAN §3・U2） ---------- */
// （r3）デザインの書き込みはすべて callable（saveDesignAnswers・submitDesign・transitionDesign・requestDesignCopy）。この区間では Firestore へ書かない
// （tests/unit/liveDesign.test.mjs がこの区間の Firestore の書き込み API の呼び出しが 0 件であることを確かめる）

const designReqRef = (pid: string) => doc(db, 'projects', pid, 'design', 'requirements');
const designInternalRef = (pid: string) => doc(db, 'projects', pid, 'design', 'internal');
const designVersionRef = (pid: string, rev: number) => doc(db, 'projects', pid, 'designVersions', `r${rev}`);
const designMemoRef = (pid: string) => doc(db, 'projects', pid, 'design', 'memo');
const designAiRef = (pid: string) => doc(db, 'projects', pid, 'aiDrafts', 'design');

/** 回答の保存をまとめる時間（ヒアリングの回答 ANSWER_DEBOUNCE_MS と同じ） */
const DESIGN_SAVE_DELAY_MS = 1200;

type DesignCallableName = 'saveDesignAnswers' | 'submitDesign' | 'transitionDesign' | 'requestDesignCopy' | 'saveDesignMemo';
async function designCall<O>(name: DesignCallableName, input: Record<string, unknown>, op: 'save' | 'approve' | 'submit' | 'memo'): Promise<O> {
  try {
    const { data } = await httpsCallable<Record<string, unknown>, O>(siteFns(), name, { timeout: SITE_CALL_TIMEOUT_MS })(input);
    return data;
  } catch (e) {
    throw designCallableError(e, op);
  }
}

export interface LiveDesignQuery {
  summary: DesignSummary | null;
  /** 同じ案件文書のサイトマップの要約（AC-15・AC-16 の判定。追加の Read なし） */
  sitemap: SitemapSummary | null;
  /** 管理者・担当だけ（お客様は購読しない＝常に null。DS-1） */
  requirements: DesignRequirements | null;
  internal: DesignInternal | null;
  aiDraft: DesignAiDraft | null;
  /** designVersionToRead の版（依頼中・承認済み → revision、下書きで承認歴あり → approvedRevision）。お客様が読むのはこれだけ */
  version: DesignVersion | null;
  /** version が最後に承認された版なら同じ値 */
  approvedVersion: DesignVersion | null;
  /** 管理者・担当だけ: 承認済みのサイトマップの版（下書きの見本を designContextFrom で組む材料） */
  sitemapVersion: SitemapVersion | null;
  loading: boolean;
  error: Error | null;
}

/**
 * 1 案件のトップデザイン（リアルタイム）。要約は案件文書。
 * お客様: 版文書 1 つだけ（requirements・internal・aiDrafts を購読しない＝DS-1）。管理者・開発者: requirements・internal・aiDrafts/design・同じ版文書・承認済みのサイトマップの版
 */
export function useLiveDesign(projectId: string | null): LiveDesignQuery {
  const client = useLiveData().session.account.role === 'client';
  const p = useSnapshot<ProjectDoc | null>(projectId ? `p:${projectId}` : null, (next, fail) =>
    onSnapshot(projRef(projectId!), (s) => next(s.exists() ? projectDoc(s) : null), fail), null);
  const summary = p.data?.design ?? null;
  const sitemap = p.data?.sitemap ?? null;
  const rev = projectId ? designVersionToRead(summary) : null;
  const v = useSnapshot<DesignVersion | null>(rev !== null ? `dsv:${projectId}:${rev}` : null, (next, fail) =>
    onSnapshot(designVersionRef(projectId!, rev!), (s) => next(s.exists() ? designVersionDoc(s.data({ serverTimestamps: 'estimate' })) : null), fail), null);
  const afro = !!projectId && !client;
  const r = useSnapshot<DesignRequirements | null>(afro ? `dsr:${projectId}` : null, (next, fail) =>
    onSnapshot(designReqRef(projectId!), (s) => next(designRequirementsDoc(s.exists() ? s.data({ serverTimestamps: 'estimate' }) : null)), fail), null);
  const i = useSnapshot<DesignInternal | null>(afro ? `dsi:${projectId}` : null, (next, fail) =>
    onSnapshot(designInternalRef(projectId!), (s) => next(s.exists() ? designInternalDoc(s.data({ serverTimestamps: 'estimate' })) : null), fail), null);
  const a = useSnapshot<DesignAiDraft | null>(afro ? `dsa:${projectId}` : null, (next, fail) =>
    onSnapshot(designAiRef(projectId!), (s) => next(s.exists() ? designAiDraftOf(s.data()) : null), fail), null);
  const smRev = afro && sitemap?.status === 'approved' ? sitemap.approvedRevision ?? null : null;
  const sv = useSnapshot<SitemapVersion | null>(smRev !== null ? `dssv:${projectId}:${smRev}` : null, (next, fail) =>
    onSnapshot(siteVersionRef(projectId!, smRev!), (s) => next(s.exists() ? sitemapVersionDoc(s.data({ serverTimestamps: 'estimate' })) : null), fail), null);
  const approvedVersion = v.data && summary?.approvedRevision === v.data.revision ? v.data : null;
  return useMemo(() => ({
    summary, sitemap, requirements: r.data, internal: i.data, aiDraft: a.data, version: v.data, approvedVersion, sitemapVersion: sv.data,
    loading: p.loading || v.loading || r.loading || i.loading || a.loading || sv.loading,
    error: p.error ?? v.error ?? r.error ?? i.error ?? a.error ?? sv.error,
  }), [summary, sitemap, r.data, i.data, a.data, v.data, approvedVersion, sv.data, p.loading, v.loading, r.loading, i.loading, a.loading, sv.loading,
    p.error, v.error, r.error, i.error, a.error, sv.error]);
}

/**
 * 1 案件のデザイン要件定義の回答だけ（案件詳細の「次に必要な作業」用。QA O-1）。enabled のときだけ 1 件を購読する（サイトマップ承認後の未依頼・下書きの間だけ）。
 * お客様は購読しない（DS-1）
 */
export function useLiveDesignRequirements(projectId: string | null, enabled: boolean): { data: DesignRequirements | null; loading: boolean } {
  const client = useLiveData().session.account.role === 'client';
  const on = !!projectId && enabled && !client;
  const r = useSnapshot<DesignRequirements | null>(on ? `dsr:${projectId}` : null, (next, fail) =>
    onSnapshot(designReqRef(projectId!), (s) => next(designRequirementsDoc(s.exists() ? s.data({ serverTimestamps: 'estimate' }) : null)), fail), null);
  return { data: r.data, loading: r.loading };
}

/**
 * 案件の案ごとのメモ（design/memo）。useLiveDesign とは別の購読にしてある: メモが読めなくても（permission-denied）トップデザインの表示は消さない。
 * key（designMemoKey）が null のときは購読しない。key が変わると張り直す（お客様は依頼中・承認済みの間だけ。状態・版が変わるたびに）。error は呼び出し側が「メモなし」として扱う
 */
export function useLiveDesignMemo(projectId: string | null, opts: { key: string | null }): { memo: DesignMemoDoc; loading: boolean; denied: boolean; error: Error | null } {
  const m = useSnapshot<DesignMemoDoc>(projectId ? opts.key : null, (next, fail) =>
    onSnapshot(designMemoRef(projectId!), (s) => next(designMemoDoc(s.exists() ? s.data({ serverTimestamps: 'estimate' }) : null)), fail), EMPTY_DESIGN_MEMO);
  const denied = isPermissionDenied(m.error);
  return useMemo(() => ({ memo: m.data, loading: m.loading, denied, error: denied ? null : m.error }), [m.data, m.loading, m.error, denied]);
}

/* ---------- デザインのピンメモ（PLAN_DESIGN_PINS §5 U5。読むだけ。書き込みはすべて callable designPin） ---------- */

const designPinsCol = (pid: string) => collection(db, 'projects', pid, 'designPins');
const designPinRevRef = (pid: string, rev: number) => doc(db, 'projects', pid, 'designPinRevs', `r${rev}`);
const NO_PINS: DesignPin[] = [];

/**
 * 今の版のピン（onSnapshot 1 本）。`revision ==` の条件を付ける（お客様の Rules が証明できる形）。並びはクライアントで pinNo（orderBy なし＝複合 Index を作らない）。
 * key（pinSubscriptionKey）が null のときは購読しない。status・revision のどちらが変わっても張り直す
 */
export function useLiveDesignPins(projectId: string | null, opts: { key: string | null; revision: number }): { pins: DesignPin[]; loading: boolean; denied: boolean; error: Error | null } {
  const { revision } = opts;
  const r = useSnapshot<DesignPin[]>(projectId ? opts.key : null, (next, fail) =>
    onSnapshot(query(designPinsCol(projectId!), where('revision', '==', revision)), (s) =>
      next(pinsFromDocs(s.docs.map((d) => ({ id: d.id, data: d.data({ serverTimestamps: 'estimate' }) })))), fail), NO_PINS);
  const denied = isPermissionDenied(r.error);
  return useMemo(() => ({ pins: r.data, loading: r.loading, denied, error: denied ? null : r.error }), [r.data, r.loading, r.error, denied]);
}

/** 今の版の集計（designPinRevs/r{N}。削除された件数だけを使う）。読めない・無いときは null（ピンの表示は消さない） */
export function useLiveDesignPinRevs(projectId: string | null, opts: { key: string | null; revision: number }): { stats: DesignPinRevStats | null } {
  const { revision } = opts;
  const r = useSnapshot<DesignPinRevStats | null>(projectId && opts.key ? `${opts.key}:rev` : null, (next, fail) =>
    onSnapshot(designPinRevRef(projectId!, revision), (s) => next(s.exists() ? revStatsFromDoc(s.data()) : null), fail), null);
  return useMemo(() => ({ stats: r.error ? null : r.data }), [r.data, r.error]);
}

export interface DesignPinActions {
  create: (input: { projectId: string; requestId: string; revision: number; variant: DesignPinVariant; pageKey: string; device: DesignPinDevice; x: number; y: number; text: string }) => Promise<void>;
  edit: (pinId: string, baseEditSeq: number, text: string) => Promise<void>;
  resolve: (pinId: string, resolved: boolean) => Promise<void>;
  remove: (pinId: string) => Promise<void>;
}

/** callable designPin（create・edit・resolve・delete）。失敗は呼び出し側が pinFailReason で画面のキーへ */
export function useDesignPinActions(projectId: string): DesignPinActions {
  return useMemo<DesignPinActions>(() => {
    const call = async (input: DesignPinInput) => {
      await httpsCallable<DesignPinInput, unknown>(siteFns(), 'designPin', { timeout: SITE_CALL_TIMEOUT_MS })(input);
    };
    return {
      create: (i) => call({ op: 'create', ...i }),
      edit: (pinId, baseEditSeq, text) => call({ op: 'edit', projectId, pinId, baseEditSeq, text }),
      resolve: (pinId, resolved) => call({ op: 'resolve', projectId, pinId, resolved }),
      remove: (pinId) => call({ op: 'delete', projectId, pinId }),
    };
  }, [projectId]);
}

/**
 * 画面に渡すピンの binding（スタジオ・全画面プレビュー・ポータルが共通で使う）。ピンの画面を出さないときは binding が undefined。
 * - お客様は依頼中・承認済みの間だけ読む（Rules）。下書きは binding は出すが読まない（書きかけを失わない・「下書きにはピンを置けません」）
 * - permission-denied（担当外・他案件）はピン区画ごと出さない
 * - 前の版（< 今の版）は開いたときだけ 1 回 getDocs（onLoadPrevious）。版・案件が変わったら捨てる
 */
export function useLiveDesignPinBinding(
  projectId: string | null,
  a: { summary: DesignSummary | null; shownRevision: number | null; archived: boolean },
): { binding: DesignPinBinding | undefined; seenKey: string | undefined; summary: { unresolved: number; fresh: number } | undefined; retry: () => void; reload: () => void } {
  const { session } = useLiveData();
  const role = session.account.role;
  const side: DesignPinSide = role === 'client' ? 'client' : 'afro';
  const target = useMemo(
    () => (projectId ? pinTarget({ role, summary: a.summary, shownRevision: a.shownRevision }) : null),
    [projectId, role, a.summary, a.shownRevision],
  );
  const revision = target?.revision ?? 0;
  const status = target?.status ?? 'draft';
  const key = projectId && target?.read ? pinSubscriptionKey({ projectId, status, revision }) : null;
  // 購読を張り直す（読み込み失敗のやり直し）。key に足して別の購読にする
  const [retryNo, setRetryNo] = useState(0);
  const subKey = key ? `${key}:${retryNo}` : null;
  const q = useLiveDesignPins(projectId, { key: subKey, revision });
  const revs = useLiveDesignPinRevs(projectId, { key: subKey, revision });
  const actions = useDesignPinActions(projectId ?? '');

  // 前の版のピン（開いたときだけ 1 回）
  const [previous, setPrevious] = useState<{ key: string; pins: DesignPin[] } | null>(null);
  const prevKey = projectId ? pinSubscriptionKey({ projectId, status, revision }) : '';
  const loadingPrev = useRef<string | null>(null);
  const onLoadPrevious = useCallback(() => {
    if (!projectId || !target || loadingPrev.current === prevKey) return;
    if (revision <= 1) { setPrevious({ key: prevKey, pins: [] }); return; }
    loadingPrev.current = prevKey;
    const forKey = prevKey;
    getDocs(query(designPinsCol(projectId), where('revision', '<=', revision - 1)))
      .then((s) => setPrevious({ key: forKey, pins: pinsFromDocs(s.docs.map((d) => ({ id: d.id, data: d.data({ serverTimestamps: 'estimate' }) }))) }))
      .catch((e) => {
        console.warn('previous pins failed', e);
        // 読めない（お客様の下書きなど）は「前の版のピンなし」。それ以外は次に開いたときにもう一度読む
        if (isPermissionDenied(e)) setPrevious({ key: forKey, pins: [] });
      })
      .finally(() => { if (loadingPrev.current === forKey) loadingPrev.current = null; });
  }, [projectId, target, prevKey, revision]);

  const retry = useCallback(() => setRetryNo((n) => n + 1), []);
  const reload = useCallback(() => { window.location.reload(); }, []);

  const { canWrite, readOnlyReason } = pinAccess({ role, archived: a.archived, status });
  const pins = target?.read ? q.pins : NO_PINS;
  const binding = useMemo<DesignPinBinding | undefined>(() => {
    if (!projectId || !target || q.denied) return undefined;
    const pid = projectId;
    const fail = (e: unknown) => ({ ok: false as const, reason: pinFailReason(e) });
    return {
      pins,
      previous: previous && previous.key === prevKey ? previous.pins : null,
      revStats: revs.stats,
      revision,
      status,
      canWrite,
      side,
      ...(readOnlyReason ? { readOnlyReason } : {}),
      loading: !!target.read && q.loading,
      error: q.error ? PIN_TEXT.loadError : null,
      onCreate: async (draft: DesignPinDraft) => {
        const t = pinTextToSend(draft.text);
        if (!t.ok) return t;
        try {
          await actions.create({
            projectId: pid, requestId: pinRequestId(draft, () => crypto.randomUUID()), revision, variant: draft.variant, pageKey: draft.pageKey,
            device: draft.device, x: draft.x, y: draft.y, text: t.text,
          });
          return { ok: true as const };
        } catch (e) { return fail(e); }
      },
      onEdit: async (pinId: string, baseEditSeq: number, text: string) => {
        const t = pinTextToSend(text);
        if (!t.ok) return t;
        try { await actions.edit(pinId, baseEditSeq, t.text); return { ok: true as const }; } catch (e) { return fail(e); }
      },
      onResolve: async (pinId: string, resolved: boolean) => {
        try { await actions.resolve(pinId, resolved); return { ok: true as const }; } catch (e) { return fail(e); }
      },
      onDelete: async (pinId: string) => {
        try { await actions.remove(pinId); return { ok: true as const }; } catch (e) { return fail(e); }
      },
      onLoadPrevious,
    };
  }, [projectId, target, q.denied, q.loading, q.error, pins, previous, prevKey, revs.stats, revision, status, canWrite, readOnlyReason, side, actions, onLoadPrevious]);

  const seenKey = projectId ? `${projectId}:${session.uid}` : undefined;
  // ポータルの区画の caption（未解決・新着）。読めているときだけ
  const sum = useMemo(() => {
    if (!binding || !target?.read || q.loading || q.error) return undefined;
    let seen = 0;
    try { seen = Number(window.localStorage.getItem(`design-pins-seen:${projectId}:${session.uid}`)) || 0; } catch { /* 読めなければ新着は全部 */ }
    return { unresolved: pins.filter((p) => !p.resolved).length, fresh: freshCount(pins, side, seen) };
  }, [binding, target, q.loading, q.error, pins, projectId, session.uid, side]);
  return { binding, seenKey, summary: sum, retry, reload };
}

/** 案件ごとの回答の保存のまとめ（部品をまたいで 1 つ。依頼は同じ案件の待ちを書き切ってから。ログアウトで clear） */
const designSavers = createSaverRegistry((pid) => createDesignAnswersSaver({
  delayMs: DESIGN_SAVE_DELAY_MS,
  write: async (answers, baseEditSeq) => {
    const out = await designCall<{ editSeq?: unknown }>('saveDesignAnswers', { projectId: pid, baseEditSeq, answers }, 'save');
    if (!out || typeof out.editSeq !== 'number') throw new Error('saveDesignAnswers: unexpected result');
    return out.editSeq;
  },
  // 応答が失われた書き込みの確かめ（サーバーから読む。キャッシュの値で「書けていた」と決めない）
  readServer: async () => {
    const s = await getDocFromServer(designReqRef(pid));
    const d = designRequirementsDoc(s.exists() ? s.data() : null);
    return { editSeq: d.editSeq, answers: d.answers };
  },
}));

/**
 * ログアウトの前: 全案件の回答の保存のまとめを書き切る（true＝失敗も検査で送らなかった入力も残っていない。回帰 11・穴 7・CX-F3）。
 * 入力欄（AnswerInput）は打鍵ごとに onChange するので、画面側の待ちは無い（CR-1: 入力欄の待ちの登録は置かない）
 */
export async function flushDesignSaves(): Promise<boolean> {
  const results = await Promise.all(designSavers.all().map((s) => s.saveNow()));
  return results.every(Boolean);
}

const IDLE_DESIGN_SAVE: DesignSaveStatus = { idle: true, error: null };
const idleDesignSave = () => IDLE_DESIGN_SAVE;

/** 回答の保存の状態（idle でない間、入力画面は requirements ではなく手元の値を出す） */
export function useLiveDesignSaveStatus(projectId: string | null): DesignSaveStatus {
  const uid = useLiveData().session.uid;
  const s = projectId ? designSavers.get(uid, projectId) : null;
  return useSyncExternalStore(s ? s.subscribe : noopSubscribe, s ? s.status : idleDesignSave, s ? s.status : idleDesignSave);
}

export interface LiveDesignActions {
  /**
   * 回答の保存（まとめて 1.2 秒後に 1 回・answers は丸ごと置換）。openedEditSeq は開いた時点の requirements.editSeq。
   * 送る前に正規化（CRLF→LF・TAB→空白・制御文字を除く）と検査。不正なら送らず理由の文言を返す（null＝預けた）
   */
  saveAnswers: (answers: Record<string, unknown>, openedEditSeq: number) => string | null;
  /** 検査で送らなかった入力を手放す（入力画面を離れたとき。手元の値が無くなるのでログアウトを止めない） */
  dropRejected: () => void;
  flush: () => Promise<void>;
  /** お客様へ承認を依頼（待っている保存を書き切り、失敗が残れば止める） */
  submit: (a: DesignSubmitArgs) => Promise<{ revision: number; contentHash: string }>;
  /** 承認の依頼を取り下げる。shownRevision は確認ダイアログを開いた時点の要約の revision（CX-F2） */
  withdraw: (note: string, shownRevision: number) => Promise<void>;
  /** 承認済みを下書きに戻す（理由は必須でお客様にも見える。shownRevision は withdraw と同じ） */
  reopen: (note: string, shownRevision: number) => Promise<void>;
  /** お客様の承認（表示した revision・contentHash・variant で送る＝AC-09） */
  approve: (shown: DesignShown) => Promise<void>;
  proxyApprove: (shown: DesignShown, note: string) => Promise<void>;
  requestCopy: (o: DesignCopyOptions) => Promise<{ state: string; requestId: string }>;
  /** 案のメモの保存（承認の後も可。空で削除）。baseEditSeq は画面が持つ design/memo の editSeq。競合は DesignConflictError（メモの文言） */
  saveMemo: (variant: DesignId, text: string, baseEditSeq: number) => Promise<number>;
}

/**
 * トップデザインの操作。（r3）すべて callable（saveAnswers → saveDesignAnswers／withdraw・reopen・approve・proxyApprove → transitionDesign）。
 * 失敗の形はサイトマップと同じ（aborted → DesignConflictError・duplicate:true は WARN で成功扱い）。ここの検査は先回りの表示だけで、正はサーバー
 */
export function useLiveDesignActions(projectId: string): LiveDesignActions {
  const { session } = useLiveData();
  return useMemo<LiveDesignActions>(() => {
    const { account } = session;
    const pid = projectId;
    const afro = () => {
      if (account.role !== 'admin' && account.role !== 'developer') throw new Error('トップデザインを変更できるのは、担当の開発者と管理者だけです');
    };
    const saver = designSavers.get(session.uid, pid);
    const transition = async (action: 'withdraw' | 'reopen' | 'approve' | 'proxyApprove', input: Record<string, unknown>) => {
      const out = await designCall<unknown>('transitionDesign', { ...input, projectId: pid, action }, action === 'approve' || action === 'proxyApprove' ? 'approve' : 'submit');
      return designTransitionResult(out, { projectId: pid, action });
    };
    /** 取り下げ・やり直し: 表示した revision で送る（今の要約と違えば送らない。再送はサーバーが duplicate で返す。照合の正はサーバー） */
    const back = async (action: 'withdraw' | 'reopen', raw: string, shownRevision: number) => {
      afro();
      const n = designReasonNote(raw);
      if ('error' in n) throw new Error(n.error);
      const ps = await getDoc(projRef(pid));
      designBackPlan(action, ps.exists() ? projectDoc(ps).design ?? null : null, shownRevision);
      await transition(action, { revision: shownRevision, note: n.note });
    };
    /** 承認の前の先回り（表示した版が今の要約と同じか・サイトマップの前提。AC-09・AC-15）。二重押しはサーバーが duplicate で返す */
    const approveAs = async (shown: DesignShown, proxyNote: string | null) => {
      const ps = await getDoc(projRef(pid));
      if (!ps.exists()) throw new Error('案件が見つかりません');
      const p = projectDoc(ps);
      const sum = p.design ?? null;
      const replay = sum?.status === 'approved' && sum.approvedRevision === shown.revision && sum.contentHash === shown.contentHash;
      if (!replay) {
        const block = designApproveBlock(sum, p.sitemap ?? null);
        if (block) throw new Error(block);
        if (designConflict(shown, sum)) throw new DesignConflictError(DESIGN_CONFLICT_TEXT.approve);
      }
      const input = designApproveInput(pid, shown, proxyNote);
      await transition(input.action, input);
    };
    return {
      saveAnswers: (answers, openedEditSeq) => {
        afro();
        const r = designAnswersForSave(answers);
        if (!r.ok) {
          const reason = `内容を確認してください（${r.count}件）`;
          saver.reject(reason);
          return reason;
        }
        saver.push(r.answers, openedEditSeq);
        return null;
      },
      dropRejected: () => { if (saver.rejected() !== null) saver.reject(null); },
      flush: async () => {
        await saver.flush();
      },
      submit: async (a) => {
        afro();
        const base = await saver.beforeSubmit(a.baseAnswersSeq);
        try {
          const out = await designCall<{ revision?: unknown; contentHash?: unknown }>('submitDesign', designSubmitInput(pid, a, base), 'submit');
          if (!out || typeof out.revision !== 'number' || typeof out.contentHash !== 'string') throw new Error('submitDesign: unexpected result');
          return { revision: out.revision, contentHash: out.contentHash };
        } catch (e) {
          if (e instanceof DesignConflictError) saver.reset();
          throw e;
        }
      },
      withdraw: (raw, shownRevision) => back('withdraw', raw, shownRevision),
      reopen: (raw, shownRevision) => back('reopen', raw, shownRevision),
      approve: async (shown) => {
        if (account.role !== 'client') throw new Error('トップデザインの承認はお客様ご本人だけが行えます');
        await approveAs(shown, null);
      },
      proxyApprove: async (shown, raw) => {
        if (account.role !== 'admin') throw new Error('代理で承認できるのは管理者だけです');
        const n = designProxyNote(raw);
        if ('error' in n) throw new Error(n.error);
        await approveAs(shown, n.note);
      },
      requestCopy: async (o) => {
        afro();
        // AI は回答の editSeq を前提にするので、待っている回答を先に書き切る
        await saver.flush();
        return designCall<{ state: string; requestId: string }>('requestDesignCopy', designCopyRequestInput(pid, crypto.randomUUID(), o), 'submit');
      },
      saveMemo: async (variant, text, baseEditSeq) => {
        afro();
        // 先回りの検査（正はサーバー）。送る前に正規化する
        const check = checkMemo(text);
        if (check !== 'ok') throw new Error(MEMO_CHECK_TEXT[check]);
        const out = await designCall<{ editSeq?: unknown }>('saveDesignMemo', { projectId: pid, baseEditSeq, variant, text: normalizeMemo(text) }, 'memo');
        if (!out || typeof out.editSeq !== 'number') throw new Error('saveDesignMemo: unexpected result');
        return out.editSeq;
      },
    };
  }, [session, projectId]);
}

/* ---------- デザイン ここまで ---------- */

const EMPTY_REQ: ReqDoc | null = null;

const reqRef = (pid: string) => doc(db, 'projects', pid, 'requirements', 'current');
const projRef = (pid: string) => doc(db, 'projects', pid);
const aiDraftRef = (pid: string) => doc(db, 'projects', pid, 'aiDrafts', 'requirements');
const apprRef = (pid: string, rev: number, action: 'submit' | 'approve' | 'withdraw') => doc(db, 'projects', pid, 'approvals', `requirements-r${rev}-${action}`);
const stamp = (uid: string) => ({ updatedAt: serverTimestamp(), updatedBy: uid });

type Plan = { kind: 'hold' } | { kind: 'delete' } | { kind: 'write'; value: AnswerValue };

/** 保存してよい値か（Rules の validAnswers と同じ条件を画面の検査で先に見る）。途中の値は保存しない */
function planAnswer(questionId: string, value: AnswerValue): Plan {
  if (!isAnswered(value)) return { kind: 'delete' };
  const q = REQUIREMENT_QUESTIONS.find((x) => x.id === questionId);
  if (!q) return { kind: 'hold' };
  if (questionId === 'q-competitor') {
    const list = (Array.isArray(value) ? value : [value]).map((v) => v.trim()).filter(Boolean);
    if (!list.length) return { kind: 'delete' };
    return list.length <= 3 && list.every((v) => v.length <= 200) ? { kind: 'write', value: list } : { kind: 'hold' };
  }
  return validateAnswer(q, value, false) ? { kind: 'hold' } : { kind: 'write', value };
}

/**
 * 承認の記録を作る人（Rules の actorOk: uid・token のメール・accounts の名前）。
 * actorRole はいまの役割（Rules: あれば roleOf と一致。admin の文書では必須。ADMIN_FULL_RIGHTS_PLAN §2・§7-3）
 */
const actor = (s: LiveSession) => ({ actorUid: s.uid, actorName: s.account.name, actorEmail: s.email, actorRole: s.account.role });

export function useLiveRepositoriesImpl(): Repositories {
  const data = useLiveData();
  const { session, pending, select, writes } = data;
  const uid = session.uid;
  // 書き込みの中で最新の一覧を使う（アサインの差分）
  const projectsRef = useRef(data.projects.data);
  projectsRef.current = data.projects.data;
  const timers = writes.timers;

  return useMemo<Repositories>(() => {
    /** 送信中の書き込みとして登録する（saveNow がどの部品から呼ばれても待てるように） */
    const flush = (pid: string): Promise<void> => {
      const run = write(pid);
      writes.inflight.add(run);
      const done = () => { writes.inflight.delete(run); };
      run.then(done, done);
      return run;
    };

    const write = async (pid: string): Promise<void> => {
      const entries = Object.entries(pending.of(pid));
      const updates: Record<string, unknown> = {};
      const written: Record<string, AnswerValue> = {};
      for (const [qid, value] of entries) {
        const plan = planAnswer(qid, value);
        if (plan.kind === 'hold') continue;
        written[qid] = value;
        if (plan.kind === 'delete') {
          updates[`answers.${qid}`] = deleteField();
          updates[`answerMeta.${qid}`] = deleteField();
        } else {
          updates[`answers.${qid}`] = plan.value;
          updates[`answerMeta.${qid}`] = { by: 'afro', at: serverTimestamp() };
        }
      }
      if (!Object.keys(written).length) return;
      try {
        await updateDoc(reqRef(pid), { ...updates, ...stamp(uid) });
      } finally {
        pending.settle(pid, written);
      }
    };

    /** 入力が落ち着いたら保存する。前の呼び出しの Promise は置き換えた時点で解決する（エラーの表示は最後の 1 回だけ） */
    const schedule = (pid: string): Promise<void> => {
      const prev = timers.get(pid);
      if (prev) {
        window.clearTimeout(prev.timer);
        prev.resolve();
      }
      return new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          timers.delete(pid);
          flush(pid).then(resolve, reject);
        }, ANSWER_DEBOUNCE_MS);
        timers.set(pid, { timer, resolve, reject });
      });
    };

    const flushNow = async (pid: string): Promise<void> => {
      const t = timers.get(pid);
      if (t) {
        window.clearTimeout(t.timer);
        timers.delete(pid);
        try {
          await flush(pid);
          t.resolve();
        } catch (e) {
          t.reject(e);
          throw e;
        }
        return;
      }
      await flush(pid);
    };

    return {
      projects: {
        useList: () => {
          const q = useLiveData().projects;
          const list = useMemo(() => q.data.map(toProject), [q.data]);
          return { data: list, loading: q.loading, error: q.error };
        },
        useCurrentId: () => useLiveData().currentId,
        select,
        create: async (draft) => {
          // 作れるのは開発者と admin（2026-11-25 ユーザー決定「管理者もプロジェクトを作れるように」）。Rules の projCreateOk と同じ形
          const role = session.account.role;
          if (role !== 'developer' && role !== 'admin') throw new Error('プロジェクトは開発者が作成します');
          // 開発者は自分だけが担当（draft.devIds は使わない）。admin は画面で選んだ開発者の uid（draft.devIds。招待中の人・自分は入れない。
          // 空でもよく、後から「担当を変更」で割り当てる）
          const memberUids = role === 'developer'
            ? [uid]
            : [...new Set(draft.devIds ?? [])].filter((m) => m && m !== uid && !m.startsWith(INVITE_PREFIX));
          if (memberUids.length > MAX_MEMBERS) throw new Error(`担当の開発者は${MAX_MEMBERS}人までです`);
          const key = siteHost(draft.siteUrl);
          if (!key) throw new Error('URLの形式を確認してください');
          const keyRef = doc(db, 'siteKeys', key);
          if ((await getDoc(keyRef)).exists()) throw new Error('このURLのプロジェクトはすでにあります');
          const p = projectFromDraft(draft);
          const ref = doc(collection(db, 'projects'));
          const batch = writeBatch(db);
          batch.set(ref, {
            schemaVersion: 1, clientName: p.clientName, siteName: p.siteName, siteUrl: p.siteUrl, siteUrlKey: key, industry: p.industry, accent: p.accent,
            ...(p.launchDate ? { launchDate: Timestamp.fromDate(localDate(p.launchDate)) } : {}),
            ownerUid: uid, memberUids, requirements: { status: 'draft', revision: 0 }, archived: false,
            createdAt: serverTimestamp(), createdBy: uid, ...stamp(uid),
          });
          // URL の重複防止の鍵（同じバッチ。既にあれば Rules が拒否する。§5.4）
          batch.set(keyRef, { projectId: ref.id, createdAt: serverTimestamp() });
          batch.set(reqRef(ref.id), { schemaVersion: 1, mode: 'afro', answers: {}, answerMeta: {}, ...stamp(uid) });
          await batch.commit();
          select(ref.id);
        },
      },

      requirements: {
        useCurrent: (projectId) => {
          const p = useSnapshot<ProjectDoc | null>(projectId ? `p:${projectId}` : null, (next, fail) =>
            onSnapshot(projRef(projectId), (s) => next(s.exists() ? projectDoc(s) : null), fail), null);
          const r = useSnapshot<ReqDoc | null>(projectId ? `r:${projectId}` : null, (next, fail) =>
            onSnapshot(reqRef(projectId), (s) => next(s.exists() ? reqDoc(s) : null), fail), EMPTY_REQ);
          const pend = useLiveData().pending;
          const version = useSyncExternalStore(pend.subscribe, pend.getVersion);
          // eslint-disable-next-line react-hooks/exhaustive-deps
          const overlay = useMemo(() => pend.of(projectId), [pend, projectId, version]);
          const session = useMemo(() => toSession(projectId, p.data, r.data, overlay), [projectId, p.data, r.data, overlay]);
          return { data: session, loading: p.loading || r.loading, error: p.error ?? r.error };
        },
        setAnswer: (projectId, questionId, value) => {
          pending.set(projectId, questionId, value);
          return schedule(projectId);
        },
        setAnswers: async (projectId, entries) => {
          // CSV の取り込みは 1 回の書き込み（値は planCsvImport が検査済み）
          await flushNow(projectId);
          const updates: Record<string, unknown> = {};
          for (const e of entries) {
            const plan = planAnswer(e.questionId, e.value);
            if (plan.kind === 'hold') throw new Error(`保存できない回答があります（${e.questionId}）`);
            updates[`answers.${e.questionId}`] = plan.kind === 'delete' ? deleteField() : plan.value;
            updates[`answerMeta.${e.questionId}`] = plan.kind === 'delete' ? deleteField() : { by: 'afro', at: serverTimestamp() };
          }
          if (!entries.length) return;
          await updateDoc(reqRef(projectId), { ...updates, ...stamp(uid) });
        },
        // mode は afro 固定なので代理回答の確認は起きない（§6）
        confirmAnswer: () => Promise.resolve(),
        completeAnalysis: async (projectId, opts) => {
          await flushNow(projectId);
          const fromAi = opts?.proposal === 'aiDraft';
          await runTransaction(db, async (tx) => {
            const ps = await tx.get(projRef(projectId));
            const rs = await tx.get(reqRef(projectId));
            // v2: 下書きも同じ transaction で読む（読んだ後に作り直し・保存が入れば transaction がやり直す）
            const as = fromAi ? await tx.get(aiDraftRef(projectId)) : null;
            if (!ps.exists() || !rs.exists()) throw new Error('案件が見つかりません');
            const p = projectDoc(ps);
            if (p.requirements.status !== 'draft') throw new Error('すでに確認を依頼しています');
            const raw = rs.data() as DocumentData;
            const answers = (raw.answers ?? {}) as Record<string, AnswerValue>;
            const comp = answers['q-competitor'];
            let proposal: StoredProposal;
            if (as) {
              const ai = as.exists() ? (as.data() as DocumentData) : null;
              if (!ai || ai.state !== 'ready' || !ai.generated || !ai.edited) throw new Error('確認済みの AI 下書きがありません');
              // lease 切れの running は止まったもの（承認依頼のボタンの判定 approvalBlock と同じ isJobRunning）
              if (isJobRunning(deepIso(ai) as AiDraftDoc, Date.now())) throw new Error('AI 下書きの生成が終わってから依頼してください');
              // Rules（proposalV2Ok）はマップの等式で比べる: 値を変えずに写す（flags は写さない）
              if ((ai.generated as DocumentData).version === 3) {
                // 提出前に必須の章（01・02・19・21）の未確定は画面と同じ関数で止める。境界はサーバー: saveAiDraftEdits が保存のたびに
                // 共有の reqDocRequiredOk で submitReady を書き、Rules（proposalV3Ok）が submitReady.requiredOk を提出の条件にする（U3）
                const e3 = ai.edited as AiEditableV3;
                const tv = String((ai.generated as DocumentData).template?.version ?? '');
                const block = e3?.doc ? reqDocSubmitBlock(e3, tv) : { kind: 'catalog-missing' as const, version: '' };
                if (block) throw new Error(submitBlockText(block));
                const sr = ai.submitReady as { requiredOk?: unknown; templateVersion?: unknown } | undefined;
                if (!sr || sr.requiredOk !== true || sr.templateVersion !== tv) throw new Error(REQ_DOC_COPY.requiredNotSaved);
                proposal = proposalV3FromDraft(ai.generated as DocumentData, ai.edited as DocumentData);
              } else {
                proposal = proposalV2FromDraft(ai.generated as DocumentData, ai.edited as DocumentData);
              }
            } else {
              proposal = proposalForSave(buildProposal(answers, Array.isArray(comp) ? comp : []));
            }
            const rev = p.requirements.revision + 1;
            tx.update(reqRef(projectId), { proposal, proposalRevision: rev, ...stamp(uid) });
            tx.set(apprRef(projectId, rev, 'submit'), {
              schemaVersion: 1, kind: 'requirements', action: 'submit', revision: rev, side: 'afro', ...actor(session), at: serverTimestamp(),
              answers: raw.answers ?? {}, proposal,
            });
            tx.update(projRef(projectId), {
              'requirements.status': 'analyzed', 'requirements.revision': rev, 'requirements.analyzedAt': serverTimestamp(), ...stamp(uid),
            });
          });
        },
        // live の「やり直す」は確認依頼の差し戻し（analyzed → draft。回答は残す。§6）
        reset: async (projectId) => {
          await runTransaction(db, async (tx) => {
            const ps = await tx.get(projRef(projectId));
            if (!ps.exists()) throw new Error('案件が見つかりません');
            const p = projectDoc(ps);
            if (p.requirements.status !== 'analyzed') throw new Error('差し戻せるのは、お客様の承認待ちの間だけです');
            tx.set(apprRef(projectId, p.requirements.revision, 'withdraw'), {
              schemaVersion: 1, kind: 'requirements', action: 'withdraw', revision: p.requirements.revision, side: 'afro', ...actor(session), at: serverTimestamp(),
            });
            tx.update(projRef(projectId), { 'requirements.status': 'draft', ...stamp(uid) });
          });
        },
        // 予約中の書き込みを今すぐ送り、送信中のものも含めてすべて終わるのを待つ（どの部品が予約したものでも）
        saveNow: async () => {
          const pids = [...timers.keys()];
          const sending = [...writes.inflight];
          try {
            await Promise.all([...pids.map(flushNow), ...sending]);
            return true;
          } catch (e) {
            console.warn('save failed', e);
            return false;
          }
        },
      },

      approvals: {
        useHistory: (projectId) => useSnapshot<ApprovalLog[]>(projectId ? `a:${projectId}` : null, (next, fail) =>
          onSnapshot(query(collection(db, 'projects', projectId, 'approvals'), orderBy('at', 'desc'), limit(LIST_LIMIT)),
            (s) => next(toApprovalLogs(projectId, s.docs)), fail), NO_LOGS),
        approveRequirements: async (projectId, by) => {
          // 承認はお客様本人（by='client'）か、管理者の代理（by={ proxyNote }。2026-11-26 ADMIN_FULL_RIGHTS_PLAN L-2・§2）だけ。開発者は承認しない
          const role = session.account.role;
          const proxy = typeof by === 'object' && by !== null;
          if (proxy ? role !== 'admin' : by !== 'client' || role !== 'client') {
            throw new Error(proxy ? '代理で承認できるのは管理者だけです' : '要件定義書の承認はお客様ご本人だけが行えます');
          }
          // 理由は送る前に Rules が拒否する文字を除いて検査する（§7-2）
          const note = proxy ? cleanProxyNote(by.proxyNote) : '';
          if (proxy) {
            const err = validateProxyNote(note);
            if (err) throw new Error(err);
          }
          let rev = -1;
          try {
            await runTransaction(db, async (tx) => {
              const ps = await tx.get(projRef(projectId));
              if (!ps.exists()) throw new Error('案件が見つかりません');
              const p = projectDoc(ps);
              rev = p.requirements.revision;
              if (p.requirements.status !== 'analyzed') throw new Error('いまは承認できる状態ではありません');
              // 代理: 確認した版のままか（ダイアログを開いた後に差し戻し・再提出されていたら承認しない）
              if (proxy && !proxyVersionOk(by.expectedAnalyzedAt, p.requirements.analyzedAt)) {
                throw new Error('要件定義書が更新されました。内容を確認し直してから代理で承認してください');
              }
              const ref = apprRef(projectId, rev, 'approve');
              const rs = await tx.get(reqRef(projectId));
              const raw = (rs.data() ?? {}) as DocumentData;
              // 代理: side は 'afro'（本人の行動と数えない）・proxy・note・actorRole 'admin'。requirements に approvedVia:'proxy'（本人の承認は項目なし）
              tx.set(ref, {
                schemaVersion: 1, kind: 'requirements', action: 'approve', revision: rev, side: proxy ? 'afro' : 'client', ...actor(session), at: serverTimestamp(),
                ...(proxy ? { proxy: true, note } : {}),
                answers: raw.answers ?? {}, ...(raw.proposal ? { proposal: raw.proposal } : {}),
              });
              tx.update(projRef(projectId), {
                'requirements.status': 'approved', 'requirements.approvedAt': serverTimestamp(), 'requirements.approvedBy': uid,
                'requirements.approvalId': ref.id, ...(proxy ? { 'requirements.approvedVia': 'proxy' } : {}), ...stamp(uid),
              });
            });
          } catch (e) {
            // 二重承認（2 タブ・再送）は Rules が拒否する。記録が既にあれば承認済みとして扱う（無音にしない。§7.2）
            if (rev >= 0 && String((e as { code?: string }).code ?? '').endsWith('permission-denied')) {
              const existing = await getDoc(apprRef(projectId, rev, 'approve')).catch(() => null);
              if (existing?.exists()) {
                // 同じ操作の二重送信だけ成功扱い。お客様の承認と代理承認がぶつかったときは、事実と違う「承認しました」を出さない（code review Minor 2026-11-26）
                if ((existing.data()?.proxy === true) !== proxy) {
                  throw new Error(proxy ? 'お客様がすでに承認しています' : 'アフロがすでに代理で承認しています');
                }
                console.warn('approval already exists', { projectId, aid: existing.id });
                return;
              }
            }
            throw e;
          }
        },
      },

      accounts: {
        useClientAccounts: () => useRoleList<ClientAccount>('client', clientFromAccount, clientFromInvite),
        useDevUsers: () => useRoleList<DevUser>('developer', devFromAccount, devFromInvite),
        useDevPeople: () => {
          const q = useRoleList<DevUser>('developer', devFromAccount, devFromInvite);
          const people = useMemo(() => q.data.map(devUserToPerson), [q.data]);
          return { ...q, data: people };
        },
        useDevAccess: () => {
          const q = useRoleList<DevUser>('developer', devFromAccount, devFromInvite);
          const access = useMemo(() => Object.fromEntries(q.data.map((u) => [u.id, u.status === 'active' && !u.id.startsWith(INVITE_PREFIX)])), [q.data]);
          return { ...q, data: access };
        },
        useDevProjects: () => {
          const q = useLiveData().projects;
          const map = useMemo(() => {
            const m: Record<string, string[]> = {};
            for (const p of q.data) for (const u of p.memberUids) (m[u] ??= []).push(p.id);
            return m;
          }, [q.data]);
          return { data: map, loading: q.loading, error: q.error };
        },
        saveClientAccount: async (draft) => {
          if (draft.id) return updateAccountName(draft.id, draft.name, uid);
          const email = normalizeEmail(draft.email);
          const batch = writeBatch(db);
          batch.set(doc(db, 'invites', email), {
            schemaVersion: 1, role: 'client', status: 'invited', name: draft.name.trim(), company: draft.company.trim(), projectId: draft.projectId,
            createdAt: serverTimestamp(), createdBy: uid,
          });
          await batch.commit().catch(inviteError);
        },
        setClientAccountStatus: (id, enabled) => setStatus(id, enabled, uid),
        setDevAccess: (memberId, enabled) => setStatus(memberId, enabled, uid),
        saveDevUser: async (draft) => {
          if (draft.id) return updateAccountName(draft.id, draft.name, uid, draft.role);
          const email = normalizeEmail(draft.email);
          const partner = draft.affiliation === 'partner';
          const batch = writeBatch(db);
          batch.set(doc(db, 'invites', email), {
            schemaVersion: 1, role: 'developer', status: 'invited', name: draft.name.trim(), affiliation: draft.affiliation,
            ...(partner ? { partnerCompany: draft.partnerCompany.trim() } : {}),
            ...(draft.role.trim() ? { devRole: draft.role.trim() } : {}),
            createdAt: serverTimestamp(), createdBy: uid,
          });
          await batch.commit().catch(inviteError);
        },
        setDevUserStatus: (id, enabled) => setStatus(id, enabled, uid),
        setDevProjects: async (memberId, projectIds) => {
          if (memberId.startsWith(INVITE_PREFIX)) throw new Error('招待を受け取った後に担当を割り当てられます');
          const batch = writeBatch(db);
          let n = 0;
          for (const p of projectsRef.current) {
            const want = projectIds.includes(p.id);
            const has = p.memberUids.includes(memberId);
            if (want === has) continue;
            batch.update(projRef(p.id), { memberUids: want ? arrayUnion(memberId) : arrayRemove(memberId), ...stamp(uid) });
            n++;
          }
          if (n) await batch.commit();
        },
      },
    };
  }, [pending, select, session, uid, writes, timers]);
}

const NO_LOGS: ApprovalLog[] = [];

/** "YYYY-MM-DD" をその日の 0 時（端末の時刻）にする。new Date("YYYY-MM-DD") は UTC の 0 時になり、日本では日付は合うが西の時間帯で前日になる */
function localDate(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(ymd);
}
const NONE: never[] = [];

/** 招待の文書 ID はメール。同じメールの招待が既にあると create が update 扱いになり Rules が拒否する */
function inviteError(e: unknown): never {
  if (String((e as { code?: string }).code ?? '').endsWith('permission-denied')) throw new Error('このメールアドレスは招待済みか、招待できない内容です');
  throw e;
}

async function updateAccountName(id: string, name: string, uid: string, devRole?: string) {
  if (id.startsWith(INVITE_PREFIX)) throw new Error('招待中の内容は変更できません。取り消してから招待し直してください');
  await updateDoc(doc(db, 'accounts', id), { name: name.trim(), ...(devRole?.trim() ? { devRole: devRole.trim() } : {}), ...stamp(uid) });
}

/** 有効／無効（accounts）。招待中の人を「無効」にするのは招待の取り消し（§2.4） */
async function setStatus(id: string, enabled: boolean, uid: string) {
  if (id.startsWith(INVITE_PREFIX)) {
    if (enabled) return;
    await updateDoc(doc(db, 'invites', id.slice(INVITE_PREFIX.length)), { status: 'revoked', revokedAt: serverTimestamp() });
    return;
  }
  await updateDoc(doc(db, 'accounts', id), enabled
    ? { status: 'active', ...stamp(uid) }
    : { status: 'disabled', disabledAt: serverTimestamp(), ...stamp(uid) });
}

/** 管理者のユーザー一覧: その役割の accounts ＋ 招待中（invited）の invites */
function useRoleList<T extends { id: string; email: string }>(
  role: 'client' | 'developer',
  fromAccount: (s: Parameters<typeof clientFromAccount>[0]) => T,
  fromInvite: (s: Parameters<typeof clientFromInvite>[0]) => T,
): Query<T[]> {
  const admin = useLiveData().session.account.role === 'admin';
  const accounts = useSnapshot<T[]>(admin ? `acc:${role}` : null, (next, fail) =>
    onSnapshot(query(collection(db, 'accounts'), where('role', '==', role), limit(LIST_LIMIT)), (s) => next(s.docs.map(fromAccount)), fail), NONE as T[]);
  const invites = useSnapshot<T[]>(admin ? `inv:${role}` : null, (next, fail) =>
    onSnapshot(query(collection(db, 'invites'), where('role', '==', role), where('status', '==', 'invited'), limit(LIST_LIMIT)), (s) => next(s.docs.map(fromInvite)), fail), NONE as T[]);
  const data = useMemo(() => {
    const emails = new Set(accounts.data.map((a) => a.email));
    return [...accounts.data, ...invites.data.filter((i) => !emails.has(i.email))];
  }, [accounts.data, invites.data]);
  return { data, loading: accounts.loading || invites.loading, error: accounts.error ?? invites.error };
}
