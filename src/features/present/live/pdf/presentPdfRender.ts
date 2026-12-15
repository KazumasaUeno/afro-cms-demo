import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas-pro';
import {
  isTruncated, listenersRunIn, neutralizeCss, pageOverlap, pageSliceHeight, presentPdfDescBlock, presentPdfFileName, presentPdfLayout, presentPdfLogoBox, presentPdfPageLabel, presentPdfSources, splitPages, PRESENT_PDF_FREE_DESIGN_LABEL, presentPdfFreeDesignText, presentPdfTextPages,
  PRESENT_PDF_MAX_PAGES_PER_VARIANT, type PresentPdfDescBlock, type PresentPdfInput, type PresentPdfLayout, type PresentPdfSource,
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
 * - WebKit（iPad の Safari）は sandbox で script を止めた文書の中の listener を呼ばず、html2canvas-pro が止まる。描く前に確かめ、
 *   呼ばれなければその案はスクリーンショットにする（listenersRunIn。sandbox を緩めて描かせることはしない）
 * - ラベル（案N p / q）と 1 ページ目の説明（brief.directions[index]）は jsPDF に日本語の書体が無いので canvas に描いて画像で置く。
 *   説明は折り返し（presentPdfDescBlock。8pt でも収まらない極端に長い説明だけ末尾を「…」）、その高さだけ 1 ページ目の After を下げて短くする（HTML もスクリーンショットも同じ）
 * - 失敗は例外で返す（画面が「もう一度」を出す。AC18）。後片付けは必ず行う
 */
const SCALE_MAX = 2;
/** 1 回の html2canvas で作る canvas の画素数の上限（iPad Safari の 16,777,216 より小さく） */
const MAX_CANVAS_AREA = 12_000_000;
/** 画面の高さ（vh を画面と同じくらいに解釈させる。iframe をページ全体の高さにすると 100vh の要素が伸びる） */
const VIEWPORT_H = { mobile: 844, desktop: 800 } as const;
const LOAD_TIMEOUT_MS = 15_000;
/** PDF 全体の締め切り（超えたら AC18 の文言。描画が止まったまま待たせない） */
const TOTAL_TIMEOUT_MS = 60_000;
const JPEG_QUALITY = 0.88;

const STRIP_SELECTOR = 'script,noscript,iframe,frame,frameset,object,embed,applet,link,base,meta[http-equiv],portal,template';
const isDataUrl = (v: string | null) => !!v && /^\s*data:/i.test(v);
/** 消す属性（on* は別に判定）。name・form は document の名前付きアクセスを上書きさせない（clobbering） */
const STRIP_ATTRS = new Set(['srcset', 'ping', 'name', 'form', 'background', 'formaction', 'action']);
/** href を持つと外部を読みうる要素（svg の use・feImage・image、a）。data: でも消す（image だけは data: を残す） */
const HREF_TAGS = new Set(['use', 'feimage', 'image', 'a']);

/** PDF 用に動きを止める style（head の最後に入れる。keyframes は from だけなので、止めると元の見た目＝最後の形になる） */
export const PDF_STILL_STYLE = '<style>*,*::before,*::after{animation:none!important;transition:none!important}</style>';

/**
 * 描く前の掃除（DOMParser の文書は script を動かさず、画像なども読み込まない）。
 * 注意: 描画用の iframe に allow-scripts を足すと、同一オリジンの文書で任意のコードが動く（Critical）。足さないこと
 */
export function rasterSafeHtml(srcdoc: string, cspMeta: string): string {
  const doc = new DOMParser().parseFromString(srcdoc, 'text/html');
  doc.querySelectorAll(STRIP_SELECTOR).forEach((el) => el.remove());
  doc.querySelectorAll('style').forEach((el) => { el.textContent = neutralizeCss(el.textContent ?? ''); });
  doc.querySelectorAll('*').forEach((el) => {
    const tag = el.localName.toLowerCase();
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on') || STRIP_ATTRS.has(n)) el.removeAttribute(a.name);
      else if (n === 'style') el.setAttribute('style', neutralizeCss(a.value));
      else if ((n === 'href' || n === 'xlink:href') && HREF_TAGS.has(tag) && !(tag === 'image' && isDataUrl(a.value))) el.removeAttribute(a.name);
      else if ((n === 'src' || n === 'poster' || n === 'data' || n === 'xlink:href') && !isDataUrl(a.value)) el.removeAttribute(a.name);
    }
  });
  doc.head.insertAdjacentHTML('afterbegin', cspMeta);
  // 動きを止めて最後の形で描く（2026-12-11 PDF の After が消えた・薄い）。After の動きは opacity:0 から始まり（afterPacks・afterHtml の pmotion）、
  // html2canvas-pro は複製した文書で動きを最初からやり直して描くので、始まりの透明な形が写る。scroll 連動（animation-timeline: view()）も画面外は透明のまま
  doc.head.insertAdjacentHTML('beforeend', PDF_STILL_STYLE);
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

function waitLoad(frame: HTMLIFrameElement): { done: Promise<void>; cancel: () => void } {
  let t = 0;
  const done = new Promise<void>((resolve, reject) => {
    t = window.setTimeout(() => reject(new Error('present pdf: frame load timeout')), LOAD_TIMEOUT_MS);
    frame.addEventListener('load', () => { window.clearTimeout(t); resolve(); }, { once: true });
  });
  return { done, cancel: () => window.clearTimeout(t) };
}

/**
 * 読み込んだ文書を描く前に確かめる（掃除が読み直しで崩れていないか。N-1 の二重の守り）。だめなら例外 → その案はスクリーンショット。
 * - 名前付きアクセスで document の性質が差し替えられていない（clobbering）: defaultView・images・documentElement・body・fonts が iframe の realm のもの
 * - 掃除で消したもの（[name]・[form]・STRIP_SELECTOR）が無い。残ってよいのは先頭に入れ直した CSP の meta 1 つだけ
 */
function assertCleanFrame(doc: Document, win: Window): void {
  const W = win as unknown as typeof globalThis;
  if (doc.defaultView !== win || !(doc.images instanceof (win as unknown as typeof globalThis).HTMLCollection)
    || !(doc.documentElement instanceof W.HTMLHtmlElement) || !(doc.body instanceof W.HTMLBodyElement)
    || (doc.fonts && !(typeof W.FontFaceSet === 'function' && doc.fonts instanceof W.FontFaceSet))) throw new Error('present pdf: frame document tampered');
  const left = [...doc.querySelectorAll(`[name],[form],${STRIP_SELECTOR}`)];
  const csp = doc.head?.firstElementChild;
  const cspOk = !!csp && csp.localName === 'meta' && csp.getAttribute('http-equiv')?.toLowerCase() === 'content-security-policy';
  if (!cspOk || left.length !== 1 || left[0] !== csp) throw new Error('present pdf: frame document not clean');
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
  try {
    frame.srcdoc = rasterSafeHtml(srcdoc, cspMetaOf(srcdoc));
    document.body.appendChild(frame);
    await loaded.done;
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !doc.documentElement || !win) throw new Error('present pdf: frame not readable');
    assertCleanFrame(doc, win);
    // WebKit は script を止めた文書で listener を呼ばない → html2canvas-pro が待ち続ける。描かずにスクリーンショットへ（renderPresentPdf の catch）
    if (!listenersRunIn(doc)) throw new Error('present pdf: frame events disabled');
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
    loaded.cancel();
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

/** 会社ロゴ（PNG の data URL。jsPDF は WebP を扱えない。読めなければ null＝ロゴ無しで続ける。PDF 自体は失敗させない） */
async function loadLogo(): Promise<string | null> {
  try {
    const img = new Image();
    img.src = `${import.meta.env.BASE_URL}afrofair-logo-vertical.webp`;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

const TEXT_PX_PER_MM = 8;
const TEXT_FONT = (weight: number, px: number) => `${weight} ${px}px "Noto Sans JP", sans-serif`;

/**
 * 説明の文字の書体を読み込む（Noto Sans JP は文字の範囲ごとに分かれていて、canvas では使う前に読み込まれない。
 * 読み込み前に測ると幅が狭く出て、描くときに右端で切れる（WebKit で確認 2026-12-08）。失敗しても続ける
 */
async function loadTextFont(text: string): Promise<void> {
  try { await document.fonts?.load(TEXT_FONT(400, 16), text); } catch { /* 代わりの書体で測って描く（同じ書体なので切れない） */ }
}

/** canvas で測った文字の幅（mm） */
function measureMm(): (s: string, fontMm: number) => number {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('present pdf: no 2d context');
  return (s, fontMm) => {
    ctx.font = TEXT_FONT(400, fontMm * TEXT_PX_PER_MM);
    return ctx.measureText(s).width / TEXT_PX_PER_MM;
  };
}

/** 説明の画像（幅 widthMm × block.h。1 行ずつ描く） */
function descImage(block: PresentPdfDescBlock, widthMm: number): string {
  const c = document.createElement('canvas');
  c.width = Math.round(widthMm * TEXT_PX_PER_MM);
  c.height = Math.max(1, Math.round(block.h * TEXT_PX_PER_MM));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('present pdf: no 2d context');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#202124';
  ctx.font = TEXT_FONT(400, block.fontMm * TEXT_PX_PER_MM);
  ctx.textBaseline = 'middle';
  const lineH = block.lineMm * TEXT_PX_PER_MM;
  // 最大幅を渡す（測ったときと書体がずれても右端で切れない。縮めて全文を出す）
  block.lines.forEach((line, i) => ctx.fillText(line, 0, lineH * i + lineH / 2, c.width));
  return c.toDataURL('image/png');
}

/** ラベルの画像（日本語の書体はアプリが読み込んだ Noto Sans JP） */
function labelImage(text: string, widthMm: number, heightMm: number): string {
  const pxPerMm = TEXT_PX_PER_MM;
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

/** 1 案のページ（JPEG の data URL と位置・高さ mm）。先に全部作ってから PDF に入れる（途中で失敗した案を半端に入れない）。1 ページ目は説明の分だけ After を下げる */
async function variantPages(source: PresentPdfSource, layout: PresentPdfLayout, device: PresentPdfInput['device'], check: () => void) {
  if (source.description) await loadTextFont(source.description);
  const desc = presentPdfDescBlock(source.description, layout, measureMm());
  const r = source.kind === 'html' ? await rasterHtml(source.srcdoc, layout, device) : await rasterImage(source.dataUrl);
  try {
    const slice = pageSliceHeight(layout, r.widthPx);
    const firstSlice = desc ? pageSliceHeight({ contentW: layout.contentW, contentH: desc.contentH }, r.widthPx) : slice;
    const pages = splitPages(r.heightPx, slice, pageOverlap(layout, r.widthPx), PRESENT_PDF_MAX_PAGES_PER_VARIANT, firstSlice);
    const truncated = isTruncated(r.heightPx, pages);
    const out: { jpeg: string; yMm: number; hMm: number; label: string; desc: { png: string; yMm: number; hMm: number } | null }[] = [];
    for (const [n, pg] of pages.entries()) {
      check();
      const canvas = await r.slice(pg.y, pg.h);
      out.push({
        jpeg: canvas.toDataURL('image/jpeg', JPEG_QUALITY),
        yMm: n === 0 && desc ? desc.contentY : layout.contentY,
        hMm: (pg.h / r.widthPx) * layout.contentW,
        label: presentPdfPageLabel(source.index, n + 1, pages.length, truncated, source.device === 'mobile'),
        desc: n === 0 && desc ? { png: descImage(desc, layout.contentW), yMm: desc.y, hMm: desc.h } : null,
      });
      canvas.width = 0;
      canvas.height = 0;
    }
    return out;
  } finally {
    r.dispose();
  }
}

/**
 * 案ごとに描く。HTML が描けなければその案のスクリーンショット、それも無ければ飛ばす。1 ページも無ければ失敗（AC18）。
 * 全体は TOTAL_TIMEOUT_MS まで（超えたら失敗。途中の案は check() で止める）
 */
export async function renderPresentPdf(input: PresentPdfInput): Promise<void> {
  const sources = presentPdfSources(input);
  if (!sources.length) throw new Error('present pdf: no variants');
  let timedOut = false;
  let timer = 0;
  const check = () => { if (timedOut) throw new Error('present pdf: timeout'); };
  const deadline = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => { timedOut = true; reject(new Error('present pdf: timeout')); }, TOTAL_TIMEOUT_MS);
  });
  const work = async () => {
    await document.fonts?.ready;
    const layout = presentPdfLayout(input.device);
    // 0.66.0: スマホ案のページは A4 縦・390px（PC 案と向きが違えばページごとに向きを変える）。最初のページの向きで PDF を作る
    const layoutOf = (src: PresentPdfSource) => (src.device === 'mobile' ? presentPdfLayout('mobile') : layout);
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: layoutOf(sources[0]).orientation, compress: true });
    const logo = await loadLogo();
    let count = 0;
    for (const source of sources) {
      check();
      const sl = layoutOf(source);
      const dev: PresentPdfInput['device'] = source.device ?? input.device;
      const logoBox = presentPdfLogoBox(sl);
      let pages: Awaited<ReturnType<typeof variantPages>> = [];
      try {
        pages = await variantPages(source, sl, dev, check);
      } catch (e) {
        if (timedOut) throw e;
        const shot = source.kind === 'html' ? source.fallbackDataUrl : null;
        if (shot) pages = await variantPages({ index: source.index, kind: 'image', dataUrl: shot, description: source.description, device: source.device }, sl, dev, check).catch(() => []);
      }
      for (const pg of pages) {
        check();
        if (count > 0) pdf.addPage('a4', sl.orientation);
        count += 1;
        pdf.addImage(pg.jpeg, 'JPEG', sl.contentX, pg.yMm, sl.contentW, pg.hMm);
        if (count === 1 && logo) {
          // 最初のページだけ左上に会社ロゴ。ラベルはロゴの右へ
          pdf.addImage(logo, 'PNG', logoBox.x, logoBox.y, logoBox.w, logoBox.h);
          pdf.addImage(labelImage(pg.label, logoBox.labelW, sl.labelH), 'PNG', logoBox.labelX, sl.labelY, logoBox.labelW, sl.labelH);
        } else {
          pdf.addImage(labelImage(pg.label, sl.contentW, sl.labelH), 'PNG', sl.contentX, sl.labelY, sl.contentW, sl.labelH);
        }
        if (pg.desc) pdf.addImage(pg.desc.png, 'PNG', sl.contentX, pg.desc.yMm, sl.contentW, pg.desc.hMm);
      }
    }
    if (count === 0) throw new Error('present pdf: no pages');
    // 0.66.0: 自由設計（文字だけ。3 案の後ろ。無ければ足さない）
    const freeText = presentPdfFreeDesignText(input);
    if (freeText) {
      await loadTextFont(freeText);
      const blocks = presentPdfTextPages(freeText, layout, measureMm());
      for (const [n, b] of blocks.entries()) {
        check();
        pdf.addPage('a4', layout.orientation);
        const label = blocks.length > 1 ? `${PRESENT_PDF_FREE_DESIGN_LABEL}（${n + 1}/${blocks.length}）` : PRESENT_PDF_FREE_DESIGN_LABEL;
        pdf.addImage(labelImage(label, layout.contentW, layout.labelH), 'PNG', layout.contentX, layout.labelY, layout.contentW, layout.labelH);
        pdf.addImage(descImage(b, layout.contentW), 'PNG', layout.contentX, b.y, layout.contentW, b.h);
      }
    }
    check();
    pdf.save(presentPdfFileName(input));
  };
  try {
    const running = work();
    running.catch(() => undefined); // 締め切りが先に来たときの後続の失敗は捨てる
    await Promise.race([running, deadline]);
  } finally {
    window.clearTimeout(timer);
  }
}
