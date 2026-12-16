/** callable のエラー（FirebaseError）の読み取り。メッセージはサーバーの固定の reason だけ */
export const cmsErrorCode = (e: unknown): string => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c.replace(/^functions\//, '') : '';
};
export const cmsErrorReason = (e: unknown): string => {
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === 'string' ? m : '';
};
/** editSeq・draftHash の食い違い（ほかで更新された） */
export const isConflict = (e: unknown): boolean => cmsErrorCode(e) === 'aborted' || cmsErrorReason(e) === 'conflict';

/** 競合以外の失敗の文言 */
export function cmsErrorText(e: unknown): string {
  const code = cmsErrorCode(e);
  const reason = cmsErrorReason(e);
  if (code === 'permission-denied') return 'この操作の権限がありません';
  if (code === 'unauthenticated') return 'ログインし直してください';
  if (code === 'failed-precondition' && reason === 'not-operation') return 'サイトの公開後（運用の段階）から使えます';
  if (code === 'failed-precondition') return 'いまの状態ではこの操作はできません。画面を開き直して確かめてください';
  if (code === 'already-exists') return 'この URL はすでに使われています';
  if (code === 'invalid-argument') {
    if (reason.startsWith('slug')) return 'URL は半角英小文字・数字・「-」だけで入力してください（予約語は使えません）';
    if (reason.startsWith('doc')) return '本文に使えない内容が含まれています';
    return '入力内容を確認してください';
  }
  if (code === 'resource-exhausted') return '画像が大きすぎます（20MB 以下）';
  return '保存できませんでした。接続を確かめてもう一度お試しください';
}
