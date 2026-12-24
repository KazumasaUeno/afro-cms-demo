// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/studioRefineHtml.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * 手直しの HTML の取り込み・書き出しの共有の純関数（IMPL_PLAN_STUDIO_HTML_IO U1。REQ §7.2 S-1〜S-9・§7.3・§8.1、THREAT SO-SEC-HIO-01・03〜08・16・17）。
 * 画面（プレビュー）・デモ・callable が同じ関数を通る（P-2）。React・Firebase を import しない。
 * - 検査の関数（checkStudioAiHtml）は変えずにそのまま呼ぶ。自動で直すのは S-2 の列挙（コメント・meta http-equiv・link・読めない <・書き出しの印）と、
 *   neutralizeLinks / neutralizeFormControls だけ（script・on*・外部 URL などは消さず拒否する）
 * - 読めない < の判定は検査（studioAiSaved.ts の TAG_RE）と同じタグの文法を、**線形の走査**で行う（正規表現の失敗の二乗を避ける。作業量の上限つき）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す
 */
import { sha256Hex } from './answersHash.ts';
import { PRESENT_AFTER_CSP } from './presentContract.ts';
import { STUDIO_AI_HTML_MAX_BYTES, checkStudioAiHtml, type StudioSavedCode } from './studioAiSaved.ts';
import { STUDIO_IMAGE_LIMITS, isStudioImageSha, sniffStudioImageMime, studioImageRefs } from './studioAiImages.ts';
import { replaceContactsInHtml } from './studioDesignVersion.ts';
import { neutralizeFormControls, neutralizeLinks } from './studioNeutralize.ts';
import { buildExportMark, type ExportMark, type RefineReason } from './studioRefine.ts';

/* ---------- 上限（P-12。実測は IMPL_PLAN C-3 の追記） ---------- */

export const REFINE_PARSE_LIMITS = {
  /** `<` の数（これを超えたら正規化の前に too-complex）。検査の二乗（checkStudioAiHtml の rest.replace）が 2 秒に収まる範囲 */
  maxLt: 12_000,
  /** `<` の数 × 文字数の上限。checkStudioAiHtml は rest.replace が tags × 文字数で増える（実測: 3,000 タグ×300KB で約 0.4 秒・6,000 で約 0.8〜1.1 秒・12,000 で約 1.7 秒）。300KB なら約 3,000 タグまで */
  maxLtWork: 0.9e9,
  /** `<select` の数（fcCollapseSelects の lazy 走査が二乗） */
  maxSelect: 200,
  /** 空白の連続の長さ（neutralizeLinks の `\s+` が二乗） */
  maxWhitespaceRun: 1000,
  /** タグ走査の作業量 = 50 × 文字数 ＋ この値（超えたら too-complex） */
  workBase: 200_000,
  workPerChar: 50,
} as const;

export type RefineFixed = 'comment' | 'unreadable-lt' | 'meta-http-equiv' | 'link' | 'csp' | 'links' | 'form-controls';

export interface RefineNormalizeOk {
  ok: true;
  html: string;
  sha: string;
  bytes: number;
  /** 自動で直した点（画面の「自動で直した点」。書き出しの印の除去は黙って行うので出さない） */
  fixed: RefineFixed[];
  codes: [];
  /** 連絡先の形の文字の件数（取り込みでは置き換えない。再承認の版でお客様に `[連絡先]` で見える） */
  contacts: number;
  /** 画像の参照の sha（data-pimg / data-pbg。存在の確認は callable） */
  refs: string[];
}
export interface RefineNormalizeNg {
  ok: false;
  reason: RefineReason;
  codes: StudioSavedCode[];
  fixed: RefineFixed[];
}
export type RefineNormalizeResult = RefineNormalizeOk | RefineNormalizeNg;

/* ---------- タグの線形の走査（検査の TAG_RE と同じ文法） ---------- */

/** 検査（studioAiSaved.ts）の TAG_RE: <(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)> と同じ集合を、先頭から最初の「引用符の外の >」までとして読む */
interface Tag { s: number; e: number; close: boolean; name: string; nameEnd: number }
interface Scan {
  tags: Tag[];
  /** タグとして読めない `<`（`<!doctype` を除く）の位置 */
  lts: number[];
  /** 終わりのあるコメント `<!-- … -->` の [start, end) */
  comments: [number, number][];
}

