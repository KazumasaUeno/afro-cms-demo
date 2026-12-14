/**
 * スタジオ AI 3 案の画像を、画面で案の HTML に差し込む（IMPL_PLAN_STUDIO_IMAGES_PINS U6。DATA §5、THREAT SO2-SEC-10）。
 * 純粋関数だけ（React・Firebase を import しない。Firestore の読み取りは fetchImage として注入する。tests/unit/studioImages.test.mjs が直接 import する）。
 * - 保存された HTML は `data-pimg="<sha256 hex64>"` / `data-pbg="<hex64>"` で画像を参照するだけ（外部 URL・data URL を持たない）
 * - Firestore の画像文書は信用しない: bytes の sha256 を**画面で再計算**して文書 ID と一致し、先頭バイトの種類が宣言と一致し、
 *   画素数・バイト数が上限以内のものだけ data URL にする。満たさない・読めない枠は灰色のプレースホルダー（案を失敗にしない）
 * - 差し込み先は iframe（sandbox="" ＋ PRESENT_AFTER_CSP。LiveFrame kind="after"）の srcdoc だけ。アプリの DOM には入れない
 * - 走査・style の書き換えは afterImages.ts の部品（scanTags・pbgStyleAttr・placeholderStyleAttr）を再利用する。afterSrcDoc の挙動は変えない
 */
import {
  AFTER_PLACEHOLDER_IMG_SRC, attrOf, pbgStyleAttr, placeholderStyleAttr, scanTags,
} from '@/features/present/live/afterImages';
import { PRESENT_AFTER_ATTRS, PRESENT_AFTER_LIMITS, isPresentAfterDataUrl } from '@/shared/ai/presentContract';
import {
  STUDIO_IMAGE_ATTRS, STUDIO_IMAGE_LIMITS, isStudioImageDoc, isStudioImageSha, sniffStudioImageMime, studioImageRefs, usesAiGeneratedImages,
  type StudioImageMeta, type StudioImageRole, type StudioImageSource,
} from '@/shared/ai/studioAiImages';

/** 「イメージ画像（AI 生成）」の表示文（D-U2・AC-I-12。スタジオの作業中の案・承認欄の版・ポータルの版の 3 か所で同じ文言） */
export const STUDIO_AI_IMAGE_LABEL = 'イメージ画像（AI 生成）を含みます';

/** 画面が読んだ画像文書（data は Firestore の Bytes を Uint8Array にしたもの） */
export interface StudioImageFetched extends Partial<Omit<StudioImageMeta, 'schemaVersion'>> { schemaVersion?: unknown; data?: unknown }
/** 検査を通した画像（差し込みに使えるもの） */
export interface LoadedStudioImage { sha: string; dataUrl: string; mime: string; w: number; h: number; role: StudioImageRole; source: StudioImageSource }

/** 画像文書 1 件を取る関数（呼び出し側が getDoc などで実装。無い・読めないは null） */
export type FetchStudioImage = (sha: string) => Promise<unknown | null>;
export type Sha256Hex = (bytes: Uint8Array) => Promise<string>;

