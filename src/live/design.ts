import type { DocumentData } from 'firebase/firestore';
import type { DesignId, DesignState } from '@/types';
import { validateDesignAnswers } from '@/shared/ai/designAnswers';
import { DESIGN_QUESTIONS } from '@/shared/ai/designQuestions';
import { HEX_COLOR } from '@/shared/ai/designRules';
import { DESIGN_VARIANTS, OFFERED_DESIGN_IDS } from '@/shared/ai/designVariants';
import { designRefineOf, type DesignRefine } from '@/shared/ai/studioRefine';
import type { DesignCopy, DesignCopySource, DesignInternalBasis, DesignVersionBasis, DesignVersionCtx, DesignVersionMeta } from '@/shared/ai/designVersion';
import { MEMO_CHECK_TEXT, MEMO_VARIANTS, type DesignMemoNotes } from '@/features/design/designMemo';
import { toIso } from './model';
import { isPermissionDenied } from './portalSchedule';
import { cleanProxyNote, PROXY_NOTE_MAX, proxyNoteLength, validateProxyNote } from './proxyApproval';
import { createSaveQueue, sitemapAiDraftOf, type SaveQueueTimer, type SitemapAiDraft, type SitemapSummary } from './sitemap';

/**
 * live のトップデザイン（LIVE_DESIGN_DATA §2・LIVE_DESIGN_IMPL_PLAN §3 U2）の純関数。React・Firebase の実体を import しない（単体テストが直接読む）。
 * （r3）デザインの書き込みはすべて callable（saveDesignAnswers・submitDesign・transitionDesign・requestDesignCopy）。クライアントの TX・batch では書かない。
 * 権限・照合の実体は callable の TX（DATA §3.1・§3.2）。ここの検査は表示と送る前の確かめだけ（正はサーバー）
 */

export type DesignStatus = 'draft' | 'requested' | 'approved';

/** projects/{pid}.design（要約。状態の正。DATA §2.1）。キー無し＝none */
export interface DesignSummary {
  status: DesignStatus;
  revision: number;
  requestedAt?: string;
  contentHash?: string;
  /** 依頼した版の前提（その時の sitemap.approvedRevision。E-6） */
  sitemapRevision?: number;
  approvedRevision?: number;
  approvedAt?: string;
  approvedBy?: string;
  approvalId?: string;
  approvedVia?: 'proxy';
  selected?: DesignId;
  /** 手直しの再承認の待ち（design.refine。許可リストの形だけ。無い・壊れていれば付けない）。お客様も読める要約の値 */
  refine?: DesignRefine;
}

const obj = (v: unknown): DocumentData | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as DocumentData) : null);
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isDesignId = (v: unknown): v is DesignId => typeof v === 'string' && (OFFERED_DESIGN_IDS as readonly string[]).includes(v);
const iso = (v: unknown): string | undefined => toIso(v) ?? (typeof v === 'string' && v ? v : undefined);

export function designSummaryOf(v: unknown): DesignSummary | null {
  const s = obj(v);
  if (!s || (s.status !== 'draft' && s.status !== 'requested' && s.status !== 'approved') || !int(s.revision)) return null;
  return {
    status: s.status,
    revision: s.revision,
    ...(toIso(s.requestedAt) ? { requestedAt: toIso(s.requestedAt) } : {}),
    ...(typeof s.contentHash === 'string' ? { contentHash: s.contentHash } : {}),
    ...(int(s.sitemapRevision) ? { sitemapRevision: s.sitemapRevision } : {}),
    ...(int(s.approvedRevision) ? { approvedRevision: s.approvedRevision } : {}),
    ...(toIso(s.approvedAt) ? { approvedAt: toIso(s.approvedAt) } : {}),
    ...(typeof s.approvedBy === 'string' ? { approvedBy: s.approvedBy } : {}),
    ...(typeof s.approvalId === 'string' ? { approvalId: s.approvalId } : {}),
    ...(s.approvedVia === 'proxy' ? { approvedVia: 'proxy' as const } : {}),
    ...(isDesignId(s.selected) ? { selected: s.selected } : {}),
    ...refineSummaryOf(s.refine),
  };
}

/** design.refine（requestedAt は ISO 文字列へ。壊れた形は付けない＝再承認の履歴なしと同じ扱い） */
function refineSummaryOf(v: unknown): { refine?: DesignRefine } {
  const r = designRefineOf(v);
  if (!r) return {};
  return { refine: r.status === 'requested' ? { ...r, requestedAt: iso(r.requestedAt) ?? null } : r };
}

