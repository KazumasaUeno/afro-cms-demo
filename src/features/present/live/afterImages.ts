/**
 * After（デザイン案）に今のサイトの画像を入れる（0.58.0 U2。docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md §5-9・§5-10）。
 * 純粋関数だけ（React・Firebase を import しない。tests/unit/presentAfterImages.test.mjs が直接 import する）。
 * - サーバー（functions）が役割の判定と枠への割り当てを済ませている。画面は ID を Before の data URL に置き換えるだけ
 * - Firestore から読んだ値は信用しない（L5/S8）: 属性名は完全一致、ID は run.beforeImages で使えるもの（presentUsableImageIds）だけ、
 *   src は isPresentAfterDataUrl を満たし、先頭のバイト（sniffImageMime）が宣言の種類と一致するものだけ
 * - 何か 1 つでも欠けたら null（画面は今のスクリーンショット表示のまま。エラーは出さない）
 * - 組み立てた HTML は iframe（sandbox="" ＋ 先頭に PRESENT_AFTER_CSP の meta。LiveFrame kind="after"）でだけ出す。アプリの DOM には入れない
 */
import {
  PRESENT_AFTER_ATTRS,
  PRESENT_AFTER_LIMITS,
  PRESENT_I2H_ATTRS,
  isPresentAfterDataUrl,
  isPresentBeforeImages,
  isPresentPhotoImageId,
  presentUsableImageIds,
  sniffImageMime,
  type PresentBeforeImage,
} from '@/shared/ai/presentContract';

/** presentApi の toRun: run.beforeImages は形を確かめたものだけ（違えば null = After はスクリーンショット表示。Firestore の値を信用しない） */
export const beforeImagesOf = (v: unknown): PresentBeforeImage[] | null => (isPresentBeforeImages(v) ? v : null);
/** presentApi の toVariant: variant.afterHtml は文字列で上限以内のものだけ（中身の検査と画像の差し替えは afterSrcDoc） */
export const afterHtmlOf = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= PRESENT_AFTER_LIMITS.srcdocBytes ? v : null);

/** 開始タグ 1 つ（属性の位置つき。値は生の文字列＝実体参照は解かない） */
export interface Attr {
  /** 小文字にした属性名 */
  name: string;
  value: string;
  /** 値の引用符（引用符なし・値なしは ''） */
  quote: '"' | "'" | '';
  /** 属性全体（名前の先頭〜値の終わり）の位置 */
  start: number;
  end: number;
}
export interface Tag {
  name: string;
  start: number;
  /** `>` の次の位置 */
  end: number;
  attrs: Attr[];
  /** 属性を足す位置（`>` / `/>` の直前） */
  insertAt: number;
}

const isSpace = (ch: string): boolean => ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r' || ch === '\f';
const isNameStart = (ch: string): boolean => /[A-Za-z]/.test(ch);

/**
 * 開始タグを順に返す（HTML の字句の規則に沿った最小限の走査。正規表現で HTML 全体を解析しない）。
 * コメント・`</…>`・`<!…>` は飛ばす。style / script / textarea / title の中身はタグとして見ない（文字列の中の `<img` を拾わない）
 */
