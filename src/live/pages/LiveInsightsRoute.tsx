import { EmptyState } from './shared';

/**
 * 改善診断・レポートの入り口（固定名の薄いモジュール。LiveApp が lazy で参照する）。W2-I の画面ができるまでは「準備中」を出す。
 * 統合のときに親が実画面へ向け直す（他ユニットはこのファイルを編集しない）
 */
export default function LiveInsightsRoute() {
  return <EmptyState title="この画面は準備中です" body="改善診断とレポートは、まもなくご利用いただけます。" />;
}