/* ---------- 文書（読み取り。表示用に形を確かめる） ---------- */

/** design/requirements（admin・担当だけ。DATA §2.2）。文書なし＝editSeq 0 の空 */
export interface DesignRequirements {
  answers: Record<string, string>;
  answerMeta: Record<string, { at: string; byUid: string }>;
  editSeq: number;
  savedByName: string;
  updatedAt?: string;
}

export const EMPTY_DESIGN_REQUIREMENTS: DesignRequirements = { answers: {}, answerMeta: {}, editSeq: 0, savedByName: '' };

const QIDS = new Set(DESIGN_QUESTIONS.map((q) => q.id));

export function designRequirementsDoc(d: DocumentData | null | undefined): DesignRequirements {
  if (!d) return EMPTY_DESIGN_REQUIREMENTS;
  const answers: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(d.answers) ?? {})) if (QIDS.has(k) && typeof v === 'string') answers[k] = v;
  const answerMeta: Record<string, { at: string; byUid: string }> = {};
  for (const [k, v] of Object.entries(obj(d.answerMeta) ?? {})) {
    const m = obj(v);
    if (k in answers && m) answerMeta[k] = { at: iso(m.at) ?? '', byUid: String(m.byUid ?? '') };
  }
  return {
    answers, answerMeta, editSeq: int(d.editSeq) ? d.editSeq : 0, savedByName: String(d.savedByName ?? ''),
    ...(iso(d.updatedAt) ? { updatedAt: iso(d.updatedAt) } : {}),
  };
}

/** design/internal（admin・担当だけ。書くのは worker だけ。DATA §2.3） */
export interface DesignInternal {
  aiCopy?: DesignCopy;
  basis: DesignInternalBasis | null;
  aiRequestId?: string;
  promptVersion?: string;
  model?: string;
  updatedAt?: string;
}

const internalBasisOf = (v: unknown): DesignInternalBasis | null => {
  const b = obj(v);
  return b && int(b.sitemapRevision) && typeof b.sitemapContentHash === 'string' && int(b.reqRevision) && int(b.answersSeq)
    ? { sitemapRevision: b.sitemapRevision, sitemapContentHash: b.sitemapContentHash, reqRevision: b.reqRevision, answersSeq: b.answersSeq }
    : null;
};

export function designInternalDoc(d: DocumentData | null | undefined): DesignInternal | null {
  if (!d) return null;
  const copy = obj(d.aiCopy);
  return {
    // aiCopy は worker が検査・正規化した値（AI §3）。描画は版（toDesignVersion）を通すので、ここでは案のキーだけ確かめる
    ...(copy && OFFERED_DESIGN_IDS.every((id) => obj(copy[id])) ? { aiCopy: copy as DesignCopy } : {}),
    basis: internalBasisOf(d.basis),
    ...(typeof d.aiRequestId === 'string' ? { aiRequestId: d.aiRequestId } : {}),
    ...(typeof d.promptVersion === 'string' ? { promptVersion: d.promptVersion } : {}),
    ...(typeof d.model === 'string' ? { model: d.model } : {}),
    ...(iso(d.updatedAt) ? { updatedAt: iso(d.updatedAt) } : {}),
  };
}

/** designVersions/r{N}（お客様に出した版。不変。DATA §2.4） */
export interface DesignVersion {
  revision: number;
  templateVersion: string;
  offered: DesignId[];
  variants: Partial<Record<DesignId, { meta: DesignVersionMeta; ctx: DesignVersionCtx }>>;
  copySource: DesignCopySource;
  basis: Partial<DesignVersionBasis>;
  contentHash: string;
  submittedAt?: string;
}

const DEFAULT_PALETTE = new Map(DESIGN_VARIANTS.map((v) => [v.id, v.palette] as const));

/** 色は #RRGGBB 以外を既定の色にする（DS-13・DT-22。style の url() などにさせない） */
function safeMeta(id: DesignId, m: DocumentData): DesignVersionMeta {
  const def = DEFAULT_PALETTE.get(id) ?? ['#111111', '#444444', '#888888', '#FFFFFF'];
  const pal = Array.isArray(m.palette) ? m.palette : [];
  const palette = [0, 1, 2, 3].map((i) => (typeof pal[i] === 'string' && HEX_COLOR.test(pal[i]) ? pal[i] : def[i])) as [string, string, string, string];
  return {
    label: String(m.label ?? ''), name: String(m.name ?? ''), tagline: String(m.tagline ?? ''), description: String(m.description ?? ''),
    palette, fonts: String(m.fonts ?? ''),
  };
}

