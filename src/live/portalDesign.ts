import type { ApprovalStep } from '@/features/portal/portalSteps';
import type { DesignContext } from '@/shared/ai/designRules';
import type { DesignVersionCtx, DesignVersionMeta } from '@/shared/ai/designVersion';
import type { DesignId } from '@/types';
import { REFINE_PORTAL_TEXT } from '@/features/portal/refinePortalText';
export { REFINE_PORTAL_TEXT };
import { designApproveBlock, designConflict, designVersionToRead, refineVersionToRead, DESIGN_CONFLICT_TEXT, type ClientDesignView, type DesignShown, type DesignSummary, type DesignVersion } from './design';
import type { AiManifestView } from '@/features/design/aiVersionRead';
import type { LiveSitemapProjectState, SitemapSummary } from './sitemap';

/**
 * お客様ポータルの確認・承認のトップデザインの区画と全画面プレビュー（LIVE_DESIGN_IMPL_PLAN U4）の純関数。
 * お客様に見せる値は版文書（designVersions/r{N}）だけから組む（requirements・internal・aiDrafts を読まない＝DS-1）。
 * 全画面プレビューも版文書だけから描く（demo の sitemapFor・P1_PRESET・useDesignContext を通らない＝DS-9）。
 * React・Firebase の実体を import しない（tests/unit/livePortalDesign.test.mjs が直接読む）。権限・照合の実体は Rules と transitionDesign
 */

/** 版の 1 案の中身（DeviceFrameView に渡す形）。projectId は呼び出し側の案件（版に projectId は書かない＝DESIGN_CTX_SHAPE） */
export const versionDesignContext = (projectId: string, ctx: DesignVersionCtx): DesignContext => ({ projectId, ...ctx });

export interface ClientDesignVariant { id: DesignId; meta: DesignVersionMeta; ctx: DesignContext }

/** 版の案（offered の順）。版の variants に無い案は出さない（designVersionDoc が offered を絞っている） */
export function clientDesignVariants(version: DesignVersion, projectId: string): ClientDesignVariant[] {
  return version.offered.flatMap((id) => {
    const v = version.variants[id];
    return v ? [{ id, meta: v.meta, ctx: versionDesignContext(projectId, v.ctx) }] : [];
  });
}

/**
 * デザインの段階の前提（approvalSteps はサイトマップの承認でトップデザインを承認待ちにする）。
 * サイトマップを一度承認していれば承認済みとして扱う（再計画中は区画を出したまま「サイトマップを調整中です」で承認を止める＝AC-15）
 */
export function designGateSitemap(summary: SitemapSummary | null | undefined): LiveSitemapProjectState | null {
  if (summary?.approvedRevision === undefined) return null;
  const empty = { nodes: [], edges: [] };
  return { sitemap: { before: empty, after: empty, approvedAt: summary.approvedAt ?? summary.requestedAt ?? '1970-01-01T00:00:00.000Z' } };
}

/** 版の見え方（旧版の ClientDesignView も、AI 版の clientAiDesignView もこの形に当てはまる） */
export type ClientDesignShownLike =
  | { kind: 'none' }
  | { kind: 'shown'; status: 'requested' | 'approved' | 'adjusting'; version: { revision: number; offered: readonly DesignId[] }; selected?: DesignId; approvedVia?: 'proxy' };

export type ClientAiDesignView =
  | { kind: 'none' }
  | { kind: 'shown'; status: 'requested' | 'approved' | 'adjusting'; version: AiManifestView; selected?: DesignId; approvedVia?: 'proxy' };

/** AI 版のお客様の見え方（clientDesignView と同じ規則。読む版の番号は要約が決め、目録の revision と違えば none） */
export function clientAiDesignView(summary: DesignSummary | null, view: AiManifestView | null): ClientAiDesignView {
  const rev = designVersionToRead(summary);
  if (rev === null || !view || view.revision !== rev) return { kind: 'none' };
  const status = summary!.status === 'draft' ? 'adjusting' : summary!.status;
  const sel = summary!.selected && view.offered.includes(summary!.selected) && (status === 'approved' || status === 'adjusting') ? { selected: summary!.selected } : {};
  return { kind: 'shown', status, version: view, ...sel, ...(status === 'approved' && summary!.approvedVia === 'proxy' ? { approvedVia: 'proxy' as const } : {}) };
}

/**
 * AI 版で「承認する」を押せるときの表示（AC-SO-07・SO-D2）。選んだ案の全ページを読めて sha 一致・検査通過（allRead が ok）のときだけ。
 * 依頼中でない・アーカイブ・未選択は null
 */
