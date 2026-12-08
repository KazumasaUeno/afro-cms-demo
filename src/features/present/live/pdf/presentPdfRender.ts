import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas-pro';
import {
  pageOverlap, pageSliceHeight, presentPdfFileName, presentPdfLayout, presentPdfPageLabel, presentPdfSources, splitPages,
  type PresentPdfInput, type PresentPdfLayout, type PresentPdfSource,
} from './presentPdfDoc';

/**
 * ライブ提案の PDF（3 案の After だけ）を作ってダウンロードさせる。重いので index.ts から動的 import で読む。
 *
 * After の HTML を画像にする方法（2026-12-08）:
 * - 画面の外に iframe を作り、画面と同じ srcdoc（PRESENT_AFTER_CSP の meta つき）を入れる。sandbox は "allow-same-origin" だけ
 *   （allow-scripts なし＝script・on* 属性・javascript: は動かない）。同一オリジンにするのは、親から文書を読んで html2canvas-pro に渡すため
 * - 入れる前に DOMParser（script を動かさず・何も読み込まない文書）で script・iframe・object・embed・link・base・meta http-equiv を消し、
 *   src・srcset・poster と CSS の url()・@import が data: 以外なら消す（サーバーの sanitize に加えた二重の守り）。CSP の meta は frameSrcDoc で先頭に入れ直す
 * - html2canvas-pro は描く文書の window で画像を読み、複製用の iframe もその文書の中に作る → どちらも iframe の CSP
 *   （img-src data: / font-src data: / connect-src 'none'）と sandbox を受け継ぐ。外部への通信は起きない
 * - 長いページは canvas の上限（iPad の Safari は 16.7M 画素）を超えないよう、数ページ分ずつ描いて 1 ページずつ切り出す
 * - 画面がスクリーンショットに戻る案は、スクリーンショットをそのまま同じ割り付けで切り分ける
 * - ラベル（案N p / q）は jsPDF に日本語の書体が無いので canvas に描いて画像で置く
 * - 失敗は例外で返す（画面が「もう一度」を出す。AC18）。後片付けは必ず行う
 */
const SCALE_MAX = 2;
/** 1 回の html2canvas で作る canvas の画素数の上限（iPad Safari の 16,777,216 より小さく） */
const MAX_CANVAS_AREA = 12_000_000;
/** 画面の高さ（vh を画面と同じくらいに解釈させる。iframe をページ全体の高さにすると 100vh の要素が伸びる） */
const VIEWPORT_H = { mobile: 844, desktop: 800 } as const;
const LOAD_TIMEOUT_MS = 15_000;
const JPEG_QUALITY = 0.88;

const STRIP_SELECTOR = 'script,noscript,iframe,frame,frameset,object,embed,applet,link,base,meta[http-equiv],portal,template';
const isDataUrl = (v: string | null) => !!v && /^\s*data:/i.test(v);
/** CSS の url(...) のうち data: 以外と @import を消す（CSP でも止まるが、描く前に外す） */
const CSS_URL = /url\(\s*(?!['"]?\s*data:)[^)]*\)/gi;
const stripCssUrls = (css: string) => css.replace(/@import[^;]*;?/gi, '').replace(CSS_URL, 'none');

/** 描く前の掃除（DOMParser の文書は script を動かさず、画像なども読み込まない） */
export function rasterSafeHtml(srcdoc: string, cspMeta: string): string {
  const doc = new DOMParser().parseFromString(srcdoc, 'text/html');
  doc.querySelectorAll(STRIP_SELECTOR).forEach((el) => el.remove());
  doc.querySelectorAll('style').forEach((el) => { el.textContent = stripCssUrls(el.textContent ?? ''); });
  doc.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on') || n === 'srcset' || n === 'ping') el.removeAttribute(a.name);
      else if (n === 'style') el.setAttribute('style', stripCssUrls(a.value));
      else if ((n === 'src' || n === 'poster' || n === 'data' || n === 'xlink:href' || (n === 'href' && el.tagName.toLowerCase() === 'image')) && !isDataUrl(a.value)) el.removeAttribute(a.name);
    }
  });
  doc.head.insertAdjacentHTML('afterbegin', cspMeta);
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

function waitLoad(frame: HTMLIFrameElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('present pdf: frame load timeout')), LOAD_TIMEOUT_MS);
    frame.addEventListener('load', () => { window.clearTimeout(t); resolve(); }, { once: true });
  });
}

/** srcdoc の先頭にある CSP の meta（frameSrcDoc が入れたもの）を取り出す */
function cspMetaOf(srcdoc: string): string {
  const m = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/i.exec(srcdoc);
  if (!m) throw new Error('present pdf: missing CSP');
  return m[0];
}

/** 描いたもの（1 ページ分ずつ取り出せる） */
interface Raster {
  widthPx: number;
  heightPx: number;
  /** 元の px の範囲 [y, y+h) を、幅 outW の canvas にして返す */
  slice: (y: number, h: number) => Promise<HTMLCanvasElement>;
  dispose: () => void;
}

