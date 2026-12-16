/**
 * ライブ提案の PDF の中身と割り付けを決める純粋関数（PRESENT_LIVE_PLAN AC6・§7。2026-12-08 ユーザー決定で中身を変更）。
 * - PDF は 3 案の After だけ（表紙・ヒアリング要約・気づき・AIチェック・次の一歩は入れない）。作成できなかった案は飛ばす（空のページを作らない）
 * - After は画面と同じもの: 今のサイトの画像を入れた HTML（afterImages.ts の afterSrcDoc → shownAfterView → frameSrcDoc の CSP meta）。
 *   画面がスクリーンショットに戻る案（shownAfterView が null）は PDF も Stitch のスクリーンショット。どちらも無い案は飛ばす
 * - 縦に長い After は縮めずに A4 の複数ページに分ける（読める大きさ）。スマホ向けは A4 縦・パソコン向けは A4 横
 * - 各案の 1 ページ目の上に、その案の説明（brief.directions[index]。画面の「After：案N」の横と同じ文）を省略せずに入れ、その分 After を下げる
 * - 0.66.0: 自由設計（自由記述・写真の使い方）があれば、3 案の後ろに文字だけのページを足す（画像は入れない。無い run の PDF は今まで通り）
 * - 描画（隔離した iframe → html2canvas-pro → jsPDF）は presentPdfRender.ts。ここは DOM を使わないので単体テストできる
 */
import { PRESENT_SITE_TYPE_LABELS, PRESENT_SIZE_LIMITS, isPresentSiteType, sniffImageMime, type PresentPhotoKind, type PresentRunKind, type PresentSiteType, type PresentVariantIndex } from '@/shared/ai/presentContract';
import { AFTER_MOBILE_WIDTH, afterSrcDoc, shownAfterView, type AfterPhotos } from '../afterImages';
import { frameSrcDoc } from '../presentLiveModel';
import { hotspotsOf } from '../showcase/showcaseModel';

/** パソコン向けの After を描く幅（LiveFrame.tsx の BEFORE_DESKTOP_WIDTH と同じ。LiveFrame は React を読むのでここでは値を持つ。テストで一致を確かめる） */
export const PDF_DESKTOP_WIDTH = 1280;

/** 1 案（UI が presentVariants と presentBlobs の塊をつないで渡す） */
export interface PresentPdfVariant {
  index: PresentVariantIndex;
  /** 作成できたか（status === 'ready'） */
  ok: boolean;
  /** After の HTML（画像は ID だけ。afterSrcDoc で今のサイトの画像を入れる）。無ければ null */
  afterHtml: string | null;
  /** スクリーンショットの生のバイト（塊をつないだもの）。After の HTML が出せないときに使う */
  screenshot: Uint8Array | null;
  /** その案の説明（brief.directions[index]。画面の After の見出しと同じ文。2026-12-15: brief.rationales があれば改行して「なぜこのデザインにしたか：…」を足す）。無ければ null */
  description: string | null;
  /** 0.66.0: できたスマホ案（brief.device が both のときだけ。無い＝今までどおり PC 案だけ）。PC の After の後ろに A4 縦・390px で入れる */
  mobile?: { afterHtml: string | null; screenshot: Uint8Array | null };
}

export interface PresentPdfInput {
  /** 表示用のホスト名（ファイル名） */
  targetHost: string | null;
  /** run の作成時刻（epoch ミリ秒。ファイル名の日付） */
  createdAt: number;
  /** After を描く幅（画面と同じ。brief.device が mobile なら 390px） */
  device: 'mobile' | 'desktop';
  /** After の材料（画面の afterPartsOf と同じ） */
  beforeHtml: string | null;
  beforeImages: unknown;
  /** 0.66.0: お客様の写真（画面の afterPartsOf と同じ。無ければ Before だけ） */
  photos?: AfterPhotos | null;
  /** 3 案（index の順でなくてよい） */
  variants: PresentPdfVariant[];
  /** 0.63.0: 新設の run だけ 'new'（無い＝リニューアル。ファイル名を「新設-{種類}」にする） */
  kind?: PresentRunKind;
  /** 0.63.0: 新設のサイトの種類（ファイル名） */
  siteType?: PresentSiteType | null;
  /** 0.66.0: ヒアリングの自由設計の自由記述（無い・空＝ページを足さない） */
  freeDesign?: string | null;
  /** 0.66.0: 写真の種類と使い方（slot 順。画像は入れない） */
  photoUses?: { kind: PresentPhotoKind; usage: string }[];
}