export function* scanTags(html: string): Generator<Tag> {
  const n = html.length;
  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0 || lt + 1 >= n) return;
    const next = html[lt + 1];
    if (html.startsWith('<!--', lt)) {
      const e = html.indexOf('-->', lt + 4);
      if (e < 0) return;
      i = e + 3;
      continue;
    }
    if (next === '!' || next === '?' || next === '/') {
      const e = html.indexOf('>', lt + 2);
      if (e < 0) return;
      i = e + 1;
      continue;
    }
    if (!isNameStart(next)) {
      i = lt + 1;
      continue;
    }
    let p = lt + 1;
    while (p < n && !isSpace(html[p]) && html[p] !== '>' && html[p] !== '/') p++;
    const name = html.slice(lt + 1, p).toLowerCase();
    const attrs: Attr[] = [];
    let insertAt = -1;
    while (p < n) {
      while (p < n && (isSpace(html[p]) || (html[p] === '/' && html[p + 1] !== '>'))) p++;
      if (p >= n) return;
      if (html[p] === '>') { insertAt = p; p++; break; }
      if (html[p] === '/' && html[p + 1] === '>') { insertAt = p; p += 2; break; }
      const aStart = p;
      while (p < n && !isSpace(html[p]) && html[p] !== '>' && html[p] !== '=' && !(html[p] === '/' && html[p + 1] === '>')) p++;
      const aName = html.slice(aStart, p).toLowerCase();
      let q = p;
      while (q < n && isSpace(html[q])) q++;
      let value = '';
      let aQuote: Attr['quote'] = '';
      if (html[q] === '=') {
        q++;
        while (q < n && isSpace(html[q])) q++;
        const quote = html[q];
        if (quote === '"' || quote === "'") {
          const e = html.indexOf(quote, q + 1);
          if (e < 0) return;
          value = html.slice(q + 1, e);
          aQuote = quote;
          p = e + 1;
        } else {
          const vs = q;
          while (q < n && !isSpace(html[q]) && html[q] !== '>') q++;
          value = html.slice(vs, q);
          p = q;
        }
      }
      attrs.push({ name: aName, value, quote: aQuote, start: aStart, end: p });
    }
    if (insertAt < 0) return;
    yield { name, start: lt, end: p, attrs, insertAt };
    i = p;
    // 中身を文字として扱う要素は、閉じタグまで飛ばす
    if (name === 'style' || name === 'script' || name === 'textarea' || name === 'title') {
      const re = new RegExp(`</${name}`, 'gi');
      re.lastIndex = p;
      const close = re.exec(html);
      if (!close) return;
      i = close.index;
    }
  }
}

export const attrOf = (t: Tag, name: string): Attr | undefined => t.attrs.find((a) => a.name === name);

/** 属性の値の ID（10 進の整数だけ。"" や "01x" は使わない） */
function idOf(v: string | undefined): number | null {
  if (v === undefined || !/^\d{1,4}$/.test(v)) return null;
  return Number(v);
}

const DATA_URL_MIME_RE = /^data:(image\/(?:png|jpeg|webp));base64,/;

/** data URL の先頭のバイトが宣言の種類と一致するか（S8: 形の検査に加えて中身でも確かめる） */
export function sniffDataUrl(src: string): boolean {
  if (!isPresentAfterDataUrl(src)) return false;
  const m = DATA_URL_MIME_RE.exec(src);
  if (!m) return false;
  const head = src.slice(m[0].length, m[0].length + 16);
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(head.slice(0, head.length - (head.length % 4))), (ch) => ch.charCodeAt(0));
  } catch {
    return false;
  }
  return sniffImageMime(bytes) === m[1];
}

/**
 * Before HTML の `<img data-pid="n" src="data:…">` から ID → data URL の表を作る。
 * usable（run.beforeImages で使える ID）に無い・src が検査に通らない・同じ ID に違う src があるものは入れない
 */
export function beforeImageTable(beforeHtml: string, usable: ReadonlySet<number>): Map<number, string> {
  const out = new Map<number, string>();
  const bad = new Set<number>();
  for (const t of scanTags(beforeHtml)) {
    if (t.name !== 'img') continue;
    const id = idOf(attrOf(t, PRESENT_AFTER_ATTRS.pid)?.value);
    if (id === null || !usable.has(id) || bad.has(id)) continue;
    const src = attrOf(t, 'src')?.value ?? '';
    if (!sniffDataUrl(src)) continue;
    const prev = out.get(id);
    if (prev !== undefined && prev !== src) {
      out.delete(id);
      bad.add(id);
      continue;
    }
    out.set(id, src);
  }
  return out;
}

export interface AfterView {
  /** 画像を入れた After の HTML（CSP meta は LiveFrame kind="after" が frameSrcDoc で先頭に入れる） */
  html: string;
  /** 今のサイトの画像に置き換えた枠の数 */
  swapped: number;
  /** 画像の枠（data-pimg / data-pbg）の数 */
  slots: number;
  /** 0.69.0 image2html: サーバーが埋めた AI の写真（img[data-i2h-crop] ＋ 検査に通る data:image）の数。swapped には含めない */
  crops: number;
}

