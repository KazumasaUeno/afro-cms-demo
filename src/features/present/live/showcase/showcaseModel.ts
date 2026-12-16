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
export const HOTSPOT_REASON_MAX = 80;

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
 * After の中の番号の style（<style> 1 つ・512B 以内）。全部に破線の枠、選んだ番号は実線 4px。
 * 番号の丸は class="relative" の要素だけ（[data-hs].relative::after。position:relative を勝手に足さない＝レイアウトを変えない）。
 * selected が null のときは選択なしの固定版（アバターの枠はこれ。選択で作り直さない＝R1）
 */
export function hotspotStyle(selected: number | null): string {
  const sel = selected !== null && Number.isInteger(selected) && selected >= 1 && selected <= HOTSPOT_MAX
    ? `[data-hs="${selected}"]{outline:4px solid ${HS_COLOR}!important;outline-offset:-4px}`
    : '';
  return `<style>[data-hs]{outline:2px dashed ${HS_COLOR}!important;outline-offset:-2px}${sel}`
    + `[data-hs].relative::after{content:attr(data-hs);position:absolute;top:8px;left:8px;width:32px;height:32px;box-sizing:border-box;border:2px solid #fff;border-radius:50%;background:${HS_COLOR};color:#fff;font:700 14px/28px sans-serif;text-align:center;box-shadow:0 2px 8px #0006;z-index:9}</style>`;
}

/** After の HTML（afterSrcDoc の結果）へ style を足す（</body> の前。無ければ末尾）。ホットスポットが無い・足すと上限を超えるなら元のまま */
export function injectHotspotStyle(html: string, selected: number | null, hasHotspots: boolean, limit = Infinity): string {
  if (!hasHotspots) return html;
  const style = hotspotStyle(selected);
  if (html.length + style.length > limit) return html;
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

/** 自動送りの秒数: 字幕の字数に応じて（最短 6 秒・最長 40 秒） */
export function autoSeconds(caption: string): number {
  const len = Array.from(caption ?? '').length;
  return Math.min(40, Math.max(6, Math.ceil(len / 6) + 2));
}

export type SceneKind = 'before' | 'concept' | 'after' | 'compare' | 'point' | 'summary';
export interface Scene {
  id: string;
  kind: SceneKind;
  /** 場面の見出し */
  title: string;
  /** 字幕（常時表示） */
  caption: string;
  /** kind === 'point' のときの改善ポイントの番号 */
  n?: number;
  /** point の番号が After の中に出ているか */
  marked?: boolean;
}

/**
 * プレゼンのシーン: 現状 → コンセプト → 新デザイン → 比較 → 改善点 1..N → まとめ。データが無いシーンは飛ばす。
 * compare は Before と After の両方があるとき（スライダーを出せるかは画面側が決め、出せなければ左右）
 */
export function buildScenes(input: { hasBefore: boolean; hasAfter: boolean; concept: string | null; points: readonly ShowPoint[] }): Scene[] {
  const out: Scene[] = [];
  if (input.hasBefore) out.push({ id: 'before', kind: 'before', title: '現状', caption: '今のページです。ここから見直していきます。' });
  const concept = (input.concept ?? '').trim();
  if (concept) out.push({ id: 'concept', kind: 'concept', title: 'コンセプト', caption: concept });
  if (input.hasAfter) out.push({ id: 'after', kind: 'after', title: '新デザイン', caption: 'こちらが新しいデザインのご提案です。' });
  if (input.hasBefore && input.hasAfter) out.push({ id: 'compare', kind: 'compare', title: '比較', caption: '今のページと新しいデザインを見比べます。' });
  for (const p of input.points) {
    out.push({ id: `point-${p.n}`, kind: 'point', title: `改善点 ${p.n}：${p.title}`, caption: p.reason ? `${p.title}：${p.reason}` : p.title, n: p.n, marked: p.marked });
  }
  if (input.points.length > 0) out.push({ id: 'summary', kind: 'summary', title: 'まとめ', caption: `改善点は ${input.points.length} つです。` });
  return out;
}
