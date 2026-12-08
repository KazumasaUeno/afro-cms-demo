/**
 * ライブ提案の PDF（U7。2026-12-08: 3 案の After だけ）の入口。画面（U6）はここだけを import する。
 *   await exportPresentPdf(input)  // 成功で resolve、失敗で reject（画面は PRESENT_PDF_ERROR_MESSAGE と「もう一度」。AC18）
 * jspdf・html2canvas-pro は重いので、呼ばれたときに読み込む。作成中に連打されたら同じ処理を待つ（2 回作らない）。
 */
export type { PresentPdfInput, PresentPdfVariant } from './presentPdfDoc';
export { PRESENT_PDF_ERROR_MESSAGE } from './presentPdfDoc';
import type { PresentPdfInput } from './presentPdfDoc';

let inFlight: Promise<void> | null = null;

export function exportPresentPdf(input: PresentPdfInput): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = import('./presentPdfRender')
    .then(({ renderPresentPdf }) => renderPresentPdf(input))
    .finally(() => { inFlight = null; });
  return inFlight;
}