const isAlpha = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isNameChar = (c: number): boolean => isAlpha(c) || (c >= 48 && c <= 57) || c === 58 || c === 45;
const isWs = (c: number): boolean => c <= 32 || c === 0xa0 || c === 0xfeff || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
const QUOTE_OR_GT = /[>"']/g;

/** 走査。作業量の上限を超えたら null（呼び出し側は too-complex） */
function scan(html: string): Scan | null {
  const n = html.length;
  const budget = REFINE_PARSE_LIMITS.workPerChar * n + REFINE_PARSE_LIMITS.workBase;
  const tags: Tag[] = [];
  const lts: number[] = [];
  const comments: [number, number][] = [];
  const lastGt = html.lastIndexOf('>');
  let noCommentEnd = false;
  let work = 0;
  const re = new RegExp(QUOTE_OR_GT.source, 'g');
  let i = html.indexOf('<');
  while (i !== -1) {
    const c1 = html.charCodeAt(i + 1);
    let next = i + 1;
    if (c1 === 33) { // !
      if (html.charCodeAt(i + 2) === 45 && html.charCodeAt(i + 3) === 45) {
        const e = noCommentEnd ? -1 : html.indexOf('-->', i + 4);
        if (e === -1) { noCommentEnd = true; lts.push(i); } else { comments.push([i, e + 3]); next = e + 3; work += e - i; }
      } else if (/^!doctype(?![A-Za-z0-9_])/i.test(html.slice(i + 1, i + 10))) {
        // 検査も残す（DOCTYPE）
      } else lts.push(i);
    } else if (isAlpha(c1) || (c1 === 47 && isAlpha(html.charCodeAt(i + 2)))) {
      const close = c1 === 47;
      const ns = i + (close ? 2 : 1);
      let ne = ns + 1;
      while (ne < n && isNameChar(html.charCodeAt(ne))) ne++;
      let end = -1;
      if (i < lastGt) {
        let k = ne;
        for (;;) {
          re.lastIndex = k;
          const m = re.exec(html);
          if (!m) break;
          work += m.index - k;
          if (m[0] === '>') { end = m.index + 1; break; }
          const q = html.indexOf(m[0], m.index + 1);
          if (q === -1) break;
          work += q - m.index;
          k = q + 1;
          if (work > budget) return null;
        }
      }
      if (end === -1) lts.push(i);
      else { tags.push({ s: i, e: end, close, name: html.slice(ns, ne).toLowerCase(), nameEnd: ne }); next = end; work += end - i; }
    } else lts.push(i);
    if (work > budget) return null;
    i = html.indexOf('<', next);
  }
  return { tags, lts, comments };
}

/* ---------- 属性（検査の ATTR_RE と同じ。位置つき） ---------- */

const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
interface Attr {
  name: string;
  /** 属性全体の [start, end) */
  start: number; end: number;
  /** 値（引用符の内側）の [vStart, vEnd)。値が無ければ -1 */
  vStart: number; vEnd: number;
  quote: '"' | "'" | '';
  value: string;
}
function attrsOf(html: string, t: Tag): Attr[] {
  const from = t.nameEnd;
  const to = t.e - 1;
  const out: Attr[] = [];
  for (const m of html.slice(from, to).matchAll(ATTR_RE)) {
    const start = from + (m.index ?? 0);
    const end = start + m[0].length;
    const raw = m[2];
    if (raw === undefined) { out.push({ name: m[1].toLowerCase(), start, end, vStart: -1, vEnd: -1, quote: '', value: '' }); continue; }
    const q = raw[0] === '"' || raw[0] === "'" ? (raw[0] as '"' | "'") : '';
    const vStart = end - raw.length + (q ? 1 : 0);
    const vEnd = end - (q ? 1 : 0);
    out.push({ name: m[1].toLowerCase(), start, end, vStart, vEnd, quote: q, value: html.slice(vStart, vEnd) });
  }
  return out;
}

/* ---------- CSP（P-4。INV-HIO-1） ---------- */

/** injectCspMeta（functions/src/present/sanitize.ts）と同じ出力の形。PRESENT_AFTER_CSP に & " < > は無いので escAttr は恒等 */
export const REFINE_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}">`;

