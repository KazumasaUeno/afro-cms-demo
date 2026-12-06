/**
 * 人の判定の集計（純粋関数）。wireKey = stepA.json の { "S1/セットX": { mode, columns } }、answers = 評価者ごとの保存 JSON
 * （キー "S1/セットX/h1"・"…/h2-A"・"…/h3-B"）。評価者全員が付けたチェックだけを数える（割れたら不合格側）。
 * @returns {{[mode: string]: {n: number, h1: number, h2: number, h3: number}}}
 */
export function tallyHuman(wireKey, answers) {
  const all = (k) => answers.length > 0 && answers.every((a) => a?.[k] === true);
  const out = {};
  for (const [setId, v] of Object.entries(wireKey ?? {})) {
    const t = (out[v.mode] ??= { n: 0, h1: 0, h2: 0, h3: 0 });
    t.n++;
    if (all(`${setId}/h1`)) t.h1++;
    t.h2 += ['A', 'B', 'C'].filter((c) => all(`${setId}/h2-${c}`)).length;
    if (['A', 'B', 'C'].filter((c) => all(`${setId}/h3-${c}`)).length >= 2) t.h3++;
  }
  return out;
}
