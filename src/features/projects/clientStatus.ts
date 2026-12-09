import type { Activity, DemoState, ISODate, Project } from '@/types';
import { countsAsLastCheck } from '@/live/model';
import { ACTOR, clientActorOf } from '@/store/reducer';
import { CLIENT_PROJECT_ID } from '@/components/layout/nav';
import { workView } from '@/store/projectWork';
import { approvalSteps, type ApprovalKey, type ApprovalStatus, type ApprovalStepsOptions } from '@/features/portal/portalSteps';

/**
 * 管理者画面の「お客様の対応状況」。お客様ポータルと同じ値（portalSteps）から導く（専用の状態は持たない）。
 * 案件ごとの制作データ（workView）で、どの案件でも出す（2026-11-12 ユーザー決定）。
 * 承認はお客様ポータルだけなので、承認した人は区別しない（アフロの代理承認は 2026-11-12 に廃止）。
 * ページ・お知らせ（CMS）は案件ごと（0.30.0）。公開承認は運用・改善の段階のときだけ数える。
 */

export interface ClientApprovalRow {
  key: ApprovalKey;
  title: string;
  status: ApprovalStatus;
  approvedAt?: ISODate;
  progress?: { done: number; total: number };
  /** お客様へお願いした日（waiting のとき。導けないときは無し） */
  requestedAt?: ISODate;
  // 開く先はエリアで変わるので持たない（ClientStatusPanel が useProjectRoutes().approval で決める。0.26.0）
}

export interface ClientStatus {
  approvals: ClientApprovalRow[];
  /** いまお願いしていること（waiting の節目） */
  waiting: ClientApprovalRow[];
  /** 済んだこと（approved の節目） */
  done: ClientApprovalRow[];
  /** 次にお願いすること（最初の locked の節目） */
  next?: ClientApprovalRow;
  /** お客様の公開承認を待っているページ・お知らせ（運用・改善の段階のときだけ。それ以外は 0） */
  publishWaiting: number;
  /** いまお願いしていることの数（waiting の節目 ＋ 公開承認があれば 1） */
  waitingCount: number;
  /** お客様が最後に操作した日時（この案件の分） */
  lastClientAt?: ISODate;
}

/** 「要件定義書の承認」のように、お願いする内容として読む名前 */
export const askTitle = (r: Pick<ClientApprovalRow, 'key' | 'title'>) => (r.key === 'quality' ? `${r.title}（公開前の確認）` : `${r.title}の承認`);

/** options: live の段階 5〜8（リリース段を飛ばす・品質の件数）。省略は demo と同じ */
export function clientStatus(state: DemoState, project: Project, options?: ApprovalStepsOptions): ClientStatus {
  const pid = project.id;
  const w = workView(state, pid);
  const req = w.requirements;
  // お願いした日 = 前の節目が終わった日（サイトマップは要件定義書の承認のときに AI が作る。0.29.4）
  const requested: Record<ApprovalKey, ISODate | undefined> = {
    requirements: req.analyzedAt, schedule: w.schedule?.savedAt, sitemap: req.approvedAt, design: w.sitemap.approvedAt, build: w.design.buildCompletedAt, quality: w.design.buildCompletedAt, release: w.design.qualityApprovedAt,
  };
  // 古い記録（projectId なし）はデモのデータを持つ案件のもの
  const ofProject = (id: string | undefined) => (id ?? CLIENT_PROJECT_ID) === pid;
  const approvals = approvalSteps(w, options).map((s): ClientApprovalRow => {
    return {
      key: s.key, title: s.title, status: s.status, approvedAt: s.approvedAt, progress: s.progress,
      // アフロが承認を依頼した日時（2026-11-17 会議）。依頼の記録の無い古いデータは前の節目が終わった日
      requestedAt: s.status === 'waiting' ? s.requestedAt ?? requested[s.key] : undefined,
    };
  });
  const waiting = approvals.filter((a) => a.status === 'waiting');
  const done = approvals.filter((a) => a.status === 'approved');
  const next = approvals.find((a) => a.status === 'locked');
  const publishWaiting = project.stage === 'operation' || project.stage === 'improvement'
    ? w.pages.filter((p) => p.status === 'review').length
    : 0;
  // お客様の操作 = この案件のアクティビティ・承認の記録（お客様側）と、品質チェックのお客様側の確認。
  // 名前ではなく印（activity.side・approvalLog.side）で見分ける（0.30.3。会社名を後から直しても数えられるように）。
  // 印の無い 0.30.2 までのアクティビティは、いまの担当者名か、0.30.1 まで全案件で使っていた「ミナモ珈琲 担当者」で見分ける。
  // 承認の記録の side は「お客様の承認」を表すので、0.29.4 まであった「アフロが代わりに承認」（actor がアフロ）を除く
  const clientActor = clientActorOf(state, pid);
  const byClient = (a: Activity) => a.side === 'client' || (!a.side && (a.actor === clientActor || a.actor === ACTOR.client));
  const lastClient = state.activities.find((a) => ofProject(a.projectId) && byClient(a))?.at;
  // live のスケジュールの承認（kind 'schedule'）は数えない＝「最後の確認」は要件定義書の記録だけ（LIVE_SCHEDULE_PLAN L-19）。
  // kind の無い記録（demo・古い live の記録）は従来どおり数える
  const lastLog = state.approvalLogs.find((l) => ofProject(l.projectId) && countsAsLastCheck(l) && l.actor !== ACTOR.afro)?.at;
  const lastCheck = Object.values(w.qualityChecks).map((c) => c.clientAt).filter((v): v is string => !!v).sort().pop();
  return {
    approvals, waiting, done, next, publishWaiting,
    waitingCount: waiting.length + (publishWaiting > 0 ? 1 : 0),
    lastClientAt: [lastClient, lastLog, lastCheck].filter((v): v is string => !!v).sort().pop(),
  };
}