export function aiDesignShown(cv: ClientAiDesignView, selected: DesignId | null, archived: boolean, allRead: 'idle' | 'loading' | 'ok' | 'failed'): DesignShown | null {
  if (archived || allRead !== 'ok' || cv.kind !== 'shown' || cv.status !== 'requested' || !selected || !cv.version.offered.includes(selected)) return null;
  return { revision: cv.version.revision, contentHash: cv.version.contentHash, variant: selected };
}

export const DESIGN_ADJUSTING_TEXT = 'アフロがトップデザインを調整しています。調整が終わると、もう一度承認のお願いが届きます。下は前回ご承認いただいたデザインです。';

/** 調整中は locked のまま前回承認の版を見せる（keepWhenLocked）。代理承認は「代理で承認済み」（DS-11） */
export function clientDesignStep(step: ApprovalStep, cv: ClientDesignShownLike): { step: ApprovalStep; keepWhenLocked?: boolean; approvedLabel: string } {
  const approvedLabel = cv.kind === 'shown' && cv.approvedVia === 'proxy' ? '代理で承認済み' : '承認済み';
  if (cv.kind === 'shown' && cv.status === 'adjusting' && step.status === 'locked') {
    return { step: { ...step, lockedReason: DESIGN_ADJUSTING_TEXT }, keepWhenLocked: true, approvedLabel };
  }
  return { step, approvedLabel };
}

/** 版番号の表示（live だけ。P-3） */
export const designVersionText = (cv: ClientDesignShownLike): string | null => (cv.kind === 'shown' ? `第${cv.version.revision}版のデザイン案です` : null);

/** お客様が選んでいる案。承認済み・調整中は採用した案（固定）、依頼中は画面で選んだ案（同じ版の 3 案のどれかのときだけ。DS-5） */
export function clientDesignSelected(cv: ClientDesignShownLike, picked: { revision: number; id: DesignId } | null): DesignId | null {
  if (cv.kind !== 'shown') return null;
  if (cv.status !== 'requested') return cv.selected ?? null;
  return picked && picked.revision === cv.version.revision && cv.version.offered.includes(picked.id) ? picked.id : null;
}

/** 「承認する」を押した時点の表示（AC-09: 表示した revision・contentHash・選んだ案）。依頼中でない・アーカイブ・ハッシュなし・未選択は null（押せない） */
export function clientDesignShown(cv: ClientDesignView, selected: DesignId | null, archived: boolean): DesignShown | null {
  if (archived || cv.kind !== 'shown' || cv.status !== 'requested' || !cv.version.contentHash || !selected || !cv.version.offered.includes(selected)) return null;
  return { revision: cv.version.revision, contentHash: cv.version.contentHash, variant: selected };
}

/**
 * 送る直前の確かめ（確認の間に版が変わった・案が版に無い → 「内容が変わりました」、サイトマップの再計画 → 「サイトマップを調整中です」）。
 * 送ってよければ null。正は transitionDesign
 */
export function designApproveCheck(shown: DesignShown, summary: DesignSummary | null, version: Pick<DesignVersion, 'offered'> | null, sitemap: SitemapSummary | null): string | null {
  if (designConflict(shown, summary, version)) return DESIGN_CONFLICT_TEXT.approve;
  return designApproveBlock(summary, sitemap);
}

/* ---------- 再承認（デザインの変更の確認。IMPL_PLAN_STUDIO_HTML_IO U11） ---------- */

/**
 * 再承認の版（refineVersionToRead が指す版）のお客様の見え方。目録が要約の refine と同じ版・同じ contentHash・customerVisible・案が 1 つのときだけ shown（requested）。
 * 前の承認版は返さない（D-4）。採用案は目録の唯一の案
 */
export function clientRefineDesignView(summary: DesignSummary | null, view: AiManifestView | null): ClientAiDesignView {
  const rev = refineVersionToRead(summary);
  const r = summary?.refine;
  if (rev === null || r?.status !== 'requested' || !view || view.revision !== rev || view.contentHash !== r.contentHash || !view.customerVisible || view.offered.length !== 1) return { kind: 'none' };
  return { kind: 'shown', status: 'requested', version: view, selected: view.offered[0] };
}

/** 変わったページ（要約 refine.changedPages ∩ 目録のページ。目録の順）。要約に無いキー・目録に無いキーは出さない */
export function refineChangedPages(summary: DesignSummary | null, view: Pick<AiManifestView, 'pages'>): { pageKey: string; label: string }[] {
  const r = summary?.refine;
  if (r?.status !== 'requested') return [];
  const set = new Set(r.changedPages);
  return view.pages.filter((p) => set.has(p.pageKey)).map((p) => ({ pageKey: p.pageKey, label: p.label }));
}

