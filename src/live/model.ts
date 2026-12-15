import type { DocumentData, DocumentSnapshot, QueryDocumentSnapshot } from 'firebase/firestore';
import type { AnswerMeta, AnswerValue, ApprovalLog, ClientAccount, DevUser, Project, Proposal, ProposalPoint, RequirementSession, Stage } from '@/types';
import { isProposalV2, isProposalV3, type ProposalV2, type ProposalV3, type StoredProposal } from '@/types/aiDraft';
import { releaseYmdOf, scheduleSummaryOf, type ScheduleStatus, type ScheduleSummary } from './schedule';
import { sitemapSummaryOf, type SitemapStatus, type SitemapSummary } from './sitemap';
import { designSummaryOf, type DesignStatus, type DesignSummary } from './design';
import { laterStageOf } from '../shared/stage58/stage';
import { buildSummaryOf, operationSummaryOf, qualitySummaryOf } from '../shared/stage58/summary';
import type { BuildSummary, OperationSummary, QualitySummary } from '../shared/stage58/types';

/**
 * Firestore の文書（BACKEND_FIREBASE §5）⇔ 画面の型（types/index.ts）。日時は Timestamp → ISO 文字列。
 * 保存しない値（stage・progress・nextAction・pendingApprovals）は requirements.status から導く（§5.7）
 */

type Snap = DocumentSnapshot<DocumentData> | QueryDocumentSnapshot<DocumentData>;
export type ReqStatus = 'draft' | 'analyzed' | 'approved';

/** 書き込み直後のローカルの値（serverTimestamp 未確定）は端末の推定時刻にする */
const read = (s: Snap): DocumentData => s.data({ serverTimestamps: 'estimate' }) ?? {};

export function toIso(v: unknown): string | undefined {
  if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate: unknown }).toDate === 'function') {
    return (v as { toDate: () => Date }).toDate().toISOString();
  }
  return undefined;
}

/** Timestamp を中まで ISO 文字列へ（aiDrafts の文書。aiDraftState.ts は ISO を前提にする。U4b） */
export function deepIso(v: unknown): unknown {
  if (v && typeof v === 'object') {
    const iso = toIso(v);
    if (iso !== undefined) return iso;
    if (Array.isArray(v)) return v.map(deepIso);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = deepIso(x);
    return out;
  }
  return v;
}

export interface ProjectDoc {
  id: string;
  clientName: string;
  siteName: string;
  siteUrl: string;
  industry: string;
  accent: string;
  launchDate?: string;
  ownerUid: string;
  memberUids: string[];
  requirements: { status: ReqStatus; revision: number; analyzedAt?: string; approvedAt?: string; approvedBy?: string; approvalId?: string; approvedVia?: 'proxy' };
  archived: boolean;
  updatedAt: string;
  /** 相談の要約（最後の 1 件の写し。無い案件は相談なし＝null。Migration 不要。LIVE_DASHBOARD_TASKS_CONSULT §2.2） */
  consult: ConsultSummary | null;
  /**
   * スケジュールの要約（状態の正。無い案件・壊れた値は未作成＝null。LIVE_SCHEDULE_WBS_DATA §2.1）。
   * 単体テストの古い固定値は持たないことがある（undefined も未作成として扱う）
   */
  schedule?: ScheduleSummary | null;
  /** サイトマップの要約（状態の正。無い・壊れた値は未作成＝null。LIVE_SITEMAP_DATA §2.1） */
  sitemap?: SitemapSummary | null;
  /** トップデザインの要約（状態の正。無い・壊れた値は未作成＝null。LIVE_DESIGN_DATA §2.1） */
  design?: DesignSummary | null;
  /** 制作の完了・品質チェック・運用の要約（段階 5〜8。無い案件は持たない＝従来と同じ。LIVE_STAGES_5_8_DATA） */
  build?: BuildSummary | null;
  quality?: QualitySummary | null;
  operation?: OperationSummary | null;
}

