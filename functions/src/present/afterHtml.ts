/**
 * 0.58.0 After 用の HTML（docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md §5-4〜§5-7・§16）。
 * 入力は sanitizeStitchHtml 済みの Stitch の HTML と、生の HTML から先に取った tailwind.config（parseTailwindConfig。L1）と run.beforeImages。
 * 出力は「script なし・静的 CSS（tailwindcss 3）・PRESENT_AFTER_CSP の meta が先頭・画像の枠に data-pimg / data-pbg」。画像そのものは入れない（ID だけ）。
 * - parseTailwindConfig: eval しない。1 文字ずつの字句解析 + 再帰下降。上限（S4: 16 KB・入れ子・キー数・文字列長）と許可リスト（darkMode・theme(.extend) の 6 キー）
 * - Tailwind に渡すのは毎回新しい { content:[{ raw }], theme:{ extend }, darkMode } だけ（plugins・presets・safelist・important は渡さない）。
 *   raw は class 属性の語だけ（候補数 ≤ classCandidates・危険な文字を含む語は捨てる）。tailwindcss・postcss は **この経路でだけ遅延 require**（callable は読み込まない）
 * - S1: Tailwind の出力・Stitch の <style>・inline の style の 3 か所すべてで、data:image（png・jpeg・webp）以外の url() を丸ごと消し、@font-face を消し、
 *   宣言の中のバックスラッシュを外し image-set() を無効にしてから、既存の cleanCss（固定のダミーの base。L7）を通す。`</` は `<\/`
 * - script・link・meta http-equiv を全部消す・a の href は "#"（S7）・Material Symbols / Icons は中身を空にして隠す・外部の画像の URL は全部消す
 * - 失敗（例外・上限超え・締め切り）は null を返すだけ（呼ぶ側 task.ts が warn を出し、案は失敗にしない）。HTML・alt・URL は記録しない
 */
import { geminiAngleCss } from './angleCss';
import {
  PRESENT_AFTER_ATTRS,
  PRESENT_AFTER_CONFIG_KEY_RE,
  PRESENT_AFTER_CSP,
  PRESENT_AFTER_LIMITS,
  PRESENT_AFTER_PLACEHOLDER_SRC,
  PRESENT_I2H_ATTRS,
  presentPhotoId,
  PRESENT_SIZE_LIMITS,
  isPresentAfterDataUrl,
  type PresentMotionLevel,
  isPresentPhotoImageId,
  presentMascotPick,
  presentUsableImageIds,
  type PresentAfterPackKey,
  type PresentBeforeImage,
  type PresentOpening,
  type PresentBgMotion,
  type PresentAngleTypeface,
} from '../ai/shared/presentContract';
import { paletteOf } from './artFill';
import { applyBgMotion } from './bgMotion';
import { afterDecorPlan, afterPackCss, afterPackKeyOf, decorateAfterHtml, type AfterPackOption } from './afterPacks';
import { parseAttrsKeep, rebuildTag } from './imageInventory';
import { LOGO_RE, TAG_RE, cleanCss, injectCspMeta, parseAttrs, type Attr } from './sanitize';

// ---------------------------------------------------------------------------
// tailwind.config の解析（S4）
// ---------------------------------------------------------------------------

/** 検査済みの tailwind.config（null-prototype のオブジェクト。生 HTML は持たない） */
export interface TailwindConfigData {
  darkMode: 'class' | 'media' | null;
  /** theme.extend（と theme 直下）の許可されたキーだけ */
  extend: Record<string, unknown>;
}

const ALLOWED_THEME_KEYS = ['colors', 'fontFamily', 'fontSize', 'borderRadius', 'spacing', 'boxShadow'] as const;
/** 値に入っていたらその値を捨てる（S4） */
const BAD_VALUE_RE = /[<>{};\\"]|\/\*|url\(|@|expression/i;
/** キーの形が合っても使わない名前（プロトタイプ汚染） */
const DENY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** 字句解析の入れ子の上限（構造として壊れていると見なす。値の入れ子の上限 configDepth は許可リストの側で見る） */
const PARSE_DEPTH_MAX = 12;

type Tok = { t: 'p'; v: string } | { t: 's'; v: string } | { t: 'n'; v: number } | { t: 'i'; v: string };

class ConfigError extends Error {}

/** 1 文字ずつ進める字句解析（正規表現の繰り返しを使わない）。解析できない文字があれば例外 */
function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = src.length;
  const isIdStart = (c: string) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_' || c === '$';
  const isDigit = (c: string) => c >= '0' && c <= '9';
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') {
      i++;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new ConfigError('comment');
      i = end + 2;
    } else if ('{}[]:,'.includes(c)) {
      out.push({ t: 'p', v: c });
      i++;
    } else if (c === '"' || c === "'" || c === '`') {
      let v = '';
      let j = i + 1;
      for (;;) {
        if (j >= n) throw new ConfigError('string');
        const d = src[j];
        if (d === c) break;
        if (c === '`' && d === '$' && src[j + 1] === '{') throw new ConfigError('template');
        if (d === '\\') {
          const e = src[j + 1];
          if (e === undefined) throw new ConfigError('string');
          v += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          j += 2;
        } else {
          v += d;
          j++;
        }
        if (v.length > PRESENT_AFTER_LIMITS.configBytes) throw new ConfigError('string');
      }
      out.push({ t: 's', v });
      i = j + 1;
    } else if (isDigit(c) || ((c === '-' || c === '.') && isDigit(src[i + 1] ?? ''))) {
      let j = i + 1;
      while (j < n && (isDigit(src[j]) || src[j] === '.')) j++;
      const v = Number(src.slice(i, j));
      if (!Number.isFinite(v)) throw new ConfigError('number');
      out.push({ t: 'n', v });
      i = j;
    } else if (isIdStart(c)) {
      let j = i + 1;
      while (j < n && (isIdStart(src[j]) || isDigit(src[j]))) j++;
      out.push({ t: 'i', v: src.slice(i, j) });
      i = j;
    } else {
      // ( ) = + など: 関数呼び出し・式は扱わない（config なしで続ける）
      throw new ConfigError('char');
    }
  }
  return out;
}

/** 値: string | number | boolean | null | Value[] | Record（null-prototype）。識別子の値（変数の参照）は undefined にして捨てる */
type Value = string | number | boolean | null | undefined | Value[] | { [k: string]: Value };