/** 0.69.0: 埋め込み済みの AI の写真（data-i2h-crop ＋ 先頭のバイトが宣言どおりの data:image）の数。コメント・style/script の中は scanTags が飛ばす */
export function countEmbeddedCrops(afterHtml: string): number {
  if (!afterHtml.includes(PRESENT_I2H_ATTRS.crop)) return 0;
  let n = 0;
  for (const t of scanTags(afterHtml)) {
    if (t.name === 'img' && attrOf(t, PRESENT_I2H_ATTRS.crop) && sniffDataUrl(attrOf(t, 'src')?.value ?? '')) n++;
  }
  return n;
}

/** サーバーが背景の画像の位置に置く印（functions/src/present/afterHtml.ts の PBG_TOKEN。グラデーション等の他の層はそのまま） */
const PBG_PLACEHOLDER_RE = /url\(\s*data:,\s*\)/gi;

/** 末尾に宣言を足すとき ; が要るか（末尾の ; が &quot; 等の実体参照の一部なら要る） */
export const needsSemicolon = (style: string): boolean => style.length > 0 && (!style.endsWith(';') || /&#?[A-Za-z0-9]+;$/.test(style));

/**
 * data-pbg の style の新しい属性。値は生の文字列（実体参照は解かない＝ &quot; 等をそのまま残す）のまま、
 * 印 url(data:,) だけを画像に置き換える（印が無い古い形は末尾に background-image を足す）。
 * 入れる url は &quot; で囲む（二重・一重どちらの引用符の属性でも閉じない。data URL は検査済みで引用符・& を含まない）
 */
export function pbgStyleAttr(raw: string | undefined, quote: '"' | "'" | '', src: string): string {
  const url = `url(&quot;${src}&quot;)`;
  const prev = (raw ?? '').trim();
  PBG_PLACEHOLDER_RE.lastIndex = 0;
  const value = PBG_PLACEHOLDER_RE.test(prev)
    ? prev.replace(PBG_PLACEHOLDER_RE, () => url)
    : `${prev}${needsSemicolon(prev) ? ';' : ''}background-image:${url}`;
  // 引用符なしの値には引用符が無いので、二重引用符で囲んでよい
  const q = quote || '"';
  return `style=${q}${value}${q}`;
}

/**
 * 画面に出すプレースホルダーの src（1x1 の透明な PNG）。
 * サーバーの印 PRESENT_AFTER_PLACEHOLDER_SRC（data:,）は読み込みに失敗するため、Chrome が壊れた画像のアイコンを出す（0.58.0 受入 C1）。
 * isPresentAfterDataUrl と sniffImageMime を満たす（tests/unit/presentAfterImages.test.mjs）
 */
export const AFTER_PLACEHOLDER_IMG_SRC =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=';
/** プレースホルダーの枠の背景（サーバーの CSS img[data-pimg][src="data:,"] と同じ色。src を変えるとその CSS が当たらないため style に入れる） */
export const AFTER_PLACEHOLDER_BG = 'background-color:#e5e7eb';

/**
 * プレースホルダーの img の style の新しい属性。値は生の文字列のまま（実体参照は解かない。C2 と同じ扱い）、末尾に背景色を足す
 */
export function placeholderStyleAttr(raw: string | undefined, quote: '"' | "'" | ''): string {
  const prev = (raw ?? '').trim();
  const q = quote || '"';
  return `style=${q}${prev}${needsSemicolon(prev) ? ';' : ''}${AFTER_PLACEHOLDER_BG}${q}`;
}

/**
 * 0.66.0 自由設計の写真（docs/design/PLAN_0.66.0_PRESENT_FREE_DESIGN_PHOTOS.md §2）。
 * images = presentPhotoImages(run.photos)（id = 9000 + slot）、srcs = id → data URL（presentParts/photo-{slot} から画面が作る）
 */
export interface AfterPhotos {
  images: PresentBeforeImage[];
  srcs: ReadonlyMap<number, string>;
}

const hasBeforeParts = (beforeHtml: unknown, beforeImages: unknown): boolean =>
  typeof beforeHtml === 'string' && beforeHtml.length > 0 && isPresentBeforeImages(beforeImages);

/** 写真の ID → data URL（目録にある写真の ID で、先頭のバイトが宣言と一致するものだけ。Firestore の値を信用しない） */
export function photoImageTable(photos: AfterPhotos | null | undefined): Map<number, string> {
  const out = new Map<number, string>();
  if (!photos) return out;
  for (const img of photos.images) {
    if (!isPresentPhotoImageId(img.id) || img.w <= 0 || img.h <= 0 || img.w * img.h > PRESENT_AFTER_LIMITS.maxPixels) continue;
    const src = photos.srcs.get(img.id);
    if (src !== undefined && sniffDataUrl(src)) out.set(img.id, src);
  }
  return out;
}

/** useMemo の依存に使う写真の鍵（ID と src の長さ。src そのものは数 MB になりうるので並べない） */
export const afterPhotosKey = (photos: AfterPhotos | null | undefined): string =>
  photos ? photos.images.map((i) => `${i.id}:${i.role}:${photos.srcs.get(i.id)?.length ?? 0}`).join(',') : '';

/**
 * After の HTML に Before の画像を入れる（§5-9）。
 * - `<img data-pimg="n">`: 表にあれば src を data URL に、無ければ（`data-pimg=""` も）AFTER_PLACEHOLDER_IMG_SRC ＋ style に AFTER_PLACEHOLDER_BG。
 *   srcset / sizes は消す（src より優先されるため）。afterHtml の印 data:, は srcdoc に残さない（壊れた画像のアイコンが出る）
 * - `data-pbg="n"`（CSS の背景）: 表にあれば style の印 url(data:,) だけを画像に置き換える（グラデーション等の層は残す。印が無ければ末尾に足す）。`data-pbg=""` は触らない
 * - 1 枚を使う回数は PRESENT_AFTER_LIMITS.photoUses まで、全体が srcdocBytes を超えるなら残りの枠はプレースホルダー
 * 0.66.0: photos（お客様の写真。ID 9000+slot）を同じ表に足す。Before が無くても写真があれば組み立てる。
 * 何か欠けたら null（スクリーンショット表示）。afterHtml に `<script` があれば使わない（サーバーで消しているはず。多重の防御）
 */
export function afterSrcDoc(afterHtml: unknown, beforeHtml: unknown, beforeImages: unknown, photos?: AfterPhotos | null): AfterView | null {
  if (typeof afterHtml !== 'string' || afterHtml.length === 0 || afterHtml.length > PRESENT_AFTER_LIMITS.srcdocBytes) return null;
  if (/<script\b/i.test(afterHtml)) return null;
  // 0.66.0: Before（HTML と目録）が無い（新設）・壊れていても、お客様の写真が 1 枚でもあれば組み立てる
  const before = typeof beforeHtml === 'string' && beforeHtml.length > 0 && isPresentBeforeImages(beforeImages);
  const own = photoImageTable(photos);
  const crops = countEmbeddedCrops(afterHtml);
  if (!before && own.size === 0 && crops === 0) return null;
  const table = before ? beforeImageTable(beforeHtml, presentUsableImageIds(beforeImages)) : new Map<number, string>();
  for (const [id, src] of own) table.set(id, src);
  const uses = new Map<number, number>();
  let budget = PRESENT_AFTER_LIMITS.srcdocBytes - afterHtml.length - 512;
  let swapped = 0;
  let slots = 0;
  /** 置き換え（位置の昇順。最後に後ろから当てる） */
  const edits: { start: number; end: number; text: string }[] = [];
  const take = (id: number | null): string | null => {
    if (id === null) return null;
    const src = table.get(id);
    if (!src) return null;
    const used = uses.get(id) ?? 0;
    if (used >= PRESENT_AFTER_LIMITS.photoUses || src.length > budget) return null;
    uses.set(id, used + 1);
    budget -= src.length;
    swapped++;
    return src;
  };
  for (const t of scanTags(afterHtml)) {
    const pimg = attrOf(t, PRESENT_AFTER_ATTRS.pimg);
    const pbg = attrOf(t, PRESENT_AFTER_ATTRS.pbg);
    if (t.name === 'img' && pimg) {
      slots++;
      const site = take(idOf(pimg.value));
      for (const a of t.attrs) if (a.name === 'src' || a.name === 'srcset' || a.name === 'sizes') edits.push({ start: a.start, end: a.end, text: '' });
      edits.push({ start: t.insertAt, end: t.insertAt, text: ` src="${site ?? AFTER_PLACEHOLDER_IMG_SRC}"` });
      if (!site) {
        const style = attrOf(t, 'style');
        if (style) edits.push({ start: style.start, end: style.end, text: placeholderStyleAttr(style.value, style.quote) });
        else edits.push({ start: t.insertAt, end: t.insertAt, text: ` ${placeholderStyleAttr(undefined, '')}` });
      }
    } else if (pbg) {
      slots++;
      const src = take(idOf(pbg.value));
      if (!src) continue;
      const style = attrOf(t, 'style');
      // style はその場で置き換える（他の層・background-size 等と、元の実体参照をそのまま残す）
      if (style) edits.push({ start: style.start, end: style.end, text: pbgStyleAttr(style.value, style.quote, src) });
      else edits.push({ start: t.insertAt, end: t.insertAt, text: ` ${pbgStyleAttr(undefined, '', src)}` });
    }
  }
  if (slots === 0) return { html: afterHtml, swapped: 0, slots: 0, crops };
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let html = '';
  let at = 0;
  for (const e of edits) {
    html += afterHtml.slice(at, e.start) + e.text;
    at = e.end;
  }
  html += afterHtml.slice(at);
  if (html.length > PRESENT_AFTER_LIMITS.srcdocBytes) return null;
  return { html, swapped, slots, crops };
}

/**
 * 差し替えの材料がそろっていそうか（全画面の前後・ボタンの可否に使う軽い判定。組み立ては表示する案だけ）
 */
export function hasAfterParts(afterHtml: unknown, beforeHtml: unknown, beforeImages: unknown, photos?: AfterPhotos | null): boolean {
  return typeof afterHtml === 'string' && afterHtml.length > 0 && (hasBeforeParts(beforeHtml, beforeImages) || (photos?.srcs.size ?? 0) > 0 || afterHtml.includes(PRESENT_I2H_ATTRS.crop));
}

/**
 * 画面の After に出す HTML（0.59.0。2026-12-04 lead 決定）: 組み立てられて、今のサイトの画像を 1 枚以上入れられたときだけ。
 * 1 枚も入らない（swapped=0）案は灰色の枠だらけになるので出さず、Stitch のスクリーンショットにする
 */
export function shownAfterView(view: AfterView | null): AfterView | null {
  // 0.69.0: image2html の AI の写真（埋め込み済み）だけのページも出す（スクリーンショットに戻すと CSS のアニメーションが失われる）
  return view && (view.swapped > 0 || view.crops > 0) ? view : null;
}

/**
 * 2026-12-16 ユーザー依頼: 画面で見えている案（写真を埋め込んだ After）を、そのまま 1 ファイルの HTML で渡す。
 * 中身は afterSrcDoc の結果そのもの（script なし・外部の参照なし・先頭の CSP meta もそのまま）。ファイル名は「ホスト-案N(-スマホ).html」
 */
export function afterDownloadName(host: string | null | undefined, index: number, mobile: boolean): string {
  const h = (host ?? '').toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '').slice(0, 60) || 'proposal';
  return `${h}-案${index + 1}${mobile ? '-スマホ' : ''}.html`;
}

/** After の描画幅（U-3: brief.device が mobile なら Stitch は MOBILE で作る。stitch.ts stitchDeviceType） */
export const AFTER_MOBILE_WIDTH = 390;

/** After の iframe の title に添える語（0.59.0: 「元のデザイン」との切り替えはなくした。2026-12-04 ユーザー指示） */
export const AFTER_TEXT = {
  site: '今のサイトの画像',
} as const;
