/**
 * live の品質チェック（checkQuality・transitionQuality。LIVE_STAGES_5_8_DATA §2.2・§2.4・§3.1・§5.2）の入力を作る純関数。React・Firebase の実体を import しない。
 * 側（afro / client）・uid・名前・権限・完了の可否の正は callable の TX。ここは送るキーを絞るだけ（X03）
 */
export interface CheckOp { itemId: string; checked: boolean }
export interface CheckQualityInput { projectId: string; checklistVersion: number; ops: CheckOp[] }
export type QualityAction = 'submit' | 'withdraw' | 'complete' | 'proxyComplete';
export interface TransitionQualityInput {
  projectId: string;
  action: QualityAction;
  revision: number;
  editSeq?: number;
  checksHash?: string;
  note?: string;
}

/** 1 回に送れる件数（サーバーと同じ上限） */
export const CHECK_OPS_MAX = 110;

/** 付け外しを上限ごとに分けて送る入力にする（0 件は空配列） */
export function checkQualityInputs(projectId: string, checklistVersion: number, ops: readonly CheckOp[]): CheckQualityInput[] {
  const out: CheckQualityInput[] = [];
  for (let i = 0; i < ops.length; i += CHECK_OPS_MAX) {
    out.push({ projectId, checklistVersion, ops: ops.slice(i, i + CHECK_OPS_MAX).map((o) => ({ itemId: o.itemId, checked: o.checked })) });
  }
  return out;
}

/** 依頼（見ている版 revision を送る。初回は 0） */
export const qualitySubmitInput = (projectId: string, revision: number): TransitionQualityInput => ({ projectId, action: 'submit', revision });
/** 取り下げ（理由は必須。お客様のチェックは消えない） */
export const qualityWithdrawInput = (projectId: string, revision: number, note: string): TransitionQualityInput => ({ projectId, action: 'withdraw', revision, note });
/** 納品検収（お客様本人）／代理完了（admin。note 必須）。見た版の editSeq と checksHash を送る */
export function qualityCompleteInput(projectId: string, shown: { revision: number; editSeq: number; checksHash: string }, proxyNote: string | null): TransitionQualityInput {
  return {
    projectId, action: proxyNote === null ? 'complete' : 'proxyComplete', revision: shown.revision, editSeq: shown.editSeq, checksHash: shown.checksHash,
    ...(proxyNote === null ? {} : { note: proxyNote }),
  };
}

/**
 * 進捗（⑥ 品質チェックの done/total。AC-Q15）: お客様の側のチェックが付いた項目の数 / 項目の数（demo の clientDone と同じ数え方）。
 * items が無い（まだ読めない・依頼前）は 0 件
 */
export function qualityClientProgress(
  items: Readonly<Record<string, { client?: { at?: string } }>> | undefined,
  itemIds: readonly string[],
): { done: number; total: number } {
  return { done: itemIds.filter((id) => !!items?.[id]?.client?.at).length, total: itemIds.length };
}

/**
 * 案件詳細の品質チェックの進捗。項目数はサーバーの登録簿（itemIds。無ければ案件の要約 total）から取り、demo の見本の項目数（110）を使わない。
 * 登録簿も要約も無い（0 件）ときは null（画面は件数を出さない＝「—」）
 */
export function liveQualityProgress(
  itemIds: readonly string[] | null,
  summaryTotal: number | undefined,
  items: Readonly<Record<string, { client?: { at?: string } }>> | undefined,
): { done: number; total: number } | null {
  if (itemIds && itemIds.length > 0) return qualityClientProgress(items, itemIds);
  if (typeof summaryTotal === 'number' && summaryTotal > 0) return { done: Math.min(summaryTotal, Object.values(items ?? {}).filter((m) => !!m?.client?.at).length), total: summaryTotal };
  return null;
}
