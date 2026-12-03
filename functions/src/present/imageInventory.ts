/**
 * 0.58.0 Before の画像の目録（docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md §5-3）。
 * - site.ts が組み立てた Before HTML（安全化・画像の埋め込み済み）の `<img src="data:image/…">` に `data-pid="n"` を付け、
 *   run.beforeImages（id・役割・寸法・文字数）を返す。画像の中身は動かさない（After の画面が ID を data URL に置き換える）
 * - 寸法は先頭のバイト（PNG IHDR / JPEG SOF / WebP VP8・VP8L・VP8X）。sharp は使わない（startPresentRun のメモリ・時間を増やさない）
 * - 対象は契約の isPresentAfterDataUrl（png・jpeg・webp の base64）を満たし、宣言の型と先頭のバイトが一致するものだけ。GIF・SVG は付けない
 * - L5/SEC5: 付ける前に、元からある data-pid / data-pimg / data-pbg を全部消す（ページ側の同名の属性と混ざらない）
 * - Stitch へ送るのは presentImageSummary（件数だけ）。この関数の戻り値をそのまま外へ出さない。何も記録しない
 */
import {
  PRESENT_AFTER_ATTRS,
  PRESENT_AFTER_LIMITS,
  isPresentAfterDataUrl,
  sniffImageMime,
  type PresentBeforeImage,
  type PresentImageRole,
} from '../ai/shared/presentContract';
import { ATTR_RE, LOGO_RE, STYLE_BLOCK_RE, TAG_RE, escAttr, parseAttrs } from './sanitize';

/** 寸法の解析で復号する base64 の文字数の上限（JPEG の SOF は EXIF の後ろにある。Before の 1 枚は 300 KB まで） */
const DIM_SCAN_CHARS = 512 * 1024;

export interface ImageDims {
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  w: number;
  h: number;
  /** 透過がありうる（PNG の色型 4/6 か tRNS・WebP の alpha） */
  alpha: boolean;
}

/** data URL（png・jpeg・webp の base64）の寸法。宣言の型と先頭のバイトが違う・読めないなら null */
export function dataUrlDims(dataUrl: string): ImageDims | null {
  if (!isPresentAfterDataUrl(dataUrl)) return null;
  const comma = dataUrl.indexOf(',');
  const declared = dataUrl.slice(5, dataUrl.indexOf(';'));
  let b64 = dataUrl.slice(comma + 1, comma + 1 + DIM_SCAN_CHARS);
  b64 = b64.slice(0, b64.length - (b64.length % 4));
  const b = Buffer.from(b64, 'base64');
  const mime = sniffImageMime(b);
  if (mime === null || mime !== declared) return null;
  try {
    if (mime === 'image/png') return pngDims(b);
    if (mime === 'image/jpeg') return jpegDims(b);
    return webpDims(b);
  } catch {
    return null;
  }
}

function pngDims(b: Buffer): ImageDims | null {
  if (b.length < 26 || b.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  let alpha = b[25] === 4 || b[25] === 6;
  // tRNS は IDAT より前（チャンクを順にたどる。読めた範囲だけ）
  for (let i = 8; !alpha && i + 8 <= b.length; ) {
    const len = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    if (type === 'tRNS') alpha = true;
    if (type === 'IDAT' || type === 'IEND') break;
    i += 12 + len;
  }
  return { mime: 'image/png', w, h, alpha };
}

function jpegDims(b: Buffer): ImageDims | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const mk = b[i + 1];
    if (mk === 0xff) {
      i++;
      continue;
    }
    // 長さを持たないマーカー（RSTn・SOI・EOI・TEM）
    if ((mk >= 0xd0 && mk <= 0xd9) || mk === 0x01) {
      i += 2;
      continue;
    }
    if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) {
      return { mime: 'image/jpeg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5), alpha: false };
    }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

function webpDims(b: Buffer): ImageDims | null {
  if (b.length < 30) return null;
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') {
    return { mime: 'image/webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), alpha: (b[20] & 0x10) !== 0 };
  }
  if (kind === 'VP8L') {
    const b0 = b[21], b1 = b[22], b2 = b[23], b3 = b[24];
    return { mime: 'image/webp', w: 1 + (((b1 & 0x3f) << 8) | b0), h: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)), alpha: (b3 & 0x10) !== 0 };
  }
  if (kind === 'VP8 ') {
    return { mime: 'image/webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, alpha: false };
  }
  return null;
}