/** PDF の 1 案の元（画面の After と同じ HTML か、スクリーンショット） */
export type PresentPdfSource = (
  /** fallbackDataUrl: HTML を描けなかったときに使うその案のスクリーンショット（無ければ飛ばす） */
  | { index: PresentVariantIndex; kind: 'html'; srcdoc: string; fallbackDataUrl: string | null; description: string }
  | { index: PresentVariantIndex; kind: 'image'; dataUrl: string; description: string }
) & {
  /** 0.66.0: スマホ案のときだけ 'mobile'（A4 縦・390px・ラベル「案N（スマホ）」）。無い＝input.device の割り付け */
  device?: 'mobile';
};

/**
 * 0.71.0: 改善ポイント（afterHtml の data-hs。番号・見出し・理由）を、その案の説明の下に文字で足す（位置の画像は入れない）。
 * 説明は canvas の fillText で描く（HTML に埋め込まない）ので、値は HTML として解釈されない。無ければ空
 */
export function presentPdfHotspotText(afterHtml: string | null | undefined): string {
  const spots = hotspotsOf(afterHtml);
  if (spots.length === 0) return '';
  return ['改善ポイント', ...spots.map((s) => `${s.n}. ${s.title}${s.reason ? `：${s.reason}` : ''}`)].join('\n');
}

/** PDF が作れなかったときの文言（AC18。画面は「もう一度」と並べる） */
export const PRESENT_PDF_ERROR_MESSAGE = 'PDFを作成できませんでした。もう一度お試しください。';

/** 1 案あたりのページの上限（極端に長い HTML でメモリを使い切らない。超えた分は入れない） */
export const PRESENT_PDF_MAX_PAGES_PER_VARIANT = 20;

