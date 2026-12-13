import type { ApprovalLog, DesignId, DesignVariant, SitemapState } from '@/types';
import type { DesignInternal, DesignStatus, DesignSummary, DesignVersion } from '@/live/design';
import { designApprovalIdOf, designSitemapChanged, designSitemapOk } from '@/live/design';
import type { SitemapSummary } from '@/live/sitemap';
import { aiCanGenerate, type AiFlagMode } from '@/features/requirements/aiDraft/aiDraftState';
import { designDraftVariants } from '@/shared/ai/designCopyFold';
import type { DesignContext } from '@/shared/ai/designRules';
import { DESIGN_VARIANTS } from '@/shared/ai/designVariants';
import type { DesignCopySource, DesignInternalBasis, DesignVersionMeta } from '@/shared/ai/designVersion';

/**
 * live のデザイン要件定義・デザインスタジオ（LIVE_DESIGN_IMPL_PLAN U3b）の判定と文言。純関数だけ（React・Firebase の実体を import しない。
 * tests/unit/liveDesignUi.test.mjs が直接読む）。権限の実体は firestore.rules と callable。ここは表示の出し分けだけ
 */

export type DesignViewerRole = 'admin' | 'developer' | 'client';

/** 手元の値の重ね・AI の状態はサイトマップと同じ判定（正は liveSitemapUi） */
export { sitemapAiPhase as designAiPhase, sitemapOverlayAction as designOverlayAction } from '@/features/sitemap/liveSitemapUi';

/* ---------- 文言（DS-4・DS-15・L-3・DT-07） ---------- */

export const DESIGN_TEXT = {
  /** DS-4: 回答の文はお客様に見える文言に使われる（入力画面の共通の説明） */
  customerVisible: 'この回答の文（特に企業イメージ・ターゲット）は、お客様に見せるデザイン案の文言に使われます。社内向けのメモは書かないでください。',
  /** DS-15: 外部 AI へ送られる（要件定義書の AI と同じ文言） */
  external: '【下書きの文言】この回答は外部の AI へ送られます。個人名・個人の連絡先は書かないでください。',
  /** AI の文言を作るボタンの下（送るもの） */
  aiExternal: '【下書きの文言】承認済みの要件定義書・サイトマップの主要ページ・デザイン要件定義の回答（参考サイトの回答・個人名・メール・電話・URL の一部を除く）を、外部の AI サービス（Anthropic 社・米国。処理は国外）へ送ります。',
  /** L-3: 取り下げ・やり直し・代理承認の理由 */
  noteVisible: 'この理由はお客様に見えます',
  aiRunning: 'AI がデザイン案の文言を作成しています。終わるとこの画面の 3 案に反映されます。',
  aiFailed: 'AI での文言の作成ができませんでした。もう一度試すか、規則の文言のまま依頼してください。',
  aiStale: 'AI の文言は、作成の後に回答・サイトマップ・要件定義書が変わったため使えません。いまは規則の文言で表示しています。作り直すか、このまま依頼してください。',
  aiBadgeTooltip: 'AI が要件定義書・サイトマップ・デザイン要件定義から作った文言です。担当者が確認してからお客様へ出します。',
  regenerateConfirm: 'いまの AI の文言を、新しく作った文言に置き換えます。元に戻せません。',
  sitemapWaiting: 'サイトマップが調整中のため、お客様はいまデザインを承認できません。サイトマップの承認の後に承認できます。',
  sitemapChanged: '承認の後にサイトマップが変わりました。必要なら下書きに戻して作り直してください。',
} as const;

/** 依頼の確認ダイアログ（DS-4・DT-07） */
export const DESIGN_REQUEST_CONFIRM = {
  title: 'お客様へデザイン案の承認を依頼しますか？',
  body: '表示している 3 案（各 2 画面）が、このままお客様ポータルに出ます。お客様に見える文言（見出し・説明・ボタン）を確認しましたか？ 社内向けの記述が入っていないか確かめてください。',
  go: '確認したので依頼する',
} as const;

/** 入力画面の注意書き（DS-4 はいつも。DS-15 は AI を使える人にだけ＝AI が送るとき） */
export function designReqNotices(aiMode: AiFlagMode, role: DesignViewerRole): string[] {
  const afro = role === 'admin' || role === 'developer';
  return aiCanGenerate(aiMode, role, afro) ? [DESIGN_TEXT.customerVisible, DESIGN_TEXT.external] : [DESIGN_TEXT.customerVisible];
}

