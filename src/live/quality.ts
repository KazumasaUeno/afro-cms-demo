/**
 * live の品質チェック（checkQuality・transitionQuality。LIVE_STAGES_5_8_DATA §2.2・§2.4・§3.1・§5.2）の入力を作る純関数。React・Firebase の実体を import しない。
 * 側（afro / client）・uid・名前・権限・完了の可否の正は callable の TX。ここは送るキーを絞るだけ（X03）
 */
import { checksDigest, checksHash as checksHashOf, QUALITY_OPS_MAX, resolveChecklist } from '@/shared/quality/registry';

export interface CheckOp { itemId: string; checked: boolean }
export interface CheckQualityInput { projectId: string; checklistVersion: number; ops: CheckOp[]; proxyClient?: true }
export type QualityAction = 'submit' | 'withdraw' | 'complete' | 'proxyComplete';
export interface TransitionQualityInput {
  projectId: string;
  action: QualityAction;
  revision: number;
  editSeq?: number;
  checksHash?: string;
  note?: string;
}

/** 1 回に送れる件数（サーバーと同じ上限。登録簿の定数を使う。C6） */
export const CHECK_OPS_MAX = QUALITY_OPS_MAX;

/** 付け外しを上限ごとに分けて送る入力にする（0 件は空配列） */
export function checkQualityInputs(projectId: string, checklistVersion: number, ops: readonly CheckOp[]): CheckQualityInput[] {
  const out: CheckQualityInput[] = [];
  for (let i = 0; i < ops.length; i += CHECK_OPS_MAX) {
    out.push({ projectId, checklistVersion, ops: ops.slice(i, i + CHECK_OPS_MAX).map((o) => ({ itemId: o.itemId, checked: o.checked })) });
  }
  return out;
}

/**
 * お客様側の代理チェック（admin だけ・依頼後だけ。サーバーが拒否する）。まだお客様側の印も対象外も無い項目に checked:true を送る入力（上限ごとに分ける）。
 * 対象が無ければ空配列
 */
export function proxyClientInputs(
  projectId: string, checklistVersion: number, itemIds: readonly string[],
  items: Readonly<Record<string, { client?: { at?: string }; na?: unknown }>> | undefined,
): CheckQualityInput[] {
  const ops = itemIds.filter((id) => !items?.[id]?.client?.at && !items?.[id]?.na).map((itemId) => ({ itemId, checked: true }));
  return checkQualityInputs(projectId, checklistVersion, ops).map((i) => ({ ...i, proxyClient: true as const }));
}

/** 代理で付いたお客様側の印の表示名（アフロの担当者名＋代理） */
export const proxyMarkLabel = (name: string | undefined): string => `${name ?? 'アフロ'}（アフロ代理）`;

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

/** 対象外の入力（アフロ側の担当だけ。na:true は理由が必須、na:false は理由を送らない。サーバーも同じ検査をする） */
export interface SetQualityNaInput { projectId: string; checklistVersion: number; itemIds: string[]; na: boolean; note?: string }
export function setQualityNaInput(projectId: string, checklistVersion: number, itemIds: readonly string[], reason: string | null): SetQualityNaInput {
  const ids = [...new Set(itemIds)].slice(0, QUALITY_OPS_MAX);
  return reason === null
    ? { projectId, checklistVersion, itemIds: ids, na: false }
    : { projectId, checklistVersion, itemIds: ids, na: true, note: reason };
}

type ProgressItems = Readonly<Record<string, { client?: { at?: string }; na?: unknown }>>;
/** お客様側の済み（自分の印、または対象外。対象外は両側とも済みとして数える） */
const clientDoneOf = (m: ProgressItems[string] | undefined): boolean => !!m?.client?.at || !!m?.na;

/**
 * 進捗（⑥ 品質チェックの done/total。AC-Q15）: お客様の側のチェックが付いた項目＋対象外の項目の数 / 項目の数（demo の clientDone と同じ数え方。対象外は両側とも済み）。
 * items が無い（まだ読めない・依頼前）は 0 件
 */
export function qualityClientProgress(
  items: ProgressItems | undefined,
  itemIds: readonly string[],
): { done: number; total: number } {
  return { done: itemIds.filter((id) => clientDoneOf(items?.[id])).length, total: itemIds.length };
}

/**
 * 案件詳細の品質チェックの進捗。項目数はサーバーの登録簿（itemIds。無ければ案件の要約 total）から取り、demo の見本の項目数（110）を使わない。
 * 登録簿も要約も無い（0 件）ときは null（画面は件数を出さない＝「—」）
 */
export function liveQualityProgress(
  itemIds: readonly string[] | null,
  summaryTotal: number | undefined,
  items: ProgressItems | undefined,
): { done: number; total: number } | null {
  if (itemIds && itemIds.length > 0) return qualityClientProgress(items, itemIds);
  if (typeof summaryTotal === 'number' && summaryTotal > 0) return { done: Math.min(summaryTotal, Object.values(items ?? {}).filter((m) => clientDoneOf(m)).length), total: summaryTotal };
  return null;
}

interface HashMark { uid?: string; at?: string }
export interface HashCurrent {
  checklistVersion: number;
  items: Readonly<Record<string, { afro?: HashMark; client?: HashMark; na?: { reason: string; uid?: string; at?: string } }>>;
}

/**
 * 完了の確認用ハッシュ（ST-14）。サーバー（transition.ts）と同じ checksDigest・checksHash（共有の 1 か所）から作る。
 * 全項目が「対象外」または「両側の印」でなければ null。版が登録簿に無い・時刻が読めない（ISO でない）ときも null
 */
export function completeHashFor(pid: string, revision: number, cur: HashCurrent | null): string | null {
  if (!cur) return null;
  const r = resolveChecklist(cur.checklistVersion);
  if (!r.ok) return null;
  const digestIn: Parameters<typeof checksDigest>[0] = {};
  for (const id of r.checklist.itemIds) {
    const m = cur.items[id];
    if (m?.na) {
      if (!m.na.at || !m.na.uid) return null;
      digestIn[id] = { na: { uid: m.na.uid, at: m.na.at, reason: m.na.reason } };
      continue;
    }
    if (!m?.afro?.at || !m.client?.at || !m.afro.uid || !m.client.uid) return null;
    digestIn[id] = { afro: { uid: m.afro.uid, at: m.afro.at }, client: { uid: m.client.uid, at: m.client.at } };
  }
  try {
    return checksHashOf({ projectId: pid, revision, checklistVersion: r.checklist.version, checklistHash: r.checklist.hash, items: checksDigest(digestIn, r.checklist.itemIds) });
  } catch {
    return null;
  }
}

/**
 * 品質チェックを変更できない理由の文言（null は変更できる）。理由が重なるときは、お客様の完了 → アーカイブ → 制作の承認前の順で 1 つだけ出す。
 * 詳細パネルが理由を問わず「お客様が完了済み」と出していた不具合の修正（2026-12-10。制作の承認前の案件で誤表示）
 */
export function qualityLockText(s: { completed: boolean; archived: boolean; buildApproved: boolean }): string | null {
  if (s.completed) return 'お客様が品質チェックを完了済みのため、変更できません';
  if (s.archived) return 'アーカイブ済みの案件のため、変更できません';
  if (!s.buildApproved) return '制作の完了をお客様が承認した後に、確認できるようになります';
  return null;
}
