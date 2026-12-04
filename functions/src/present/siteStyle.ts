/**
 * 0.59.0 C2 今のサイトの色と書体の種類（PLAN_0.59.0_RESEMBLANCE §5.2。規則だけ・LLM を使わない・新しい通信なし）。
 * - 入力: 取得・安全化済みの CSS（site.ts の usedSheets / usedStyleImports）＋ HTML の <style> の中身 ＋ style 属性（先頭から styleAttrs 個）。
 *   この順に、合計 PRESENT_SIZE_LIMITS.cssTotalBytes までだけ読む（<style> と style 属性も数える。超えた分は読まない。SE C2）
 * - 走査は添字で切る（{ } ; の位置からセレクタと宣言を slice する。セレクタを捕まえる正規表現は使わない。SE C2）
 * - ループの中で毎回 now() を見る（PRESENT_SITE_STYLE_LIMITS.deadlineMs。超えたらそこまでの集計で決める。SE C2）
 * - url(...) の中は丸ごと読み飛ばす（引用符の中の ) も含めて対応する ) まで。data: の SVG の fill 等を数えない。SE C3）。var(...) の中も数えない
 * - コメント（/* … *\/）はセレクタと宣言から外す（コメントの中の色を数えない。0.59.0 review）
 * - @media の条件に print か prefers-color-scheme（値は問わない）を含むブロックの中の色は数えない（印刷用・ダークモード用の色は画面の今の色ではない）。
 *   書体と、min-width 等ほかの @media の中は数える
 * - 色の種類は MAX_DISTINCT_COLORS まで。上限の後に初めて出た色は数えない（既に数えた色の重みは足す）
 * - 色は大文字の #RRGGBB だけを返す（PRESENT_SITE_STYLE_HEX_RE。返す前に isPresentSiteStyle を通す。SE C4）
 * - 書体は fontKind（sans / serif / rounded）だけ。書体名は持たない（Plan Review r1 F4）
 * - 例外を外へ投げない（失敗は null）。値だけを返し、セレクタ・URL・CSS の断片は持たない。この関数は何も記録しない
 */
import {
  PRESENT_SITE_STYLE_HEX_RE, PRESENT_SITE_STYLE_LIMITS, PRESENT_SIZE_LIMITS, isPresentSiteStyle,
  type PresentFontKind, type PresentSiteStyle,
} from '../ai/shared/presentContract';

export interface SiteStyleInput {
  html: string;
  cssTexts: string[];
  /** 締め切りの時計（既定 performance.now。テストで差し替える） */
  now?: () => number;
}

export type SiteStyleStatus = 'ok' | 'partial' | 'empty' | 'error';

/** 1 つの宣言の値をこの長さを超えたら読まない（1 回の処理の量を抑える） */
const MAX_VALUE_CHARS = 4_096;
/** セレクタは末尾のこの長さだけを見る */
const MAX_SELECTOR_CHARS = 1_024;
/** 集計する色の種類の上限（敵対的な入力で Map が膨らまないように） */
const MAX_DISTINCT_COLORS = 5_000;
/** 入れ子の深さの上限（これより深い中身は数えない） */
const MAX_DEPTH = 32;
/** 色の条件（HSL。§5.2-7） */
const PRIMARY_MIN_S = 0.25;
const PRIMARY_MIN_L = 0.15;
const PRIMARY_MAX_L = 0.85;
const ACCENT_MIN_HUE_DIFF = 30;

const clockNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

class Deadline extends Error {}

interface Tally {
  /** 全体の重み（primary / accent の候補） */
  all: Map<string, number>;
  /** color の宣言だけ（text の代わりを決める） */
  text: Map<string, number>;
  bodyBg: string | null;
  /** ページ全体を覆う入れ物（#container 等）の背景。body の背景より優先（body の上に塗られて見えるため） */
  wrapBg: string | null;
  bodyText: string | null;
  bodyFont: PresentFontKind | null;
  fonts: Map<PresentFontKind, number>;
  /** 数えた宣言（色か書体が取れたもの）の数 */
  decls: number;
}