/* ---------- 状態と操作の出し分け（P-2 の状態の一覧） ---------- */

export interface DesignLiveFlags {
  role: DesignViewerRole;
  archived: boolean;
  reqApproved: boolean;
  /** サイトマップのお客様承認（今の要約） */
  sitemapApproved: boolean;
  /** 要約の状態（null＝まだ依頼していない） */
  status: DesignStatus | null;
  aiRunning: boolean;
  /** お客様に出している版を読めた（代理承認はその版で送る） */
  hasVersion: boolean;
  aiMode: AiFlagMode;
  /** 必須（A）の残り */
  missingA: number;
  /** design/internal に AI の文言がある（作り直しになる） */
  hasAiCopy: boolean;
  /** 所属（developer は 'internal' だけが操作できる。サーバーの assertInHouseDesignEditor と同じ。未指定・partner・不明は不可＝fail-closed） */
  affiliation?: string | null;
  /** 制作が依頼・承認済み（サーバーが下書きに戻すのを拒否する。ボタンを出さない） */
  buildStarted?: boolean;
}

export interface DesignLiveButtons {
  /** AI で文言を作る（まだ無い）・作り直す（ある） */
  aiCreate: boolean;
  aiRegenerate: boolean;
  /** 承認を依頼する（none・draft） */
  request: boolean;
  withdraw: boolean;
  /** 代理で承認（requested・管理者だけ・サイトマップの前提が合う） */
  proxy: boolean;
  reopen: boolean;
}

const isAfro = (r: DesignViewerRole) => r === 'admin' || r === 'developer';
/** 依頼・取り下げ・下書きに戻すを操作できる人（admin、または社内所属の developer） */
export const isInHouseDesignEditor = (role: DesignViewerRole, affiliation?: string | null) => role === 'admin' || (role === 'developer' && affiliation === 'internal');
const isDraft = (s: DesignStatus | null) => s === null || s === 'draft';

export function designLiveButtons(f: DesignLiveFlags): DesignLiveButtons {
  const act = isInHouseDesignEditor(f.role, f.affiliation) && !f.archived && f.reqApproved;
  const ready = act && isDraft(f.status) && f.sitemapApproved && f.missingA === 0 && !f.aiRunning;
  const ai = ready && aiCanGenerate(f.aiMode, f.role, true);
  return {
    aiCreate: ai && !f.hasAiCopy,
    aiRegenerate: ai && f.hasAiCopy,
    request: act && isDraft(f.status) && f.sitemapApproved && !f.aiRunning,
    withdraw: act && f.status === 'requested',
    proxy: f.role === 'admin' && !f.archived && f.reqApproved && f.status === 'requested' && f.hasVersion && f.sitemapApproved,
    reopen: act && f.status === 'approved' && f.buildStarted !== true,
  };
}

/** デザイン要件定義を入力できるか（サーバー: 担当・管理者、archived でない、要約が none・draft） */
export function designReqEditable(o: { role: DesignViewerRole; archived: boolean; status: DesignStatus | null }): boolean {
  return isAfro(o.role) && !o.archived && isDraft(o.status);
}

/** 入力できないときの説明（入力できるときは null） */
export function designReqLockedNote(o: { role: DesignViewerRole; archived: boolean; status: DesignStatus | null }): string | null {
  if (o.archived) return 'アーカイブ中のプロジェクトのため、デザイン要件定義は見るだけです';
  if (!isAfro(o.role)) return 'デザイン要件定義を変更できるのは、担当の開発者と管理者だけです';
  if (o.status === 'requested') return 'お客様の承認待ちのため入力できません。直すときはデザインスタジオで依頼を取り下げてください';
  if (o.status === 'approved') return 'デザイン案を採用済みのため、閲覧だけできます。';
  return null;
}

/**
 * スタジオの説明（live は必ずこの文を渡す。demo の既定文＝「AI が 3 つのデザイン案…を作ります」は出さない。QA D-1・AC-28・C-02）。
 * 下書き・未依頼は、描いている文言の出所（規則／AI）で書き分ける。「AI が」は AI の文言のときだけ
 */