function parseTokens(toks: Tok[]): Value {
  let p = 0;
  let keys = 0;
  const peek = () => toks[p];
  const expect = (v: string) => {
    const t = toks[p++];
    if (!t || t.t !== 'p' || t.v !== v) throw new ConfigError('expect');
  };
  const value = (depth: number): Value => {
    if (depth > PARSE_DEPTH_MAX) throw new ConfigError('depth');
    const t = toks[p++];
    if (!t) throw new ConfigError('eof');
    if (t.t === 's' || t.t === 'n') return t.v;
    if (t.t === 'i') {
      if (t.v === 'true') return true;
      if (t.v === 'false') return false;
      if (t.v === 'null') return null;
      // 素の識別子（変数・関数の参照。後ろに ( や . は字句で落ちる）→ 捨てる
      return undefined;
    }
    if (t.v === '[') {
      const arr: Value[] = [];
      while (peek() && !(peek().t === 'p' && peek().v === ']')) {
        arr.push(value(depth + 1));
        if (peek()?.t === 'p' && peek().v === ',') p++;
        else break;
      }
      expect(']');
      return arr;
    }
    if (t.v === '{') {
      const obj: { [k: string]: Value } = Object.create(null) as { [k: string]: Value };
      while (peek() && !(peek().t === 'p' && peek().v === '}')) {
        const k = toks[p++];
        if (!k || (k.t !== 's' && k.t !== 'i' && k.t !== 'n')) throw new ConfigError('key');
        if (++keys > PRESENT_AFTER_LIMITS.configKeys) throw new ConfigError('keys');
        expect(':');
        const v = value(depth + 1);
        const key = String(k.v);
        if (PRESENT_AFTER_CONFIG_KEY_RE.test(key) && !DENY_KEYS.has(key)) obj[key] = v;
        if (peek()?.t === 'p' && peek().v === ',') p++;
        else break;
      }
      expect('}');
      return obj;
    }
    throw new ConfigError('token');
  };
  const v = value(0);
  if (p !== toks.length) throw new ConfigError('trailing');
  return v;
}

const isObj = (v: Value): v is { [k: string]: Value } => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 許可リストの値（depth はキーの値を 1 として数える。超えた値・危険な文字列・長い文字列は捨てる） */
function cleanValue(v: Value, depth: number): Value {
  if (depth > PRESENT_AFTER_LIMITS.configDepth) return undefined;
  if (typeof v === 'string') return v.length <= PRESENT_AFTER_LIMITS.configStringChars && !BAD_VALUE_RE.test(v) ? v : undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (Array.isArray(v)) {
    const arr = v.map((x) => cleanValue(x, depth + 1)).filter((x) => x !== undefined);
    return arr.length > 0 ? arr : undefined;
  }
  if (isObj(v)) {
    const out: { [k: string]: Value } = Object.create(null) as { [k: string]: Value };
    let any = false;
    for (const k of Object.keys(v)) {
      const c = cleanValue(v[k], depth + 1);
      if (c !== undefined) {
        out[k] = c;
        any = true;
      }
    }
    return any ? out : undefined;
  }
  return undefined;
}

/**
 * <script …>の中身を文書の順に返す（indexOf で探す。12-03 レビュー F4: 正規表現 <script\b[^>]*> は閉じない <script が大量にあると二乗で 35 秒かかった）。
 * 閉じない <script は末尾までを中身とする（以前の正規表現と同じ）
 */
function* scriptBlocks(html: string): Generator<string> {
  const lower = html.toLowerCase();
  let i = 0;
  for (;;) {
    const at = lower.indexOf('<script', i);
    if (at < 0) return;
    // \b 相当: <scripts 等は対象外
    if (/[a-z0-9_]/.test(lower[at + 7] ?? '')) {
      i = at + 7;
      continue;
    }
    const gt = lower.indexOf('>', at + 7);
    // この先に > が無ければ、後ろのどの <script も開かない
    if (gt < 0) return;
    const end = lower.indexOf('</script', gt + 1);
    yield html.slice(gt + 1, end < 0 ? html.length : end);
    if (end < 0) return;
    i = end + 8;
  }
}

/**
 * 生の Stitch HTML の inline の `tailwind.config = {…}` を検査済みのデータにする（eval しない）。
 * 無い・16 KB 超・解析できない・キーが多すぎる → null（Tailwind の既定で続ける）。stitch.ts が sanitize の**前**に呼ぶ（L1）
 */
export function parseTailwindConfig(rawHtml: string | null): TailwindConfigData | null {
  if (typeof rawHtml !== 'string' || rawHtml.length === 0) return null;
  let body: string | null = null;
  for (const inner of scriptBlocks(rawHtml)) {
    const at = inner.indexOf('tailwind.config');
    if (at < 0 || inner.slice(0, at).trim() !== '') continue;
    body = inner.slice(at + 'tailwind.config'.length);
    break;
  }
  if (body === null) return null;
  const eq = body.indexOf('=');
  if (eq < 0 || body.slice(0, eq).trim() !== '') return null;
  let src = body.slice(eq + 1).trim();
  if (src.endsWith(';')) src = src.slice(0, -1);
  if (Buffer.byteLength(src, 'utf8') > PRESENT_AFTER_LIMITS.configBytes) return null;
  let root: Value;
  try {
    root = parseTokens(tokenize(src));
  } catch {
    return null;
  }
  if (!isObj(root)) return null;
  const extend: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const theme = isObj(root.theme) ? root.theme : null;
  const ext = theme && isObj(theme.extend) ? theme.extend : null;
  for (const key of ALLOWED_THEME_KEYS) {
    // theme.extend を優先。theme 直下（上書き）も extend として扱う（既定の色・寸法を消さない）
    const v = cleanValue(ext?.[key], 1) ?? cleanValue(theme?.[key], 1);
    if (v !== undefined) extend[key] = v;
  }
  const dm = root.darkMode;
  return { darkMode: dm === 'class' || dm === 'media' ? dm : null, extend };
}

// ---------------------------------------------------------------------------
// After 専用の CSS の検査（S1・L7）
// ---------------------------------------------------------------------------

/** cleanCss に渡す固定のダミーの base（L7。stitchHtml.ts の STITCH_BASE と同じ。解決しても届かない） */
const AFTER_CSS_BASE = new URL('https://stitch-output.invalid/');

const FONT_FACE_BLOCK_RE = /@font-face\s*\{[^}]*\}?/gi;

/**
 * url(…) を 1 回の走査で書き換える（正規表現の繰り返しを使わない。閉じない url( が大量にあっても線形）。
 * 閉じた url(…) は onUrl(中身・引用符を外したもの, 元の文字列) の戻り値に、閉じていない url( は無効な x( にする
 */
function mapCssUrlFns(s: string, onUrl: (inner: string, whole: string) => string): string {
  const lower = s.toLowerCase();
  let out = '';
  let i = 0;
  let close = -2;
  for (;;) {
    const at = lower.indexOf('url(', i);
    if (at < 0) return out + s.slice(i);
    out += s.slice(i, at);
    if (close !== -1 && close < at + 4) close = s.indexOf(')', at + 4);
    if (close === -1) {
      out += 'x(';
      i = at + 4;
      continue;
    }
    const whole = s.slice(at, close + 1);
    const raw = s.slice(at + 4, close).trim();
    const q = raw[0];
    const inner = (q === '"' || q === "'") && raw.length >= 2 && raw[raw.length - 1] === q ? raw.slice(1, -1).trim() : raw;
    out += onUrl(inner, whole);
    i = close + 1;
  }
}

/** url() の中身が data:image（png・jpeg・webp）でなければ丸ごと消す（閉じていない url( は無効に） */
const dropRemoteUrls = (s: string) => mapCssUrlFns(s, (inner, whole) => (isPresentAfterDataUrl(inner) ? whole : ''));