export function designVersionDoc(d: DocumentData | null | undefined): DesignVersion | null {
  if (!d || !int(d.revision) || d.revision < 1 || typeof d.contentHash !== 'string') return null;
  const vs = obj(d.variants) ?? {};
  const offered = (Array.isArray(d.offered) ? d.offered : []).filter(isDesignId).filter((id: DesignId) => obj(obj(vs[id])?.meta) && obj(obj(vs[id])?.ctx));
  if (!offered.length) return null;
  const variants: DesignVersion['variants'] = {};
  for (const id of offered as DesignId[]) {
    const v = obj(vs[id])!;
    const ctx = { ...(obj(v.ctx) as DesignVersionCtx) };
    if (ctx.accent !== undefined && !(typeof ctx.accent === 'string' && HEX_COLOR.test(ctx.accent))) delete ctx.accent;
    variants[id] = { meta: safeMeta(id, obj(v.meta)!), ctx };
  }
  const b = obj(d.basis) ?? {};
  const basis: Partial<DesignVersionBasis> = {
    ...(int(b.sitemapRevision) ? { sitemapRevision: b.sitemapRevision } : {}),
    ...(typeof b.sitemapContentHash === 'string' ? { sitemapContentHash: b.sitemapContentHash } : {}),
    ...(int(b.reqRevision) ? { reqRevision: b.reqRevision } : {}),
    ...(int(b.answersSeq) ? { answersSeq: b.answersSeq } : {}),
    ...(typeof b.aiRequestId === 'string' ? { aiRequestId: b.aiRequestId } : {}),
    ...(typeof b.promptVersion === 'string' ? { promptVersion: b.promptVersion } : {}),
  };
  return {
    revision: d.revision, templateVersion: String(d.templateVersion ?? ''), offered, variants,
    copySource: d.copySource === 'ai' ? 'ai' : 'rule', basis, contentHash: d.contentHash,
    ...(iso(d.submittedAt) ? { submittedAt: iso(d.submittedAt) } : {}),
  };
}

/** aiDrafts/design のうち画面が使う値（形は aiDrafts/sitemap と同じ。DATA §2.6） */
export type DesignAiDraft = SitemapAiDraft;
export const designAiDraftOf = (d: DocumentData | null | undefined, now: number = Date.now()): DesignAiDraft | null => sitemapAiDraftOf(d, now);

/** 承認の記録の ID（DATA §2.5。ID はサーバーが組む。画面は履歴の照合に使うだけ） */
export const designApprovalIdOf = (revision: number, action: 'submit' | 'approve' | 'proxyApprove' | 'withdraw' | 'reopen' = 'approve') => `design-r${revision}-${action}`;

/* ---------- お客様の表示（DS-1: お客様が読むのは版文書だけ） ---------- */

/** お客様が読む版の番号（依頼中・承認済み → revision、下書きで承認歴あり → approvedRevision、それ以外 → null＝準備中） */
export function designVersionToRead(summary: DesignSummary | null): number | null {
  if (!summary || summary.revision < 1) return null;
  if (summary.status === 'requested' || summary.status === 'approved') return summary.revision;
  return summary.approvedRevision ?? null;
}

/**
 * U-R0: お客様が版の目録・版文書を読めない（permission-denied）とき、エラーではなく「社内で確認中」として扱うか。
 * Rules は社内確認用の版（customerVisible が true でない AI 版）の目録をお客様に読ませない。依頼中・承認済み・下書きの要約で、お客様の版の読み取りが拒否されたときだけ true。
 * 下書き（調整中）は approvedRevision の版を読むときだけ読み取りが起きる（designVersionToRead）。その版が社内確認用（代理承認した internal の版など）なら「社内で確認中」（U-R0 前と同じ。12-15 TODO）。
 * 案件の購読の拒否・担当の読み取りの拒否は対象外（今までどおりエラー）。useLiveDesign・PortalApprovalPage・LiveDesignPreviewPage が同じ関数を呼ぶ
 */
export function designVersionDeniedView(role: string, summaryStatus: string | null | undefined, error: unknown): boolean {
  return role === 'client' && (summaryStatus === 'requested' || summaryStatus === 'approved' || summaryStatus === 'draft') && isPermissionDenied(error);
}