async function rasterHtml(srcdoc: string, layout: PresentPdfLayout, device: PresentPdfInput['device']): Promise<Raster> {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  const w = layout.renderWidth;
  const vh = VIEWPORT_H[device];
  Object.assign(frame.style, { position: 'fixed', left: '-30000px', top: '0', width: `${w}px`, height: `${vh}px`, border: '0', pointerEvents: 'none' });
  const loaded = waitLoad(frame);
  frame.srcdoc = rasterSafeHtml(srcdoc, cspMetaOf(srcdoc));
  document.body.appendChild(frame);
  try {
    await loaded;
    const doc = frame.contentDocument;
    if (!doc || !doc.documentElement) throw new Error('present pdf: frame not readable');
    await Promise.all([...doc.images].map((img) => img.decode().catch(() => undefined)));
    await doc.fonts?.ready;
    const heightPx = Math.max(1, Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0)));
    const sliceH = pageSliceHeight(layout, w);
    // 何ページ分を 1 回で描くか（canvas の画素数の上限）
    const scale = Math.min(SCALE_MAX, Math.sqrt(MAX_CANVAS_AREA / (w * sliceH)));
    const perChunk = Math.max(1, Math.floor(MAX_CANVAS_AREA / (w * scale * sliceH * scale)));
    let chunk: { y: number; h: number; canvas: HTMLCanvasElement } | null = null;
    const render = async (y: number) => {
      const h = Math.min(sliceH * perChunk, heightPx - y);
      const canvas = await html2canvas(doc.documentElement, {
        scale, backgroundColor: '#ffffff', x: 0, y, width: w, height: h, windowWidth: w, windowHeight: vh, scrollX: 0, scrollY: 0,
        logging: false, useCORS: false, allowTaint: false, imageTimeout: 5000,
      });
      return { y, h, canvas };
    };
    return {
      widthPx: w,
      heightPx,
      slice: async (y, h) => {
        if (!chunk || y < chunk.y || y + h > chunk.y + chunk.h) {
          if (chunk) { chunk.canvas.width = 0; chunk.canvas.height = 0; }
          chunk = await render(y);
        }
        const k = chunk.canvas.width / w;
        return crop(chunk.canvas, 0, (y - chunk.y) * k, chunk.canvas.width, h * k);
      },
      dispose: () => {
        if (chunk) { chunk.canvas.width = 0; chunk.canvas.height = 0; }
        frame.remove();
      },
    };
  } catch (e) {
    frame.remove();
    throw e;
  }
}

async function rasterImage(dataUrl: string): Promise<Raster> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('present pdf: empty image');
  return {
    widthPx: img.naturalWidth,
    heightPx: img.naturalHeight,
    slice: async (y, h) => crop(img, 0, y, img.naturalWidth, h),
    dispose: () => undefined,
  };
}

function crop(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw));
  c.height = Math.max(1, Math.round(sh));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('present pdf: no 2d context');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

/** ラベルの画像（日本語の書体はアプリが読み込んだ Noto Sans JP） */
function labelImage(text: string, widthMm: number, heightMm: number): string {
  const pxPerMm = 8;
  const c = document.createElement('canvas');
  c.width = Math.round(widthMm * pxPerMm);
  c.height = Math.round(heightMm * pxPerMm);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('present pdf: no 2d context');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#5f6368';
  ctx.font = `600 ${Math.round(c.height * 0.62)}px "Noto Sans JP", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, c.height / 2);
  return c.toDataURL('image/png');
}

async function rasterOf(source: PresentPdfSource, layout: PresentPdfLayout, device: PresentPdfInput['device']): Promise<Raster> {
  return source.kind === 'html' ? rasterHtml(source.srcdoc, layout, device) : rasterImage(source.dataUrl);
}

export async function renderPresentPdf(input: PresentPdfInput): Promise<void> {
  const sources = presentPdfSources(input);
  if (!sources.length) throw new Error('present pdf: no variants');
  await document.fonts?.ready;
  const layout = presentPdfLayout(input.device);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: layout.orientation, compress: true });
  let first = true;
  for (const source of sources) {
    const r = await rasterOf(source, layout, input.device);
    try {
      const pages = splitPages(r.heightPx, pageSliceHeight(layout, r.widthPx), pageOverlap(layout, r.widthPx));
      for (const [n, pg] of pages.entries()) {
        if (!first) pdf.addPage('a4', layout.orientation);
        first = false;
        const canvas = await r.slice(pg.y, pg.h);
        const hMm = (pg.h / r.widthPx) * layout.contentW;
        pdf.addImage(canvas.toDataURL('image/jpeg', JPEG_QUALITY), 'JPEG', layout.contentX, layout.contentY, layout.contentW, hMm);
        canvas.width = 0;
        canvas.height = 0;
        pdf.addImage(labelImage(presentPdfPageLabel(source.index, n + 1, pages.length), layout.contentW, layout.labelH), 'PNG', layout.contentX, layout.labelY, layout.contentW, layout.labelH);
      }
    } finally {
      r.dispose();
    }
  }
  pdf.save(presentPdfFileName(input));
}
