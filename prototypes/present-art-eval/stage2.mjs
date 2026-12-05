/**
 * 0.61.0 評価 段階 2（Stitch で並べて比べる。3 題材 × 2 腕 × 1 案＝6 画面〈12-05 ユーザー判断〉。最悪 ¥930・18 単位。本番の費用の台帳を通らない） — 未実装の stub（PLAN_0.61.0_ART_DIRECTION §11.3・§13 #2）。
 * 課金がある。ユーザーの OK を取るまで実行しない。ガード: PRESENT_ART_EVAL_PAID=1 と PRESENT_ART_EVAL_USER_OK=<OK を取った日付 YYYY-MM-DD> の両方が無ければ拒否する。
 * 両方あっても、この stub は何も呼ばずに終わる（実装は OK の後に、上限〈円・回数〉を持たせて書く）。
 */
const paid = process.env.PRESENT_ART_EVAL_PAID === '1';
const okDate = /^\d{4}-\d{2}-\d{2}$/.test(process.env.PRESENT_ART_EVAL_USER_OK ?? '');
if (!paid || !okDate) {
  console.error('REFUSED: stage 2 is a paid run and needs explicit user OK. Set PRESENT_ART_EVAL_PAID=1 and PRESENT_ART_EVAL_USER_OK=<YYYY-MM-DD of the user OK> only after the user approved it.');
  process.exit(2);
}
console.error('stage 2 is not implemented yet (stub). Nothing was called. Implement it with a hard budget cap after the user OK.');
process.exit(3);