/** projects/{pid}.consult（messages の最後の 1 件の写し。firestore.rules consultOk がメッセージと同じ書き込みでだけ許す） */
export interface ConsultSummary {
  count: number;
  lastAt: string;
  lastSide: 'client' | 'afro';
  lastName: string;
}

/**
 * 案件の consult（相談の要約）。lastAt は read() の serverTimestamps: 'estimate' で、送った直後（サーバーの時刻が未確定）も端末の推定時刻になる。
 * それでも読めない値（壊れた・欠けた）は fallbackAt（案件の updatedAt）にする（1970 年にすると一覧の並び・「○分前」が壊れる。U3 レビュー #2）
 */
export function consultOf(v: unknown, fallbackAt?: string): ConsultSummary | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as DocumentData;
  if (typeof c.count !== 'number' || c.count < 1) return null;
  return {
    count: c.count,
    lastAt: toIso(c.lastAt) ?? fallbackAt ?? new Date(0).toISOString(),
    lastSide: c.lastSide === 'client' ? 'client' : 'afro',
    lastName: String(c.lastName ?? ''),
  };
}

export function projectDoc(s: Snap): ProjectDoc {
  const d = read(s);
  const r = (d.requirements ?? {}) as DocumentData;
  const updatedAt = toIso(d.updatedAt) ?? new Date(0).toISOString();
  return {
    id: s.id,
    clientName: String(d.clientName ?? ''),
    siteName: String(d.siteName ?? ''),
    siteUrl: String(d.siteUrl ?? ''),
    industry: String(d.industry ?? ''),
    accent: String(d.accent ?? ''),
    launchDate: toIso(d.launchDate),
    ownerUid: String(d.ownerUid ?? ''),
    memberUids: Array.isArray(d.memberUids) ? d.memberUids.map(String) : [],
    requirements: {
      status: r.status === 'analyzed' || r.status === 'approved' ? r.status : 'draft',
      revision: typeof r.revision === 'number' ? r.revision : 0,
      analyzedAt: toIso(r.analyzedAt),
      approvedAt: toIso(r.approvedAt),
      approvedBy: typeof r.approvedBy === 'string' ? r.approvedBy : undefined,
      approvalId: typeof r.approvalId === 'string' ? r.approvalId : undefined,
      ...(r.approvedVia === 'proxy' ? { approvedVia: 'proxy' as const } : {}),
    },
    archived: d.archived === true,
    updatedAt,
    consult: consultOf(d.consult, updatedAt),
    schedule: scheduleSummaryOf(d.schedule),
    sitemap: sitemapSummaryOf(d.sitemap),
    design: designSummaryOf(d.design),
    ...(buildSummaryOf(d.build) ? { build: buildSummaryOf(d.build) } : {}),
    ...(qualitySummaryOf(d.quality) ? { quality: qualitySummaryOf(d.quality) } : {}),
    ...(operationSummaryOf(d.operation) ? { operation: operationSummaryOf(d.operation) } : {}),
  };
}

const STAGE: Record<ReqStatus, { stage: Stage; progress: number; next: string; pending: number }> = {
  draft: { stage: 'hearing', progress: 5, next: 'ヒアリングを入力する', pending: 0 },
  analyzed: { stage: 'requirements', progress: 15, next: 'お客様の承認を待つ', pending: 1 },
  approved: { stage: 'requirements', progress: 25, next: '要件定義書 承認済み', pending: 0 },
};

/**
 * 要件定義書の承認後はスケジュールの段階（LIVE_SCHEDULE_WBS_DATA §5・LIVE_SCHEDULE_PLAN U2-1）。文言・進捗は demo の derivedDemoProject に合わせる
 * （未作成 21%「スケジュールを入力する」・下書き 23%「承認を依頼する」・依頼中 23%「承認を待つ」）。承認済みの先（制作）は live にまだ無いので
 * 段階はスケジュールのまま「スケジュール 承認済み」
 */
