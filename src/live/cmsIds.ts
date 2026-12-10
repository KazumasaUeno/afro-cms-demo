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

/**
 * 一覧に出すページ: サーバーのページ＋保存直後の見え方（overlay）。
 * 作成の保存は、応答（pageId）より先に snapshot が届くことがある。そのとき仮の id の overlay は、同じ種類・同じ slug の実在のページがあれば出さない（一覧に 2 件出ない）
 */
export function mergeOverlayPages(serverPages: CmsPage[], overlay: Overlay, readyEditSeq: Record<string, number>): CmsPage[] {
  const pending = (id: string) => (readyEditSeq[id] ?? 0) <= overlay[id].base;
  const out = serverPages.filter((p) => !(overlay[p.id] && pending(p.id)));
  const mine = Object.entries(overlay)
    .filter(([id]) => pending(id))
    // 同じ種類・slug の実在ページで隠すのは、サーバーにまだ無い仮 id の overlay だけ（既存ページの overlay は隠さない＝一覧から消えない）
    .filter(([id, o]) => serverPages.some((p) => p.id === id) || !serverPages.some((p) => p.type === o.page.type && p.slug === o.page.slug))
    .map(([, o]) => o.page);
  return [...mine, ...out];
}

/**
 * live の「未保存の変更」の判定。サーバーが持たない項目（parentPath。親ページはサイトマップ側の値）は比べない。
 * 本文は、画面の HTML を保存の形（許可リストの本文）に通した HTML で比べる（normalize）。保存直後に「未保存」と出ない
 */
export function liveSamePage(a: CmsPage, b: CmsPage, serverSlug: (view: string, type: string) => string, normalize: (html: string) => string = (h) => h): boolean {
  return (
    a.title === b.title && serverSlug(a.slug, a.type) === serverSlug(b.slug, b.type) && normalize(a.content) === normalize(b.content) &&
    (a.seoTitle ?? '') === (b.seoTitle ?? '') && (a.seoDescription ?? '') === (b.seoDescription ?? '') && (a.coverImage ?? '') === (b.coverImage ?? '') &&
    (a.type === 'news' ? (a.newsCategory ?? '') === (b.newsCategory ?? '') : true)
  );
}

/** 承認の履歴（cmsEvents.action）の日本語。システム（予約公開の時刻処理）の動きも含む。知らない値は読めない英語のまま出さず「操作」にする */
export const EVENT_LABEL: Record<string, string> = {
  approve: '承認して公開', reject: '差し戻し', submit: '承認を依頼', publish: '公開', unpublish: '公開を取り消し', withdraw: '取り下げ',
  schedule: '予約公開に設定', cancelSchedule: '予約公開を取り消し', restore: '版を復元', delete: 'ページを削除',
  scheduledPublish: '予約した日時になったので自動で公開', scheduledCancelled: '予約公開を自動で取り消し',
};
export const eventLabel = (action: string): string => EVENT_LABEL[action] ?? '操作';