// ---------------------------------------------------------------------------
// 色の正規化

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0').toUpperCase();
const rgbHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** 量指定子に上限を付けた数（SE C2） */
const NUM_RE = /^(-?\d{1,3}(?:\.\d{1,4})?|-?\.\d{1,4})(%|deg)?$/;

function parseNum(tok: string): { v: number; unit: string } | null {
  const m = NUM_RE.exec(tok);
  return m ? { v: Number(m[1]), unit: m[2] ?? '' } : null;
}

function alphaOf(tok: string | undefined): number | null {
  if (tok === undefined) return 1;
  const n = parseNum(tok);
  if (!n || n.unit === 'deg') return null;
  return n.unit === '%' ? n.v / 100 : n.v;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
}

/** rgb()/rgba()/hsl()/hsla() の中身 → #RRGGBB（α < 0.5・形が違うものは null） */
function fnColor(name: string, inner: string): string | null {
  const toks = inner.trim().split(/[\s,/]{1,8}/).filter((t) => t !== '');
  if (toks.length !== 3 && toks.length !== 4) return null;
  const a = alphaOf(toks[3]);
  if (a === null || a < 0.5) return null;
  if (name.startsWith('rgb')) {
    const ch: number[] = [];
    for (const t of toks.slice(0, 3)) {
      const n = parseNum(t);
      if (!n || n.unit === 'deg') return null;
      ch.push(n.unit === '%' ? n.v * 2.55 : n.v);
    }
    return rgbHex(ch[0], ch[1], ch[2]);
  }
  const h = parseNum(toks[0]);
  const s = parseNum(toks[1]);
  const l = parseNum(toks[2]);
  if (!h || h.unit === '%' || !s || s.unit === 'deg' || !l || l.unit === 'deg') return null;
  const [r, g, b] = hslToRgb(h.v, Math.min(1, Math.max(0, s.v / 100)), Math.min(1, Math.max(0, l.v / 100)));
  return rgbHex(r, g, b);
}

function hexColor(h: string): string | null {
  const x = h.toUpperCase();
  if (x.length === 3 || x.length === 4) {
    if (x.length === 4 && parseInt(x[3] + x[3], 16) / 255 < 0.5) return null;
    return `#${x[0]}${x[0]}${x[1]}${x[1]}${x[2]}${x[2]}`;
  }
  if (x.length === 6) return `#${x}`;
  if (x.length === 8) return parseInt(x.slice(6), 16) / 255 < 0.5 ? null : `#${x.slice(0, 6)}`;
  return null;
}

/** 名前の関数（url( / var( 等）の ( から対応する ) の次の添字（無ければ文字列の末尾） */
function skipParens(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 40) depth++;
    else if (c === 41 && --depth === 0) return i + 1;
    else if (c === 34 || c === 39) {
      const q = s.indexOf(s[i], i + 1);
      if (q < 0) return s.length;
      i = q;
    }
  }
  return s.length;
}

/** 値から url(...) と var(...) を丸ごと外す（SE C3） */
function stripSkippedFns(v: string): string {
  // ASCII だけを小文字にする（長さを変えない＝添字がずれない）
  const lower = v.replace(/[A-Z]/g, (c) => c.toLowerCase());
  let out = '';
  let pos = 0;
  for (;;) {
    const u = lower.indexOf('url(', pos);
    const w = lower.indexOf('var(', pos);
    const at = u < 0 ? w : w < 0 ? u : Math.min(u, w);
    if (at < 0) return out + v.slice(pos);
    out += v.slice(pos, at) + ' ';
    pos = skipParens(v, at + 3);
  }
}

const HEX_RE = /#([0-9a-fA-F]{3,8})(?![0-9a-zA-Z_-])/g;
const FN_RE = /\b(rgba?|hsla?)\(([^()]{1,80})\)/gi;
const NAMED_RE = /(?:^|[\s,])(white|black)(?=$|[\s,!])/gi;

