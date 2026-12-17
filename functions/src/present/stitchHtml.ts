/**
 * Stitch の生成 HTML の安全化（PRESENT_LIVE_PLAN §7「Malicious HTML」・§8 U3）。
 * - Before 用の sanitizeBeforeHtml（U2）をそのまま使い（script は全部消える・on*・iframe 等・javascript:・meta refresh を消す）、
 *   その後で **固定の Tailwind CDN の script 1 本だけ**を戻す（元の HTML に `src="https://cdn.tailwindcss.com…"` があったときだけ。
 *   src は検査済みの正規形で書き直す。元のタグの属性は持ち込まない）
 * - CSP meta（PRESENT_STITCH_CSP）を <head> の最初の子に入れる（Before の CSP meta を置き換える）
 * - 本当の境界は CSP + iframe sandbox="allow-scripts"（U6）。ここはその手前の多重化
 * - [OPEN live run L-5] Stitch が inline の `tailwind.config` script を出す場合、ここでは消える（計画どおり）。色の再現が崩れるなら lead-architect へ
 */
import { decodeEntities } from '../ai/site/extract';
import { PRESENT_I2H_ATTRS, PRESENT_SIZE_LIMITS, PRESENT_TEXT_LIMITS } from '../ai/shared/presentContract';
import { cleanText } from './prompts';
import { PRESENT_BEFORE_CSP, sanitizeBeforeHtml } from './sanitize';

/** Stitch 用の CSP（§7。fetch・フォーム送信を許さない。script は Tailwind CDN と inline だけ） */
export const PRESENT_STITCH_CSP =
  "default-src 'none'; script-src https://cdn.tailwindcss.com 'unsafe-inline'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https: data:; connect-src 'none'; form-action 'none'";

export const TAILWIND_CDN = 'https://cdn.tailwindcss.com';

/** 相対 URL の基準（Stitch の HTML に意味のある基準は無い。解決しても届かない名前） */
const STITCH_BASE = new URL('https://stitch-output.invalid/');

const escAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** `<script src="https://cdn.tailwindcss.com[?plugins=a,b]"></script>`（中身が空のものだけ）→ 正規形の src。違えば null */
export function tailwindSrcOf(tag: string, inner: string): string | null {
  if (inner.trim() !== '') return null;
  const m = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
  if (!m) return null;
  const src = decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
  const ok = /^https:\/\/cdn\.tailwindcss\.com(?:\/)?(?:\?plugins=[a-z0-9,-]{1,100})?$/.exec(src);
  if (!ok) return null;
  const q = src.indexOf('?');
  return TAILWIND_CDN + (q >= 0 ? src.slice(q) : '');
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;

/** Stitch の HTML を安全化して CSP meta を入れる。300 KB を超えたら null（Before と同じく outline カード側で扱う） */
/**
 * 0.69.0: サーバーだけが付ける印。どの出口の HTML からも最初に（属性の解析で）消す。
 * data-i2h-photo は image2html の AI が書く印なので、keepPhotoMark（image2html だけ）のときは残す
 */
export function sanitizeStitchHtml(html: string, opts: { keepPhotoMark?: boolean } = {}): string | null {
  if (typeof html !== 'string' || html.length === 0) return null;
  let tailwind: string | null = null;
  // 最初に見つかった正しい Tailwind の script の src だけを覚える（タグそのものは sanitizeBeforeHtml が消す）
  for (const m of html.replace(/<!--[\s\S]*?(-->|$)/g, '').matchAll(SCRIPT_RE)) {
    const src = tailwindSrcOf(`<script${m[1]}>`, m[2]);
    if (src) {
      tailwind = src;
      break;
    }
  }
  const dropAttrs = new Set<string>([PRESENT_I2H_ATTRS.crop, ...(opts.keepPhotoMark ? [] : [PRESENT_I2H_ATTRS.photo])]);
  // 属性の解析で消す（引用符の中の > ・大文字・重複）。解析できない形（<img/data-i2h-crop=…>・引用符の直後の / 区切り）で素通りしても、
  // 印の名前そのものを無効な名前に置き換えて、印として読まれないようにする（ブラウザの属性名は大小文字を区別しない）
  const neutral = (s: string) => s.replace(/data-i2h-crop/gi, 'data-i2h-x-crop').replace(opts.keepPhotoMark ? /(?!)/g : /data-i2h-photo/gi, 'data-i2h-x-photo');
  const safe = neutral(sanitizeBeforeHtml(html, { baseUrl: STITCH_BASE, dropAttrs }));
  const beforeMeta = `<meta http-equiv="Content-Security-Policy" content="${escAttr(PRESENT_BEFORE_CSP)}">`;
  const at = safe.indexOf(beforeMeta);
  if (at < 0) return null; // 想定外の形（安全側: 出さない）
  const stitchMeta = `<meta http-equiv="Content-Security-Policy" content="${escAttr(PRESENT_STITCH_CSP)}">`;
  const tw = tailwind ? `<script src="${escAttr(tailwind)}"></script>` : '';
  const out = safe.slice(0, at) + stitchMeta + tw + safe.slice(at + beforeMeta.length);
  return Buffer.byteLength(out, 'utf8') > PRESENT_SIZE_LIMITS.variantHtmlBytes ? null : out;
}

/** 見える文字（Claude チェック用。head・style・script を除いてタグを外す。redact 済み・≤ checkVisibleChars） */
export function visibleTextOf(html: string): string {
  const body = html
    .replace(/<head\b[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/<[^>]*>/g, ' ');
  return cleanText(decodeEntities(body).replace(/\s+/g, ' '), PRESENT_TEXT_LIMITS.checkVisibleChars);
}
