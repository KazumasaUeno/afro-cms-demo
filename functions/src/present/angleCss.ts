/** 方式C の案の書体・見出しの行間を効かせる CSS（描画用の head と保存する afterHtml の両方で使う。gemini.ts ↔ afterHtml.ts の循環を避けるため別ファイル） */
import type { PresentAngleTypeface } from '../ai/shared/presentContract';

export const JP_FALLBACK = '"Hiragino Sans","Yu Gothic","Meiryo",sans-serif';
/**
 * 案の書体を描画で確実に効かせる（モデルが tailwind.config の font を Noto Sans のままにすることがあるため !important で上書き）。
 * serif は見出し（h1〜h3 と .font-serif）だけ明朝、本文はゴシック
 */
export function geminiAngleCss(typeface: PresentAngleTypeface): string {
  const body = typeface === 'rounded' ? `"Zen Maru Gothic","Noto Sans JP",${JP_FALLBACK}` : `"Noto Sans JP",${JP_FALLBACK}`;
  return `html,body,body *{font-family:${body}!important}` +
    (typeface === 'serif' ? 'h1,h2,h3,.font-serif,h1 *,h2 *,h3 *{font-family:"Noto Serif JP",serif!important}' : '') +
    ':where(h1,h2,h3,h4,h5,h6){word-break:auto-phrase;text-wrap:balance;line-break:strict}' +
    // 見出しの行が重ならないように（モデルが leading-none・leading-[0.9] を付けることがある）
    'h1,h2,h3,h1 *,h2 *,h3 *{line-height:1.35!important}' +
    ':where(p,li,dd,dt,blockquote,figcaption,td,th){word-break:auto-phrase;text-wrap:pretty;line-break:strict}' +
    ':where(a,button,label,nav li){word-break:keep-all}';
}