type HeadPlan = { mode: 'after-head'; at: number } | { mode: 'create'; at: number };

/**
 * CSP の meta が効く位置の計画。ブラウザは head の外（body の中・body の後の head）の CSP meta を無視するので、
 * 「先頭の空白・DOCTYPE・<html> の後ろにすぐ <head> がある」ときだけその head の先頭に入れ、そうでなければ <head> を新しく作る
 */
function headPlan(html: string, tags: Tag[]): HeadPlan {
  const skip = (p: number): number => { while (p < html.length && isWs(html.charCodeAt(p))) p++; return p; };
  let p = skip(0);
  let at = 0;
  if (/^<!doctype(?![A-Za-z0-9_])/i.test(html.slice(p, p + 10))) {
    const gt = html.indexOf('>', p);
    if (gt !== -1) { p = skip(gt + 1); at = gt + 1; }
  }
  let idx = 0;
  const t0 = tags[idx];
  if (t0 && t0.s === p && !t0.close && t0.name === 'html') { at = t0.e; p = skip(t0.e); idx++; }
  const t1 = tags[idx];
  if (t1 && t1.s === p && !t1.close && t1.name === 'head') return { mode: 'after-head', at: t1.e };
  return { mode: 'create', at };
}

/** meta http-equiv の数（どんな値でも数える） */
const httpEquivMetas = (html: string, tags: Tag[]): number => {
  let n = 0;
  for (const t of tags) if (!t.close && t.name === 'meta' && attrsOf(html, t).some((a) => a.name === 'http-equiv')) n++;
  return n;
};

/** meta http-equiv を全部消してから、<head> の最初の要素として REFINE_CSP_META を 1 つ入れる。head が無ければ作る（拒否しない） */
export function injectRefineCsp(html: string): string | null {
  const s = scan(html);
  if (!s) return null;
  const plan = headPlan(html, s.tags);
  const meta = plan.mode === 'after-head' ? REFINE_CSP_META : `<head>${REFINE_CSP_META}</head>`;
  return html.slice(0, plan.at) + meta + html.slice(plan.at);
}

/**
 * CSP の不変条件（SO-SEC-HIO-04）: meta http-equiv がちょうど 1 つ・それは `<head>` の最初の要素・値は PRESENT_AFTER_CSP と完全一致。
 * 保存の直前に必ず確かめる（違えば no-csp）
 */
export function cspInvariantOk(html: unknown): boolean {
  if (typeof html !== 'string') return false;
  const s = scan(html);
  if (!s) return false;
  const plan = headPlan(html, s.tags);
  if (plan.mode !== 'after-head' || !html.startsWith(REFINE_CSP_META, plan.at)) return false;
  return httpEquivMetas(html, s.tags) === 1;
}

/* ---------- 新しい画像（data:）の検査（P-11。属性の値と CSS の url() の中だけ。本文の "data:" という文字は許す） ---------- */

const URL_ATTRS = new Set(['src', 'srcset', 'href', 'action', 'formaction', 'poster', 'data', 'xlink:href', 'background', 'ping', 'style']);
const NEW_DATA = /data:(?!,)/i;

/** 実体参照（数値・:・タブ・改行）を戻す（属性の値はブラウザが戻してから URL として読むため） */
function decodeLite(v: string): string {
  if (!v.includes('&')) return v;
  return v
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, h: string) => { const c = parseInt(h, 16); return c <= 0x10ffff ? String.fromCodePoint(c) : ''; })
    .replace(/&#(\d{1,7});?/g, (_m, d: string) => { const c = Number(d); return c <= 0x10ffff ? String.fromCodePoint(c) : ''; })
    .replace(/&colon;/gi, ':').replace(/&(?:Tab|NewLine);/gi, '');
}
/** CSS の \ エスケープを戻す（u\72l( ・da\74a: のような書き方で url() を隠す手を塞ぐ） */
function cssUnescape(v: string): string {
  if (!v.includes('\\')) return v;
  return v.replace(/\\(?:\r\n|[\n\r\f])/g, '').replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^\n\r\f])/g, (_m, h: string | undefined, ch: string | undefined) => {
    if (h) { const c = parseInt(h, 16); return c > 0 && c <= 0x10ffff && !(c >= 0xd800 && c <= 0xdfff) ? String.fromCodePoint(c) : '�'; }
    return ch ?? '';
  });
}