interface Found {
  id: number;
  src: string;
  dims: ImageDims | null;
  /** alt・class・id・元の URL（hint）にロゴらしさ */
  logoCtx: boolean;
  inHeader: boolean;
  /** 表示の寸法（<img> の width・height 属性。両方が正の数のときだけ。無ければ null＝画像の寸法で見る） */
  shown?: { w: number; h: number } | null;
}

/** ロゴの形の判定に使う横縦比（表示の寸法を優先。12-03 レビュー F1a: 695x208 の画像を width=170 height=40 で出すロゴ） */
const shapeRatio = (f: Found): number => {
  const s = f.shown ?? f.dims;
  return s && s.w > 0 && s.h > 0 ? s.w / s.h : 0;
};

/** 属性の寸法（"170" / "170px"）。正の整数でなければ null */
const attrPx = (v: string | null | undefined): number | null => {
  const m = /^\s*(\d{1,5})(?:px)?\s*$/i.exec(v ?? '');
  const n = m ? Number(m[1]) : 0;
  return n > 0 ? n : null;
};

/**
 * 役割（スパイクの規則）。ロゴは 1 枚だけ: ロゴの文脈かつ header → ロゴの文脈 → header の中で文書の順に最初の横長（表示の横縦比 1.5 以上）。
 * header の外の横長はロゴにしない（12-03 レビュー F1c: キービジュアルの横長の文字画像をロゴと取り違えた。間違ったロゴより、ロゴ無しのほうがよい）
 */
export function classifyImages(found: readonly Found[]): Map<number, PresentImageRole> {
  const roles = new Map<number, PresentImageRole>();
  const sized = found.filter((f) => f.dims !== null && f.dims.w > 0 && f.dims.h > 0 && f.dims.w * f.dims.h <= PRESENT_AFTER_LIMITS.maxPixels);
  const logo = sized.find((f) => f.logoCtx && f.inHeader) ?? sized.find((f) => f.logoCtx) ?? sized.find((f) => f.inHeader && shapeRatio(f) >= 1.5);
  for (const f of found) {
    const d = f.dims;
    if (!sized.includes(f) || d === null) {
      roles.set(f.id, 'skip');
      continue;
    }
    const ar = d.w / d.h;
    const short = Math.min(d.w, d.h);
    if (f === logo) roles.set(f.id, 'logo');
    else if (d.alpha && short >= 200 && ar > 0.5 && ar < 2) roles.set(f.id, 'illustration');
    else if (short >= 300 && ar >= 1 / 3 && ar <= 3) roles.set(f.id, 'photo');
    else roles.set(f.id, 'skip');
  }
  return roles;
}

/** 閉じタグを持たない要素（header の中の祖先の追跡に積まない） */
const VOID_TAGS: ReadonlySet<string> = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

const P_ATTRS: ReadonlySet<string> = new Set(Object.values(PRESENT_AFTER_ATTRS));

/** 元からある data-pid / data-pimg / data-pbg を消したタグ（変えなければ元の文字列）。after 側でも使う */
export function stripPresentAttrs(html: string): string {
  return html.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string) => {
    if (close === '/' || !/data-p(?:id|img|bg)/i.test(attrStr)) return m;
    const attrs = parseAttrsKeep(attrStr).filter((a) => !P_ATTRS.has(a.name));
    return rebuildTag(rawName.toLowerCase(), attrs, selfClose);
  });
}

/** 元の属性の文字列（引用符の中身そのまま）と、読んだときの復号済みの値。値を変えていなければ元の文字列で書き戻す */
export interface KeptAttr {
  name: string;
  value: string | null;
  raw?: string;
  orig?: string | null;
}

/**
 * parseAttrs に元の文字列を添える（12-03 Codex round 2/3: decodeEntities の表に無い &copy; 等を、復号→逃がすで壊さない）。
 * 値を変えた属性（a.value !== a.orig）や新しく足した属性だけ escAttr で書く
 */
export function parseAttrsKeep(s: string): KeptAttr[] {
  const dec = parseAttrs(s);
  const raws = [...s.matchAll(ATTR_RE)].map((m) => m[2] ?? m[3] ?? m[4]);
  return dec.map((a, i) => ({ ...a, raw: raws[i], orig: a.value }));
}

/** 元の文字列は " で囲んで書く: & はそのまま（実体参照の意味を保つ）、" < > は同じ意味の参照へ */
const rawToDq = (raw: string) => raw.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function rebuildTag(name: string, attrs: readonly KeptAttr[], selfClose: string): string {
  const kept = attrs.map((a) => {
    if (a.value === null) return a.name;
    const v = a.raw !== undefined && a.value === a.orig ? rawToDq(a.raw) : escAttr(a.value);
    return `${a.name}="${v}"`;
  });
  return `<${name}${kept.length ? ' ' + kept.join(' ') : ''}${selfClose ? ' /' : ''}>`;
}