const SCHEDULE_STAGE: Record<ScheduleStatus | 'none', { stage: Stage; progress: number; next: string; pending: number }> = {
  none: { stage: 'schedule', progress: 21, next: 'スケジュールを入力する', pending: 0 },
  draft: { stage: 'schedule', progress: 23, next: 'スケジュールの承認を依頼する', pending: 0 },
  requested: { stage: 'schedule', progress: 23, next: 'お客様のスケジュール承認を待つ', pending: 1 },
  approved: { stage: 'schedule', progress: 25, next: 'スケジュール 承認済み', pending: 0 },
};

/**
 * スケジュールの承認後はサイトマップの段階（LIVE_SITEMAP_IMPL_PLAN U2・AC-28）。文言・進捗は demo の derivedDemoProject（demoProject.ts:31）に合わせる。
 * 承認済みの後はデザインの段階（DESIGN_STAGE）。approved の行は要約の形の網羅のために残す
 */
const SITEMAP_STAGE: Record<SitemapStatus | 'none', { stage: Stage; progress: number; next: string; pending: number }> = {
  none: { stage: 'build', progress: 25, next: 'サイトマップを作成する', pending: 0 },
  draft: { stage: 'build', progress: 25, next: 'サイトマップの承認を依頼する', pending: 0 },
  requested: { stage: 'build', progress: 25, next: 'お客様のサイトマップ承認を待つ', pending: 1 },
  approved: { stage: 'build', progress: 30, next: 'サイトマップ 承認済み', pending: 0 },
};

/**
 * サイトマップの承認後はトップデザインの段階（LIVE_DESIGN_IMPL_PLAN U2・穴 5）。文言・進捗は demo の derivedDemoProject（demoProject.ts:32-34）に合わせる
 * （要約なし＝回答を入力中・依頼前 38%「デザイン要件定義を入力する」・下書き 38%「承認を依頼する」・依頼中 38%「採用を待つ」・承認済み 52%）。
 * 承認済みの先（全ページの構築）は live にまだ無いので次の作業は「トップデザイン 承認済み」
 */
const DESIGN_STAGE: Record<DesignStatus | 'none', { stage: Stage; progress: number; next: string; pending: number }> = {
  none: { stage: 'build', progress: 38, next: 'デザイン要件定義を入力する', pending: 0 },
  draft: { stage: 'build', progress: 38, next: 'デザイン案の承認を依頼する', pending: 0 },
  requested: { stage: 'build', progress: 38, next: 'お客様のデザイン案の採用を待つ', pending: 1 },
  approved: { stage: 'build', progress: 52, next: 'トップデザイン 承認済み', pending: 0 },
};

/**
 * 案件の文書 → 画面の Project。launchDate は保存値のまま（スケジュールの公開予定日で上書きしない。基本情報の編集フォームが
 * launchDate をそのまま戻すため。L-21・C-01）。一覧の公開予定日は releaseYmd（submit 済みのスケジュール → 無ければ launchDate の日本時間の暦日）
 */
export function toProject(p: ProjectDoc): Project {
  const sched = p.schedule ?? null;
  // 制作の完了以降（build・quality・operation の要約がある）は段階 5〜8 の導出（stageOf）。無い案件は従来どおり
  const later = laterStageOf(p);
  const s = later ? later
    : p.requirements.status !== 'approved' ? STAGE[p.requirements.status]
    : sched?.approvedRevision === undefined ? SCHEDULE_STAGE[sched?.status ?? 'none']
      // サイトマップの承認後（または既にデザインの要約がある＝サイトマップのやり直し中）はデザインの段階
      : p.sitemap?.status !== 'approved' && !p.design ? SITEMAP_STAGE[p.sitemap?.status ?? 'none']
        : DESIGN_STAGE[p.design?.status ?? 'none'];
  const releaseYmd = releaseYmdOf(sched, p.launchDate);
  return {
    id: p.id, clientName: p.clientName, siteName: p.siteName, siteUrl: p.siteUrl, industry: p.industry,
    stage: s.stage, progress: s.progress, ownerId: p.ownerUid, updatedAt: p.updatedAt, nextAction: s.next,
    accent: p.accent, ...(p.launchDate ? { launchDate: p.launchDate } : {}), pendingApprovals: s.pending,
    ...(releaseYmd ? { releaseYmd } : {}),
  };
}

