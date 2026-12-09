import type { QualityCategory } from '@/types';
import { QUALITY_ITEMS } from '@/data/quality';
import { useDemo } from '@/store/DemoStore';
import { useToast } from '@/hooks/useToast';
import { useQualityDevBy } from './useQualityDevBy';
import { CategoryDetailView } from './CategoryDetailView';

export { PriorityChip } from './CategoryDetailView';

interface Props {
  category: QualityCategory | null;
  onClose: () => void;
}

/** デモの入れ物。ストアから値を読み、操作（dispatch・トースト）を View へ渡す。見た目は CategoryDetailView */
export function CategoryDetail({ category, onClose }: Props) {
  const { state, dispatch } = useDemo();
  const toast = useToast();
  // 管理者・開発者画面ともアフロ側だけ操作できる。顧客側は表示のみ（お客様がポータルで承認する。開発者 0.27.0・管理者 2026-11-12）
  const devBy = useQualityDevBy();
  // お客様が品質チェックを完了した後は、アフロ側も変えられない（2026-11-16 ユーザー指示。reducer でも止めている）
  const locked = !!state.design.qualityApprovedAt;

  const bulk = (side: 'afro', priority: 'A' | 'B') => {
    if (!category) return;
    const items = QUALITY_ITEMS.filter((i) => i.categoryId === category.id);
    const targets = items.filter((i) => i.priority === priority && !state.qualityChecks[i.id]?.afroAt);
    if (targets.length === 0) {
      toast(`${priority}区分はすべてアフロ確認済みです`, 'info');
      return;
    }
    dispatch({ type: 'bulkQuality', side, priority, categoryId: category.id, devBy });
    toast(`${priority}区分 ${targets.length}件をアフロ確認しました`);
  };

  return (
    <CategoryDetailView
      category={category}
      onClose={onClose}
      checks={state.qualityChecks}
      locked={locked}
      onBulk={bulk}
      onToggleAfro={(itemId) => dispatch({ type: 'toggleQuality', itemId, side: 'afro', devBy })}
    />
  );
}
