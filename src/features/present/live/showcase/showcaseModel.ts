/**
 * 0.71.0 ライブ提案 ④ のデザインプレゼン画面（showcase）の純粋関数（DOM・React を使わない。単体テストできる）。
 * - ホットスポット: afterHtml の data-hs / data-hs-title / data-hs-reason を afterImages.ts の scanTags / attrOf で読み出す（R4。afterHtml ごとに memo）
 * - After の中の番号: afterSrcDoc の後に <style>（512B 以内）を </body> の前へ足す。スクリプトは入れない（sandbox="" のまま）
 * - シーン・スライダーの値・自動送りの秒数
 * 値は表示前に長さを切る。表示は呼び出し側が React のテキストで出す（innerHTML・HTML への埋め込みは禁止）
 */
import { attrOf, scanTags } from '../afterImages';

/** ホットスポットの番号（1〜4 だけ有効） */
export const HOTSPOT_MAX = 4;
export const HOTSPOT_TITLE_MAX = 20;
/** 12-17: 80 → 180（I2H-2.2.0 の指示は 120〜160 字。少し超えても文の途中で切らない余裕） */
export const HOTSPOT_REASON_MAX = 180;

export interface Hotspot {
  /** 1〜4 */
  n: number;
  title: string;
  reason: string;
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** 属性値の実体参照を戻す（最小限。表示は React のテキストなので戻した文字を HTML として解釈することはない） */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
}

/** 空白（改行・制御文字を含む）を 1 つにして、文字数（コードポイント）で切る */
export function cutText(raw: string, max: number): string {
  const t = decodeEntities(raw).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  const chars = Array.from(t);
  return chars.length > max ? chars.slice(0, max).join('') : t;
}

const cache = new Map<string, Hotspot[]>();
const CACHE_MAX = 8;

/**
 * afterHtml から改善ポイントを読む。data-hs が 1〜4 の 1 桁の数字だけ有効（重複は先に出たものを残す）・見出しが空は除く。番号の昇順。
 * 同じ afterHtml は結果を使い回す（数 MB の HTML を描画のたびに走査しない。最大 8 件）
 */
export function hotspotsOf(afterHtml: string | null | undefined): Hotspot[] {
  if (typeof afterHtml !== 'string' || afterHtml.length === 0) return [];
  const hit = cache.get(afterHtml);
  if (hit) return hit;
  const seen = new Set<number>();
  const out: Hotspot[] = [];
  for (const t of scanTags(afterHtml)) {
    const hs = attrOf(t, 'data-hs');
    if (!hs || !/^[1-4]$/.test(hs.value.trim())) continue;
    const n = Number(hs.value.trim());
    if (seen.has(n)) continue;
    const title = cutText(attrOf(t, 'data-hs-title')?.value ?? '', HOTSPOT_TITLE_MAX);
    if (!title) continue;
    seen.add(n);
    out.push({ n, title, reason: cutText(attrOf(t, 'data-hs-reason')?.value ?? '', HOTSPOT_REASON_MAX) });
  }
  out.sort((a, b) => a.n - b.n);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(afterHtml, out);
  return out;
}

/** 画面の改善ポイント 1 件（data-hs 由来は marked=true＝After の中に番号がある。無い案は improvementPoints を番号つきにしたもの） */
export interface ShowPoint {
  n: number;
  title: string;
  reason: string;
  marked: boolean;
}

/** 表示する改善ポイント。data-hs があればそれ、無ければ（前の run・gemini/stitch の案）既存の improvementPoints を番号つきで（After 上の番号は出さない） */
export function showPointsOf(spots: readonly Hotspot[], fallback: readonly { label: string; text: string }[]): ShowPoint[] {
  if (spots.length > 0) return spots.map((s) => ({ n: s.n, title: s.title, reason: s.reason, marked: true }));
  return fallback.map((p, i) => ({ n: i + 1, title: p.label, reason: p.text, marked: false }));
}

const HS_COLOR = '#8065B6';

/**
 * After の中の番号の style（<style> 1 つ・512B 以内）。
 * 2026-12-18 岸本さん: 常に出していた破線の枠はデザインの一部と見間違えるので出さない。
 * 下の改善ポイントで番号を選んだときだけ、その箱に実線 4px の枠と番号の丸をふわっと出す（スクロールは hotspotScrollStyle）。
 * 番号の丸は class="relative" の要素だけ（[data-hs].relative::after。position:relative を勝手に足さない＝レイアウトを変えない）。
 * selected が null・範囲外なら空（アバターの枠は選択で作り直さない＝R1 なので、番号は出ない）
 */
export function hotspotStyle(selected: number | null): string {
  if (selected === null || !Number.isInteger(selected) || selected < 1 || selected > HOTSPOT_MAX) return '';
  const t = `[data-hs="${selected}"]`;
  return `<style>${t}{outline:4px solid ${HS_COLOR}!important;outline-offset:-4px;animation:hs-in .6s}`
    + `${t}.relative::after{content:attr(data-hs);position:absolute;inset:0;margin:auto;width:28px;height:28px;border:2px solid #fff;border-radius:50%;background:${HS_COLOR};color:#fff;font:700 14px/28px sans-serif;text-align:center;box-shadow:0 2px 8px #0006;z-index:2147483647;pointer-events:none;animation:hs-o .6s}`
    + '@keyframes hs-in{from{outline-color:#0000}}@keyframes hs-o{from{opacity:0}}</style>';
}

/**
 * 2026-12-17 ユーザー: 改善ポイントの番号を押したら、案の画面もその箇所までスクロールする。
 * After の枠は sandbox=""（スクリプトなし・別オリジン扱い）で外から scrollTo できないので、CSS だけで行う:
 * 読み込み直後は scroll-snap（mandatory）で選んだ箱に合わせ、1 秒のアニメーションで snap を外す（その後は自由にスクロールできる）。
 * 選択で srcdoc が変わり枠が読み直されるので、押すたびに効く。選択なしは空
 */
export function hotspotScrollStyle(selected: number | null): string {
  if (selected === null || !Number.isInteger(selected) || selected < 1 || selected > HOTSPOT_MAX) return '';
  return `<style>:root{scroll-snap-type:y mandatory;animation:hs-go 1s forwards}@keyframes hs-go{to{scroll-snap-type:none}}[data-hs="${selected}"]{scroll-snap-align:start;scroll-margin-top:24px}</style>`;
}

/** After の HTML（afterSrcDoc の結果）へ style を足す（</body> の前。無ければ末尾）。ホットスポットが無い・足すと上限を超えるなら元のまま */
export function injectHotspotStyle(html: string, selected: number | null, hasHotspots: boolean, limit = Infinity): string {
  if (!hasHotspots) return html;
  const style = hotspotStyle(selected) + hotspotScrollStyle(selected);
  if (style === '' || html.length + style.length > limit) return html;
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at < 0 ? html + style : html.slice(0, at) + style + html.slice(at);
}

/** スライダーの値（0〜100 の整数。数でなければ 50） */
export function clampSplit(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** ポインターの位置（枠の左端 left・幅 width）→ スライダーの値 */
export function splitFromPointer(clientX: number, left: number, width: number): number {
  if (!(width > 0)) return 50;
  return clampSplit(((clientX - left) / width) * 100);
}