export interface ReqDoc {
  answers: Record<string, AnswerValue>;
  answerMeta: Record<string, AnswerMeta>;
  proposal?: StoredProposal;
  proposalRevision?: number;
}

export function reqDoc(s: Snap): ReqDoc {
  const d = read(s);
  const answers: Record<string, AnswerValue> = {};
  for (const [k, v] of Object.entries((d.answers ?? {}) as Record<string, unknown>)) {
    if (typeof v === 'string') answers[k] = v;
    else if (Array.isArray(v)) answers[k] = v.map(String);
  }
  const answerMeta: Record<string, AnswerMeta> = {};
  for (const [k, v] of Object.entries((d.answerMeta ?? {}) as Record<string, DocumentData>)) {
    answerMeta[k] = { by: v?.by === 'client' ? 'client' : 'afro', at: toIso(v?.at) ?? new Date().toISOString() };
  }
  return {
    answers,
    answerMeta,
    // 版で分ける（version を持たない = v1、version == 2 = v2。それ以外の版は読まない＝回答から作る）
    proposal: storedProposalOf(d.proposal),
    proposalRevision: typeof d.proposalRevision === 'number' ? d.proposalRevision : undefined,
  };
}

export function toSession(projectId: string, p: ProjectDoc | null, r: ReqDoc | null, overlay?: Record<string, AnswerValue>): RequirementSession {
  const answers = { ...(r?.answers ?? {}), ...(overlay ?? {}) };
  const comp = answers['q-competitor'];
  // 承認依頼の後の要件定義書は、そのとき保存した提案（承認の対象と同じ写し）だけを見せる
  const fixed = p && p.requirements.status !== 'draft' && r?.proposalRevision === p.requirements.revision ? r.proposal : undefined;
  return {
    projectId,
    answers,
    competitors: Array.isArray(comp) ? comp : [],
    status: p?.requirements.status ?? 'draft',
    mode: 'afro',
    answerMeta: r?.answerMeta ?? {},
    analyzedAt: p?.requirements.analyzedAt,
    approvedAt: p?.requirements.approvedAt,
    ...(p?.requirements.approvedVia === 'proxy' ? { approvedVia: 'proxy' as const } : {}),
    ...(fixed ? { proposal: fixed } : {}),
  };
}

/** 保存された提案の版を見分ける（Rules の validStoredProposal と同じ分け方） */
export function storedProposalOf(v: unknown): StoredProposal | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  if (!('version' in v)) return v as Proposal;
  // v3 を先に見る（U4。v3 → v2 → v1）
  if (isProposalV3(v)) return v as ProposalV3;
  return isProposalV2(v as StoredProposal) ? (v as ProposalV2) : undefined;
}

/**
 * v3 の提案（会社標準ひな型）。generated のサーバー欄・template（flags を除く）＋ edited の summary・points・doc を値を変えずに写す。
 * Rules（U3 の proposalV3Ok）はこの写しと aiDrafts の generated・edited の一致と submitReady.requiredOk を提出の条件にする
 */
export function proposalV3FromDraft(g: DocumentData, e: DocumentData): ProposalV3 {
  return {
    version: 3, template: g.template, hostname: g.hostname, issue: g.issue, purposes: g.purposes, improves: g.improves,
    competitors: g.competitors, siteCheck: g.siteCheck, origin: g.origin,
    summary: e.summary, points: e.points, doc: e.doc,
  } as ProposalV3;
}

/**
 * v2 の提案（firestore.rules proposalV2Ok と同じ 11 キー）。generated のサーバー欄（flags を除く）＋ edited の 3 欄を**値を変えずに**写す
 * （Rules はマップの等式で比べるので、切り詰め・並べ替え・型の変換をしない。Timestamp 等もそのまま渡す）
 */
export function proposalV2FromDraft(g: DocumentData, e: DocumentData): ProposalV2 {
  return {
    version: 2, hostname: g.hostname, issue: g.issue, purposes: g.purposes, improves: g.improves,
    competitors: g.competitors, siteCheck: g.siteCheck, origin: g.origin,
    summary: e.summary, points: e.points, draft: e.draft,
  } as ProposalV2;
}