/** 宣言の中身: バックスラッシュ（u\72l( のように関数名を綴る手口）を外し、image-set(（文字列だけで URL を書ける）を無効にしてから url() を検査 */
const cleanDeclarations = (s: string) => dropRemoteUrls(s.replace(/\\/g, '').replace(/(?:-webkit-)?image-set\(/gi, 'x('));

/** CSS の文字列（"…" / '…'。エスケープを含む・改行で終わる） */
const CSS_STRING_RE = /"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'/g;
/**
 * エスケープを含む関数名（u\72l( ・ image-s\65t( ・ \75rl( 等）。セレクタのエスケープ（.md\:flex・calc\(…\)）は ( が逃がしてあるので当たらない。
 * いちばん内側の {…} の外（CSS の入れ子・壊れた波括弧）でも関数名を綴らせない（12-03 レビュー F2）
 */
// 名前の続き（末尾の ( は正規表現に含めない＝続きが ( で終わらなくても戻り読みしない。長い英字の連続でも線形）
const ESCAPED_FN_RE = /(?:[a-zA-Z0-9_-]|\\[0-9a-fA-F]{1,6}[ \t\n\r\f]?|\\[^\n\r\f0-9a-fA-F])+/g;

/**
 * S1: data:image（png・jpeg・webp の base64）以外の url() を丸ごと消し、@font-face を消す。宣言（いちばん内側の {…}・inline の style 全体）では
 * バックスラッシュを外し image-set を無効にする（セレクタのエスケープ .md\:flex は残す）。最後に cleanCss（@import・expression・behavior の削除・`</` のエスケープ。L7）
 */
export function afterCss(css: string, inline = false): string {
  let c = css.replace(/\u0000/g, '').replace(/\/\*[\s\S]*?(\*\/|$)/g, '');
  // F2: 波括弧を含む文字列は空に（"}" でいちばん内側の {…} の判定がずれ、宣言のエスケープが残った）
  c = c.replace(CSS_STRING_RE, (s) => (/[{}]/.test(s) ? '""' : s)).replace(FONT_FACE_BLOCK_RE, '');
  c = inline ? cleanDeclarations(c) : c.replace(/\{([^{}]*)\}/g, (_m, body: string) => `{${cleanDeclarations(body)}}`);
  // 全体でも: エスケープで綴った関数名・image-set( を無効に（宣言の外に残ったもの）
  c = c.replace(ESCAPED_FN_RE, (run: string, at: number, all: string) => (all[at + run.length] === '(' && run.includes('\\') ? 'x' : run)).replace(/(?:-webkit-)?image-set\(/gi, 'x(');
  return cleanCss(dropRemoteUrls(c), AFTER_CSS_BASE);
}

// ---------------------------------------------------------------------------
// 静的 CSS（tailwindcss 3。遅延 require）
// ---------------------------------------------------------------------------

/** class の語として Tailwind に渡さない文字（コメント・エスケープ・ブロック・at-rule。postcss の sourceMappingURL も含めて入口で断つ） */
const BAD_CLASS_RE = /\/\*|\*\/|[\\<>{};@`]/;
const CLASS_TOKEN_MAX = 200;

/** HTML の class 属性の語（重複なし）。候補数の上限を超えたら null */
export function classTokens(html: string): string[] | null {
  const out = new Set<string>();
  for (const m of html.matchAll(TAG_RE)) {
    if (m[1] === '/' || !/\bclass\s*=/i.test(m[3])) continue;
    const cls = parseAttrs(m[3]).find((a) => a.name === 'class')?.value;
    if (!cls) continue;
    for (const t of cls.split(/\s+/)) {
      if (t === '' || t.length > CLASS_TOKEN_MAX || BAD_CLASS_RE.test(t)) continue;
      out.add(t);
      if (out.size > PRESENT_AFTER_LIMITS.classCandidates) return null;
    }
  }
  return [...out];
}

export type CompileCss = (classes: string[], config: TailwindConfigData | null) => Promise<string>;

/** tailwindcss 3 で静的 CSS を作る（毎回新しい設定オブジェクト。plugins 等は渡さない。postcss は map:false で前の source map を読まない） */
export const compileTailwindCss: CompileCss = async (classes, config) => {
  // 遅延 require（worker の After の経路でだけ読み込む。callable のコールドスタートに載せない）
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postcss = require('postcss') as typeof import('postcss');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const tailwind = require('tailwindcss') as (cfg: Record<string, unknown>) => import('postcss').AcceptedPlugin;
  const extend = config ? (JSON.parse(JSON.stringify(config.extend)) as Record<string, unknown>) : {};
  const twConfig = {
    content: [{ raw: classes.join(' '), extension: 'html' }],
    theme: { extend },
    // [DECISION backend 12-03] 常に class（発表 PC の OS のダークモードで After だけ暗くならない。Stitch のスクリーンショットは明るい表示）
    darkMode: 'class',
  };
  const r = await postcss([tailwind(twConfig)]).process('@tailwind base;@tailwind components;@tailwind utilities;', { from: undefined, map: false });
  return r.css;
};

// ---------------------------------------------------------------------------
// HTML の組み立てと枠への割り当て（§5-5・§5-6）
// ---------------------------------------------------------------------------

/**
 * 0.62.0-quality（PLAN_0.62.0 §5 Q1）: 日本語の改行（助詞だけの行・語の途中の改行を減らす）。全案（パックの有無によらず）の After に入る。
 * - 見出し: 文節で折る（auto-phrase。lang="ja" のとき効く）。使えない描画系では keep-all（語の途中で切らない）＋はみ出すときは anywhere で折る（狭い列でもはみ出さない）。行の長さをそろえる（balance）
 * - 本文: 文節で折る（使えなければ既定のまま。keep-all は長い段落で崩れるので使わない）・最後の行が 1 語だけにならない（pretty）
 * - :where() で詳細度 0（Stitch の break-* / text-* のクラスとパックの規則が常に勝つ）。定数の文字列（url(・@import・バックスラッシュなし）
 */
export const AFTER_JA_WRAP_CSS =
  ':where(h1,h2,h3,h4,h5,h6){word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance}' +
  ':where(p,li,dd,figcaption,blockquote){overflow-wrap:anywhere;text-wrap:pretty}' + // anywhere: auto-phrase の 1 句が狭い枠（カード）からはみ出さない（12-07 目視: 375 で「持ち帰りなし」が切れた）
  '@supports (word-break:auto-phrase){:where(h1,h2,h3,h4,h5,h6,p,li,dt,dd,figcaption,blockquote){word-break:auto-phrase}}';
/** 日本語のシステムフォント（Google Fonts は読めない。U-10） */
const AFTER_BASE_CSS =
  'html,body{font-family:"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Yu Gothic","Meiryo",system-ui,sans-serif}' +
  '[class*="material-symbols"],[class*="material-icons"]{display:none!important}' +
  // 置き換えられていない枠（src="data:,"）は灰色の面にする（壊れた画像のアイコンを出さない。alt は "" にしてある。url() は使わない）
  'img[data-pimg][src="data:,"]{background-color:#e5e7eb;color:transparent}' +
  AFTER_JA_WRAP_CSS;
/**
 * 0.59.0 コード所有の動きの層（PLAN_0.59.0_RESEMBLANCE §5.4・lead r1 F1）。Stitch が動きを書かなくても After で必ず動く。
 * - 読み込み時の段差つきの動きだけ（animation-timeline・スクロール連動は使わない。12-08 後の TODO）
 * - すべて prefers-reduced-motion: no-preference の中。セレクタは :where() で詳細度 0（Stitch が自分で書いた動きが常に勝つ）
 * - 透明は @keyframes の from だけ・fill-mode は backwards（遅れの間だけ from、終われば宣言の既定値＝見える）。要素の宣言に opacity を書かない
 * - lively の遅れは 0.08 s 刻みで最大 0.4 s・長さ 0.6 s → 読み込みから 1.0 s 以内にすべて最終状態
 * - 定数の文字列。url(・@import・バックスラッシュを含まない（テストで固定。afterCss を通さずに head へ入れるため）
 */
const MOTION_HERO =
  '@keyframes pmotion-fade{from{opacity:0}}' +
  ':where(body > header,body > main > section:first-child,body > section:first-of-type){animation:pmotion-fade .6s ease-out backwards}' +
  ':where(a[class*="bg-"],button){transition:transform .2s ease,box-shadow .2s ease}' +
  ':where(a[class*="bg-"]:hover,button:hover){transform:translateY(-1px)}';
const MOTION_SECTIONS =
  '@keyframes pmotion-up{from{opacity:0;transform:translateY(16px)}}' +
  ':where(section){animation:pmotion-up .6s ease-out backwards}' +
  ':where(section:nth-of-type(2)){animation-delay:.08s}' +
  ':where(section:nth-of-type(3)){animation-delay:.16s}' +
  ':where(section:nth-of-type(4)){animation-delay:.24s}' +
  ':where(section:nth-of-type(5)){animation-delay:.32s}' +
  ':where(section:nth-of-type(n+6)){animation-delay:.4s}';
const reducedMotionOk = (css: string) => `@media (prefers-reduced-motion: no-preference){${css}}`;
export const AFTER_MOTION_CSS: Readonly<Record<Exclude<PresentMotionLevel, 'none'>, string>> = Object.freeze({
  subtle: reducedMotionOk(MOTION_HERO),
  // 段差（section）を先に、hero を後に（同じ詳細度 0 なので後が勝つ → 最初の section は遅れ 0 の fade）
  lively: reducedMotionOk(MOTION_SECTIONS + MOTION_HERO),
});

const LOGO_STYLE = 'height:40px;width:auto;max-width:220px;object-fit:contain;border-radius:0';
const NEUTRAL_IMG_STYLE = 'background:#e5e7eb;object-fit:cover';
const NEUTRAL_BG_STYLE = 'background-color:#e5e7eb';
const PBG_TOKEN = `url(${PRESENT_AFTER_PLACEHOLDER_SRC})`;
const PBG_SENTINEL = '\u0001PBG\u0001';

const AVATAR_ALT_RE = /^(?:profile|avatar|user)\b|\bavatar\b/i;
const AVATAR_W_RE = /(?:^|\s)w-(?:8|9|10|11|12)(?:\s|$)/;
const MATERIAL_RE = /(?:^|\s)material-(?:symbols|icons)[\w-]*(?:\s|$)/i;
/** inline style の背景の画像（url( と background を含む。繰り返しの正規表現を使わない） */
const isBgStyle = (s: string) => /url\(/i.test(s) && /background/i.test(s);

export interface AfterSlots {
  logo: number;
  /** 0.69.0 image2html: サーバーが切り出して埋めた AI の写真（data-i2h-crop）の数。使ったときだけ入る */
  crop?: number;
  photo: number;
  illustration: number;
  placeholder: number;
  hidden: number;
}

/**
 * 写真・イラストの割り当て（文書の順に呼ぶ）。0.66.0: お客様の写真を目録の順で先に → Before の写真は面積の大きい順 → イラスト 1 回 → 写真の使い回し（1 枚 photoUses 回まで）→ null。
 * 0.60.0 mascotPlaced（afterDecorPlan で飾りがマスコットを置くと決まったときだけ）: マスコット（presentMascotPick の mascotId）は写真の枠に入れない。
 * イラスト 1 回の枠は 2 番目のイラスト（decoId）が使う。置かない（section が無い等）なら 0.59.0 と同じ（Codex P2）
 */
function photoPicker(images: readonly PresentBeforeImage[], mascotPlaced = false, noIllustration = false) {
  const usable = presentUsableImageIds(images);
  // 0.66.0: お客様の写真（id 9000+slot）は目録の順（presentPhotoImages: メインの写真が先）で先に、Before の写真は今まで通り面積の大きい順
  const usablePhotos = images.filter((i) => usable.has(i.id) && i.role === 'photo');
  const photos = [
    ...usablePhotos.filter((i) => isPresentPhotoImageId(i.id)),
    ...usablePhotos.filter((i) => !isPresentPhotoImageId(i.id)).sort((a, b) => b.w * b.h - a.w * a.h || b.bytes - a.bytes || a.id - b.id),
  ];
  const decoId = mascotPlaced ? presentMascotPick(images).decoId : null;
  const illustration = noIllustration ? undefined : mascotPlaced
    ? images.find((i) => i.id === decoId)
    : images.find((i) => usable.has(i.id) && i.role === 'illustration');
  const uses = new Map<number, number>();
  let illusDone = false;
  const next = (only?: (img: PresentBeforeImage) => boolean): { id: number; fit: 'cover' | 'contain'; kind: 'photo' | 'illustration' } | null => {
    if (only) {
      // 方式B の全面の枠: 条件に合う写真だけ（使っていないもの→上限まで）。イラストは入れない
      const ok = photos.filter(only);
      const p = ok.find((x) => !uses.has(x.id)) ?? ok.find((x) => (uses.get(x.id) ?? 0) < PRESENT_AFTER_LIMITS.photoUses);
      if (!p) return null;
      uses.set(p.id, (uses.get(p.id) ?? 0) + 1);
      return { id: p.id, fit: 'cover', kind: 'photo' };
    }
    const fresh = photos.find((p) => !uses.has(p.id));
    if (fresh) {
      uses.set(fresh.id, 1);
      return { id: fresh.id, fit: 'cover', kind: 'photo' };
    }
    if (illustration && !illusDone) {
      illusDone = true;
      return { id: illustration.id, fit: 'contain', kind: 'illustration' };
    }
    const again = photos.find((p) => (uses.get(p.id) ?? 0) < PRESENT_AFTER_LIMITS.photoUses);
    if (!again) return null;
    uses.set(again.id, (uses.get(again.id) ?? 0) + 1);
    return { id: again.id, fit: 'cover', kind: 'photo' };
  };
  // 0.69.0: data-i2h-photo で明示された写真（お客様の写真）を使った印（まだ 1 回も使っていなければ「新しい 1 枚」を消費しない）
  return Object.assign(next, { claim: (id: number) => uses.set(id, (uses.get(id) ?? 0) + 1) });
}

const setAttr = (attrs: Attr[], name: string, value: string | null) => {
  const a = attrs.find((x) => x.name === name);
  if (a) a.value = value;
  else attrs.push({ name, value });
};
const dropAttr = (attrs: Attr[], ...names: string[]) => attrs.filter((a) => !names.includes(a.name));

/** inline style の掃除。bg の url() は先に印に変えておき（S1 で消えないように）、掃除の後で url(data:,) に戻す */
function cleanInlineStyle(style: string, keepBgSlot: boolean): string {
  const marked = keepBgSlot ? mapCssUrlFns(style, () => PBG_SENTINEL) : style;
  return afterCss(marked, true).split(PBG_SENTINEL).join(PBG_TOKEN);
}

export interface AfterBuild {
  html: string | null;
  status: 'ok' | 'empty' | 'too-many-classes' | 'css-too-large' | 'too-large' | 'timeout' | 'error';
  ms: number;
  bytes: number;
  slots: AfterSlots;
  /** 0.60.0: opts.pack を渡したときだけ（パックの鍵とマスコットの枠の数。ログ用） */
  pack?: { key: PresentAfterPackKey; mascotSlots: number };
}

export interface AfterBuildOptions {
  compileCss?: CompileCss;
  now?: () => number;
  timeoutMs?: number;
  /** 0.59.0 コード所有の動きの層（既定 none = 付けない。PDF 等の静止画用）。task.ts は presentMotionLevel(index) を渡す */
  motion?: PresentMotionLevel;
  /**
   * 0.60.0 演出パック（PLAN_0.60.0_WOW §5.2）。あるとき: マスコットを写真の枠から外す・飾り（decorateAfterHtml）・motion の代わりにパックの CSS。
   * 無いときは 0.59.0 と同じ出力。ここでは AFTER_WOW_PACKS を見ない（task.ts だけが決める。lead F2）
   */
  pack?: AfterPackOption;
  /** 0.69.0: data-i2h-crop・data-i2h-photo の印を使う（task.ts が ownDesign = image2html のときだけ true。他の出口では印を消すだけ） */
  allowI2h?: boolean;
  /**
   * 方式B（brief.angles がある案）。pack と一緒には使わない（飾り・マスコットを置かない）。
   * 全面の背景の枠には JPEG の写真だけ（無ければ枠を消して地の色）／data-slot="art|flag|map" の枠に写真を入れない／
   * 主ボタン（cta と同じ文言の a・button）は ctaKeep 個まで（先頭 2 つと最後。ほかは文字リンク）
   */
  angles?: { cta: string; opening?: PresentOpening; bgMotion?: PresentBgMotion; typeface?: PresentAngleTypeface };
}

export { PRESENT_OPENINGS, type PresentOpening } from '../ai/shared/presentContract';

/** tailwind.config の primary（#rgb / #rrggbb だけ。無ければ null） */
function configPrimary(config: TailwindConfigData | null): string | null {
  const colors = config?.extend?.colors;
  if (!colors || typeof colors !== 'object') return null;
  const c = colors as Record<string, unknown>;
  const hexOf = (v: unknown): string | null => {
    const x = typeof v === 'string' ? v : v && typeof v === 'object' ? (v as Record<string, unknown>).DEFAULT ?? (v as Record<string, unknown>)['600'] ?? (v as Record<string, unknown>)['500'] : null;
    return typeof x === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(x.trim()) ? x.trim() : null;
  };
  // primary → 1 段の入れ子の primary（brand.primary 等）→ brand → accent
  const nested = Object.values(c).map((v) => (v && typeof v === 'object' ? hexOf((v as Record<string, unknown>).primary) : null)).find((x) => x);
  return hexOf(c.primary) ?? nested ?? hexOf(c.brand) ?? hexOf(c.accent);
}

/** オープニングの見た目の手がかり（ロゴの明るさ・マスコットの有無） */
export interface PresentOpeningLook {
  /** ロゴが白抜き（light）なら色の幕、そうでなければ白い幕（ロゴが消えないように） */
  tone?: 'light' | 'dark';
  mascot?: boolean;
}

/**
 * オープニングの CSS。幕のふだんの形は「見えない」（動きを止める PDF・動きを減らす設定では幕が出ない）。
 * 動くときだけ keyframes の始まりで幕が見え、最後に消える（forwards）。そのあと最初のセクションがふわっと上がる。
 * 2026-12-16: 白い札にロゴを小さく載せる形をやめた（安っぽい・白抜きのロゴが消える）。ロゴは大きく札なし、幕の色はロゴの明るさで決める。
 * マスコットがいれば、ロゴの上にぴょんと出る
 */
export function presentOpeningCss(kind: PresentOpening, color: string, look: PresentOpeningLook = {}): string {
  const light = look.tone === 'light';
  // 幕の色: 白抜きのロゴ → ブランド色の幕に白の線 ／ それ以外 → 白い幕にブランド色の線（幕の下端にブランド色の帯）
  const curtain = light ? `background:${color}` : `background:#fff;box-shadow:inset 0 -6px 0 ${color}`;
  const lineColor = light ? '#fff' : color;
  const extra = look.mascot ? 0.5 : 0;
  const base = `.popen{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;pointer-events:none;visibility:hidden;opacity:0}` +
    `.popen-in{display:flex;flex-direction:column;align-items:center;gap:20px}` +
    `.popen-logo{height:clamp(64px,9vw,112px);width:auto;max-width:min(64vw,440px);object-fit:contain}` +
    `.popen-mascot{height:clamp(96px,14vw,168px);width:auto;max-width:40vw;object-fit:contain}` +
    `.popen-line{display:block;height:3px;width:0;border-radius:3px;background:${lineColor}}`;
  const parts = `@keyframes popen-logo{from{opacity:0;transform:translateY(10px) scale(.94)}}` +
    `@keyframes popen-line{from{width:0}to{width:min(40vw,200px)}}` +
    `@keyframes popen-hop{0%{opacity:0;transform:translateY(48px) scale(.6)}55%{opacity:1;transform:translateY(-14px) scale(1.06)}75%{transform:translateY(4px) scale(.98)}100%{transform:none}}` +
    `.popen-logo{animation:popen-logo .6s ${look.mascot ? '.35s' : '.05s'} cubic-bezier(.2,.8,.2,1) both}` +
    `.popen-line{animation:popen-line .7s ${look.mascot ? '.6s' : '.3s'} ease-out both}` +
    `.popen-mascot{animation:popen-hop .7s .05s cubic-bezier(.3,.7,.3,1) both}`;
  const anim: Record<PresentOpening, string> = {
    wipe: `.popen{${curtain}}` +
      `@keyframes popen-wipe{0%,55%{visibility:visible;opacity:1;transform:translateY(0)}99%{visibility:visible;opacity:1;transform:translateY(-100%)}100%{visibility:hidden;opacity:0;transform:translateY(-100%)}}` +
      `.popen{animation:popen-wipe ${1.6 + extra}s cubic-bezier(.7,0,.3,1) both}`,
    iris: `.popen{${curtain}}` +
      `@keyframes popen-iris{0%,50%{visibility:visible;opacity:1;clip-path:circle(150% at 50% 50%)}99%{visibility:visible;opacity:1;clip-path:circle(0% at 50% 50%)}100%{visibility:hidden;opacity:0}}` +
      `.popen{animation:popen-iris ${1.7 + extra}s cubic-bezier(.6,0,.2,1) both}`,
    fade: `.popen{${light ? `background:${color}` : 'background:#fff'}}` +
      `@keyframes popen-fade{0%,62%{visibility:visible;opacity:1}99%{visibility:visible;opacity:0}100%{visibility:hidden;opacity:0}}` +
      `.popen{animation:popen-fade ${1.9 + extra}s ease both}`,
  };
  const delay = (kind === 'fade' ? 1.5 : 1.2) + extra;
  const rise = `@keyframes popen-rise{from{opacity:0;transform:translateY(16px)}}` +
    `:where(body > main > section:first-child,body > section:first-of-type){animation:popen-rise .8s ${delay.toFixed(1)}s ease-out backwards}`;
  return base + `@media (prefers-reduced-motion: no-preference){${anim[kind]}${parts}${rise}}`;
}

const placeholderImg = (cls: string, id: number) => rebuildTag('img', [
  { name: 'class', value: cls }, { name: PRESENT_AFTER_ATTRS.pimg, value: String(id) }, { name: 'src', value: PRESENT_AFTER_PLACEHOLDER_SRC }, { name: 'alt', value: '' },
], '');

/** オープニングの幕（body の直後に入れる）。マスコット・ロゴの画像があれば入れる（画面が data-pimg を置き換える） */
function openingMarkup(logoId: number | null, mascotId: number | null = null): string {
  const mascot = mascotId === null ? '' : placeholderImg('popen-mascot', mascotId);
  const logo = logoId === null ? '' : placeholderImg('popen-logo', logoId);
  return `<div class="popen" aria-hidden="true"><div class="popen-in">${mascot}${logo}<i class="popen-line"></i></div></div>`;
}

/** 方式B の画像の枠の印（デザイン AI が付ける）。写真の枠は photo（＝今のページの写真を入れてよい） */
export const PRESENT_SLOT_KINDS = ['photo', 'art', 'flag', 'map', 'bg'] as const;
const NON_PHOTO_SLOT = new Set(['art', 'flag', 'map', 'bg']);
/** 方式B: 全面の背景らしい img（absolute で枠いっぱい） */
const FULL_BLEED_IMG = (cls: string) => /(?:^|\s)absolute(?:\s|$)/.test(cls) && (/(?:^|\s)inset-0(?:\s|$)/.test(cls) || (/(?:^|\s)w-full(?:\s|$)/.test(cls) && /(?:^|\s)h-full(?:\s|$)/.test(cls)));
/** 方式B の主ボタンの数の上限 */
export const PRESENT_CTA_KEEP = 3;
const CTA_LINK_CLASS = 'underline underline-offset-4 font-semibold';
const normCta = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/gi, '').replace(/[\s→›>＞→]+/g, '');

/** 方式B: cta と同じ文言の a・button を数え、先頭 2 つと最後の 1 つ以外を文字リンクにする（ボタンの見た目の class・style を外す） */
export function limitCtaButtons(html: string, cta: string, keep: number = PRESENT_CTA_KEEP): string {
  const label = normCta(cta);
  if (!label) return html;
  const re = /<(a|button)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
  const hits: number[] = [];
  for (const m of html.matchAll(re)) if (normCta(m[3]) === label) hits.push(m.index ?? 0);
  if (hits.length <= keep) return html;
  const keepSet = new Set([...hits.slice(0, keep - 1), hits[hits.length - 1]]);
  return html.replace(re, (m, tag: string, attrStr: string, inner: string, at: number) => {
    if (normCta(inner) !== label || keepSet.has(at)) return m;
    const attrs = parseAttrsKeep(attrStr).filter((a) => a.name !== 'style');
    setAttr(attrs, 'class', CTA_LINK_CLASS);
    return `${rebuildTag(tag.toLowerCase(), attrs, '')}${inner.replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, '')}</${tag}>`;
  });
}

const TIMEOUT = Symbol('timeout');
/** タグ、またはタグとして読めない <（<!DOCTYPE は残す）。後者は rawName が undefined */
const TAG_OR_LT_RE = new RegExp(`${TAG_RE.source}|<(?!!doctype\\b)`, 'gi');
/**
 * 組み立て後の検査（多重の防御）: タグとして読めない <・<script・on で始まる属性が 1 つでもあれば true。
 * 正規表現の単純な一致（/\son\w+=/）は data URL の base64（…/onAb=）に誤って当たるため、タグを読んで属性名で見る
 */
export function unsafeAfterHtml(html: string): boolean {
  for (const m of html.matchAll(TAG_OR_LT_RE)) {
    if (m[2] === undefined) return true;
    if (m[1] === '/') continue;
    if (m[2].toLowerCase() === 'script') return true;
    if (m[3] && parseAttrs(m[3]).some((a) => a.name.startsWith('on'))) return true;
  }
  return /<script\b/i.test(html);
}

/**
 * After の HTML（§5-5〜§5-7）。stitchHtml は sanitizeStitchHtml 済みのもの。失敗しても例外を投げない（html:null と status）
 */
export async function buildAfterHtml(
  stitchHtml: string | null, config: TailwindConfigData | null, beforeImages: readonly PresentBeforeImage[] | null | undefined, opts: AfterBuildOptions = {},
): Promise<AfterBuild> {
  const now = opts.now ?? Date.now;
  const t0 = now();
  const slots: AfterSlots = { logo: 0, photo: 0, illustration: 0, placeholder: 0, hidden: 0 };
  let packInfo: AfterBuild['pack'];
  const done = (status: AfterBuild['status'], html: string | null = null): AfterBuild => ({
    html, status, ms: Math.max(0, now() - t0), bytes: html ? Buffer.byteLength(html, 'utf8') : 0, slots, ...(packInfo ? { pack: packInfo } : {}),
  });
  if (typeof stitchHtml !== 'string' || stitchHtml.length === 0) return done('empty');
  try {
    const images = beforeImages ?? [];
    const usable = presentUsableImageIds(images);
    const logo = images.find((i) => usable.has(i.id) && i.role === 'logo') ?? null;
    const angles = opts.pack ? undefined : opts.angles;
    const pack = opts.pack;

    // 1. script・link・meta http-equiv を消し、<style> は退避（S1 を通して head に戻す）
    let h = stitchHtml.replace(/\u0000/g, '').replace(/<!--[\s\S]*?(-->|$)/g, '');
    h = h.replace(/<script\b[\s\S]*?(<\/script\s*>|$)/gi, '');
    const styles: string[] = [];
    h = h.replace(/<style\b[^>]*>([\s\S]*?)(<\/style\s*>|$)/gi, (_m, css: string) => {
      styles.push(css);
      return '';
    });
    // 0.60.0: 飾りがマスコットを置くかを先に決めてから写真の枠を選ぶ（置かないならイラストは 0.59.0 と同じく写真の枠へ。Codex P2）
    const nextPhoto = photoPicker(images, pack !== undefined && afterDecorPlan(h, images, pack, PRESENT_AFTER_LIMITS.photoUses).mascot, angles !== undefined);

    // 2. タグを 1 回だけ文書の順に書き換える
    const header = /<header\b[\s\S]*?(<\/header\s*>|$)/i.exec(h);
    const inHeader = (at: number) => header !== null && at >= header.index && at < header.index + header[0].length;
    let logoDone = false;
    h = h.replace(TAG_OR_LT_RE, (m, close: string, rawName: string | undefined, attrStr: string, selfClose: string, offset: number) => {
      // F3: タグとして読めない < は文字にする（<img/src=x onerror=…> 等をブラウザにタグとして読ませない）
      if (rawName === undefined) return '&lt;';
      const name = rawName.toLowerCase();
      if (name === 'link' || name === 'script' || (name === 'meta' && /http-equiv/i.test(attrStr))) return '';
      if (close === '/') return m;
      let attrs = parseAttrsKeep(attrStr);
      // L5: 元からある data-pid / data-pimg / data-pbg を消す。srcset 等の外部参照・フォームの送り先も消す
      attrs = dropAttr(attrs, PRESENT_AFTER_ATTRS.pid, PRESENT_AFTER_ATTRS.pimg, PRESENT_AFTER_ATTRS.pbg, 'srcset', 'imagesrcset', 'poster', 'background', 'action', 'formaction', 'ping', 'srcdoc');
      attrs = attrs.filter((a) => !a.name.startsWith('on'));
      // 外部の URL を残さない: a / area の href は "#"（S7）、それ以外の href・xlink:href は # で始まるものだけ、img 以外の src は消す
      if (name === 'a' || name === 'area') {
        if (attrs.some((a) => a.name === 'href')) setAttr(attrs, 'href', '#');
      } else {
        attrs = attrs.filter((a) => !((a.name === 'href' || a.name === 'xlink:href') && !(a.value ?? '').startsWith('#')));
      }
      if (name !== 'img') attrs = attrs.filter((a) => a.name !== 'src');
      const cls = attrs.find((a) => a.name === 'class')?.value ?? '';
      let material = false;
      if (MATERIAL_RE.test(cls)) {
        material = true;
        setAttr(attrs, 'aria-hidden', 'true');
      }
      // inline style: 背景の画像の枠（img 以外）→ 写真を割り当て
      const styleAttr = attrs.find((a) => a.name === 'style');
      if (styleAttr && styleAttr.value !== null) {
        const bgSlot = name !== 'img' && isBgStyle(styleAttr.value);
        let style = cleanInlineStyle(styleAttr.value, bgSlot);
        if (bgSlot && angles) {
          // 方式B: 背景の画像は今のページの写真で埋めない（キャプチャ・図が背景に入るため）。url は消して地の色のまま
          style = style.split(PBG_TOKEN).join('none');
        } else if (bgSlot) {
          const pick = nextPhoto();
          if (pick) {
            setAttr(attrs, PRESENT_AFTER_ATTRS.pbg, String(pick.id));
            style += `;background-size:${pick.fit};background-position:center;background-repeat:no-repeat`;
            slots[pick.kind]++;
          } else {
            setAttr(attrs, PRESENT_AFTER_ATTRS.pbg, '');
            style = style.split(PBG_TOKEN).join('none') + `;${NEUTRAL_BG_STYLE}`;
            slots.placeholder++;
          }
        }
        styleAttr.value = style;
      }
      if (name === 'img') {
        // 0.69.0 image2html: ① サーバーが埋めた AI の写真（印 data-i2h-crop ＋ 有効な data:image）は src をそのまま残す（枠にしない・alt も残す）。印だけ・無効な src は印を消して枠へ
        const cropAttr = opts.allowI2h ? attrs.find((a) => a.name === PRESENT_I2H_ATTRS.crop) : undefined;
        const srcA = attrs.find((a) => a.name === 'src');
        attrs = dropAttr(attrs, PRESENT_I2H_ATTRS.crop);
        if (cropAttr && srcA && isPresentAfterDataUrl(srcA.value)) {
          setAttr(attrs, PRESENT_I2H_ATTRS.crop, '1');
          slots.crop = (slots.crop ?? 0) + 1;
          return rebuildTag(name, attrs, selfClose);
        }
        // ② HTML を書く AI の data-i2h-photo="slot"（お客様の写真）は、その slot の画像（ID 9000+slot）の枠にする。目録に無い slot は普通の枠（次の写真）へ
        const phA = opts.allowI2h ? attrs.find((a) => a.name === PRESENT_I2H_ATTRS.photo) : undefined;
        attrs = dropAttr(attrs, PRESENT_I2H_ATTRS.photo);
        // 0.70.0: "s12" = 今のサイトの画像（Before の ID 12。お客様の写真の ID 9000+ とは重ならない）。対象は同じ run の目録にある使える Before の画像（id < 100）。添付した分に限る確認はここではしない（モデルが他の ID を書いても、同じ run の画像なので害はない）
        const siteM = phA ? /^s([0-9]{1,2})$/.exec(phA.value ?? '') : null;
        const own = phA && /^[0-9]$/.test(phA.value ?? '')
          ? images.find((i) => i.id === presentPhotoId(Number(phA.value)) && usable.has(i.id))
          : siteM ? images.find((i) => i.id === Number(siteM[1]) && !isPresentPhotoImageId(i.id) && usable.has(i.id)) : undefined;
        if (own) {
          attrs = dropAttr(attrs, 'src');
          attrs.push({ name: 'src', value: PRESENT_AFTER_PLACEHOLDER_SRC });
          setAttr(attrs, 'alt', '');
          setAttr(attrs, PRESENT_AFTER_ATTRS.pimg, String(own.id));
          nextPhoto.claim(own.id);
          const st = attrs.find((a) => a.name === 'style');
          const fit = own.role === 'logo' ? 'contain' : 'cover';
          if (own.role === 'logo') setAttr(attrs, 'style', `${st?.value ? `${st.value};` : ''}object-fit:contain`);
          else setAttr(attrs, 'style', `${st?.value ? `${st.value};` : ''}object-fit:${fit}`);
          if (own.role === 'logo') {
            slots.logo++;
            // header の中のロゴを AI が明示したら、header のロゴの枠は済み（2 枚目のロゴを足さない・後ろの header の img をロゴ扱いしない）
            if (inHeader(offset)) logoDone = true;
          } else slots.photo++;
          return rebuildTag(name, attrs, selfClose);
        }
        const alt = attrs.find((a) => a.name === 'alt')?.value ?? attrs.find((a) => a.name === 'data-alt')?.value ?? '';
        const here = inHeader(offset);
        const logoAlt = LOGO_RE.test(alt);
        const isAvatar = !logoAlt && (AVATAR_ALT_RE.test(alt) || (/(?:^|\s)rounded-full(?:\s|$)/.test(cls) && AVATAR_W_RE.test(cls) && (!here || logoDone)));
        const isLogoSlot = logoAlt || (here && !logoDone && !isAvatar);
        attrs = dropAttr(attrs, 'src');
        attrs.push({ name: 'src', value: PRESENT_AFTER_PLACEHOLDER_SRC });
        // Chrome は alt のある読めない画像に壊れたアイコンを描く → 枠の alt は空（置き換えに失敗しても灰色の面だけ）
        setAttr(attrs, 'alt', '');
        const addStyle = (s: string) => {
          const st = attrs.find((a) => a.name === 'style');
          if (st && st.value) st.value = `${st.value};${s}`;
          else setAttr(attrs, 'style', s);
        };
        if (isLogoSlot) {
          if (here) logoDone = true;
          if (logo) {
            setAttr(attrs, PRESENT_AFTER_ATTRS.pimg, String(logo.id));
            setAttr(attrs, 'class', '');
            setAttr(attrs, 'style', LOGO_STYLE);
            slots.logo++;
          } else {
            // [DECISION backend 12-03] ロゴの画像が無ければロゴの枠は隠す（header に灰色の箱を出さない）
            setAttr(attrs, 'hidden', null);
            addStyle('display:none');
            slots.hidden++;
          }
        } else if (angles && (NON_PHOTO_SLOT.has((attrs.find((a) => a.name === 'data-slot')?.value ?? '').trim().toLowerCase())
          // 2026-12-16: 会社の写真では写せない場所・物（国のカードなど）の写真の枠。今の写真は入れず、あとで人なしのイメージ写真（artFill）
          || ((attrs.find((a) => a.name === 'data-slot')?.value ?? '').trim().toLowerCase() === 'photo' && (attrs.find((a) => a.name === 'data-site')?.value ?? '').trim().toLowerCase() === 'no'))) {
          // 方式B: 挿絵・国旗・地図・背景の枠には写真を入れない（あとで図形・生成画像を入れる枠。今は落ち着いた色の面）
          setAttr(attrs, PRESENT_AFTER_ATTRS.pimg, '');
          addStyle(NEUTRAL_IMG_STYLE);
          slots.placeholder++;
        } else if (angles && FULL_BLEED_IMG(cls)) {
          const pick = nextPhoto((i) => i.jpeg === true);
          if (pick) {
            setAttr(attrs, PRESENT_AFTER_ATTRS.pimg, String(pick.id));
            addStyle('object-fit:cover');
            slots.photo++;
          } else {
            // 空いた枠の印（data-pimg=""）を付けて隠す。写真の枠ならあとでイメージ写真が入ると見せる（artFill）
            setAttr(attrs, PRESENT_AFTER_ATTRS.pimg, '');
            setAttr(attrs, 'hidden', null);
            addStyle('display:none');
            slots.hidden++;
          }
        } else if (isAvatar) {
          setAttr(attrs, 'hidden', null);
          addStyle('display:none');
          slots.hidden++;
        } else {
          const pick = nextPhoto();
          if (pick) {
            setAttr(attrs, PRESENT_AFTER_ATTRS.pimg, String(pick.id));
            addStyle(`object-fit:${pick.fit}`);
            slots[pick.kind]++;
          } else {
            setAttr(attrs, PRESENT_AFTER_ATTRS.pimg, '');
            addStyle(NEUTRAL_IMG_STYLE);
            slots.placeholder++;
          }
        }
      }
      return rebuildTag(name, attrs, selfClose) + (material ? '\u0000M' : '');
    });
    // Material Symbols の中身（アイコン名の英単語）を消す
    h = h.replace(/\u0000M[^<]*/g, '');

    // 3. ロゴの枠が無く header があれば、header の最初のリンクの先頭（無ければ header の先頭）へロゴを入れる
    if (logo && !logoDone) {
      const hs = h.search(/<header\b/i);
      if (hs >= 0) {
        const he = h.indexOf('>', hs) + 1;
        const close = h.search(/<\/header\s*>/i);
        const a = /<a\b[^>]*>/i.exec(h.slice(he, close > he ? close : undefined));
        const at = a ? he + a.index + a[0].length : he;
        const tag = rebuildTag('img', [
          { name: PRESENT_AFTER_ATTRS.pimg, value: String(logo.id) },
          { name: 'src', value: PRESENT_AFTER_PLACEHOLDER_SRC },
          { name: 'alt', value: '' },
          { name: 'style', value: `${LOGO_STYLE};margin-right:8px;display:inline-block;vertical-align:middle` },
        ], '');
        h = h.slice(0, at) + tag + h.slice(at);
        slots.logo++;
      }
    }

    // 3b. 0.60.0 演出パックの飾り（大きさの上限・unsafeAfterHtml は飾りを含めて検査される）
    if (pack) {
      const d = decorateAfterHtml(h, images, pack, PRESENT_AFTER_LIMITS.photoUses, config);
      h = d.html;
      packInfo = { key: d.stats.key, mascotSlots: d.stats.mascotSlots };
    }

    // 3c. 方式B: 主ボタンの数を絞る（class を変えるので CSS の前）
    if (angles) h = limitCtaButtons(h, angles.cta);
    // 3d. 方式B のオープニング（body の直後に幕）
    let openingCss = '';
    if (angles?.opening) {
      const b = /<body\b[^>]*>/i.exec(h);
      if (b) {
        const mascot = images.find((i) => usable.has(i.id) && i.mascot && i.role === 'illustration') ?? null;
        h = h.slice(0, b.index + b[0].length) + openingMarkup(logo?.id ?? null, mascot?.id ?? null) + h.slice(b.index + b[0].length);
        if (logo) slots.logo++;
        openingCss = presentOpeningCss(angles.opening, configPrimary(config) ?? '#1f2937', { tone: logo?.tone, mascot: mascot !== null });
      }
    }
    // 書体と見出しの行間（描画用の head にだけ入っていて、画面の afterHtml に届いていなかった。Tailwind の sm:text-4xl などが行間を上書きして見出しが重なる）
    if (angles?.typeface) openingCss += geminiAngleCss(angles.typeface);
    // 3e. 方式B の動く背景（最初の section の奥）
    if (angles?.bgMotion && angles.bgMotion !== 'none') {
      const primary = configPrimary(config);
      const pal = paletteOf(config).filter((c) => !/^#f{3}(?:f{3})?$/i.test(c));
      const bm = applyBgMotion(h, angles.bgMotion, primary ? [primary, ...pal.filter((c) => c !== primary.toLowerCase())] : pal);
      h = bm.html;
      openingCss += bm.css;
    }

    // 4. 静的 CSS（候補数・出力の大きさ・締め切り）
    const classes = classTokens(h);
    if (classes === null) return done('too-many-classes');
    const compile = opts.compileCss ?? compileTailwindCss;
    let timer: NodeJS.Timeout | undefined;
    const raced = await Promise.race([
      compile(classes, config),
      new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), opts.timeoutMs ?? PRESENT_AFTER_LIMITS.cssTimeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
    if (raced === TIMEOUT) return done('timeout');
    if (Buffer.byteLength(raced, 'utf8') > PRESENT_AFTER_LIMITS.cssBytes) return done('css-too-large');
    const motion = pack
      ? [afterPackCss(afterPackKeyOf(pack), config)]
      : opts.motion && opts.motion !== 'none' ? [AFTER_MOTION_CSS[opts.motion]] : [];
    // 0.69.0: image2html（allowI2h）は AI の動きの CSS を使うので、動きを減らす設定の人には止める（最後に置く）
    const reduced = opts.allowI2h ? ['@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none!important;transition:none!important}}'] : [];
    const css = [AFTER_BASE_CSS, ...motion, afterCss(raced), ...styles.map((s) => afterCss(s)), ...(openingCss ? [openingCss] : []), ...reduced].join('\n');

    // 5. CSP meta を head の最初の子に、その直後に <style>
    h = injectCspMeta(h, PRESENT_AFTER_CSP);
    const metaEnd = h.indexOf('>', h.indexOf('<meta http-equiv="Content-Security-Policy"')) + 1;
    h = h.slice(0, metaEnd) + `<style>${css}</style>` + h.slice(metaEnd);
    if (Buffer.byteLength(h, 'utf8') > PRESENT_SIZE_LIMITS.variantHtmlBytes) return done('too-large');
    // 多重の防御（F3）: script・イベント属性が残っていれば使わない（画面はスクリーンショットで表示する）
    if (unsafeAfterHtml(h)) return done('error');
    return done('ok', h);
  } catch {
    return done('error');
  }
}
