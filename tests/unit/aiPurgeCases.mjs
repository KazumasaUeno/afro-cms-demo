// 保持日数の解釈の表（docs/design/AI_DRAFT_PURGE.md §3.1・§8.2 G-3・§10 T-P1・T-P8）。*.test.mjs ではないので単体では動かない。
// 同じ表を functions/src/ai/purge.ts の parseRetentionDays（tests/unit/aiPurge.test.mjs）と
// scripts/deploy-firebase.mjs の parseRetentionDays（tests/rules/deploy-guard.test.mjs・tests/unit/aiPurge.test.mjs）の両方に通して、規則の一致を固定する。
// 規則: 文字列だけ・前後の空白を除く（parseMode と同じ）・10 進の数字だけ（符号・小数点・指数・16 進は不可）・1〜400。それ以外は null（＝削除しない・関門で止める）。
// コードに既定値を置かない（P-8）: 未設定・空は null
export const RETENTION_MIN = 1;
export const RETENTION_MAX = 400;

/** [表示名, 入力, 期待値（整数 or null）] */
export const RETENTION_CASES = [
  ['未設定（undefined）', undefined, null],
  ['null', null, null],
  ['空文字', '', null],
  ['空白だけ', '   ', null],
  ['小数 1.5', '1.5', null],
  ['小数 30.0', '30.0', null],
  ['0', '0', null],
  ['負数 -1', '-1', null],
  ['符号つき +30', '+30', null],
  ['401（上限超え）', '401', null],
  ['指数 1e2', '1e2', null],
  ['16 進 0x1e', '0x1e', null],
  ['英字', 'abc', null],
  ['数字＋単位 30d', '30d', null],
  ['全角数字 ３０', '３０', null],
  ['下限 1', '1', 1],
  ['上限 400', '400', 400],
  ['30', '30', 30],
  ["末尾の空白 '30 '", '30 ', 30],
  ["先頭の空白 ' 30'", ' 30', 30],
  ['タブと改行 \\t30\\n', '\t30\n', 30],
];

/** 2 つの実装の一致だけを見る追加の入力（期待値は固定しない。食い違いを見つける） */
export const RETENTION_AGREE_INPUTS = ['00', '030', '0400', '400 ', '1 0', '30,', '30.', '.5', ' ', ' 30', '999999999999999999999', 30, 0, 1.5, true, {}, []];
