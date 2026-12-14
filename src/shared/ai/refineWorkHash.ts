/**
 * 系列（designRefine）の今の組の hash（DATA §4 の workHash）。ページを pageKey 順に {pageKey, curSha} を並べた sha256。
 * 画面の expectRefineHash・サーバーの版の workHash・再送の判定が同じ式（正はここ。functions へは ai:gen で写す）
 */
import { canonicalJson, sha256Hex } from './answersHash';

export function refineWorkHashOf(pages: readonly { pageKey: string; curSha: string }[]): Promise<string> {
  const sorted = [...pages].sort((a, b) => (a.pageKey < b.pageKey ? -1 : a.pageKey > b.pageKey ? 1 : 0));
  return sha256Hex(canonicalJson(sorted.map((p) => ({ pageKey: p.pageKey, curSha: p.curSha }))));
}
