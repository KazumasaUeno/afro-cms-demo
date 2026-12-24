// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/studioAiSaved.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * 保存形（studioAiVariants の 1 文書）の検査（THREAT T-09 C-09a）。保存時の検査を信用せず、読む・版へ写す前に必ず通す
 * （段階 2 で版へ写すときの入口。ここでは関数だけ。保存後に改ざんした HTML＝script を足したもの等を拒否する）。
 * サーバーの unsafeAfterHtml（functions/src/present/afterHtml.ts）は共有できないので、同じ方針で自己完結に検査する（より厳しい側）:
 *  script・on* 属性・タグとして読めない <・iframe/object/embed/base/link・外部 URL・javascript: を拒否し、CSP の meta を要求する。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す
 */
import { sha256Hex } from './answersHash.ts';
import { PRESENT_AFTER_CSP } from './presentContract.ts';
import { isStudioAiVariantId } from './studioAiVariants.ts';

export const STUDIO_AI_HTML_MAX_BYTES = 300 * 1024;

export type StudioSavedCode =
  | 'shape' | 'variant' | 'slot' | 'html-type' | 'too-large' | 'bytes-mismatch' | 'hash-mismatch'
  | 'script' | 'event-handler' | 'unreadable-lt' | 'bad-tag' | 'external-url' | 'js-url' | 'no-csp'
  | 'form' | 'svg-active' | 'svg-use' | 'svg-data' | 'target';

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
const BAD_TAGS = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'link']);
/** 入力・送信の部品（SO-SEC-06）。form 自体を使わなくても submit できる button・入力欄も拒否する。
 *  input は下で type を見る: checkbox / radio だけは許す（Stitch は CSS だけの開閉・タブ切替に `<input type=checkbox class=peer>` を使う。
 *  文字を入れる欄ではなく、form タグも拒否済み・描画は sandbox="" ＋ CSP form-action 'none' なので送信も script も起きない） */
const FORM_TAGS = new Set(['form', 'textarea', 'select']);
const SAFE_INPUT_TYPES = new Set(['checkbox', 'radio']);
/** 動く SVG（href の書き換え・外の文書の埋め込み）。タグ名は小文字で比べる */
const SVG_ACTIVE_TAGS = new Set(['animate', 'set', 'animatemotion', 'animatetransform', 'foreignobject']);
/** SMIL の値の属性。URL 形（http・//・javascript:・data:）を拒否する */
const SMIL_VALUE_ATTRS = new Set(['values', 'to', 'from', 'by']);
const URL_ATTRS = new Set(['src', 'srcset', 'href', 'action', 'formaction', 'poster', 'data', 'xlink:href', 'background', 'ping']);

function unq(v: string | undefined): string {
  if (v === undefined) return '';
  return (v.startsWith('"') || v.startsWith("'") ? v.slice(1, -1) : v).trim();
}