export interface AnnotateResult {
  html: string;
  images: PresentBeforeImage[];
}

/**
 * Before の HTML の <img src="data:image/(png|jpeg|webp)"> に data-pid を付ける（同じ src は同じ ID・最大 PRESENT_AFTER_LIMITS.maxImages 種類）。
 * logoHints: 取り込む前の URL がロゴらしかった data URL（site.ts が渡す。data URL 自体の文字列はロゴの判定に使わない）
 */
export function annotateBeforeImages(html: string, logoHints: ReadonlySet<string> = new Set()): AnnotateResult {
  const styles: string[] = [];
  let h = html.replace(STYLE_BLOCK_RE, (m) => {
    styles.push(m);
    return `\u0000S${styles.length - 1}\u0000`;
  });
  const header = /<header\b[\s\S]*?(<\/header\s*>|$)/i.exec(h);
  const inHeader = (at: number) => header !== null && at >= header.index && at < header.index + header[0].length;
  const bySrc = new Map<string, Found>();
  /** header の中の開いている要素（ロゴらしい class / id を持つか）。F1b: <h1 class="p-header__logo"><a><img></a></h1> */
  const open: { name: string; logo: boolean }[] = [];
  h = h.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string, offset: number) => {
    const name = rawName.toLowerCase();
    if (inHeader(offset)) {
      if (close === '/') {
        const at = open.map((e) => e.name).lastIndexOf(name);
        if (at >= 0) open.length = at;
      } else if (!selfClose && !VOID_TAGS.has(name)) {
        open.push({ name, logo: /\b(?:class|id)\s*=/i.test(attrStr) && parseAttrs(attrStr).some((a) => (a.name === 'class' || a.name === 'id') && a.value !== null && LOGO_RE.test(a.value)) });
      }
    } else if (open.length) open.length = 0;
    if (close === '/' || attrStr === '') return m;
    const hadP = /data-p(?:id|img|bg)/i.test(attrStr);
    if (name !== 'img' && !hadP) return m;
    const attrs = parseAttrsKeep(attrStr).filter((a) => !P_ATTRS.has(a.name));
    if (name !== 'img') return rebuildTag(name, attrs, selfClose);
    const src = attrs.find((a) => a.name === 'src')?.value ?? null;
    let f = src !== null ? bySrc.get(src) : undefined;
    if (src !== null && !f && bySrc.size < PRESENT_AFTER_LIMITS.maxImages && isPresentAfterDataUrl(src)) {
      const dims = dataUrlDims(src);
      if (dims !== null) {
        const here = inHeader(offset);
        const ctxLogo = attrs.some((a) => (a.name === 'alt' || a.name === 'class' || a.name === 'id') && a.value !== null && LOGO_RE.test(a.value)) || (here && open.some((e) => e.logo));
        const sw = attrPx(attrs.find((a) => a.name === 'width')?.value);
        const sh = attrPx(attrs.find((a) => a.name === 'height')?.value);
        f = { id: bySrc.size, src, dims, logoCtx: ctxLogo || logoHints.has(src), inHeader: here, shown: sw !== null && sh !== null ? { w: sw, h: sh } : null };
        bySrc.set(src, f);
      }
    } else if (f && !f.logoCtx) {
      // 同じ画像の 2 つ目以降の <img> のロゴの文脈も数える
      const here = inHeader(offset);
      f.logoCtx = attrs.some((a) => (a.name === 'alt' || a.name === 'class' || a.name === 'id') && a.value !== null && LOGO_RE.test(a.value)) || (here && open.some((e) => e.logo));
      f.inHeader ||= here;
    }
    if (!f) return hadP ? rebuildTag(name, attrs, selfClose) : m;
    // <img の直後に data-pid（属性の順は保つ）
    return rebuildTag(name, [{ name: PRESENT_AFTER_ATTRS.pid, value: String(f.id) }, ...attrs], selfClose);
  });
  h = h.replace(/\u0000S(\d+)\u0000/g, (_m, i: string) => styles[Number(i)]);
  const found = [...bySrc.values()];
  const roles = classifyImages(found);
  const images = found.map<PresentBeforeImage>((f) => ({ id: f.id, role: roles.get(f.id) ?? 'skip', w: f.dims?.w ?? 0, h: f.dims?.h ?? 0, bytes: f.src.length }));
  return { html: h, images };
}
