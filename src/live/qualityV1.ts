/**
 * 品質チェック v1（161 項目・23 章）の画面用アダプター（純関数。React・Firebase を import しない）。
 * 項目の文言（checklistV1.ts。約 70KB）を import してよいのはこのファイルだけ（C3。登録簿 registry.ts と他の画面の chunk に文言を載せない）。
 * この画面は live の品質チェック（アフロ側・お客様ポータル）だけが読み込む。demo は src/data/quality.ts（110 問）のまま
 */
import { checklistItemsOf, type ChecklistItem } from '@/shared/quality/checklistV1';
import type { QualityCategory, QualityItem } from '@/types';
import type { BulkGroup } from '@/features/quality/qualityStats';

export interface QualityV1Model {
  version: number;
  items: QualityItem[];
  categories: QualityCategory[];
  /** 区分（個別・固定・選択）ごとの一括チェック */
  bulkGroups: BulkGroup[];
}

/** 章の id（QualityItem.categoryId） */
export const chapterIdOf = (no: number): string => `ch${no}`;

/** 一括チェックの区分（元データの「区分」。96 / 36 / 29 件） */
export const V1_BULK_GROUPS: BulkGroup[] = [
  { key: '個別', label: '個別', hint: '案件ごとに内容を確認する項目', match: (i) => i.kind === '個別' },
  { key: '固定', label: '固定', hint: '標準の仕様どおりかを確認する項目', match: (i) => i.kind === '固定' },
  { key: '選択', label: '選択', hint: '案件で選んだ内容を確認する項目', match: (i) => i.kind === '選択' },
];

const cache = new Map<number, QualityV1Model>();

/** 文言の表 → 画面用の項目と章（シートの並び順のまま。章の件数＝questionCount）。登録の無い版は null */
export function qualityModelOf(version: number): QualityV1Model | null {
  const hit = cache.get(version);
  if (hit) return hit;
  const rows = checklistItemsOf(version);
  if (!rows) return null;
  const m = buildModel(version, rows);
  cache.set(version, m);
  return m;
}

export function buildModel(version: number, rows: readonly ChecklistItem[]): QualityV1Model {
  const categories: QualityCategory[] = [];
  const byNo = new Map<number, QualityCategory>();
  for (const r of rows) {
    let c = byNo.get(r.chapterNo);
    if (!c) {
      c = { id: chapterIdOf(r.chapterNo), no: r.chapterNo, title: r.chapterTitle, questionCount: 0 };
      byNo.set(r.chapterNo, c);
      categories.push(c);
    }
    c.questionCount++;
  }
  categories.sort((a, b) => a.no - b.no);
  const items: QualityItem[] = rows.map((r) => ({
    id: r.id,
    categoryId: chapterIdOf(r.chapterNo),
    priority: 'B', // v1 は A/B 区分を使わない（kind を使う）
    text: r.title,
    kind: r.kind,
    target: r.target,
    method: r.method,
    criterion: r.criterion,
    timing: r.timing,
    extra: r.extra,
  }));
  return { version, items, categories, bulkGroups: V1_BULK_GROUPS };
}