/** バイト列 → base64（大きい画像でも引数の上限を超えないよう塊で変換） */
export function bytesToBase64(b: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** 画像のバイト → data URL。先頭のバイトが PNG / JPEG / WebP でない・空・上限超は null（§7） */
export function imageDataUrl(b: Uint8Array | null | undefined): string | null {
  if (!(b instanceof Uint8Array) || b.length === 0 || b.length > PRESENT_SIZE_LIMITS.imageBytes) return null;
  const mime = sniffImageMime(b);
  return mime ? `data:${mime};base64,${bytesToBase64(b)}` : null;
}

/**
 * PDF に入れる案（案1→案3 の順）。画面の AfterDesign と同じ判定:
 * shownAfterView(afterSrcDoc(...)) があればその HTML（LiveFrame kind="after" と同じ frameSrcDoc の CSP meta つき）、
 * 無ければスクリーンショット。作成できなかった案・どちらも無い案は入れない
 */
export function presentPdfSources(input: PresentPdfInput): PresentPdfSource[] {
  const out: PresentPdfSource[] = [];
  for (const i of [0, 1, 2] as const) {
    const v = input.variants.find((x) => x.index === i);
    if (!v) continue;
    const baseDescription = typeof v.description === 'string' ? v.description.trim() : '';
    const push = (afterHtml: string | null, shot: Uint8Array | null, extra: Pick<PresentPdfSource, 'device'>) => {
      const hs = presentPdfHotspotText(afterHtml);
      const description = hs ? (baseDescription ? `${baseDescription}\n${hs}` : hs) : baseDescription;
      const view = shownAfterView(afterSrcDoc(afterHtml, input.beforeHtml, input.beforeImages, input.photos));
      const dataUrl = imageDataUrl(shot);
      if (view) out.push({ index: i, kind: 'html', srcdoc: frameSrcDoc(view.html, 'after'), fallbackDataUrl: dataUrl, description, ...extra });
      else if (dataUrl) out.push({ index: i, kind: 'image', dataUrl, description, ...extra });
    };
    if (v.ok) push(v.afterHtml, v.screenshot, {});
    // 0.66.0: スマホ案は PC の後ろ（同じ写真・同じ画像の材料。説明も同じ文。PC 案が失敗していてもできたスマホ案は入れる）
    if (v.mobile) push(v.mobile.afterHtml, v.mobile.screenshot, { device: 'mobile' });
  }
  return out;
}

/** ページの割り付け（mm）。スマホ向けは A4 縦に 105mm 幅（16px の本文が約 12pt）、パソコン向けは A4 横いっぱい（約 10pt） */
export interface PresentPdfLayout {
  orientation: 'portrait' | 'landscape';
  pageW: number;
  pageH: number;
  /** 画像を置く位置と幅（左右中央） */
  contentX: number;
  contentY: number;
  contentW: number;
  contentH: number;
  /** ラベル（案N p / q）の位置と高さ */
  labelY: number;
  labelH: number;
  /** HTML を描く幅（CSS px。画面と同じ） */
  renderWidth: number;
}

export function presentPdfLayout(device: PresentPdfInput['device']): PresentPdfLayout {
  if (device === 'mobile') {
    const contentW = 105;
    return { orientation: 'portrait', pageW: 210, pageH: 297, contentX: (210 - contentW) / 2, contentY: 16, contentW, contentH: 297 - 16 - 10, labelY: 6, labelH: 6, renderWidth: AFTER_MOBILE_WIDTH };
  }
  return { orientation: 'landscape', pageW: 297, pageH: 210, contentX: 10, contentY: 14, contentW: 277, contentH: 210 - 14 - 8, labelY: 5, labelH: 6, renderWidth: PDF_DESKTOP_WIDTH };
}

/** 会社ロゴの元の大きさ（public/afrofair-logo-vertical.webp。縦横比を保つ） */
export const PDF_LOGO_ASPECT = 299 / 172;
/** ロゴの高さ（mm）。ラベルの行（contentY の上）に収まる大きさ */
export const PDF_LOGO_H_MM = 10;

/**
 * 会社ロゴ（PDF の最初のページの左上。表紙は作らない決定のまま、1 ページ目の余白に置く）の位置（mm）と、ラベルを右へずらす位置。
 * ロゴは contentY より上（説明・After に重ならない）、ラベルはロゴの右
 */
export function presentPdfLogoBox(layout: Pick<PresentPdfLayout, 'contentX' | 'contentY' | 'contentW'>): { x: number; y: number; w: number; h: number; labelX: number; labelW: number } {
  const h = Math.min(PDF_LOGO_H_MM, layout.contentY - 3);
  const w = h * PDF_LOGO_ASPECT;
  const gap = 3;
  return { x: layout.contentX, y: 1.5, w, h, labelX: layout.contentX + w + gap, labelW: layout.contentW - w - gap };
}

/** 1 ページに入る高さ（元の画像の px。幅 widthPx の画像を contentW に合わせたとき contentH に入る分） */
export function pageSliceHeight(layout: Pick<PresentPdfLayout, 'contentW' | 'contentH'>, widthPx: number): number {
  return Math.max(1, Math.floor((layout.contentH / layout.contentW) * widthPx));
}

/** ページの境目で文字の行が切れても読めるよう、次のページの先頭に前のページの最後を少し重ねる（CSS px。画像は幅で換算） */
export const PRESENT_PDF_OVERLAP_PX = 32;

/** 幅 widthPx の画像での重なり（renderWidth の CSS px で PRESENT_PDF_OVERLAP_PX） */
export function pageOverlap(layout: Pick<PresentPdfLayout, 'renderWidth'>, widthPx: number): number {
  return Math.round((PRESENT_PDF_OVERLAP_PX * widthPx) / layout.renderWidth);
}

/**
 * 高さ totalPx の画像を 1 ページ slicePx ずつに分ける。2 ページ目からは overlapPx だけ前のページと重ねる（最後のページは残りだけ）。
 * 1 ページ目だけ firstSlicePx（説明の分だけ低い）にできる。重なりは各ページの高さの半分まで。
 * maxPages を超える分は入れない。例: (2500, 1000, 0) → [{y:0,h:1000},{y:1000,h:1000},{y:2000,h:500}]
 */
export function splitPages(totalPx: number, slicePx: number, overlapPx = 0, maxPages = PRESENT_PDF_MAX_PAGES_PER_VARIANT, firstSlicePx = slicePx): { y: number; h: number }[] {
  const total = Math.floor(totalPx);
  const slice = Math.floor(slicePx);
  if (!(total > 0) || !(slice > 0)) return [];
  const first = Math.floor(firstSlicePx) > 0 ? Math.min(Math.floor(firstSlicePx), slice) : slice;
  const want = Math.max(0, Math.floor(overlapPx) || 0);
  const out: { y: number; h: number }[] = [];
  for (let y = 0, s = first; out.length < maxPages; s = slice) {
    out.push({ y, h: Math.min(s, total - y) });
    if (y + s >= total) break;
    y += s - Math.min(want, Math.floor(s / 2));
  }
  return out;
}

/** 1pt（mm） */
export const PT_MM = 25.4 / 72;
/** 説明の文字（11pt。長くて After が狭くなりすぎるときは 8pt まで小さくする。8pt でも収まらない極端に長い説明だけ、入る行まで出して末尾を「…」にする） */
export const PRESENT_PDF_DESC = { fontPt: 11, minFontPt: 8, lineRatio: 1.6, gapMm: 4, minAfterMm: 60 } as const;

/** 行の頭に来てはいけない文字（句読点・閉じ括弧など。前の行の末にぶら下げる） */
const NO_LINE_START = new Set([...'、。，．,.・：；:;！？!?）)］]｝}」』】〉》〕”’ゝゞーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ…‥']);

/**
 * 説明を幅 maxW に収まる行に分ける（日本語は 1 文字ずつ折り返す。英数字の語は途中で切らない（1 語が幅を超えるときだけ切る）。
 * 改行はそのまま行の区切り。句読点・閉じ括弧は行の頭に来ないよう前の行の末に残す）。measure は文字列の幅（maxW と同じ単位）。
 * DOM を使わないので単体テストできる（描画では canvas の measureText を渡す）
 */
export function wrapLines(text: string, maxW: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    // 英数字の語（と直後の空白）・それ以外は 1 文字ずつ
    const tokens = para.match(/[A-Za-z0-9][A-Za-z0-9'’\-_/.%&+#@]*\s*|[\s\S]/gu) ?? [];
    let line = '';
    const push = () => { out.push(line.trimEnd()); line = ''; };
    for (const tk of tokens) {
      if (!line && /^\s+$/.test(tk)) continue;
      if (measure(line + tk.trimEnd()) <= maxW || (line && NO_LINE_START.has(tk[0]))) { line += tk; continue; }
      if (line) push();
      if (/^\s+$/.test(tk)) continue;
      if (measure(tk.trimEnd()) <= maxW) { line = tk; continue; }
      // 1 語が幅より長い: 1 文字ずつ
      for (const ch of tk) {
        if (line && measure(line + ch) > maxW && !NO_LINE_START.has(ch)) push();
        line += ch;
      }
    }
    if (line || !para.trim()) push();
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

/** 1 ページ目の説明の置き方（mm）と、その下に入る After の位置と高さ */
export interface PresentPdfDescBlock {
  lines: string[];
  fontMm: number;
  lineMm: number;
  /** 説明の位置と高さ（幅は layout.contentW） */
  y: number;
  h: number;
  /** 1 ページ目の After の位置と高さ（2 ページ目からは layout.contentY / contentH） */
  contentY: number;
  contentH: number;
  /** 8pt でも After が minAfterMm を下回るため、入る行までで切って末尾を「…」にしたか */
  truncated: boolean;
}

/**
 * 説明を 1 ページ目のラベルの下に置く。11pt で After が PRESENT_PDF_DESC.minAfterMm より狭くなるなら 1pt ずつ小さくする（8pt まで）。
 * 8pt でも収まらない極端に長い説明（目安 2,000 字超）は、After が minAfterMm 残る行数までで切り、最後の行の末尾を「…」にする（1 行は必ず出す。
 * 1 ページ目からはみ出さない）。説明が空なら null（After の位置は変えない）。measure(s, fontMm) は文字の幅（mm）
 */
export function presentPdfDescBlock(text: string, layout: Pick<PresentPdfLayout, 'contentW' | 'contentY' | 'contentH'>, measure: (s: string, fontMm: number) => number): PresentPdfDescBlock | null {
  const t = text.trim();
  if (!t) return null;
  const { fontPt, minFontPt, lineRatio, gapMm, minAfterMm } = PRESENT_PDF_DESC;
  let block: PresentPdfDescBlock | null = null;
  for (let pt = fontPt; pt >= minFontPt; pt -= 1) {
    const fontMm = pt * PT_MM;
    const lineMm = fontMm * lineRatio;
    // 句読点のぶら下げ（1 文字）が画像の右端で切れないよう、1 文字分狭く折り返す
    const lines = wrapLines(t, layout.contentW - fontMm, (s) => measure(s, fontMm));
    const h = lines.length * lineMm;
    // 説明と After の間は gapMm。After は最低 10mm（説明が極端に長くても 0 にしない）
    const contentH = Math.max(10, layout.contentH - h - gapMm);
    block = { lines, fontMm, lineMm, y: layout.contentY, h, contentY: layout.contentY + h + gapMm, contentH, truncated: false };
    if (layout.contentH - h - gapMm >= minAfterMm) return block;
  }
  if (!block) return null;
  // 8pt でも After が minAfterMm を下回る: 入る行数まで（最低 1 行）で切る
  const { fontMm, lineMm } = block;
  const maxLines = Math.max(1, Math.floor((layout.contentH - gapMm - minAfterMm) / lineMm + 1e-9));
  if (block.lines.length <= maxLines) return block;
  const maxW = layout.contentW - fontMm;
  const chars = [...block.lines[maxLines - 1]];
  while (chars.length && measure(chars.join('').trimEnd() + '…', fontMm) > maxW) chars.pop();
  const lines = [...block.lines.slice(0, maxLines - 1), chars.join('').trimEnd() + '…'];
  const h = lines.length * lineMm;
  return { lines, fontMm, lineMm, y: layout.contentY, h, contentY: layout.contentY + h + gapMm, contentH: Math.max(10, layout.contentH - h - gapMm), truncated: true };
}

/** 0.66.0 自由設計のページの見出し（ラベル） */
export const PRESENT_PDF_FREE_DESIGN_LABEL = 'ヒアリング：自由設計';
/** 自由設計のページの上限（10,000 字でも収まる数。超えた分は入れない） */
export const PRESENT_PDF_FREE_DESIGN_MAX_PAGES = 12;

/** 自由設計のページの本文（自由記述と写真の使い方の一覧。どちらも無ければ null＝ページを足さない） */
export function presentPdfFreeDesignText(input: Pick<PresentPdfInput, 'freeDesign' | 'photoUses'>): string | null {
  const text = (input.freeDesign ?? '').trim();
  const uses = input.photoUses ?? [];
  if (!text && uses.length === 0) return null;
  const parts: string[] = [];
  if (text) parts.push('■ 自由設計', text);
  if (uses.length) {
    if (parts.length) parts.push('');
    parts.push('■ 写真・ロゴの使い方');
    uses.forEach((u, i) => parts.push(`${i + 1}. ${u.kind === 'logo' ? 'ロゴ' : '写真'}：${u.usage.trim() || '（使い方の指定なし）'}`));
  }
  return parts.join('\n');
}

/** 自由設計の本文をページに分ける（11pt・説明と同じ行の高さ。1 ページ = contentH に入る行数）。本文が無ければ [] */
export function presentPdfTextPages(text: string | null, layout: Pick<PresentPdfLayout, 'contentW' | 'contentY' | 'contentH'>, measure: (s: string, fontMm: number) => number): PresentPdfDescBlock[] {
  if (!text || !text.trim()) return [];
  const fontMm = PRESENT_PDF_DESC.fontPt * PT_MM;
  const lineMm = fontMm * PRESENT_PDF_DESC.lineRatio;
  const lines = wrapLines(text, layout.contentW - fontMm, (s) => measure(s, fontMm));
  const per = Math.max(1, Math.floor(layout.contentH / lineMm + 1e-9));
  const out: PresentPdfDescBlock[] = [];
  for (let i = 0; i < lines.length && out.length < PRESENT_PDF_FREE_DESIGN_MAX_PAGES; i += per) {
    const page = lines.slice(i, i + per);
    const h = page.length * lineMm;
    out.push({ lines: page, fontMm, lineMm, y: layout.contentY, h, contentY: layout.contentY + h, contentH: 0, truncated: false });
  }
  return out;
}

/** 上限（maxPages）で途中までしか入らなかったか */
export function isTruncated(totalPx: number, pages: readonly { y: number; h: number }[]): boolean {
  const last = pages[pages.length - 1];
  return !!last && last.y + last.h < Math.floor(totalPx);
}

/** 各ページの小さなラベル（例: 「案1　2 / 5」）。上限で切った案は最後のページに「（以降省略）」 */
export function presentPdfPageLabel(index: PresentVariantIndex, page: number, pages: number, truncated = false, mobile = false): string {
  return `案${index + 1}${mobile ? '（スマホ）' : ''}　${page} / ${pages}${truncated && page === pages ? '（以降省略）' : ''}`;
}

/**
 * CSS のエスケープ（\75rl( 等）をほどく。危ないものを見つけるためだけに使う。
 * CSS の構文どおり、16 進のエスケープの後の空白は 1 つだけ食う（\r\n は 1 つの空白。\s? だと \r だけ食べて \n が残り、
 * `\75` ＋ \r\n ＋ `rl(` を url( と判定できない）
 */
const unescapeCss = (css: string) =>
  css.replace(/\\([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?/gi, (_, h: string) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff) || 0xfffd)).replace(/\\(.)/g, '$1');
/** data: 以外の url( ／ image-set( ／ @import（エスケープをほどいた後で判定） */
const CSS_RISK = /url\(\s*(?!['"]?\s*data:)|image-set\(|@import/i;
/**
 * CSS の外部参照を無効にする（CSP でも止まるが、描く前に外す二重の守り）。危ないものが無ければそのまま。
 * あればエスケープをほどいた文字列で url( / image-set( を未知の関数名に変えて宣言ごと無効にし、@import も無効にする。
 * ほどいた文字列をそのまま返さない（N-1）: `\3c /style\3e` が `</style>` になり、outerHTML → srcdoc で HTML として読み直されて
 * 消したはずの要素が戻る。返す前に `\` `<` `>` を CSS のエスケープに戻す（ブラウザがほどくと無効にした文字列と同じになり、
 * `</style` も新しいエスケープも作れない）
 */
export function neutralizeCss(css: string): string {
  const plain = unescapeCss(css);
  if (!CSS_RISK.test(plain)) return css;
  return plain
    .replace(/@import/gi, '@blocked-import')
    .replace(/(?:-webkit-)?image-set\(/gi, 'blocked-image-set(')
    .replace(/url\(\s*(?!['"]?\s*data:)/gi, 'blocked-url(')
    .replace(/[\\<>]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);
}

/**
 * その文書の中の要素で、イベントの listener が呼ばれるか（親が付けたものでも）。
 * WebKit（Safari）は script を止めた文書（sandbox に allow-scripts なし）では listener を一切呼ばない（Playwright WebKit で確認 2026-12-08）。
 * html2canvas-pro は複製用 iframe の load と画像の load を listener で待つので、そこで止まって PDF 全体が締め切りまで待たされる。
 * 呼ばれなければ描かずにスクリーンショットへ回す（presentPdfRender.ts）
 */
export function listenersRunIn(doc: Pick<Document, 'createElement'>): boolean {
  const el = doc.createElement('span');
  let ran = false;
  el.addEventListener('present-pdf-probe', () => { ran = true; });
  el.dispatchEvent(new Event('present-pdf-probe'));
  return ran;
}

/** ファイル名（ライブ提案_ホスト_yyyy-mm-dd.pdf。0.63.0 新設は ライブ提案_新設-{種類}_yyyy-mm-dd.pdf。OS で使えない文字は _） */
export function presentPdfFileName(input: Pick<PresentPdfInput, 'targetHost' | 'createdAt' | 'kind' | 'siteType'>): string {
  const d = new Date(input.createdAt).toLocaleDateString('sv-SE');
  const name = input.kind === 'new' ? (isPresentSiteType(input.siteType) ? `新設-${PRESENT_SITE_TYPE_LABELS[input.siteType]}` : '新設') : input.targetHost ?? 'URLなし';
  return `ライブ提案_${name}_${d}.pdf`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_');
}