/** 属性の値・<style> の中・style 属性に `data:,` 以外の data: があるか（data:image・data:font・data:text・空白や実体参照・CSS の \ で崩した形を含む） */
export function hasNewDataUrl(html: string): boolean {
  const s = scan(html);
  if (!s) return true; // 読めない文書は新しいものとして扱う（呼び出し側は先に scan 済みのはず。安全側）
  const closes = s.tags.filter((t) => t.close && t.name === 'style');
  let ci = 0;
  for (const t of s.tags) {
    if (t.close) continue;
    if (t.name === 'meta' && html.slice(t.s, t.e) === REFINE_CSP_META) continue; // CSP の値（img-src data: など）は許可の宣言であって画像ではない
    if (t.name === 'style') {
      while (ci < closes.length && closes[ci].s < t.e) ci++;
      const to = ci < closes.length ? closes[ci].s : html.length;
      if (NEW_DATA.test(cssUnescape(html.slice(t.e, to)))) return true;
    }
    for (const a of attrsOf(html, t)) {
      if (a.vStart < 0) continue;
      const v = decodeLite(a.value);
      if (URL_ATTRS.has(a.name)) {
        const w = (a.name === 'style' ? cssUnescape(v) : v).replace(/[\u0000- \u007F]+/g, '');
        if (NEW_DATA.test(w)) return true;
      } else if (NEW_DATA.test(v)) return true;
    }
  }
  return false;
}

/* ---------- S-2: 自動で直す（線形の 1 回の走査） ---------- */

const CHARSET_OK = new Set(['utf-8', 'utf8']);

type Pass1 = { ok: true; html: string; fixed: Set<RefineFixed> } | { ok: false; reason: 'shape' | 'too-complex' };

function pass1(html: string): Pass1 {
  const s = scan(html);
  if (!s) return { ok: false, reason: 'too-complex' };
  const fixed = new Set<RefineFixed>();
  const edits: { s: number; e: number; text: string }[] = [];
  for (const [cs, ce] of s.comments) { edits.push({ s: cs, e: ce, text: '' }); fixed.add('comment'); }
  for (const p of s.lts) { edits.push({ s: p, e: p + 1, text: '&lt;' }); fixed.add('unreadable-lt'); }
  for (const t of s.tags) {
    if (t.close) continue;
    if (t.name === 'link') { edits.push({ s: t.s, e: t.e, text: '' }); fixed.add('link'); continue; }
    if (t.name !== 'meta') continue;
    const attrs = attrsOf(html, t);
    const charset = attrs.find((a) => a.name === 'charset');
    // P-5: charset は書き換えない。utf-8 以外は拒否、無ければ足さない
    if (charset && !CHARSET_OK.has(charset.value.trim().toLowerCase())) return { ok: false, reason: 'shape' };
    if (attrs.some((a) => a.name === 'http-equiv')) {
      edits.push({ s: t.s, e: t.e, text: '' });
      if (html.slice(t.s, t.e) !== REFINE_CSP_META) fixed.add('meta-http-equiv');
      continue;
    }
    // 書き出しの印は黙って消す（fixed に出さない）
    const nm = attrs.find((a) => a.name === 'name');
    if (nm && nm.value.trim().toLowerCase() === 'afro-studio-export') edits.push({ s: t.s, e: t.e, text: '' });
  }
  edits.sort((a, b) => a.s - b.s);
  let out = '';
  let at = 0;
  for (const e of edits) { out += html.slice(at, e.s) + e.text; at = e.e; }
  out += html.slice(at);
  return { ok: true, html: out, fixed };
}

/* ---------- S-1 の形・負荷の上限 ---------- */

const SURROGATE_BAD = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const utf8Len = (s: string): number => new TextEncoder().encode(s).length;