/**
 * 再承認（手直しの版）をお客様が読む版の番号（THREAT §2.2・SO-SEC-HIO-10）。承認済み（status が approved）で design.refine が requested のときだけ refine.revision。
 * designVersionToRead は変えない（今の承認版の表示を壊さない）。承認前・取り下げ後（none）・形が壊れた refine は null。
 * 値が返っても、その版の目録が customerVisible でなければ HTML を読まない（Rules も拒否する。画面は「社内で確認中」）
 */
export function refineVersionToRead(summary: DesignSummary | null): number | null {
  if (!summary || summary.status !== 'approved') return null;
  return summary.refine?.status === 'requested' ? summary.refine.revision : null;
}

/**
 * 「今の承認版」の読み取りが拒否された（useLiveDesign の versionDenied）を、お客様の画面の判定に使うか（B）。
 * 再承認の版（refRev≠null）は別の版を読むので、前の承認版の拒否を持ち込まない（版の目録が読めるのに「社内で確認中」になり、再承認を見られなくなる）。
 * 再承認の版の可否は、その版の目録の読み取りの結果（designVersionDeniedView）だけで決める
 */
export const designOldVersionDenied = (refRev: number | null, versionDenied: boolean): boolean => refRev === null && versionDenied;

export type ClientDesignView =
  | { kind: 'none' }
  | { kind: 'shown'; status: 'requested' | 'approved' | 'adjusting'; version: DesignVersion; selected?: DesignId; approvedVia?: 'proxy' };

export function clientDesignView(summary: DesignSummary | null, version: DesignVersion | null): ClientDesignView {
  const rev = designVersionToRead(summary);
  if (rev === null || !version || version.revision !== rev) return { kind: 'none' };
  const status = summary!.status === 'draft' ? 'adjusting' : summary!.status;
  const sel = summary!.selected && version.offered.includes(summary!.selected) && (status === 'approved' || status === 'adjusting') ? { selected: summary!.selected } : {};
  return { kind: 'shown', status, version, ...sel, ...(status === 'approved' && summary!.approvedVia === 'proxy' ? { approvedVia: 'proxy' as const } : {}) };
}

/* ---------- サイトマップとの関係（E-6・AC-15・AC-16） ---------- */

/** 依頼した版の前提（sitemapRevision）と今のサイトマップが合っているか。合っていなければ承認・依頼を出さない（AC-15） */
export function designSitemapOk(design: Pick<DesignSummary, 'sitemapRevision'> | null, sitemap: SitemapSummary | null): boolean {
  if (sitemap?.status !== 'approved' || sitemap.approvedRevision === undefined) return false;
  return design?.sitemapRevision === undefined || design.sitemapRevision === sitemap.approvedRevision;
}

/** 承認の後にサイトマップが変わった（AC-16。保存しない派生値。DATA §2.1） */
export function designSitemapChanged(design: DesignSummary | null, sitemap: SitemapSummary | null): boolean {
  return design?.status === 'approved' && (sitemap?.status !== 'approved' || sitemap.approvedRevision !== design.sitemapRevision);
}

export const DESIGN_SITEMAP_ADJUSTING_TEXT = 'サイトマップを調整中です。調整が終わるまでデザインの承認はお待ちください';

/* ---------- 承認の対象（AC-09: 表示した revision・contentHash・variant） ---------- */

export interface DesignShown { revision: number; contentHash: string; variant: DesignId }

export type DesignConflict = 'revision' | 'changed' | 'variant' | null;

/** 表示した版と今の要約・版を比べる。違えば承認を送らない（画面は最新を読み直す） */
export function designConflict(shown: DesignShown, actual: Pick<DesignSummary, 'revision' | 'contentHash'> | null, version?: Pick<DesignVersion, 'offered'> | null): DesignConflict {
  if (!actual || shown.revision !== actual.revision) return 'revision';
  if (!shown.contentHash || shown.contentHash !== actual.contentHash) return 'changed';
  if (!isDesignId(shown.variant) || (version && !version.offered.includes(shown.variant))) return 'variant';
  return null;
}

/** transitionDesign approve／proxyApprove の入力（S-12 と同じく、要らないキーは入れない） */
export function designApproveInput(projectId: string, shown: DesignShown, proxyNote: string | null) {
  return {
    projectId, action: proxyNote === null ? 'approve' as const : 'proxyApprove' as const, revision: shown.revision, contentHash: shown.contentHash, variant: shown.variant,
    ...(proxyNote === null ? {} : { note: proxyNote }),
  };
}