/** 保存する提案。v1 は validProposal と同じ形だけ（点数は number に、項目は決めたキーだけ。M-11）。v2 は 11 キーだけを写す（flags は落ちる） */
export function proposalForSave(p: Proposal): Proposal;
export function proposalForSave(p: ProposalV2): ProposalV2;
export function proposalForSave(p: StoredProposal): StoredProposal;
export function proposalForSave(p: StoredProposal): StoredProposal {
  if (isProposalV3(p)) return proposalV3FromDraft(p, p);
  if (isProposalV2(p)) return proposalV2FromDraft(p, p);
  return proposalV1ForSave(p);
}

function proposalV1ForSave(p: Proposal): Proposal {
  const point = (x: ProposalPoint): ProposalPoint => ({
    id: String(x.id).slice(0, 40), title: String(x.title).slice(0, 80), detail: String(x.detail).slice(0, 600),
    priority: x.priority, impact: String(x.impact).slice(0, 200), area: String(x.area).slice(0, 40),
  });
  const score = (n: number) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
  return {
    hostname: String(p.hostname).slice(0, 253) || 'your-site.example.jp',
    issue: String(p.issue).slice(0, 600),
    purposes: [...new Set(p.purposes)],
    improves: [...new Set(p.improves)],
    competitors: p.competitors.slice(0, 3).map((c) => String(c).slice(0, 253)).filter(Boolean),
    currentScore: score(p.currentScore),
    projectedScore: score(p.projectedScore),
    points: p.points.slice(0, 6).map(point),
  };
}

const ACTION: Record<string, string> = { submit: '要件定義書の確認を依頼', approve: '要件定義書を承認', withdraw: '確認依頼を差し戻し' };

/** 代理承認の操作の文（お客様ポータル・管理者画面の両方で「代理」と明示する。ADMIN_FULL_RIGHTS_PLAN L-4・§7-5） */
export const proxyApprovalText = (actorName: string) => `アフロ（${actorName || '管理者'}）が代理で承認`;

/**
 * 承認の記録 1 件 → 履歴の 1 行。名前は記録の actorName だけを使う（approvedBy の uid から accounts を引かない。
 * お客様は管理者の accounts を読めない。§7-5）。代理承認（proxy:true・approve）は操作の文と理由（note）を出す。
 * sameAsRequester はこの 1 件からは分からないので false（一覧は toApprovalLogs が同じ版の依頼と突き合わせる）
 */
export function toApprovalLog(projectId: string, s: Snap): ApprovalLog {
  return approvalLogFrom(projectId, s.id, read(s));
}