/** 負荷の上限（正規化の前。線形）。超えたら true */
function tooComplex(html: string): boolean {
  let lt = 0;
  let sel = 0;
  let run = 0;
  const L = REFINE_PARSE_LIMITS;
  for (let i = 0; i < html.length; i++) {
    const c = html.charCodeAt(i);
    if (c === 60) {
      if (++lt > L.maxLt || lt * html.length > L.maxLtWork) return true;
      if ((html.charCodeAt(i + 1) | 32) === 115 && /^select(?![A-Za-z0-9_])/i.test(html.slice(i + 1, i + 8)) && ++sel > L.maxSelect) return true;
    }
    if (isWs(c)) { if (++run > L.maxWhitespaceRun) return true; } else run = 0;
  }
  return false;
}

/**
 * 連絡先の形の件数。replaceContactsInHtml（変えない）は長い文字の連続に対して二乗で遅い（実測: 40,000 文字で約 1 秒）ので、
 * 数えるための写しの上でだけ、長い本文の連続（400 文字超）を空のタグで区切り、長い alt 等の値（1,000 文字超）を切る。保存する HTML は変えない（件数の下限）
 */
export function countContacts(html: string): number {
  const s = scan(html);
  if (!s) return 0;
  const edits: { s: number; e: number; text: string }[] = [];
  let prev = 0;
  const chunk = (from: number, to: number) => {
    let p = from;
    while (to - p > 400) {
      let q = p + 400;
      for (let k = q; k > p + 300; k--) if (isWs(html.charCodeAt(k))) { q = k; break; }
      edits.push({ s: q, e: q, text: '<i></i>' });
      p = q;
    }
  };
  for (const t of s.tags) {
    chunk(prev, t.s);
    prev = t.e;
    if (t.close || t.e - t.s < 1000) continue;
    for (const a of attrsOf(html, t)) if (a.vStart >= 0 && a.vEnd - a.vStart > 1000 && /^(?:alt|title|aria-label|placeholder)$/.test(a.name)) edits.push({ s: a.vStart + 1000, e: a.vEnd, text: '' });
  }
  chunk(prev, html.length);
  return replaceContactsInHtml(applyEdits(html, edits)).replaced;
}

/* ---------- 保存の直前の関所（S-6〜S-8 と CSP の不変条件。callable・書き出し・版の写しが同じ関数を呼ぶ） ---------- */

export type RefineGateResult = { ok: true } | { ok: false; reason: RefineReason; codes: StudioSavedCode[] };

export function refineStoreGate(html: unknown): RefineGateResult {
  if (typeof html !== 'string' || html.length === 0) return { ok: false, reason: 'shape', codes: [] };
  if (html.length > STUDIO_AI_HTML_MAX_BYTES) return { ok: false, reason: 'too-large', codes: [] };
  if (tooComplex(html)) return { ok: false, reason: 'too-complex', codes: [] };
  const codes = checkStudioAiHtml(html);
  if (codes.length) return { ok: false, reason: codes.length === 1 && codes[0] === 'no-csp' ? 'no-csp' : 'unsafe-html', codes };
  if (!cspInvariantOk(html)) return { ok: false, reason: 'no-csp', codes: [] };
  if (hasNewDataUrl(html)) return { ok: false, reason: 'image-new', codes: [] };
  if (utf8Len(html) > STUDIO_AI_HTML_MAX_BYTES) return { ok: false, reason: 'too-large', codes: [] };
  return { ok: true };
}

/**
 * 取り込みの正規化（S-1〜S-9。画像の存在の確認・`not-confirmed`・rate は callable）。
 * 返り値の html は検査と CSP の不変条件を通った物だけ（落ちた物は html を返さない＝プレビューにも出せない。SO-SEC-HIO-03）。
 * 非同期（SubtleCrypto の sha256）
 */