/** 承認できない理由（null＝承認できる）。表示用の先回り（正は transitionDesign） */
export function designApproveBlock(design: DesignSummary | null, sitemap: SitemapSummary | null): string | null {
  if (design?.status !== 'requested') return 'いまは承認できる状態ではありません';
  if (!designSitemapOk(design, sitemap)) return DESIGN_SITEMAP_ADJUSTING_TEXT;
  return null;
}

/** 代理承認・取り下げ・やり直しの理由（表示用の先回り。正はサーバー＝1〜200・制御／向き制御を拒否）。整えた値か、エラーの文言 */
export function designProxyNote(raw: string): { note: string } | { error: string } {
  const note = cleanProxyNote(raw);
  const error = validateProxyNote(note);
  return error ? { error } : { note };
}
export function designReasonNote(raw: string): { note: string } | { error: string } {
  const note = cleanProxyNote(raw);
  if (!note) return { error: '理由を入力してください（お客様にも表示されます）' };
  if (proxyNoteLength(note) > PROXY_NOTE_MAX) return { error: `理由は${PROXY_NOTE_MAX}文字以内にしてください` };
  return { note };
}

/* ---------- 依頼（submit） ---------- */

/** 依頼できない理由（null＝依頼できる）。表示用（A がそろったかの正はサーバーが requirements から判定） */
export function designSubmitBlock(o: {
  archived: boolean; reqApproved: boolean; sitemap: SitemapSummary | null; status: DesignStatus | null; aiRunning: boolean; missingA: number;
}): string | null {
  if (o.archived) return 'アーカイブ中の案件は変更できません';
  if (!o.reqApproved) return '要件定義書の承認の後に依頼できます';
  if (o.sitemap?.status !== 'approved') return 'サイトマップの承認の後に依頼できます（いまはサイトマップを調整中です）';
  if (o.status === 'requested' || o.status === 'approved') return 'いまの状態では依頼できません';
  if (o.aiRunning) return 'AI が作成している間は依頼できません';
  if (o.missingA > 0) return `デザイン要件定義の必須の質問が${o.missingA}件未回答です`;
  return null;
}

export interface DesignSubmitArgs { expectRevision: number; baseAnswersSeq: number; copy: DesignCopySource }

export const designSubmitInput = (projectId: string, a: DesignSubmitArgs, baseAnswersSeq: number) => ({
  projectId, expectRevision: a.expectRevision, baseAnswersSeq, copy: a.copy,
});

export interface DesignCopyOptions { regenerate?: boolean; replaceCopy?: boolean; confirmReplace?: boolean }

/** requestDesignCopy の入力（真の印だけキーを入れる） */
export function designCopyRequestInput(projectId: string, requestId: string, o: DesignCopyOptions) {
  return {
    projectId, requestId,
    ...(o.regenerate === true ? { regenerate: true } : {}), ...(o.replaceCopy === true ? { replaceCopy: true } : {}),
    ...(o.confirmReplace === true ? { confirmReplace: true } : {}),
  };
}

/* ---------- 回答の正規化（送る前。検査の正は validateDesignAnswers＝サーバーと同じ関数） ---------- */

// eslint-disable-next-line no-control-regex
const STRIP_TEXT = /[\u0000-\u001F\u007F‪-‮⁦-⁩]/g;
// eslint-disable-next-line no-control-regex
const STRIP_LONG = /[\u0000-\u0009\u000B-\u001F\u007F‪-‮⁦-⁩]/g;
const KIND = new Map(DESIGN_QUESTIONS.map((q) => [q.id, q.kind] as const));

/** 1 問の値: longtext は CRLF・CR → LF、TAB → 空白、ほかの C0・DEL・向き制御を除く。text は改行・TAB を空白にして 1 行に */
export function normalizeDesignAnswer(kind: string, raw: string): string {
  if (kind === 'longtext') return raw.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(STRIP_LONG, '');
  return raw.replace(/\r\n|[\r\n\t]/g, ' ').replace(STRIP_TEXT, '');
}

/** 送る回答（6 問の id・文字列だけ。空・空白だけの回答はキーを省く＝消す） */
export function normalizeDesignAnswers(answers: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, v] of Object.entries(answers)) {
    const kind = KIND.get(id);
    if (!kind || typeof v !== 'string') continue;
    const n = normalizeDesignAnswer(kind, v);
    if (n.trim()) out[id] = n;
  }
  return out;
}

/** 正規化 → 検査。不正（文字数の超過など）なら送らない（途中の値は保存しない。planAnswer と同じ考え） */
export function designAnswersForSave(answers: Record<string, unknown>): { ok: true; answers: Record<string, string> } | { ok: false; count: number } {
  const r = validateDesignAnswers(normalizeDesignAnswers(answers));
  return r.ok ? { ok: true, answers: r.answers } : { ok: false, count: r.count };
}

