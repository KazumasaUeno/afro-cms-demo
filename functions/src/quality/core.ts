/**
 * 品質チェックの純粋ロジック（LIVE_STAGES_5_8_DATA §2.4。AC Q07・Q08・Q09・Q14・Q16）。DB に触らない
 */
export type Side = 'afro' | 'client';
/** proxy: true は、アフロの admin がお客様側を代理で付けた印（checksDigest・hash の入力には入らない＝uid・at だけ） */
export interface SideMark { uid: string; at: string; name: string; proxy?: true }
/** 対象外（N/A）。at は ISO 文字列（Timestamp にしない。checksHash の canon が ISO 以外の at を拒否する） */
export interface NaMark { uid: string; at: string; name: string; reason: string }
export type ItemMarks = { afro?: SideMark; client?: SideMark; na?: NaMark };
export type Items = Record<string, ItemMarks>;
export interface CheckOp { itemId: string; checked: boolean }

/** 側は役割から決める（admin・developer＝afro、client＝client。それ以外は null）。入力で受け取らない（Q08） */
export function sideOfRole(role: unknown): Side | null {
  if (role === 'admin' || role === 'developer') return 'afro';
  if (role === 'client') return 'client';
  return null;
}

/** 自分の側のキーだけ付け外しする（元を変更しない）。両側とも無くなった項目は消す。付いている印は付け直さない（最初の確認者・時刻を残す） */
export function applyOps(items: Items, ops: readonly CheckOp[], who: { side: Side; uid: string; name: string; at: string; proxy?: boolean }): Items {
  const next: Items = {};
  for (const [k, v] of Object.entries(items)) next[k] = { ...v };
  for (const op of ops) {
    const cur = next[op.itemId] ?? {};
    if (op.checked) {
      if (!cur[who.side]) cur[who.side] = { uid: who.uid, at: who.at, name: who.name, ...(who.proxy ? { proxy: true as const } : {}) };
      next[op.itemId] = cur;
    } else {
      // 代理は、代理で付けた印（proxy: true）だけ外せる。お客様本人の印は代理では消さない
      if (!who.proxy || cur[who.side]?.proxy === true) delete cur[who.side];
      if (cur.afro || cur.client || cur.na) next[op.itemId] = cur; // 対象外の理由は印を外しても残す
      else delete next[op.itemId];
    }
  }
  return next;
}

/** 済み＝両側の印、または対象外（両側とも済み扱い） */
const both = (m: ItemMarks | undefined): boolean => Boolean((m?.afro && m?.client) || m?.na);

/** お客様側の印のうち、admin が代理で付けた物（proxy: true）の件数（完了の承認記録の監査用。12-15 CR Minor） */
export function proxyClientCountOf(items: Items, itemIds: readonly string[]): number {
  return itemIds.filter((id) => items[id]?.client?.proxy === true).length;
}

/** 対象外の項目 ID（版の並び順） */
export function naIdsOf(items: Items, itemIds: readonly string[]): string[] {
  return itemIds.filter((id) => Boolean(items[id]?.na));
}

/** 対象外を付ける（reason 同じなら何もしない。違えば上書き）／外す。印は消さない。元を変更しない。itemIds の重複は除く */
export function applyNa(items: Items, itemIds: readonly string[], op: { na: true; reason: string; uid: string; name: string; at: string } | { na: false }): Items {
  const next: Items = {};
  for (const [k, v] of Object.entries(items)) next[k] = { ...v };
  for (const id of new Set(itemIds)) {
    const cur = next[id] ?? {};
    if (op.na) {
      if (cur.na?.reason === op.reason) continue;
      cur.na = { uid: op.uid, at: op.at, name: op.name, reason: op.reason };
      next[id] = cur;
    } else {
      delete cur.na;
      if (cur.afro || cur.client) next[id] = cur;
      else delete next[id];
    }
  }
  return next;
}

/** 両側済みの項目数（版の項目 ID だけ数える） */
export function doneCount(items: Items, itemIds: readonly string[]): number {
  return itemIds.filter((id) => both(items[id])).length;
}

/** 両側済みでない項目 ID（版の項目 ID が基準） */
export function missingItems(items: Items, itemIds: readonly string[]): string[] {
  return itemIds.filter((id) => !both(items[id]));
}
