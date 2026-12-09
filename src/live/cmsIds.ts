import type { CmsPage } from '@/types';

/**
 * live の作成: 画面が付けた仮の id と、サーバー（saveCmsPage）が決める pageId は別。
 * 保存が通ったら、仮の id の「保存直後の見え方（overlay）」と選択・以後の操作の宛先を実 id へ付け替える（一覧に 2 件出ない・承認依頼が実在の page へ届く）
 */
export type Overlay = Record<string, { page: CmsPage; base: number }>;

/** 仮の id → 実 id（付け替えが無ければそのまま） */
export const resolvePageId = (alias: Record<string, string>, id: string): string => alias[id] ?? id;

/** overlay の仮の id の項目を実 id へ移す。同じ id なら何もしない。実 id に既に項目があればそちら（より新しい保存）を優先する */
export function rekeyOverlay(o: Overlay, tempId: string, realId: string): Overlay {
  if (tempId === realId || !(tempId in o)) return o;
  const { [tempId]: moved, ...rest } = o;
  return { [realId]: { ...moved, page: { ...moved.page, id: realId } }, ...rest };
}

/** 保存の応答から pageId を取る（文字列でなければ送ったとおり） */
export const pageIdOfSave = (res: Record<string, unknown>, sent: string): string => (typeof res.pageId === 'string' && res.pageId ? res.pageId : sent);

/** 状態を変える操作が「通った」あとに出す知らせ（送る前・失敗したときには出さない） */
export function doneText(action: string, dev: boolean): string | null {
  switch (action) {
    case 'requestReview': return dev ? 'お客様に承認を依頼しました' : '承認を依頼しました';
    case 'publish': return '公開しました';
    case 'schedule': return '予約公開を設定しました';
    case 'unpublish': return '公開を取り消して下書きに戻しました';
    case 'cancelSchedule': return '予約公開を取り消して下書きに戻しました';
    case 'withdrawReview': return '承認の依頼を取り下げて下書きに戻しました';
    default: return null;
  }
}