const sameAnswers = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
};

/* ---------- callable の失敗（PLAN §2 エラーコード） ---------- */

export class DesignConflictError extends Error {}

export const DESIGN_CONFLICT_TEXT = {
  save: 'ほかの人が先に保存しました。最新を読み込みました',
  approve: '内容が変わりました。最新を読み込みました',
  submit: 'ほかの人が先に変更しました。最新を読み込みました',
  memo: 'ほかの人が先にメモを保存しました。最新のメモを確認してください',
} as const;

export const DESIGN_NETWORK_ERROR_TEXT = '保存できませんでした。接続を確かめて、もう一度お試しください';
const NETWORK_CODES = new Set(['internal', 'unavailable', 'deadline-exceeded', 'unknown', 'cancelled']);

const PRECONDITION_TEXT: Record<string, string> = {
  'ai-disabled': 'この案件では AI での作成を使えません。規則の文言で依頼できます',
  'req-not-approved': '要件定義書の承認の後に操作できます',
  'sitemap-not-approved': DESIGN_SITEMAP_ADJUSTING_TEXT,
  'sitemap-version-mismatch': 'サイトマップが更新されました。最新を読み込んでから操作してください',
  'design-req-incomplete': 'デザイン要件定義の必須の質問に回答してください',
  state: 'いまの状態では操作できません。画面を開き直してください',
  'job-running': 'AI が作成している間は操作できません',
  archived: 'アーカイブ中の案件は変更できません',
  'ai-copy-stale': 'AI の文言が古くなりました。作り直すか、規則の文言で依頼してください',
  // functions/src/design/common.ts の DesignReason・functions/src/ai/designRequest.ts の理由（CR-2）
  'answers-missing': 'デザイン要件定義の必須の質問に回答してください',
  'revision-limit': 'この案件のデザイン案は版の上限に達しました。管理者に相談してください',
  'copy-exists': 'AI の文言はもうあります。作り直すときは「AI で作り直す」を使ってください',
  'build-started': '制作が始まっているため、デザインは変更できません',
  'not-customer-visible': 'この版はお客様へ出していません（社内で確認中）。お客様の承認はできません',
  'confirm-replace-required': 'いまの AI の文言を置き換えてよいかを確かめてから、もう一度作り直してください',
};

