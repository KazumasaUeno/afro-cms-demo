// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/designQuestions.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * デザイン要件定義の質問（LIVE_DESIGN_IMPL_PLAN U-S1）。demo の src/data/designRequirements.ts から移しただけ（6 問・文言・id は変えない）。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
type AnswerValue = any; type DesignId = 'minimal' | 'creative' | 'premium'; type DesignVariant = any; type SitemapNode = any; type SitemapState = any; type RequirementQuestion = any;

export const DESIGN_CATEGORY_ID = 'design';

export const DESIGN_QUESTIONS: RequirementQuestion[] = [
  { id: 'q-design-dislike', categoryId: DESIGN_CATEGORY_ID, priority: 'A', kind: 'longtext', text: '現在のHPのデザインで不満な点は何ですか？', placeholder: '例：写真が暗く、文字が小さくて読みにくい', owner: 'client' },
  { id: 'q-image', categoryId: DESIGN_CATEGORY_ID, priority: 'A', kind: 'text', text: 'ユーザーにどのような企業イメージを持ってほしいですか？', placeholder: '例：誠実で相談しやすい、地元に根ざした会社', owner: 'client' },
  { id: 'q-design-ref', categoryId: DESIGN_CATEGORY_ID, priority: 'A', kind: 'longtext', text: '参考にしたいHP・デザインはありますか？', placeholder: '例：https://example.jp の写真の大きい見せ方。色は落ち着いた感じが好み', owner: 'client' },
  { id: 'q-brand', categoryId: DESIGN_CATEGORY_ID, priority: 'B', kind: 'text', text: 'コーポレートカラーやブランドガイドラインはありますか？', placeholder: '例：ロゴの緑色。ガイドラインは無し', owner: 'client' },
  { id: 'q-design-media', categoryId: DESIGN_CATEGORY_ID, priority: 'B', kind: 'text', text: '写真・イラスト・動画の利用方針はありますか？', placeholder: '例：写真は撮り下ろし。イラストは使わない', owner: 'client' },
  { id: 'q-design-sp', categoryId: DESIGN_CATEGORY_ID, priority: 'A', kind: 'longtext', text: 'スマートフォン表示で改善したい点はありますか？', placeholder: '例：メニューが押しにくい。電話ボタンを大きくしたい', owner: 'client' },
];

/** 0.27 までヒアリングにあった質問（保存データの移し替えに使う） */
export const MOVED_FROM_HEARING = ['q-design-dislike', 'q-image', 'q-brand'] as const;
