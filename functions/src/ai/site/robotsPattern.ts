// robots.txt のパターン照合（ReDoS を避けるため正規表現を使わない。依存なし＝単体テストが直接読める）
/** robots.txt の 1 行の上限（これを超える・`*` が多すぎる規則は無視する。ReDoS 対策で正規表現を使わない） */
export const ROBOTS_RULE_MAX_CHARS = 512;
export const ROBOTS_RULE_MAX_STARS = 10;

/** robots.txt のパターン（`*` は任意の文字列・末尾 `$` は終端）が path に前方一致するか。線形時間（正規表現を使わない） */
export function robotsPatternMatches(pattern: string, path: string): boolean {
  if (pattern.length > ROBOTS_RULE_MAX_CHARS) return false;
  const anchored = pattern.endsWith('$');
  const segs = (anchored ? pattern.slice(0, -1) : pattern).replace(/\*+/g, '*').split('*');
  if (segs.length - 1 > ROBOTS_RULE_MAX_STARS) return false;
  if (segs.length === 1) return anchored ? path === segs[0] : path.startsWith(segs[0]);
  if (!path.startsWith(segs[0])) return false;
  let pos = segs[0].length;
  const last = segs.length - 1;
  for (let k = 1; k < last; k++) {
    const at = path.indexOf(segs[k], pos);
    if (at < 0) return false;
    pos = at + segs[k].length;
  }
  if (anchored) return path.length - segs[last].length >= pos && path.endsWith(segs[last]);
  return path.indexOf(segs[last], pos) >= 0;
}