/** 再承認で「承認する」を押せるときの表示（全ページを読めて sha 一致・検査通過のときだけ。依頼中でない・アーカイブは null） */
export function refineApproveShown(cv: ClientAiDesignView, archived: boolean, allRead: 'idle' | 'loading' | 'ok' | 'failed'): DesignShown | null {
  if (archived || allRead !== 'ok' || cv.kind !== 'shown' || cv.status !== 'requested' || cv.version.offered.length !== 1) return null;
  return { revision: cv.version.revision, contentHash: cv.version.contentHash, variant: cv.version.offered[0] };
}

/** 送る直前の確かめ。確認の間に依頼が変わった（取り下げ・依頼し直し・承認済み）なら文言、送ってよければ null。正は transitionDesignRefine */
export function refineApproveCheck(shown: DesignShown, summary: DesignSummary | null): string | null {
  const r = summary?.refine;
  if (summary?.status !== 'approved' || r?.status !== 'requested' || r.revision !== shown.revision || r.contentHash !== shown.contentHash) return REFINE_PORTAL_TEXT.conflict;
  return null;
}

/* ---------- 全画面プレビュー（P-4・DS-9・AC-04） ---------- */

const PROJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * プレビューで読む案件。お客様は自分の案件（accounts.projectId）と同じときだけ、アフロは形の正しい ID だけ（読めるかの正は Rules）。
 * 読まない＝null（見つからないと同じ表示）。他案件の ID を試しても購読しない（存在の有無で応答を変えない）
 */
export function previewProjectToRead(role: 'admin' | 'developer' | 'client', accountProjectId: string | undefined, param: string | null): string | null {
  if (!param || !PROJECT_ID.test(param)) return null;
  if (role === 'client') return accountProjectId && accountProjectId === param ? param : null;
  return param;
}

const DEVICES = ['pc', 'tablet', 'phone'] as const;
export type PreviewDevice = (typeof DEVICES)[number];

export type LivePreviewModel =
  | { kind: 'loading' }
  | { kind: 'notFound' }
  | { kind: 'error' }
  | { kind: 'show'; variant: DesignId; ctx: DesignContext; meta: DesignVersionMeta; screen: number; device: PreviewDevice; revision: number };

/**
 * 全画面プレビューの表示（版文書だけから）。不正な design・screen・device は既定へ（design は版の 3 案のどれか。既定は minimal、無ければ最初の案）。
 * mode=site は live の対象外（読まない）。権限なし（permission-denied）と見つからないは同じ notFound（DT-04）
 */
export function livePreviewModel(o: {
  projectId: string | null; params: { design: string | null; screen: string | null; device: string | null };
  cv: ClientDesignView; loading: boolean; error: unknown;
}): LivePreviewModel {
  if (!o.projectId) return { kind: 'notFound' };
  if (o.error) return String((o.error as { code?: string } | null)?.code ?? '').endsWith('permission-denied') ? { kind: 'notFound' } : { kind: 'error' };
  if (o.loading) return { kind: 'loading' };
  if (o.cv.kind !== 'shown') return { kind: 'notFound' };
  const variants = clientDesignVariants(o.cv.version, o.projectId);
  if (!variants.length) return { kind: 'notFound' };
  const picked = variants.find((v) => v.id === o.params.design) ?? variants.find((v) => v.id === 'minimal') ?? variants[0];
  const screen = Math.min(Math.max(0, Number(o.params.screen) || 0), picked.ctx.pages.length);
  const device = DEVICES.find((d) => d === o.params.device) ?? 'pc';
  return { kind: 'show', variant: picked.id, ctx: picked.ctx, meta: picked.meta, screen, device, revision: o.cv.version.revision };
}

/** 全画面プレビューの帯の文言（demo の DesignPreviewPage の design 表示と同じ） */
export function livePreviewTexts(m: Extract<LivePreviewModel, { kind: 'show' }>) {
  return {
    siteName: m.ctx.siteName,
    subject: `デザイン案（${m.meta.label}・${m.meta.name}）`,
    note: '見本の表示だけです。承認は元の画面で行ってください。',
    title: `${m.meta.name}（${m.meta.label}）のプレビュー — ${m.ctx.siteName}`,
    frameLabel: `${m.meta.name}のプレビュー`,
  };
}

/** 見つからない（他案件・権限なし・版なし）の表示。案件名・サイト名を出さない（DT-04） */
export const PREVIEW_NOT_FOUND = { title: '表示できるデザイン案がありません', body: 'URL が正しいか確かめて、確認・承認の画面から開き直してください。' } as const;
