// 営業プレゼン（/present）のスライドへ「キー」で直接飛ぶための小さな部品（2026-12-09 U8）。
// 番号ではなくキーで指す（スライドの順番を入れ替えても、リンクが別のスライドを開かない）。
// キーの並びは PresentPage の TITLES / slides と同じ順（tests/unit/presentSlideLink.test.mjs が一致を検査する）。

export const SLIDE_KEYS = ['title', 'speed', 'analysis', 'brand', 'design', 'sitemap', 'flow', 'improve', 'aiops', 'closing'] as const;
export type SlideKey = (typeof SLIDE_KEYS)[number];

/** クエリ名: /present?slide=sitemap */
export const SLIDE_PARAM = 'slide';

/** キーからスライドの番号（0 始まり）。知らないキーは null */
export function slideIndexForKey(key: string | null | undefined): number | null {
  if (!key) return null;
  const i = (SLIDE_KEYS as readonly string[]).indexOf(key);
  return i < 0 ? null : i;
}

/** location.search から最初に開くスライドの番号。キーが無い・不正なら 0（先頭） */
export function initialSlideIndex(search: string): number {
  return slideIndexForKey(new URLSearchParams(search).get(SLIDE_PARAM)) ?? 0;
}

export function slidePath(key: SlideKey): string {
  return `/present?${SLIDE_PARAM}=${key}`;
}

/**
 * ライブ提案から戻る先。ビフォーアフター以降は「④ 制作 — サイト構成」のスライドへ（提案の続きを話す位置）。
 * それ以前の段では今まで通りスライドの先頭へ
 */
export function liveReturnPath(step: string): string {
  return step === 'beforeAfter' || step === 'closing' ? slidePath('sitemap') : '/present';
}