/** URL として許す: `#...`・`data:image/...`・空・`data:,`（画像枠の仮の src）。それ以外（http(s)・//・相対パス・javascript:）は不可 */
function urlKind(raw: string): 'ok' | 'js' | 'external' {
  const v = raw.replace(/[\u0000-\u0020\u007F]+/g, '').toLowerCase();
  if (v === '' || v.startsWith('#') || v === 'data:,' || /^data:image\//.test(v)) return 'ok';
  if (/^(javascript|vbscript):/.test(v) || /^data:(text|application)\//.test(v)) return 'js';
  return 'external';
}

/** HTML の安全性だけを見る（構造は見ない）。問題の無ければ空配列 */
export function checkStudioAiHtml(html: string): StudioSavedCode[] {
  const out = new Set<StudioSavedCode>();
  const text = html.replace(/\u0000/g, '');
  // タグを読み、読めない < を拒否する（DOCTYPE は残す。コメントは afterHtml が消すので入っていれば不正）
  let rest = text;
  const tags = [...text.matchAll(TAG_RE)];
  for (const m of tags) rest = rest.replace(m[0], '');
  if (/<(?!!doctype\b)/i.test(rest)) out.add('unreadable-lt');
  for (const m of tags) {
    if (m[1] === '/') continue;
    const name = m[2].toLowerCase();
    if (name === 'script') out.add('script');
    else if (BAD_TAGS.has(name)) out.add('bad-tag');
    if (FORM_TAGS.has(name)) out.add('form');
    if (name === 'input') {
      const t = [...m[3].matchAll(ATTR_RE)].find((x) => x[1].toLowerCase() === 'type');
      // 前後の空白を削らずに比べる（type=" checkbox" はブラウザでは不正値＝text 入力になるため拒否。sec LOW 12-13）
      const tv = t?.[2] ?? ''; const raw = tv.startsWith('"') || tv.startsWith("'") ? tv.slice(1, -1) : tv;
      if (!t || !SAFE_INPUT_TYPES.has(raw.toLowerCase())) out.add('form');
    }
    if (SVG_ACTIVE_TAGS.has(name)) out.add('svg-active');
    for (const a of m[3].matchAll(ATTR_RE)) {
      const an = a[1].toLowerCase();
      const av = unq(a[2]);
      if (an.startsWith('on')) out.add('event-handler');
      if (an === 'target') out.add('target');
      if (name === 'button' && an === 'type' && av.toLowerCase() === 'submit') out.add('form');
      if (SMIL_VALUE_ATTRS.has(an) && /(^|[\s;,(])(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(av) && !/^(?:#|data:image\/(?!svg))/i.test(av.trim())) out.add(/^\s*(?:javascript|vbscript):/i.test(av) ? 'js-url' : 'external-url');
      if (name === 'use' && (an === 'href' || an === 'xlink:href') && !av.trim().startsWith('#')) out.add('svg-use');
      if (an === 'style' && /url\s*\(\s*(?!['"]?\s*data:image\/)/i.test(av)) out.add('external-url');
      if (an === 'style' && /@import|expression\s*\(/i.test(av)) out.add('external-url');
      if (URL_ATTRS.has(an)) {
        const parts = an === 'srcset' ? av.split(',').map((p) => p.trim().split(/\s+/)[0] ?? '') : [av];
        for (const p of parts) {
          const k = urlKind(p);
          if (k === 'js') out.add('js-url');
          else if (k === 'external') out.add('external-url');
        }
      }
      if (name === 'meta' && an === 'http-equiv' && av.toLowerCase() !== 'content-security-policy') out.add('bad-tag');
    }
  }
  // <style> の中: 外部の読み込み（@import・url() の data:image 以外）
  for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if (/@import/i.test(m[1]) || /url\s*\(\s*(?!['"]?\s*data:image\/|['"]?\s*data:font\/|['"]?\s*#)/i.test(m[1])) out.add('external-url');
  }
  if (/<script\b/i.test(text)) out.add('script');
  // SVG を data: で埋め込むと、その中の script・外部参照が親の検査をすり抜ける（属性・CSS のどちらでも）
  if (/data:image\/svg/i.test(text.replace(/[\u0000-\u0020\u007F]+/g, ''))) out.add('svg-data');
  if (!text.includes(PRESENT_AFTER_CSP)) out.add('no-csp');
  return [...out];
}

export interface StudioSavedVariantInput {
  variant?: unknown; slot?: unknown; html?: unknown; bytes?: unknown; htmlSha256?: unknown;
}

export interface StudioSavedResult { ok: boolean; codes: StudioSavedCode[] }

const utf8Len = (s: string): number => new TextEncoder().encode(s).length;

/**
 * 保存された 1 案の文書を検査する。形・大きさ（≤300KB・bytes と一致）・htmlSha256 の一致・HTML の安全性。
 * 通らないものは表示にも版への写しにも使わない（呼び出し側が捨てる）
 */
export async function validateStudioSavedVariant(doc: StudioSavedVariantInput | null | undefined): Promise<StudioSavedResult> {
  const codes: StudioSavedCode[] = [];
  if (!doc || typeof doc !== 'object') return { ok: false, codes: ['shape'] };
  if (!isStudioAiVariantId(doc.variant)) codes.push('variant');
  if (doc.slot !== 'a' && doc.slot !== 'b') codes.push('slot');
  if (typeof doc.html !== 'string' || doc.html.length === 0) {
    codes.push('html-type');
    return { ok: false, codes };
  }
  const n = utf8Len(doc.html);
  if (n > STUDIO_AI_HTML_MAX_BYTES) codes.push('too-large');
  if (doc.bytes !== n) codes.push('bytes-mismatch');
  if (typeof doc.htmlSha256 !== 'string' || doc.htmlSha256 !== await sha256Hex(doc.html)) codes.push('hash-mismatch');
  codes.push(...checkStudioAiHtml(doc.html));
  return { ok: codes.length === 0, codes };
}