export function designLiveDescription(status: DesignStatus | null, archived: boolean, copySource: DesignCopySource): string {
  if (archived) return 'アーカイブ中のプロジェクトのため、デザイン案は見るだけです。';
  if (status === 'requested') return 'お客様へ依頼した 3 つのデザイン案です。お客様の承認待ちの間は変更できません。直すときは依頼を取り下げてください。';
  if (status === 'approved') return 'お客様が承認したデザイン案です。直すときは下書きに戻してください（お客様の承認が外れます）。';
  return copySource === 'ai'
    ? 'ヒアリング・要件定義書・サイトマップ・デザイン要件定義をもとに AI が作った文言で、3 つのデザイン案（各 2 画面: トップと主要ページ）を表示しています。先にページを選び、そのページで案を並べて比べます'
    : 'ヒアリング・要件定義書・サイトマップ・デザイン要件定義の回答から組んだ 3 つのデザイン案（各 2 画面: トップと主要ページ）です。先にページを選び、そのページで案を並べて比べます';
}

/** 依頼できない理由（null＝依頼できる）。表示用（正は submitDesign） */
export function designRequestBlock(o: { missingA: number; aiRunning: boolean }): string | null {
  if (o.aiRunning) return 'AI が作成している間は依頼できません';
  if (o.missingA > 0) return `デザイン要件定義の必須の質問が${o.missingA}件未回答です`;
  return null;
}

/* ---------- AI の文言（AC-28） ---------- */

/** 今の記録の前提（submitDesign の basis と同じ値）。そろわなければ null */
export function designCurrentBasis(o: {
  sitemap: SitemapSummary | null; reqStatus: string; reqRevision: number; answersSeq: number | null;
}): DesignInternalBasis | null {
  const s = o.sitemap;
  if (!s || s.status !== 'approved' || s.approvedRevision === undefined || !s.contentHash || o.reqStatus !== 'approved' || o.answersSeq === null) return null;
  return { sitemapRevision: s.approvedRevision, sitemapContentHash: s.contentHash, reqRevision: o.reqRevision, answersSeq: o.answersSeq };
}

/** AI の文言を使えるか（internal.basis が今の前提と同じ。違えばサーバーは ai-copy-stale） */
export function designAiCopyUsable(internal: DesignInternal | null, basis: DesignInternalBasis | null): boolean {
  const b = internal?.basis;
  return !!internal?.aiCopy && !!b && !!basis && b.sitemapRevision === basis.sitemapRevision && b.sitemapContentHash === basis.sitemapContentHash
    && b.reqRevision === basis.reqRevision && b.answersSeq === basis.answersSeq;
}

/** 「AI提案」のバッジは AI の文言のときだけ（規則の文言では出さない。AC-28） */
export const designAiBadge = (copySource: DesignCopySource | null): boolean => copySource === 'ai';

/* ---------- 見本の中身（版と同じ純関数。E-2） ---------- */

export interface DesignFrames {
  /** View の案（カードの名前・配色・点数） */
  variants: DesignVariant[];
  /** 案ごとの ctx と meta（DeviceFrameView へ） */
  frames: Partial<Record<DesignId, { ctx: DesignContext; meta: DesignVersionMeta }>>;
  /** ページタブ・見出しの横の説明に使う ctx */
  ctx: DesignContext;
  copySource: DesignCopySource;
}

const scoreOf = (id: DesignId) => DESIGN_VARIANTS.find((v) => v.id === id)?.score ?? { brand: 0, conversion: 0, readability: 0 };
const metaOf = (v: DesignVariant): DesignVersionMeta => ({
  label: v.label, name: v.name, tagline: v.tagline, description: v.description, palette: [v.palette[0], v.palette[1], v.palette[2], v.palette[3]], fonts: v.fonts,
});

export interface DesignDraftSource {
  projectId: string;
  project: { siteName: string; clientName: string; siteUrl: string; industry: string; accent: string };
  hearing: Record<string, unknown>;
  designAnswers: Record<string, unknown>;
  sitemapAfter: SitemapState['after'];
}

/** 下書きの見本（組み方の正は designDraftVariants。submitDesign の buildDesignVersion と同じ関数。CR-5） */
export function designDraftFrames(src: DesignDraftSource, aiCopy: DesignInternal['aiCopy'] | null): DesignFrames {
  const copySource: DesignCopySource = aiCopy ? 'ai' : 'rule';
  const built = designDraftVariants({
    projectId: src.projectId, project: src.project, hearing: src.hearing, designAnswers: src.designAnswers, sitemapAfter: src.sitemapAfter, aiCopy,
  });
  const variants: DesignVariant[] = [];
  const frames: DesignFrames['frames'] = {};
  for (const x of built.variants) {
    variants.push(x.variant);
    frames[x.id] = { ctx: x.ctx, meta: metaOf(x.variant) };
  }
  return { variants, frames, ctx: built.ctx, copySource };
}