export async function normalizeRefineImport(input: unknown): Promise<RefineNormalizeResult> {
  const ng = (reason: RefineReason, codes: StudioSavedCode[] = [], fixed: Set<RefineFixed> = new Set()): RefineNormalizeNg => ({ ok: false, reason, codes, fixed: [...fixed] });
  // S-1（正規化の前）
  if (typeof input !== 'string' || input.trim().length === 0) return ng('shape');
  if (input.length > STUDIO_AI_HTML_MAX_BYTES) return ng('too-large'); // 1 文字は 1 バイト以上
  if (input.includes('�') || input.includes('\u0000') || SURROGATE_BAD.test(input)) return ng('shape');
  if (utf8Len(input) > STUDIO_AI_HTML_MAX_BYTES) return ng('too-large');
  if (tooComplex(input)) return ng('too-complex');

  const wasOk = cspInvariantOk(input);
  // S-2
  const p = pass1(input);
  if (!p.ok) return ng(p.reason);
  const fixed = p.fixed;
  const withCsp = injectRefineCsp(p.html);
  if (withCsp === null) return ng('too-complex', [], fixed);
  if (!wasOk) fixed.add('csp');
  // S-3・S-4
  const linked = neutralizeLinks(withCsp);
  if (linked !== withCsp) fixed.add('links');
  const html = neutralizeFormControls(linked);
  if (html !== linked) fixed.add('form-controls');
  // S-6・S-7・S-8（と CSP の不変条件）
  const gate = refineStoreGate(html);
  if (!gate.ok) return ng(gate.reason, gate.codes, fixed);
  // S-9
  return {
    ok: true,
    html,
    sha: await sha256Hex(html),
    bytes: utf8Len(html),
    fixed: [...fixed],
    codes: [],
    contacts: countContacts(html),
    refs: studioImageRefs(html),
  };
}

/* ---------- 画像の書き出し・取り込み（P-6。値だけをその場で置き換える） ---------- */