/** callable の失敗 → 利用者向けの文言（Firebase のコードや details の文字列をそのまま出さない） */
export function designCallableError(e: unknown, op: keyof typeof DESIGN_CONFLICT_TEXT = 'save'): Error {
  if (e instanceof DesignConflictError) return e;
  const code = String((e as { code?: string })?.code ?? '').replace(/^functions\//, '');
  const details = (e as { details?: unknown })?.details;
  const d = obj(details);
  if (code === 'aborted') return new DesignConflictError(DESIGN_CONFLICT_TEXT[op]);
  if (code === 'permission-denied') return new Error('権限がありません（担当が変わった・アーカイブされた可能性があります）');
  if (code === 'resource-exhausted') return new Error('AI の利用回数の上限に達しました。時間をおいて試すか、規則の文言で依頼してください');
  if (code === 'invalid-argument' && d?.field === 'text') return new Error(d.code === 'too-long' ? MEMO_CHECK_TEXT['too-long'] : MEMO_CHECK_TEXT.invalid);
  if (code === 'invalid-argument') return new Error(typeof d?.count === 'number' ? `内容を確認してください（${d.count}件）` : '内容を確認してください');
  if (code === 'failed-precondition') {
    const reason = typeof details === 'string' ? details : String(d?.reason ?? '');
    return new Error(PRECONDITION_TEXT[reason] ?? PRECONDITION_TEXT.state);
  }
  if (NETWORK_CODES.has(code)) return new Error(DESIGN_NETWORK_ERROR_TEXT);
  return e instanceof Error ? e : new Error(DESIGN_NETWORK_ERROR_TEXT);
}

/** transitionDesign の結果。duplicate（同じ内容の再送）は WARN を出して成功扱い（無音にしない） */
export function designTransitionResult(out: unknown, ctx: { projectId: string; action: string }): { status: DesignStatus | null; revision: number | null; duplicate: boolean } {
  const o = obj(out) ?? {};
  const duplicate = o.duplicate === true;
  if (duplicate) console.warn('design transition duplicate', { projectId: ctx.projectId, action: ctx.action, revision: o.revision });
  return {
    status: o.status === 'draft' || o.status === 'requested' || o.status === 'approved' ? o.status : null,
    revision: int(o.revision) ? o.revision : null,
    duplicate,
  };
}

/* ---------- 取り下げ・やり直し（CX-F2: 表示した revision で送る） ---------- */

/**
 * 取り下げ・やり直しの先回り。shownRevision は画面で確認ダイアログを開いた時点の要約の revision。
 * 'replay'＝同じ操作が届いた後の再送（要約が遷移後・同じ revision。重複の判定はサーバー）、'send'＝送る。
 * 今の要約が表示した版と違えば DesignConflictError（最新を読み直す）
 */
export function designBackPlan(action: 'withdraw' | 'reopen', sum: Pick<DesignSummary, 'status' | 'revision'> | null, shownRevision: number): 'send' | 'replay' {
  if (sum?.status === 'draft' && sum.revision === shownRevision) return 'replay';
  if (!sum || sum.status !== (action === 'withdraw' ? 'requested' : 'approved')) {
    throw new Error(action === 'withdraw' ? '取り下げられるのは、お客様の承認待ちの間だけです' : '下書きに戻せるのは、お客様の承認の後だけです');
  }
  if (sum.revision !== shownRevision) throw new DesignConflictError(DESIGN_CONFLICT_TEXT.submit);
  return 'send';
}

/* ---------- 回答の保存のまとめ（サイトマップの createSitemapSaver と同じ考え） ---------- */

export interface DesignSaveStatus { idle: boolean; error: Error | null }

export const DESIGN_SAVE_FAILED_BEFORE_SUBMIT = '直前の保存ができませんでした。内容を確かめて保存してから依頼してください';

/**
 * 1 案件の回答の保存のまとめ（createSaveQueue）＋状態の購読。answers は丸ごと置換（saveDesignAnswers）。
 * 競合（DesignConflictError）は基準を戻し依頼は止めない。それ以外の失敗は、次に書けるまで依頼を止める。
 * 通信の失敗の後の競合は、サーバーの値が自分の書き込みと同じ（editSeq が基準＋1・回答が同じ）なら届いていたとして 1 回だけ書き直す
 */
export function createDesignAnswersSaver(o: {
  delayMs: number; write: (answers: Record<string, string>, baseEditSeq: number) => Promise<number>; timer?: SaveQueueTimer;
  readServer?: () => Promise<{ editSeq: number; answers: Record<string, string> } | null>;
}) {
  let opened: number | null = null;
  let saved: number | null = null;
  let error: Error | null = null;
  let blocking = false;
  let uncertain: { base: number; v: Record<string, string> } | null = null;
  /** 検査で送らなかった入力（CX-F3。次に正しい値を預けるまで、ログアウト・依頼を止める） */
  let rejected: string | null = null;
  const committedBefore = async (base: number): Promise<number | null> => {
    const u = uncertain;
    if (!u || !o.readServer || u.base !== base) return null;
    const s = await o.readServer().catch(() => null);
    return s && s.editSeq === u.base + 1 && sameAnswers(s.answers, u.v) ? s.editSeq : null;
  };
  let snap: DesignSaveStatus = { idle: true, error: null };
  const listeners = new Set<() => void>();
  const emit = () => { listeners.forEach((l) => l()); };
  const q = createSaveQueue<Record<string, string>>({
    delayMs: o.delayMs, timer: o.timer,
    base: () => (opened === null ? saved : Math.max(opened, saved ?? -1)),
    write: async (v, base) => {
      try {
        let next: number;
        try {
          next = await o.write(v, base);
        } catch (e0) {
          const e = designCallableError(e0, 'save');
          if (!(e instanceof DesignConflictError)) { uncertain = { base, v }; throw e; }
          const committed = await committedBefore(base);
          if (committed === null) throw e;
          uncertain = null;
          saved = committed;
          next = await o.write(v, committed);
        }
        saved = next; error = null; blocking = false; uncertain = null;
        return next;
      } catch (e) {
        throw designCallableError(e, 'save');
      } finally {
        setTimeout(emit, 0);
      }
    },
    onError: (e) => {
      error = e instanceof Error ? e : new Error(String(e));
      if (e instanceof DesignConflictError) { q.reset(); saved = null; blocking = false; uncertain = null; } else blocking = true;
      setTimeout(emit, 0);
    },
  });
  const status = (): DesignSaveStatus => {
    const idle = q.idle();
    if (snap.idle !== idle || snap.error !== error) snap = { idle, error };
    return snap;
  };
  return {
    push(answers: Record<string, string>, openedEditSeq: number) { opened = openedEditSeq; rejected = null; q.push(answers); emit(); },
    /** 検査で送らなかった入力がある（理由の文言）。手元の入力が無くなったら null で外す */
    reject(reason: string | null) { rejected = reason; emit(); },
    rejected: () => rejected,
    flush: () => q.flush(),
    status,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    /** 依頼の前: 待ちを書き切り、失敗が残っていれば止める。返り値は依頼の baseAnswersSeq */
    async beforeSubmit(openedEditSeq: number): Promise<number> {
      await q.flush();
      emit();
      if (blocking || rejected !== null) throw new Error(DESIGN_SAVE_FAILED_BEFORE_SUBMIT);
      return Math.max(openedEditSeq, saved ?? -1);
    },
    /** ログアウトの前: 待ちを書き切る（true＝失敗も、検査で送らなかった入力も残っていない。回帰 11・CX-F3） */
    async saveNow(): Promise<boolean> {
      await q.flush();
      emit();
      return !blocking && rejected === null;
    },
    reset() { q.reset(); saved = null; error = null; blocking = false; uncertain = null; rejected = null; emit(); },
  };
}

/* ---------- 案件の段階・案件の state（model.ts toProject・projectView.ts。穴 5） ---------- */

export interface LiveDesignProjectState { design: DesignState; requestedAt?: string }

/**
 * 案件の state に入れるデザイン（ClientStatusPanel・approvalSteps が読む DesignState の形）。要約が無ければ null（従来の空の値）。
 * approvedAt・selected は承認済みのときだけ（やり直し中は「承認待ちでも承認済みでもない」）。依頼中だけ依頼の日時
 */
export function liveDesignProjectState(summary: DesignSummary | null, base: DesignState, answers?: Record<string, string> | null): LiveDesignProjectState | null {
  if (!summary) return answers ? { design: { ...base, answers } } : null;
  const approved = summary.status === 'approved';
  const rest: DesignState = { ...base };
  delete rest.approvedAt;
  return {
    design: {
      ...rest,
      selected: approved && summary.selected ? summary.selected : null,
      ...(approved && summary.approvedAt ? { approvedAt: summary.approvedAt } : {}),
      ...(answers ? { answers } : {}),
    },
    ...(summary.status === 'requested' && summary.requestedAt ? { requestedAt: summary.requestedAt } : {}),
  };
}

/* ---------- 案ごとのメモ（projects/{pid}/design/memo。DESIGN_MEMO） ---------- */

export interface DesignMemoDoc { notes: DesignMemoNotes; editSeq: number }
export const EMPTY_DESIGN_MEMO: DesignMemoDoc = { notes: {}, editSeq: 0 };

/** 文書 → 画面の値。知らないキー・文字列でない値・空は捨てる（文書が無い＝メモなし） */
export function designMemoDoc(d: DocumentData | null | undefined): DesignMemoDoc {
  if (!d) return EMPTY_DESIGN_MEMO;
  const n = obj(d.notes) ?? {};
  const notes: DesignMemoNotes = {};
  for (const id of MEMO_VARIANTS) {
    const t = n[id];
    if (typeof t === 'string' && t.trim() !== '') notes[id] = t;
  }
  return { notes, editSeq: typeof d.editSeq === 'number' && Number.isInteger(d.editSeq) && d.editSeq >= 0 ? d.editSeq : 0 };
}

/**
 * お客様がメモを読めるか。Rules と同じく、状態が依頼中・承認済みの間だけ（下書きで承認歴があって版を読めるだけの間は読めない＝designVersionToRead とは別）
 */
export const designMemoReadable = (summary: Pick<DesignSummary, 'status' | 'revision'> | null): boolean =>
  !!summary && summary.revision >= 1 && (summary.status === 'requested' || summary.status === 'approved');

/** メモの購読の鍵。お客様は状態と版が変わるたびに別の鍵にして張り直す（読めない間 null＝購読しない。次の依頼で読めるようになったら購読が始まる）。担当は常に 1 つ */
export function designMemoKey(pid: string | null, summary: Pick<DesignSummary, 'status' | 'revision'> | null, client: boolean): string | null {
  if (!pid) return null;
  if (!client) return `dsm:${pid}`;
  return designMemoReadable(summary) ? `dsm:${pid}:${summary!.status}:${summary!.revision}` : null;
}