/** WebCrypto の SHA-256（ブラウザ・Node 22 とも globalThis.crypto） */
export const sha256Hex: Sha256Hex = async (bytes) => {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** Firestore の Bytes（toUint8Array を持つ）・Uint8Array・ArrayBuffer を Uint8Array へ。それ以外は null */
export function toBytes(v: unknown): Uint8Array | null {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (v && typeof v === 'object' && typeof (v as { toUint8Array?: unknown }).toUint8Array === 'function') {
    try {
      const b = (v as { toUint8Array: () => unknown }).toUint8Array();
      return b instanceof Uint8Array ? b : null;
    } catch { return null; }
  }
  return null;
}

/** バイト列 → base64（btoa を分割して呼ぶ。スタックを使い切らない） */
export function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * 画像文書 1 件を検査して差し込める形にする（SO2-SEC-10）。1 つでも満たさなければ null:
 * 文書の形（isStudioImageDoc。mime・role・source・w×h ≤ 800 万・bytes ≤ 300KB）／ data は bytes で長さが文書の bytes と一致 ／
 * 先頭バイトの種類 === 文書の mime ／ sha256(data) === 文書 ID（hex64）
 */
export async function verifyStudioImage(sha: string, doc: unknown, hash: Sha256Hex = sha256Hex): Promise<LoadedStudioImage | null> {
  if (!isStudioImageSha(sha) || !doc || typeof doc !== 'object') return null;
  const d = doc as StudioImageFetched;
  if (!isStudioImageDoc({ ...d, data: undefined })) return null;
  const meta = d as unknown as StudioImageMeta;
  const data = toBytes(d.data);
  if (!data || data.length !== meta.bytes || data.length > STUDIO_IMAGE_LIMITS.eachBytes) return null;
  if (sniffStudioImageMime(data) !== meta.mime) return null;
  let h: string;
  try { h = await hash(data); } catch { return null; }
  if (h !== sha) return null;
  const dataUrl = `data:${meta.mime};base64,${bytesToBase64(data)}`;
  if (!isPresentAfterDataUrl(dataUrl)) return null;
  return { sha, dataUrl, mime: meta.mime, w: meta.w, h: meta.h, role: meta.role, source: meta.source };
}

/** セッション中のメモリのキャッシュ（sha が鍵＝中身が同じなら同じ結果。検査を通ったものだけ入れる。Listener は張らない） */
export function createStudioImageCache(): Map<string, LoadedStudioImage> { return new Map(); }
const defaultCache = createStudioImageCache();

/**
 * 参照された sha の画像を読み、検査を通ったものだけ返す（sha → 画像）。1 ページ（3 案）で参照は 20 件まで（超えた分は読まない）。
 * 読めない・検査に落ちたものは結果に入れない（呼び出し側 studioSrcDoc がその枠をプレースホルダーにする）。fetchImage の例外は握りつぶして無い扱い
 */
export async function loadStudioImages(
  shas: readonly string[],
  fetchImage: FetchStudioImage,
  opts: { cache?: Map<string, LoadedStudioImage>; hash?: Sha256Hex; retryDelaysMs?: readonly number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Map<string, LoadedStudioImage>> {
  return (await loadStudioImagesDetailed(shas, fetchImage, opts)).loaded;
}

/** 通信エラーの再試行の間隔（0.5s・1.5s・4s の後に諦める＝最大 4 回試す） */
export const STUDIO_IMAGE_RETRY_DELAYS_MS: readonly number[] = [500, 1500, 4000];

/**
 * loadStudioImages の詳細版。「無い・検査に落ちた」（確定。再試行しない）と「通信エラー」（一時的。間隔を空けて再試行し、それでも駄目なら failed に入れる）を分ける。
 * failed の sha は画面が戻ってきたとき（visible / focus）に呼び直せば、読めていないものだけ読み直す（キャッシュ済みは読まない）
 */
export async function loadStudioImagesDetailed(
  shas: readonly string[],
  fetchImage: FetchStudioImage,
  opts: { cache?: Map<string, LoadedStudioImage>; hash?: Sha256Hex; retryDelaysMs?: readonly number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ loaded: Map<string, LoadedStudioImage>; failed: string[] }> {
  const cache = opts.cache ?? defaultCache;
  const delays = opts.retryDelaysMs ?? STUDIO_IMAGE_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }));
  const out = new Map<string, LoadedStudioImage>();
  const failed: string[] = [];
  const want = [...new Set(shas.filter(isStudioImageSha))].slice(0, STUDIO_IMAGE_LIMITS.perRun);
  await Promise.all(want.map(async (sha) => {
    const hit = cache.get(sha);
    if (hit) { out.set(sha, hit); return; }
    let doc: unknown | null = null;
    let errored = true;
    for (let i = 0; i <= delays.length && errored; i++) {
      if (i > 0) await sleep(delays[i - 1]);
      try { doc = await fetchImage(sha); errored = false; } catch { errored = true; }
    }
    if (errored) { failed.push(sha); return; }
    if (doc == null) return;
    const ok = await verifyStudioImage(sha, doc, opts.hash);
    if (ok) { cache.set(sha, ok); out.set(sha, ok); }
  }));
  return { loaded: out, failed };
}

/** 案の HTML が参照する sha（作業中の案・版とも同じ関数。サーバーの参照集合と同じ式） */
export const refsOfStudioHtml = (html: string): string[] => studioImageRefs(html);

export interface StudioSrcDocView {
  /** 画像を入れた HTML（CSP meta は LiveFrame kind="after" が frameSrcDoc で先頭に入れる） */
  html: string;
  /** 実際の画像に置き換えた枠の数 */
  swapped: number;
  /** 画像の枠（data-pimg / data-pbg）の数 */
  slots: number;
  /** 参照されたが読めなかった・検査に落ちた sha（件数の表示・ログ用。中身は出さない） */
  missing: string[];
}

/**
 * 案の HTML の画像参照（data-pimg / data-pbg の sha）を、検査済みの画像の data URL に置き換える（iframe の srcdoc 用）。
 * - `<img data-pimg>`: 読めた画像なら src を data URL に。読めない・値が sha でない・空ならプレースホルダー（灰色）。srcset / sizes は消す
 * - `data-pbg`（背景）: 読めたら style の印 url(data:,) を画像に。読めなければそのまま（印は何も描かない）
 * - 全体が PRESENT_AFTER_LIMITS.srcdocBytes（12MB）を超える分の枠はプレースホルダー（R-7）
 * HTML が文字列でない・空・上限超・`<script` を含むなら null（呼び出し側は何も出さない。保存時に検査済みのはずの多重の防御）
 */
export function studioSrcDoc(html: unknown, loaded: ReadonlyMap<string, LoadedStudioImage>): StudioSrcDocView | null {
  if (typeof html !== 'string' || html.length === 0 || html.length > PRESENT_AFTER_LIMITS.srcdocBytes) return null;
  if (/<script\b/i.test(html)) return null;
  let budget = PRESENT_AFTER_LIMITS.srcdocBytes - html.length - 512;
  let swapped = 0;
  let slots = 0;
  const missing = new Set<string>();
  const edits: { start: number; end: number; text: string }[] = [];
  const take = (v: string | undefined): string | null => {
    if (v === undefined || !isStudioImageSha(v)) return null;
    const img = loaded.get(v);
    if (!img) { missing.add(v); return null; }
    if (img.dataUrl.length > budget) return null;
    budget -= img.dataUrl.length;
    swapped++;
    return img.dataUrl;
  };
  for (const t of scanTags(html)) {
    const pimg = attrOf(t, STUDIO_IMAGE_ATTRS.img);
    const pbg = attrOf(t, STUDIO_IMAGE_ATTRS.bg);
    if (t.name === 'img' && pimg) {
      slots++;
      const src = take(pimg.value);
      for (const a of t.attrs) if (a.name === 'src' || a.name === 'srcset' || a.name === 'sizes') edits.push({ start: a.start, end: a.end, text: '' });
      edits.push({ start: t.insertAt, end: t.insertAt, text: ` src="${src ?? AFTER_PLACEHOLDER_IMG_SRC}"` });
      if (!src) {
        const style = attrOf(t, 'style');
        if (style) edits.push({ start: style.start, end: style.end, text: placeholderStyleAttr(style.value, style.quote) });
        else edits.push({ start: t.insertAt, end: t.insertAt, text: ` ${placeholderStyleAttr(undefined, '')}` });
      }
    } else if (pbg) {
      slots++;
      const src = take(pbg.value);
      if (!src) continue;
      const style = attrOf(t, 'style');
      if (style) edits.push({ start: style.start, end: style.end, text: pbgStyleAttr(style.value, style.quote, src) });
      else edits.push({ start: t.insertAt, end: t.insertAt, text: ` ${pbgStyleAttr(undefined, '', src)}` });
    }
  }
  if (edits.length === 0) return { html, swapped: 0, slots, missing: [...missing] };
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let out = '';
  let at = 0;
  for (const e of edits) { out += html.slice(at, e.start) + e.text; at = e.end; }
  out += html.slice(at);
  if (out.length > PRESENT_AFTER_LIMITS.srcdocBytes) return null;
  return { html: out, swapped, slots, missing: [...missing] };
}

/** その案が生成画像（source==='stitch'）を 1 枚以上使うか（読めて検査を通った画像だけで判定。AC-I-12） */
export const usesAiImages = (html: string, loaded: ReadonlyMap<string, LoadedStudioImage>): boolean => usesAiGeneratedImages(studioImageRefs(html), loaded);

/** 「イメージ画像（AI 生成）を含みます」を出すなら文言、出さないなら null */
export const aiImageLabel = (html: string, loaded: ReadonlyMap<string, LoadedStudioImage>): string | null => (usesAiImages(html, loaded) ? STUDIO_AI_IMAGE_LABEL : null);

// 契約の属性名が afterHtml の data-pimg / data-pbg と同じであること（型の確認用の再エクスポート）
export const STUDIO_ATTRS_MATCH_PRESENT = STUDIO_IMAGE_ATTRS.img === PRESENT_AFTER_ATTRS.pimg && STUDIO_IMAGE_ATTRS.bg === PRESENT_AFTER_ATTRS.pbg;

const NO_IMAGES: ReadonlyMap<string, LoadedStudioImage> = new Map();

export interface StudioImageView {
  /** iframe の srcdoc 用の HTML（画像を入れたもの。入れる画像が無ければ元のまま） */
  html: string;
  /** 「イメージ画像（AI 生成）を含みます」（読めて検査を通った source==='stitch' の画像を使う案だけ。それ以外は null） */
  label: string | null;
}

/**
 * 作業中の案・承認欄の版・ポータルの版の 3 か所が使う 1 つの入り口（U7）。画像を差し込み、AI 生成のラベルを決める。
 * studioSrcDoc が null（`<script` を含む・上限超）のときは元の HTML を返す＝今までの表示のまま（既存の版・案はそのまま描ける。AC-I-18。
 * 元の HTML は保存・読み込み時に検査済みで、描画は sandbox="" ＋ CSP の枠だけ）。画像が読めていない間は枠がプレースホルダーのまま（ラベルも出ない）
 */
export function studioImageView(html: string, loaded: ReadonlyMap<string, LoadedStudioImage> | undefined): StudioImageView {
  const m = loaded ?? NO_IMAGES;
  const v = studioSrcDoc(html, m);
  return { html: v ? v.html : html, label: aiImageLabel(html, m) };
}