/** 版の見本（お客様に出した版。DesignContext の形に projectId を足すだけ） */
export function designVersionFrames(projectId: string, version: DesignVersion): DesignFrames | null {
  const variants: DesignVariant[] = [];
  const frames: DesignFrames['frames'] = {};
  let first: DesignContext | null = null;
  for (const id of version.offered) {
    const v = version.variants[id];
    // 版の形でない物（戻した後に AI 版の目録が渡ってきた等）は描かない・throw しない（IMPL_PLAN_STUDIO_AI_ONLY R3 の戻しの互換）
    if (!v || !v.meta || !v.ctx || !Array.isArray(v.meta.palette)) continue;
    const ctx: DesignContext = { projectId, ...v.ctx };
    first ??= ctx;
    variants.push({ id, ...v.meta, palette: [...v.meta.palette], score: scoreOf(id) });
    frames[id] = { ctx, meta: v.meta };
  }
  return first ? { variants, frames, ctx: first, copySource: version.copySource } : null;
}

/** どちらで描くか: 依頼中・承認済みは版、下書き・未依頼は今の記録 */
export const designShowsVersion = (status: DesignStatus | null): boolean => status === 'requested' || status === 'approved';

/* ---------- 代理承認（DS-11・L-2） ---------- */

/** 代理承認のダイアログを開いた時点の版（CX-F1: 送るのはこの版。開いている間に版が変わったら送らない） */
export interface DesignProxyTarget { revision: number; contentHash: string }

/** 開いた時点の版と今の版が違う（または今の版が無い）＝送らずに最新を読み直す */
export function designProxyStale(target: DesignProxyTarget | null, now: Pick<DesignVersion, 'revision' | 'contentHash'> | null): boolean {
  return !target || !now || target.revision !== now.revision || target.contentHash !== now.contentHash;
}

/** 代理承認の入力が揃ったか（案と理由が必須）。null＝送れる */
export function designProxyBlock(variant: DesignId | null, offered: readonly DesignId[], cleanedNote: string): string | null {
  if (!variant || !offered.includes(variant)) return 'お客様が選んだ案を選んでください';
  if (!cleanedNote) return '理由を入力してください（お客様にも表示されます）';
  return null;
}

/** 承認済みの表示（代理なら「代理で承認済み（案: ○○）」と、依頼と同じ人ならその旨） */
export function designApprovedText(summary: DesignSummary | null, logs: readonly ApprovalLog[], variantName?: string): string | undefined {
  if (summary?.status !== 'approved' || summary.approvedVia !== 'proxy') return undefined;
  const id = summary.approvalId ?? designApprovalIdOf(summary.approvedRevision ?? summary.revision, 'proxyApprove');
  const log = logs.find((l) => l.id === id);
  const same = log?.proxy?.sameAsRequester ? '・依頼と同じ人が代理で承認' : '';
  return `代理で承認済み（案: ${variantName ?? '—'}${same}）`;
}

/* ---------- サイトマップとの関係（X-7・X-8） ---------- */

export function designSitemapNote(summary: DesignSummary | null, sitemap: SitemapSummary | null): string | null {
  if (summary?.status === 'requested' && !designSitemapOk(summary, sitemap)) return DESIGN_TEXT.sitemapWaiting;
  if (designSitemapChanged(summary, sitemap)) return DESIGN_TEXT.sitemapChanged;
  return null;
}

/* ---------- 案件詳細の「次に必要な作業」 ---------- */

/**
 * サイトマップの承認後は、デザインの段階の作業（それ以外は従来の値＝fallback）。
 * 未依頼・下書きで必須（A）の回答が残っている間は、デザイン要件定義の入力へ案内する（QA O-1。missingA が null＝まだ読めていない）
 */
export function liveDesignNext(
  o: { sitemapApproved: boolean; status: DesignStatus | null; designTo: string; missingA?: number | null; requirementsTo?: string },
  fallback: { label: string; to: string },
): { label: string; to: string } {
  if (!o.sitemapApproved) return fallback;
  if (isDraft(o.status) && typeof o.missingA === 'number' && o.missingA > 0 && o.requirementsTo) return { label: 'デザイン要件定義を入力する', to: o.requirementsTo };
  const label = isDraft(o.status) ? 'デザイン案の承認を依頼する'
    : o.status === 'requested' ? 'お客様のデザイン承認を待つ'
      : 'デザインを確認する';
  return { label, to: o.designTo };
}
