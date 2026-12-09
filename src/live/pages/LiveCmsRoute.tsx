import { EmptyState } from './shared';

/**
 * CMS・公開承認の入り口（固定名の薄いモジュール。LiveApp が lazy で参照する）。W2-C の画面ができるまでは「準備中」を出す。
 * 統合のときに親が実画面へ向け直す（他ユニットはこのファイルを編集しない）
 */
export default function LiveCmsRoute() {
  return <EmptyState title="この画面は準備中です" body="ページ更新・公開の承認は、まもなくご利用いただけます。" />;
}