/** toApprovalLog の本体（Firestore の Snap を作らずに単体テストできる形） */
export function approvalLogFrom(projectId: string, id: string, d: DocumentData): ApprovalLog {
  const action = String(d.action ?? '');
  const actor = String(d.actorName ?? '');
  const proxy = d.proxy === true && action === 'approve';
  const kind = approvalKindOf(d);
  const rev = Number(d.revision) || 0;
  // 手直しの再承認（versionKind:'refine'。STUDIO_HTML_IO）は「トップデザインの承認」ではなく「デザインの変更の確認」と出す（12-15 QA。お客様の画面の見出しと同じ語）
  const refine = kind === 'design' && d.versionKind === 'refine';
  // 品質チェックの対象外（QUALITY_CHECKLIST_V1 §2.5）。件数は記録にあるものだけ。ID は approve の記録だけ（理由の本文は記録に無い。正は quality/current）
  const naCount = kind === 'quality' && typeof d.naCount === 'number' && Number.isInteger(d.naCount) && d.naCount > 0 ? d.naCount : undefined;
  const naIds = kind === 'quality' && action === 'approve' && Array.isArray(d.naIds) ? d.naIds.filter((x): x is string => typeof x === 'string') : [];
  const naSuffix = kind === 'quality' && (action === 'approve' || action === 'submit' || action === 'withdraw') && naCount !== undefined ? `（対象外 ${naCount} 件）` : '';
  // スケジュール・サイトマップ・トップデザインの取り下げ・再計画の理由はお客様にも見せる（OQ-D1・L-8・サイトマップ AC-08・LIVE_DESIGN_IMPL_PLAN U2-0）。要件定義書の withdraw の note は従来どおり出さない（AC-14）
  const note = (kind === 'schedule' || kind === 'sitemap' || kind === 'design' || kind === 'build' || kind === 'quality') && (action === 'withdraw' || action === 'reopen') && typeof d.note === 'string' ? d.note : undefined;
  return {
    id,
    at: toIso(d.at) ?? new Date().toISOString(),
    actor,
    side: proxy ? 'afro' : d.side === 'client' ? 'client' : 'afro',
    action: (proxy ? proxyApprovalText(actor) : kind === 'unknown' ? UNKNOWN_LOG : ((refine ? REFINE_ACTION[action] : undefined) ?? KIND_ACTION[kind][action] ?? action)) + naSuffix,
    target: kind === 'unknown' ? UNKNOWN_LOG : `${refine ? REFINE_TARGET : KIND_TARGET[kind]}（第${rev}版）`,
    projectId,
    kind,
    ...(note !== undefined ? { note } : {}),
    ...(naCount !== undefined ? { naCount } : {}),
    ...(naIds.length > 0 ? { naIds } : {}),
    ...(proxy ? { proxy: { note: typeof d.note === 'string' ? d.note : '', sameAsRequester: false } } : {}),
  };
}

/** スケジュールの承認の記録の操作の文（LIVE_SCHEDULE_PLAN U2-0。demo の「スケジュールを承認」に合わせる） */
const SCHEDULE_ACTION: Record<string, string> = {
  submit: 'スケジュールの承認を依頼', approve: 'スケジュールを承認', withdraw: 'スケジュールの承認の依頼を取り下げ', reopen: 'スケジュールを再計画',
};

/** サイトマップの承認の記録の操作の文（LIVE_SITEMAP_IMPL_PLAN U2-0。demo の「サイトマップを承認」に合わせる） */
const SITEMAP_ACTION: Record<string, string> = {
  submit: 'サイトマップの承認を依頼', approve: 'サイトマップを承認', withdraw: 'サイトマップの承認の依頼を取り下げ', reopen: 'サイトマップをやり直し',
};

/** トップデザインの承認の記録の操作の文（LIVE_DESIGN_IMPL_PLAN U2-0。demo の「トップデザインを承認」に合わせる） */
const DESIGN_ACTION: Record<string, string> = {
  submit: 'トップデザインの承認を依頼', approve: 'トップデザインを承認', withdraw: 'トップデザインの承認の依頼を取り下げ', reopen: 'トップデザインをやり直し',
};

/** 手直しの再承認の記録の操作の文（versionKind:'refine'。お客様の画面の見出し「デザインの変更の確認」と同じ語。reopen は無い） */
const REFINE_ACTION: Record<string, string> = {
  submit: 'デザインの変更の確認を依頼', approve: 'デザインの変更を承認', withdraw: 'デザインの変更の確認の依頼を取り下げ',
};
const REFINE_TARGET = 'デザインの変更';

/** 制作の完了・品質チェック（納品検収）の承認の記録の操作の文（段階 5〜8） */
const BUILD_ACTION: Record<string, string> = {
  submit: '制作の完了の承認を依頼', approve: '制作の完了を承認', withdraw: '制作の完了の承認の依頼を取り下げ', reopen: '制作をやり直し',
};
const QUALITY_ACTION: Record<string, string> = {
  submit: '品質チェック（納品検収）の承認を依頼', approve: '品質チェック（納品検収）を承認', withdraw: '品質チェック（納品検収）の承認の依頼を取り下げ', reopen: '品質チェックをやり直し',
};