/** 値の中の色（大文字 #RRGGBB・出てきた順） */
export function colorsInValue(value: string): string[] {
  const v = stripSkippedFns(value);
  const out: string[] = [];
  for (const m of v.matchAll(HEX_RE)) {
    const c = hexColor(m[1]);
    if (c) out.push(c);
  }
  for (const m of v.matchAll(FN_RE)) {
    const c = fnColor(m[1].toLowerCase(), m[2]);
    if (c) out.push(c);
  }
  for (const m of v.matchAll(NAMED_RE)) out.push(m[1].toLowerCase() === 'white' ? '#FFFFFF' : '#000000');
  return out;
}

export function hslOf(hex: string): { h: number; s: number; l: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return { h: (h + 360) % 360, s, l };
}

// ---------------------------------------------------------------------------
// 書体の種類

export function fontKindOf(value: string): PresentFontKind | null {
  const first = value.split(',')[0]?.trim().replace(/^["']|["']$/g, '').trim().toLowerCase() ?? '';
  if (first === '' || first.startsWith('var(') || first === 'inherit' || first === 'initial' || first === 'unset' || first === 'revert') return null;
  if (/rounded|丸ゴ|maru/.test(first)) return 'rounded';
  if (first === 'serif' || (!first.includes('sans') && /mincho|明朝|serif/.test(first))) return 'serif';
  return 'sans';
}

// ---------------------------------------------------------------------------
// 走査（添字で切る）

const ROOT_SEL_RE = /(?:^|[\s,>+~(])(?:body|html)(?![\w-])|:root/;
const KEY_SEL_RE = /(?:^|[\s,>+~(])(?:header|nav|button|h1|h2|a)(?![\w-])|\.(?:btn|cta)(?![\w])/;
/** セレクタの 1 項目がちょうど body / html（body::before・body p 等は含めない） */
const BODY_ITEM_RE = /^(?:html|body|html\s{1,4}body|html\s{0,4}>\s{0,4}body)$/;
/**
 * ページ全体を覆う入れ物（項目がちょうどこれ。子孫・疑似要素は含めない）。
 * main / #main は本文の枠でページ全体ではないので含めない（0.59.0 review）。#container は残す（aigran は body が灰色で #container がクリームを塗る）
 */
const WRAP_ITEM_RE = /^(?:body\s{0,4}>\s{0,4})?(?:div)?#(?:container|wrapper|wrap|page|app|root)$/;
const COLOR_PROPS = new Set(['color', 'background', 'background-color', 'fill']);
const BORDER_COLOR_RE = /^border(?:-(?:top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?-color$/;
/** 中の宣言を数えない at-rule（@media / @supports / @layer の中は数える） */
const SKIP_AT_RE = /^@(?:-[a-z]{1,8}-)?(?:font-face|keyframes|page|counter-style|property|font-feature-values|font-palette-values)\b/;

interface Block {
  /** 小文字のセレクタ（at-rule は null） */
  sel: string | null;
  skip: boolean;
  /** 色を数えない（@media print / prefers-color-scheme の中。入れ子に引き継ぐ） */
  noColor: boolean;
}

/** 色を数えない @media（条件に print か prefers-color-scheme を含む。値は問わない） */
const NO_COLOR_MEDIA_RE = /\bprint\b|prefers-color-scheme/;
const isNoColorMedia = (raw: string) => raw.startsWith('@media') && NO_COLOR_MEDIA_RE.test(raw);

/** コメント（/* … *\/）を空白 1 つにする（引用符の中は触らない。閉じないコメントは末尾まで外す） */
function stripComments(x: string): string {
  if (!x.includes('/*')) return x;
  let out = '';
  let pos = 0;
  for (let i = 0; i < x.length; i++) {
    const c = x.charCodeAt(i);
    if (c === 34 || c === 39) {
      const q = x.indexOf(x[i], i + 1);
      if (q < 0) break;
      i = q;
    } else if (c === 47 && x.charCodeAt(i + 1) === 42) {
      const e = x.indexOf('*/', i + 2);
      out += x.slice(pos, i) + ' ';
      if (e < 0) return out;
      pos = e + 2;
      i = e + 1;
    }
  }
  return out + x.slice(pos);
}

function addTally(m: Map<string, number>, c: string, w: number): void {
  const cur = m.get(c);
  if (cur !== undefined) m.set(c, cur + w);
  else if (m.size < MAX_DISTINCT_COLORS) m.set(c, w);
}

function processDecl(raw: string, sel: string, noColor: boolean, t: Tally): void {
  if (raw.length > MAX_VALUE_CHARS + 128) return;
  const decl = stripComments(raw);
  const colon = decl.indexOf(':');
  if (colon < 0 || colon > 128) return;
  const prop = decl.slice(0, colon).trim().toLowerCase();
  let value = decl.slice(colon + 1).trim();
  if (value === '') return;
  value = value.replace(/!\s{0,4}important\s{0,4}$/i, '').trim();
  const isRoot = ROOT_SEL_RE.test(sel);
  if (prop === 'font-family') {
    const k = fontKindOf(value);
    if (!k) return;
    t.decls++;
    if (isRoot && t.bodyFont === null) t.bodyFont = k;
    t.fonts.set(k, (t.fonts.get(k) ?? 0) + (isRoot ? 3 : 1));
    return;
  }
  const custom = prop.startsWith('--');
  if (noColor || (!custom && !COLOR_PROPS.has(prop) && !BORDER_COLOR_RE.test(prop))) return;
  const colors = colorsInValue(value);
  if (colors.length === 0) return;
  t.decls++;
  const w = isRoot ? 3 : KEY_SEL_RE.test(sel) ? 2 : 1;
  for (const c of colors) addTally(t.all, c, w);
  if (prop === 'color') addTally(t.text, colors[0], w);
  // body / html の背景と文字の色（後に書かれたものが勝つ。:root の変数は含めない）
  const isBg = prop === 'background' || prop === 'background-color';
  if ((isBg || prop === 'color') && (isRoot || sel.includes('#'))) {
    const items = sel.split(',').map((x) => x.trim());
    if (items.some((x) => BODY_ITEM_RE.test(x))) {
      if (isBg) t.bodyBg = colors[colors.length - 1];
      else t.bodyText = colors[0];
    } else if (isBg && items.some((x) => WRAP_ITEM_RE.test(x))) {
      t.wrapBg = colors[colors.length - 1];
    }
  }
}

/** 次の特別な文字（{ } ; 引用符 / ( ）。文字クラスだけの正規表現（後戻りしない） */
const SPECIAL_RE = /[{};"'/(]/g;

function scanCss(s: string, t: Tally, check: () => void): void {
  const stack: Block[] = [];
  let depth = 0;
  /** 直前の区切り（{ } ;）の次の添字 */
  let boundary = 0;
  SPECIAL_RE.lastIndex = 0;
  for (;;) {
    check();
    const m = SPECIAL_RE.exec(s);
    if (!m) return;
    const i = m.index;
    const ch = s[i];
    let next = i + 1;
    if (ch === '"' || ch === "'") {
      // 文字列は閉じる引用符か改行まで（不正な文字列は改行で終わる）
      let j = i + 1;
      // 改行の位置は 1 回だけ探す（j は進むだけで、続けるのは q < nl のときだけ＝同じ nl をそのまま使える。SE #2）
      const nl = s.indexOf('\n', j);
      for (;;) {
        check();
        const q = s.indexOf(ch, j);
        if (q < 0 && nl < 0) return;
        if (nl >= 0 && (q < 0 || nl < q)) { next = nl + 1; break; }
        let bs = 0;
        while (bs < 8 && s.charCodeAt(q - 1 - bs) === 92) bs++;
        if (bs % 2 === 0) { next = q + 1; break; }
        j = q + 1;
      }
    } else if (ch === '/') {
      if (s.charCodeAt(i + 1) === 42) {
        const e = s.indexOf('*/', i + 2);
        if (e < 0) return;
        next = e + 2;
      }
    } else if (ch === '(') {
      // url( の中は丸ごと読み飛ばす（中の ; { } と、引用符の中の ) を区切りとして扱わない。SE C3・SE #3）
      if (i >= 3 && s.slice(i - 3, i).toLowerCase() === 'url') next = skipParens(s, i);
    } else if (ch === '{') {
      const parentSkip = depth > 0 && (depth > MAX_DEPTH || stack[depth - 1].skip);
      const parentNoColor = depth > 0 && depth <= MAX_DEPTH && stack[depth - 1].noColor;
      if (depth < MAX_DEPTH) {
        const raw = stripComments(s.slice(Math.max(boundary, i - MAX_SELECTOR_CHARS), i)).trim().toLowerCase();
        const at = raw.startsWith('@');
        stack[depth] = {
          sel: at ? null : raw,
          skip: parentSkip || (at && SKIP_AT_RE.test(raw)),
          noColor: parentNoColor || (at && isNoColorMedia(raw)),
        };
      }
      depth++;
      boundary = i + 1;
    } else if (ch === ';' || ch === '}') {
      if (depth > 0 && depth <= MAX_DEPTH) {
        const b = stack[depth - 1];
        if (!b.skip && b.sel !== null && i > boundary) processDecl(s.slice(boundary, i), b.sel, b.noColor, t);
      }
      if (ch === '}' && depth > 0) depth--;
      boundary = i + 1;
    }
    SPECIAL_RE.lastIndex = next;
  }
}

// ---------------------------------------------------------------------------
// HTML から <style> の中身と style 属性（添字で切る）

const STYLE_OPEN_RE = /<style\b/gi;
const STYLE_CLOSE_RE = /<\/style/gi;
/** style 属性の始まり（引用符まで。中身は indexOf で閉じる引用符を探す＝後戻りしない） */
const STYLE_ATTR_RE = /\sstyle\s{0,4}=\s{0,4}["']/gi;
const MAX_ATTR_CHARS = 4_096;

function* htmlSources(html: string, check: () => void): Generator<string> {
  STYLE_OPEN_RE.lastIndex = 0;
  for (;;) {
    check();
    const open = STYLE_OPEN_RE.exec(html);
    if (!open) break;
    const gt = html.indexOf('>', open.index);
    if (gt < 0) break;
    STYLE_CLOSE_RE.lastIndex = gt;
    const close = STYLE_CLOSE_RE.exec(html);
    yield html.slice(gt + 1, close ? close.index : html.length);
    if (!close) break;
    STYLE_OPEN_RE.lastIndex = close.index + 7;
  }
  let n = 0;
  STYLE_ATTR_RE.lastIndex = 0;
  for (;;) {
    check();
    if (n >= PRESENT_SITE_STYLE_LIMITS.styleAttrs) return;
    const m = STYLE_ATTR_RE.exec(html);
    if (!m) return;
    const start = m.index + m[0].length;
    const end = html.indexOf(m[0][m[0].length - 1], start);
    // 閉じない引用符の後ろに同じ引用符は無い＝これより後の属性は読めない
    if (end < 0) return;
    STYLE_ATTR_RE.lastIndex = end + 1;
    n++;
    // 属性はセレクタの無い宣言の並び（重み 1）。長すぎる属性は読まない
    if (end - start <= MAX_ATTR_CHARS) yield `*{${html.slice(start, end).replace(/[{}]/g, ' ')}}`;
  }
}

// ---------------------------------------------------------------------------
// 決め方

function decide(t: Tally): PresentSiteStyle {
  const hsl = new Map<string, { h: number; s: number; l: number }>();
  const hslGet = (c: string) => {
    let v = hsl.get(c);
    if (!v) { v = hslOf(c); hsl.set(c, v); }
    return v;
  };
  const chromatic = [...t.all].filter(([c]) => {
    const { s, l } = hslGet(c);
    return s >= PRIMARY_MIN_S && l >= PRIMARY_MIN_L && l <= PRIMARY_MAX_L;
  });
  let primary: string | null = null;
  let pw = 0;
  for (const [c, w] of chromatic) if (w > pw) { primary = c; pw = w; }
  let accent: string | null = null;
  if (primary) {
    const ph = hslGet(primary).h;
    let aw = 0;
    for (const [c, w] of chromatic) {
      const d = Math.abs(hslGet(c).h - ph);
      if (Math.min(d, 360 - d) >= ACCENT_MIN_HUE_DIFF && w > aw) { accent = c; aw = w; }
    }
  }
  let text = t.bodyText;
  if (text === null) {
    let tw = 0;
    for (const [c, w] of t.text) {
      const { s, l } = hslGet(c);
      if (s < PRIMARY_MIN_S && l < 0.4 && w > tw) { text = c; tw = w; }
    }
  }
  let fontKind = t.bodyFont;
  if (fontKind === null) {
    let fw = 0;
    for (const [k, w] of t.fonts) if (w > fw) { fontKind = k; fw = w; }
  }
  return { bg: t.wrapBg ?? t.bodyBg ?? '#FFFFFF', text, primary, accent, fontKind };
}

/**
 * 色 4 つと書体の種類を決める（状態つき）。site.ts がこれを呼び、状態を snapshot.siteStyleStatus に入れる。
 * request.ts の present.site ログは siteStyleStatus（ok / partial / empty / error / none）を出す。色の値はログに出さない。
 * - ok: 最後まで読んで決めた
 * - empty: 色も書体も 1 つも取れない（CSS が無いときを含む。null）
 * - partial: 締め切りで止めた（そこまでの集計で決める）
 * - error: 例外（null）
 */
export function extractSiteStyleWithStatus(input: SiteStyleInput): { style: PresentSiteStyle | null; status: SiteStyleStatus } {
  try {
    const now = input.now ?? clockNow;
    const deadline = now() + PRESENT_SITE_STYLE_LIMITS.deadlineMs;
    const check = () => { if (now() > deadline) throw new Deadline(); };
    const t: Tally = { all: new Map(), text: new Map(), bodyBg: null, wrapBg: null, bodyText: null, bodyFont: null, fonts: new Map(), decls: 0 };
    let budget: number = PRESENT_SIZE_LIMITS.cssTotalBytes;
    let status: SiteStyleStatus = 'ok';
    const read = (src: string) => {
      if (budget <= 0 || src === '') return;
      let s = src;
      const bytes = Buffer.byteLength(s, 'utf8');
      if (bytes > budget) {
        // 超えた分は読まない（途中で切れた最後の文字は捨てる）
        s = Buffer.from(s, 'utf8').subarray(0, budget).toString('utf8').replace(/�$/, '');
        budget = 0;
      } else {
        budget -= bytes;
      }
      scanCss(s, t, check);
    };
    try {
      for (const css of input.cssTexts) read(css);
      for (const src of htmlSources(input.html ?? '', check)) {
        if (budget <= 0) break;
        read(src);
      }
    } catch (e) {
      if (!(e instanceof Deadline)) throw e;
      status = 'partial';
    }
    if (t.decls === 0) return { style: null, status: status === 'partial' ? 'partial' : 'empty' };
    const style = decide(t);
    for (const c of [style.bg, style.text, style.primary, style.accent]) if (c !== null && !PRESENT_SITE_STYLE_HEX_RE.test(c)) return { style: null, status: 'error' };
    return isPresentSiteStyle(style) ? { style, status } : { style: null, status: 'error' };
  } catch {
    return { style: null, status: 'error' };
  }
}

/** 今のサイトの色と書体の種類（取れなければ null。例外を投げない。§5.7 の公開名） */
export function extractSiteStyle(input: SiteStyleInput): PresentSiteStyle | null {
  return extractSiteStyleWithStatus(input).style;
}