export type ExportImageMime = 'image/png' | 'image/jpeg' | 'image/webp';
export interface ExportImage { mime: ExportImageMime; data: Uint8Array }
const PLACEHOLDER = 'data:,';
const BG_PLACEHOLDER_RE = /url\(\s*(["']?)data:,\1\s*\)/g;
const DATA_IMG_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i;
const BG_DATA_RE = /url\(\s*(&quot;|["']|)(data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2})\1\s*\)/gi;
const MIME_OF: Record<string, ExportImageMime> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };

export function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
/** 厳密に読めたときだけ返す（文字種・長さ・上限・正規の形＝読み直して同じ文字列） */
function base64ToBytes(b64: string, maxBytes: number): Uint8Array | null {
  if (b64.length % 4 !== 0 || b64.length > Math.ceil(maxBytes / 3) * 4 + 4) return null;
  let bin: string;
  try { bin = atob(b64); } catch { return null; }
  if (bin.length === 0 || bin.length > maxBytes) return null;
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return bytesToBase64(out) === b64 ? out : null;
}
async function sha256Bytes(b: Uint8Array): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', b as unknown as ArrayBuffer);
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function applyEdits(html: string, edits: { s: number; e: number; text: string }[]): string {
  edits.sort((a, b) => a.s - b.s || a.e - b.e);
  let out = '';
  let at = 0;
  for (const e of edits) { out += html.slice(at, e.s) + e.text; at = e.e; }
  return out + html.slice(at);
}
/** 属性を足す位置（`>` の前。`/>` なら `/` の前） */
const insertPoint = (html: string, t: Tag): number => (html.charCodeAt(t.e - 2) === 47 ? t.e - 2 : t.e - 1);

/**
 * 書き出しの画像の埋め込み: `<img data-pimg="sha" src="data:,">` の src と、`data-pbg="sha"` の style の `url(data:,)` の**値だけ**を data URL にする
 * （位置・他の属性は動かさない。往復の冪等のため）。画像が無い sha はそのまま（missing に返す）
 */
export function embedForExport(html: string, images: ReadonlyMap<string, ExportImage> | Readonly<Record<string, ExportImage>>): { html: string; embedded: number; missing: string[] } {
  const get = (sha: string): ExportImage | undefined => (images instanceof Map ? images.get(sha) : (images as Readonly<Record<string, ExportImage>>)[sha]);
  const s = scan(html);
  if (!s) return { html, embedded: 0, missing: [] };
  const edits: { s: number; e: number; text: string }[] = [];
  const missing = new Set<string>();
  let embedded = 0;
  const url = (img: ExportImage) => `data:${img.mime};base64,${bytesToBase64(img.data)}`;
  for (const t of s.tags) {
    if (t.close) continue;
    const isImg = t.name === 'img';
    const attrs = attrsOf(html, t);
    const pimg = isImg ? attrs.find((a) => a.name === 'data-pimg' && a.vStart >= 0 && isStudioImageSha(a.value)) : undefined;
    const pbg = attrs.find((a) => a.name === 'data-pbg' && a.vStart >= 0 && isStudioImageSha(a.value));
    if (pimg) {
      const src = attrs.find((a) => a.name === 'src');
      if (src && src.vStart >= 0 && src.value.trim() === PLACEHOLDER) {
        const img = get(pimg.value);
        if (!img) { missing.add(pimg.value); continue; }
        edits.push({ s: src.vStart, e: src.vEnd, text: url(img) });
        if (!src.quote) { edits[edits.length - 1].text = `"${url(img)}"`; }
        embedded++;
      }
    } else if (pbg) {
      const img = get(pbg.value);
      if (!img) { missing.add(pbg.value); continue; }
      const style = attrs.find((a) => a.name === 'style' && a.vStart >= 0);
      const decl = `background-image:url(${url(img)})`;
      if (!style) {
        const at = insertPoint(html, t);
        edits.push({ s: at, e: at, text: ` style="${decl}"` });
      } else {
        // 保存形の背景の枠は url() を持たない（検査が url(data:,) を外部 URL と読むため）。印があればその場で、無ければ末尾に足す（取り込みが同じ宣言を外す）
        const hasMark = new RegExp(BG_PLACEHOLDER_RE.source).test(style.value);
        const v = style.value;
        const next = hasMark ? v.replace(BG_PLACEHOLDER_RE, () => `url(${url(img)})`) : v + (v.trim() === '' || /;\s*$/.test(v) ? '' : ';') + decl;
        edits.push({ s: style.vStart, e: style.vEnd, text: next });
      }
      embedded++;
    }
  }
  return { html: applyEdits(html, edits), embedded, missing: [...missing] };
}

/**
 * 取り込みの画像の戻し（B-5。SO-SEC-HIO-06）: 埋め込まれた png / jpeg / webp のバイト列が、1 枚 ≤ eachBytes・base64 の文字種が正しい・
 * 先頭バイトが宣言と一致・sha256 が `imgHashes`（根の版の目録）にある、のときだけ `src="data:,"` ＋ `data-pimg`（背景は `url(data:,)` ＋ `data-pbg`）へ戻す。
 * 条件を満たさない埋め込みは触らない（後の検査が image-new で拒否する）。`data-pimg` が消されていても sha から付け直す
 */
export async function unembedForImport(html: string, imgHashes: ReadonlySet<string> | readonly string[]): Promise<{ html: string; restored: number }> {
  const known = imgHashes instanceof Set ? imgHashes : new Set(imgHashes as readonly string[]);
  if (html.length === 0 || !html.includes('data:image/')) return { html, restored: 0 };
  const s = scan(html);
  if (!s) return { html, restored: 0 };
  const each = STUDIO_IMAGE_LIMITS.eachBytes;
  const shaOf = async (b64: string, mimeKey: string): Promise<string | null> => {
    const bytes = base64ToBytes(b64, each);
    if (!bytes) return null;
    const sniff = sniffStudioImageMime(bytes);
    if (!sniff || sniff !== MIME_OF[mimeKey.toLowerCase()]) return null;
    const sha = await sha256Bytes(bytes);
    return known.has(sha) ? sha : null;
  };
  const edits: { s: number; e: number; text: string }[] = [];
  let restored = 0;
  for (const t of s.tags) {
    if (t.close) continue;
    if (!/data:image\//i.test(html.slice(t.s, t.e))) continue;
    const attrs = attrsOf(html, t);
    if (t.name === 'img') {
      const src = attrs.find((a) => a.name === 'src' && a.vStart >= 0);
      const m = src ? DATA_IMG_RE.exec(src.value.trim()) : null;
      if (!src || !m) continue;
      const sha = await shaOf(m[2], m[1]);
      if (!sha) continue;
      edits.push({ s: src.vStart, e: src.vEnd, text: PLACEHOLDER });
      if (!src.quote) edits[edits.length - 1].text = `"${PLACEHOLDER}"`;
      const pimg = attrs.find((a) => a.name === 'data-pimg');
      if (pimg && pimg.vStart >= 0) { if (pimg.value !== sha) edits.push({ s: pimg.vStart, e: pimg.vEnd, text: sha }); }
      else if (pimg) edits.push({ s: pimg.start, e: pimg.end, text: `data-pimg="${sha}"` });
      else { const at = insertPoint(html, t); edits.push({ s: at, e: at, text: ` data-pimg="${sha}"` }); }
      restored++;
      continue;
    }
    const style = attrs.find((a) => a.name === 'style' && a.vStart >= 0);
    if (!style || !/data:image\//i.test(style.value)) continue;
    let sha: string | null = null;
    let v = '';
    let at = 0;
    for (const m of style.value.matchAll(BG_DATA_RE)) {
      const dm = DATA_IMG_RE.exec(m[2]);
      if (!dm) continue;
      const one = await shaOf(dm[2], dm[1]);
      if (!one || (sha !== null && sha !== one)) continue;
      sha = one;
      const from = m.index ?? 0;
      const to = from + m[0].length;
      const win = style.value.slice(Math.max(0, from - 80), from);
      const off = from - win.length;
      const head = /(^|;)\s*background-image\s*:\s*$/i.exec(win);
      const tail = /^\s*(?:;|$)/.exec(style.value.slice(to, to + 16));
      if (head && tail && (head[1] === ';' || off + head.index === 0)) {
        // 書き出しが足した宣言（background-image:url(…)）は外す（前に ; があればそれも。無ければ後ろの ; を）
        v += style.value.slice(at, off + head.index);
        at = to + (head[1] === ';' ? 0 : tail[0].length);
      } else {
        v += style.value.slice(at, from) + 'none';
        at = to;
      }
    }
    if (!sha) continue;
    v += style.value.slice(at);
    if (v.trim() === '') {
      let ws = style.start;
      while (ws > 0 && isWs(html.charCodeAt(ws - 1))) ws--;
      edits.push({ s: ws, e: style.end, text: '' });
    } else edits.push({ s: style.vStart, e: style.vEnd, text: v });
    const pbg = attrs.find((a) => a.name === 'data-pbg');
    if (pbg && pbg.vStart >= 0) { if (pbg.value !== sha) edits.push({ s: pbg.vStart, e: pbg.vEnd, text: sha }); }
    else if (pbg) edits.push({ s: pbg.start, e: pbg.end, text: `data-pbg="${sha}"` });
    else { const p = insertPoint(html, t); edits.push({ s: p, e: p, text: ` data-pbg="${sha}"` }); }
    restored++;
  }
  return { html: applyEdits(html, edits), restored };
}

/* ---------- 書き出しのファイル（REQ §8.1。pid・会社名・uid を入れない＝SO-SEC-HIO-16。検査に落ちる物は書き出さない＝SO-SEC-HIO-17） ---------- */

export type RefineExportResult =
  | { ok: true; text: string; bytes: number; embedded: number; missing: string[] }
  | { ok: false; reason: RefineReason; codes: StudioSavedCode[] };

/**
 * 保存された手直しの HTML → 書き出すファイルの中身。関所（refineStoreGate）を通らない物は出さない。
 * 印（`<meta name="afro-studio-export">`）は CSP の meta の直後に入れる。UTF-8・BOM なし。画像は images があれば埋め込む。
 * 引数に pid・会社名・uid を取らない（入れようが無い）
 */
export function buildExportFile(html: string, mark: ExportMark, images?: ReadonlyMap<string, ExportImage> | Readonly<Record<string, ExportImage>>): RefineExportResult {
  const gate = refineStoreGate(html);
  if (!gate.ok) return gate;
  const s = scan(html);
  const plan = s ? headPlan(html, s.tags) : null;
  if (!plan || plan.mode !== 'after-head') return { ok: false, reason: 'no-csp', codes: [] };
  const at = plan.at + REFINE_CSP_META.length;
  let text = html.slice(0, at) + buildExportMark(mark) + html.slice(at);
  let embedded = 0;
  let missing: string[] = [];
  if (images) { const e = embedForExport(text, images); text = e.html; embedded = e.embedded; missing = e.missing; }
  return { ok: true, text, bytes: utf8Len(text), embedded, missing };
}