const KIND_ACTION: Record<KnownApprovalKind, Record<string, string>> = { requirements: ACTION, schedule: SCHEDULE_ACTION, sitemap: SITEMAP_ACTION, design: DESIGN_ACTION, build: BUILD_ACTION, quality: QUALITY_ACTION };
const KIND_TARGET: Record<KnownApprovalKind, string> = { requirements: '要件定義', schedule: 'スケジュール', sitemap: 'サイトマップ', design: 'トップデザイン', build: '制作の完了', quality: '品質チェック（納品検収）' };
/** 知らない kind の記録の表示（要件定義と誤表示しない。LIVE_SITEMAP_IMPL_PLAN U2-0） */
const UNKNOWN_LOG = '不明な記録';

/**
 * お客様の「最後の確認」（clientStatus の lastLog）に数える承認の記録か: お客様側で、要件定義書の記録（kind 無しを含む）だけ。
 * スケジュールの承認は数えない（既存の表示の意味を変えない。LIVE_SCHEDULE_PLAN L-19）。actor による除外は呼び出し側
 */
export function countsAsLastCheck(l: Pick<ApprovalLog, 'side' | 'kind'>): boolean {
  return l.side === 'client' && (l.kind ?? 'requirements') === 'requirements';
}

type KnownApprovalKind = 'requirements' | 'schedule' | 'sitemap' | 'design' | 'build' | 'quality';

/**
 * 記録の種類。kind の無い古い記録（スケジュール機能より前）は要件定義書（バックフィルしない。LIVE_SCHEDULE_PLAN §4）。
 * 知らない kind は 'unknown'（要件定義に数えない・要件定義と表示しない。LIVE_SITEMAP_IMPL_PLAN U2-0）。'design' は LIVE_DESIGN_IMPL_PLAN U2-0
 */
export function approvalKindOf(d: DocumentData): KnownApprovalKind | 'unknown' {
  if (d.kind === undefined || d.kind === null) return 'requirements';
  return d.kind === 'requirements' || d.kind === 'schedule' || d.kind === 'sitemap' || d.kind === 'design' || d.kind === 'build' || d.kind === 'quality' ? d.kind : 'unknown';
}

/**
 * 承認の記録の一覧 → 履歴（並びはそのまま）。代理承認は、同じ種類・同じ版の確認の依頼（submit）と actorUid が同じなら sameAsRequester を立てる
 * （依頼と代理承認を同じ人がしたことを画面に出す。§7-5）。突き合わせは kind＋版（要件定義書の第 1 版とスケジュールの第 1 版を混ぜない。C-04・AC-11）。
 * uid は画面に出さない
 */
export function approvalLogsFrom(projectId: string, docs: readonly { id: string; data: DocumentData }[]): ApprovalLog[] {
  // 知らない kind は元の値ごと鍵にする（違う kind の依頼と突き合わせない）
  const keyOf = (data: DocumentData) => {
    const k = approvalKindOf(data);
    return `${k === 'unknown' ? `unknown(${String(data.kind)})` : k}:${Number(data.revision) || 0}`;
  };
  const requester = new Map<string, string>();
  for (const { data } of docs) {
    if (data.action === 'submit' && typeof data.actorUid === 'string') requester.set(keyOf(data), data.actorUid);
  }
  return docs.map(({ id, data }) => {
    const log = approvalLogFrom(projectId, id, data);
    if (!log.proxy) return log;
    const by = requester.get(keyOf(data));
    return { ...log, proxy: { ...log.proxy, sameAsRequester: !!by && by === data.actorUid } };
  });
}

export function toApprovalLogs(projectId: string, snaps: readonly Snap[]): ApprovalLog[] {
  return approvalLogsFrom(projectId, snaps.map((s) => ({ id: s.id, data: read(s) })));
}

/** 招待中だけの人の id（accounts の uid とぶつからない形） */
export const INVITE_PREFIX = 'invite:';

/** 一覧の購読の上限（案件・承認履歴・ユーザー。repositories.tsx。案件一覧が上限に達したら画面で注記する＝dashboard.ts listLimitNote） */
export const LIST_LIMIT = 500;

/** 1 案件の担当の開発者の上限（firestore.rules の projUpdateOk・adminMembersOk と同じ 20） */
export const MAX_MEMBERS = 20;

