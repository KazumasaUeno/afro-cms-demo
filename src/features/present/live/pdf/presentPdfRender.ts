import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas-pro';
import {
  PDF_PAGE_H_PX, PDF_PAGE_W_PX, PRESENT_PDF_ROOT_CLASS, buildPresentPdfHtml, presentPdfFileName, type PresentPdfInput,
} from './presentPdfDoc';

/**
 * ライブ提案の PDF を作ってダウンロードさせる（A4 横。PRESENT_LIVE_PLAN AC6）。重いので index.ts から動的 import で読む。
 * - 画面の外（left:-20000px）に 1 ページずつ並べ、html2canvas-pro で画像にして jsPDF に貼る（requirementsPdf.ts と同じ方式）
 * - iframe でなくアプリの文書の中に置くのは、@fontsource の Noto Sans JP（src/live/main.tsx で読み込み済み）をそのまま効かせるため。
 *   文字は画像になるので選択はできない（日本語フォントの埋め込みは数 MB 増える。2026-11-19 lead-architect 判断と同じ）
 * - 中身は esc 済みの文字と、先頭のバイトを確かめた data URL の画像だけ（presentPdfDoc.ts）。外部の URL・Stitch の HTML は入れない
 * - 失敗は例外で返す（画面が「もう一度」を出す。AC18）。後片付けは必ず行う
 */
const SCALE = 1.6;
const A4_W_MM = 297;
const A4_H_MM = 210;
const MM_PER_PX = A4_W_MM / PDF_PAGE_W_PX;

export async function renderPresentPdf(input: PresentPdfInput): Promise<void> {
  const root = document.createElement('div');
  root.className = PRESENT_PDF_ROOT_CLASS;
  root.setAttribute('aria-hidden', 'true');
  try {
    root.innerHTML = buildPresentPdfHtml(input);
    document.body.appendChild(root);
    const imgs = [...root.querySelectorAll('img')];
    await Promise.all(imgs.map((img) => img.decode().catch(() => { throw new Error('present pdf: image decode failed'); })));
    await document.fonts?.ready;

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
    const pages = [...root.querySelectorAll<HTMLElement>('section.pg')];
    if (!pages.length) throw new Error('present pdf: no pages');
    for (const [n, el] of pages.entries()) {
      const h = Math.max(PDF_PAGE_H_PX, Math.ceil(el.scrollHeight));
      const canvas = await html2canvas(el, {
        scale: SCALE, backgroundColor: '#ffffff', width: PDF_PAGE_W_PX, height: h, windowWidth: PDF_PAGE_W_PX, logging: false, useCORS: false,
      });
      if (n > 0) pdf.addPage('a4', 'landscape');
      // 中身が 1 ページより高いとき（長い自由記述など）は切らずに縮めて収める
      const k = Math.min(1, PDF_PAGE_H_PX / h);
      const w = A4_W_MM * k;
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', (A4_W_MM - w) / 2, 0, w, Math.min(A4_H_MM, h * k * MM_PER_PX));
    }
    pdf.save(presentPdfFileName(input));
  } finally {
    root.remove();
  }
}
