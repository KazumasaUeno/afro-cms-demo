/**
 * 品質チェックの純粋ロジック（LIVE_STAGES_5_8_DATA §2.4。AC Q07・Q08・Q09・Q14・Q16）。DB に触らない
 */
export type Side = 'afro' | 'client';
export interface SideMark { uid: string; at: string; name: string }
export type ItemMarks = { afro?: SideMark; client?: SideMark };
export type Items = Record<string, ItemMarks>;
export interface CheckOp { itemId: string; checked: boolean }

/** 側は役割から決める（admin・developer＝afro、client＝client。それ以外は null）。入力で受け取らない（Q08） */
export function sideOfRole(role: unknown): Side | null {
  if (role === 'admin' || role === 'developer') return 'afro';
  if (role === 'client') return 'client';
  return null;
}

/** 自分の側のキーだけ付け外しする（元を変更しない）。両側とも無くなった項目は消す。付いている印は付け直さない（最初の確認者・時刻を残す） */
export function applyOps(items: Items, ops: readonly CheckOp[], who: { side: Side; uid: string; name: string; at: string }): Items {
  const next: Items = {};
  for (const [k, v] of Object.entries(items)) next[k] = { ...v };
  for (const op of ops) {
    const cur = next[op.itemId] ?? {};
    if (op.checked) {
      if (!cur[who.side]) cur[who.side] = { uid: who.uid, at: who.at, name: who.name };
      next[op.itemId] = cur;
    } else {
      delete cur[who.side];
      if (cur.afro || cur.client) next[op.itemId] = cur;
      else delete next[op.itemId];
    }
  }
  return next;
}

const both = (m: ItemMarks | undefined): boolean => Boolean(m?.afro && m?.client);

/** 両側済みの項目数（版の項目 ID だけ数える） */
export function doneCount(items: Items, itemIds: readonly string[]): number {
  return itemIds.filter((id) => both(items[id])).length;
}

/** 両側済みでない項目 ID（版の項目 ID が基準） */
export function missingItems(items: Items, itemIds: readonly string[]): string[] {
  return itemIds.filter((id) => !both(items[id]));
}