export function clientFromAccount(s: Snap): ClientAccount {
  const d = read(s);
  return {
    id: s.id, company: String(d.company ?? ''), name: String(d.name ?? ''), email: String(d.email ?? ''), projectId: String(d.projectId ?? ''),
    status: d.status === 'disabled' ? 'disabled' : 'active', createdAt: toIso(d.activatedAt) ?? '', activatedAt: toIso(d.activatedAt), disabledAt: toIso(d.disabledAt),
  };
}

export function clientFromInvite(s: Snap): ClientAccount {
  const d = read(s);
  return {
    id: INVITE_PREFIX + s.id, company: String(d.company ?? ''), name: String(d.name ?? ''), email: s.id, projectId: String(d.projectId ?? ''),
    status: 'invited', createdAt: toIso(d.createdAt) ?? '',
  };
}

export function devFromAccount(s: Snap): DevUser {
  const d = read(s);
  return {
    id: s.id, name: String(d.name ?? ''), role: String(d.devRole ?? ''), email: String(d.email ?? ''),
    affiliation: d.affiliation === 'internal' ? 'internal' : 'partner',
    ...(typeof d.partnerCompany === 'string' ? { partnerCompany: d.partnerCompany } : {}),
    status: d.status === 'disabled' ? 'disabled' : 'active', createdAt: toIso(d.activatedAt) ?? '', disabledAt: toIso(d.disabledAt),
  };
}

/** 招待中の開発者（まだログインできない。一覧では招待中として出す） */
export function devFromInvite(s: Snap): DevUser {
  const d = read(s);
  return {
    id: INVITE_PREFIX + s.id, name: String(d.name ?? ''), role: String(d.devRole ?? ''), email: s.id,
    affiliation: d.affiliation === 'internal' ? 'internal' : 'partner',
    ...(typeof d.partnerCompany === 'string' ? { partnerCompany: d.partnerCompany } : {}),
    status: 'active', createdAt: toIso(d.createdAt) ?? '',
  };
}

export type TaskStatus = 'todo' | 'doing' | 'review' | 'done';
const TASK_STATUS_SET: readonly TaskStatus[] = ['todo', 'doing', 'review', 'done'];

/** 構築タスク（projects/{pid}/tasks/{tid}。docs/design/LIVE_DASHBOARD_TASKS_CONSULT.md §2.1）。主担当は持たない（assigneeUids[0]） */
export interface TaskDoc {
  id: string;
  title: string;
  page: string;
  assigneeUids: string[];
  status: TaskStatus;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export function taskDoc(s: Snap): TaskDoc {
  const d = read(s);
  const status = TASK_STATUS_SET.includes(d.status) ? (d.status as TaskStatus) : 'todo';
  const epoch = new Date(0).toISOString();
  return {
    id: s.id,
    title: String(d.title ?? ''),
    page: String(d.page ?? ''),
    assigneeUids: Array.isArray(d.assigneeUids) ? d.assigneeUids.map(String) : [],
    status,
    createdAt: toIso(d.createdAt) ?? epoch,
    createdBy: String(d.createdBy ?? ''),
    updatedAt: toIso(d.updatedAt) ?? toIso(d.createdAt) ?? epoch,
    updatedBy: String(d.updatedBy ?? ''),
  };
}

/** 相談のメッセージ（projects/{pid}/messages/{seq 6 桁}。docs/design/LIVE_DASHBOARD_TASKS_CONSULT.md §2.2）。編集・削除なし */
export interface MessageDoc {
  id: string;
  seq: number;
  text: string;
  side: 'client' | 'afro';
  authorUid: string;
  authorName: string;
  at: string;
}

export function messageDoc(s: Snap): MessageDoc {
  const d = read(s);
  return {
    id: s.id,
    seq: typeof d.seq === 'number' ? d.seq : 0,
    text: String(d.text ?? ''),
    side: d.side === 'client' ? 'client' : 'afro',
    authorUid: String(d.authorUid ?? ''),
    authorName: String(d.authorName ?? ''),
    at: toIso(d.at) ?? new Date().toISOString(),
  };
}
