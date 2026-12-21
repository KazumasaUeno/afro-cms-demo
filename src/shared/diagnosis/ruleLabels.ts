/**
 * 基本診断（ルールで決まる 21 項目）の表示名と、何を見ているかの説明。
 * - 正はここ。functions の項目表（functions/src/ai/diagnosisCatalog.ts）はルール項目の label をここから読む（二重に持たない）
 * - 項目表の本体（重み・合否の目安・AI への問い）は R-2 のとおり functions だけに置く。ここは画面に出す文字だけ
 * - 保存された診断（checks の id・ok・display）には名前が無いので、画面は id でここを引く（2026-12-21 ユーザー「結果がよくわからない」）
 * - 項目を足す・名前を変えるときは diagnosisCatalog.ts の DIAG_CATALOG_VERSION の決まりに従う
 */

export interface DiagRuleLabel {
  /** 表示用の短い名前 */
  label: string;
  /** 何を見ているか・なぜ大事か（お客様にも見せる平易な文） */
  hint: string;
}

export const DIAG_RULE_LABELS: Readonly<Record<string, DiagRuleLabel>> = {
  'R-S1': { label: 'ページ名（title）の長さ', hint: '検索結果に出るページ名が短すぎず長すぎないか' },
  'R-S2': { label: 'ページの説明文（meta description）', hint: '検索結果に出る説明文が用意されているか' },
  'R-S3': { label: '大見出し（h1）の数', hint: 'ページの主題を表す大見出しが 1 つか' },
  'R-S4': { label: '正規 URL の指定（canonical）', hint: '同じページが複数の URL で開けるとき、検索の評価が分かれないようにする指定があるか' },
  'R-S5': { label: 'サイトの目次ファイル（sitemap.xml）', hint: '検索エンジンが全ページを見つけやすくするファイルがあるか' },
  'R-S6': { label: '構造化データ', hint: '事業内容・会社情報などを検索エンジンに正しく伝える仕組みがあるか' },
  'R-S7': { label: '検索除外の指定（noindex）', hint: 'トップページが検索に出ない設定になっていないか' },
  'R-S8': { label: 'ページの言語指定', hint: 'ページが何語かを伝える指定があるか' },
  'R-C1': { label: '問い合わせ・応募の入口', hint: 'トップに問い合わせ・応募などへのフォームかリンクがあるか' },
  'R-N1': { label: 'トップの本文の量', hint: 'トップに十分な量の説明文があるか' },
  'R-N2': { label: 'メニューのページの読み込み', hint: 'メニューから行けるページを読み込めたか' },
  'R-D1': { label: '説明文（alt）の無い画像の割合', hint: '読み上げ・検索用の説明文が付いていない画像が少ないか（少ないほど良い）' },
  'R-D2': { label: '見出しの順番', hint: '見出しの階層が飛ばずに並んでいるか' },
  'R-M1': { label: 'スマホ表示の設定（viewport）', hint: 'スマホの画面幅に合わせて表示する設定があるか' },
  'R-M2': { label: 'ページの大きさ', hint: 'トップの HTML が重すぎないか' },
  'R-P1': { label: '応答の速さ', hint: 'サーバーがすばやく応答するか（1 回の計測）' },
  'R-P2': { label: '読み込むファイルの数', hint: '読み込む script・stylesheet が多すぎないか' },
  'R-T1': { label: 'https（暗号化）', hint: '通信が暗号化されているか' },
  'R-T2': { label: 'https への自動転送', hint: 'http で開いたときに https へ移るか' },
  'R-T3': { label: '安全でない読み込み', hint: 'https のページで http の画像・script を読んでいないか' },
  'R-T4': { label: '運営者情報へのリンク', hint: 'プライバシーポリシーと会社概要へのリンクがあるか' },
};

/** id から表示名を引く。知らない id は null（古い版・新しい版の項目は名前なしで出す） */
export const diagRuleLabelOf = (id: string): DiagRuleLabel | null =>
  Object.prototype.hasOwnProperty.call(DIAG_RULE_LABELS, id) ? DIAG_RULE_LABELS[id] : null;
