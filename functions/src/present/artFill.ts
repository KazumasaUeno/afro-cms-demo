/**
 * 方式B の 2 段目: After の画像の枠（デザイン AI の data-slot の印）を埋める。
 * - flag（と map。国土の形のデータはまだ無いので国旗で代える）: flag-icons（MIT）の正確な SVG。外部 AI は使わない・費用 0
 * - art（挿絵）・bg（背景の質感）: Gemini の画像生成。送るのは一般名詞の題材（英語）・配色・作風だけ（会社名・連絡先・写真は送らない）
 * - 生成した画像は縮めて WebP の data URL で After の HTML に直接入れる（画面・PDF・保存の仕組みを変えない）
 * スマホ案は生成しない（PC 案の After から同じ題材の画像を使い回す）
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type PresentAngleTypeface } from '../ai/shared/presentContract';
import { parseAttrsKeep, rebuildTag } from './imageInventory';
import { TAG_RE } from './sanitize';

export const PRESENT_ART_LIMITS = Object.freeze({
  /** 1 案の挿絵（題材の種類）の上限 */
  artPerVariant: 3,
  /** 今のページに写真が無いときの「イメージ写真」（題材の種類）の上限と、1 枚を使う枠の数の上限（同じ写真を何度も見せない） */
  photoPerVariant: 8,
  photoUses: 2,
  /** 2026-12-16: 960 → 720（6 枚でも 1 案の HTML の上限 300 KB に収まるように） */
  photoPx: 720,
  /** 題材の字数 */
  subjectChars: 60,
  /** 縮めたあとの長辺（px） */
  artPx: 640,
  bgPx: 1280,
  webpQuality: 62,
  timeoutMs: 90_000,
  /**
   * 画像を入れたあとの After の HTML の上限（2026-12-16: 300 KB だと作った画像を捨てていた＝案3 で 7 枚作って 3 枚だけ）。
   * 文書 1 件（1 MiB）には、デザインの HTML（≤300 KB）と並べても収まる 640 KB
   */
  afterBytes: 640 * 1024,
  /** 生成画像 1 枚の上限（バイト。超えたら使わない） */
  maxImageBytes: 8 * 1024 * 1024,
});

export type ArtKind = 'art' | 'bg' | 'photo';
export interface ArtImageRequest {
  kind: ArtKind;
  prompt: string;
  aspect: '1:1' | '4:3' | '16:9' | '3:4';
  /** 枠の幅と高さ（大きさを自由に指定できる生成＝gpt-image はこの比率で作る。無ければ aspect） */
  size?: { w: number; h: number };
}
export type ArtImageResult =
  | { ok: true; bytes: Uint8Array; mime: string; durationMs: number }
  | { ok: false; code: 'image-failed' | 'image-timeout' | 'image-empty'; sent: boolean; httpStatus: number | null; durationMs: number };
export interface ArtImageGenerator {
  generate(req: ArtImageRequest): Promise<ArtImageResult>;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
const GEMINI_HOST = 'generativelanguage.googleapis.com';

/** Gemini の画像生成（キーは x-goog-api-key で GEMINI_HOST だけへ。リダイレクトは追わない） */
export function createGeminiImageGenerator(deps: { apiKey: string; model: string; fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number }): ArtImageGenerator {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? Date.now;
  const model = /^[a-z0-9.-]{3,64}$/i.test(deps.model) ? deps.model : '';
  return {
    async generate(req) {
      const t0 = now();
      const dur = () => Math.max(0, now() - t0);
      if (!deps.apiKey || !model) return { ok: false, code: 'image-failed', sent: false, httpStatus: null, durationMs: 0 };
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), deps.timeoutMs ?? PRESENT_ART_LIMITS.timeoutMs);
      try {
        const res = await fetchImpl(`https://${GEMINI_HOST}/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          redirect: 'manual',
          signal: ac.signal,
          headers: { 'content-type': 'application/json', 'x-goog-api-key': deps.apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
            generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: req.aspect, imageSize: '1K' } },
          }),
        });
        if (!res.ok) return { ok: false, code: 'image-failed', sent: true, httpStatus: res.status, durationMs: dur() };
        const j = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[] };
        const part = (j.candidates ?? []).flatMap((c) => c.content?.parts ?? []).find((p) => p.inlineData?.data);
        const data = part?.inlineData?.data;
        if (!data) return { ok: false, code: 'image-empty', sent: true, httpStatus: res.status, durationMs: dur() };
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length === 0 || bytes.length > PRESENT_ART_LIMITS.maxImageBytes) return { ok: false, code: 'image-empty', sent: true, httpStatus: res.status, durationMs: dur() };
        return { ok: true, bytes, mime: part?.inlineData?.mimeType ?? 'image/png', durationMs: dur() };
      } catch (e) {
        const timeout = (e as { name?: string })?.name === 'AbortError';
        return { ok: false, code: timeout ? 'image-timeout' : 'image-failed', sent: true, httpStatus: null, durationMs: dur() };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 枠を読む
// ---------------------------------------------------------------------------

const attrVal = (attrStr: string, name: string): string | null => parseAttrsKeep(attrStr).find((a) => a.name === name)?.value ?? null;

/**
 * 題材を外部 AI へ送れる形に（英字・空白・ハイフン・カンマ・アポストロフィだけ。deny の語＝会社名らしい語を消す）。空なら null
 */
/** ロゴ・社章らしい題材（生成すると偽のロゴになるので作らない） */
const LOGO_SUBJECT_RE = /\b(?:logo|logotype|wordmark|emblem|insignia|brand ?mark)\b/i;

export function cleanSubject(raw: string | null | undefined, deny: readonly string[] = []): string | null {
  if (raw && LOGO_SUBJECT_RE.test(raw)) return null;
  let s = (raw ?? '').replace(/[^A-Za-z ,'-]/g, ' ');
  for (const w of deny) if (w.length >= 3) s = s.replace(new RegExp(`\\b${w.replace(/[^A-Za-z0-9]/g, '')}\\b`, 'gi'), ' ');
  s = s.replace(/(^|\s)[,'-]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').replace(/^[ ,'-]+|[ ,'-]+$/g, '').trim().slice(0, PRESENT_ART_LIMITS.subjectChars).trim();
  return s.length >= 3 ? s.toLowerCase() : null;
}

/** 会社名らしい語（ホスト名の語＋ header の英字の語）。題材から消す */
export function brandDenyWords(html: string, host: string | null): string[] {
  const out = new Set<string>();
  for (const w of (host ?? '').toLowerCase().split(/[.\-]/)) if (w.length >= 3 && !['www', 'com', 'net', 'org', 'co', 'jp'].includes(w)) out.add(w);
  const header = /<header\b[\s\S]*?<\/header\s*>/i.exec(html)?.[0] ?? '';
  for (const w of header.replace(/<[^>]*>/g, ' ').match(/[A-Za-z][A-Za-z0-9]{2,}/g) ?? []) out.add(w.toLowerCase());
  return [...out];
}

/**
 * 2026-12-16: デザインの AI が枠ごとに書いた指示文（data-prompt）を、外部の生成へ送れる形に。
 * 英数字と基本の句読点だけ（日本語＝会社名・住所を落とす）・URL・メール・6 桁以上の数字（電話・郵便番号）・会社名らしい語を消す・400 字まで。短すぎれば null（今の型で作る）
 */
export const PROMPT_CHARS = 400;
export function cleanPrompt(raw: string | null | undefined, deny: readonly string[] = []): string | null {
  let s = (raw ?? '').replace(/https?:\/\/\S+|www\.\S+/gi, ' ').replace(/\S+@\S+/g, ' ');
  s = s.replace(/[^A-Za-z0-9 ,.;:'"()%\/-]/g, ' ').replace(/\d[\d\s()-]{5,}\d/g, ' ');
  for (const w of deny) if (w.length >= 3) s = s.replace(new RegExp(`\\b${w.replace(/[^A-Za-z0-9]/g, '')}\\b`, 'gi'), ' ');
  s = s.replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').replace(/([,;:])(?:[,.;:])+/g, '$1').replace(/^[ ,.;:]+/, '').trim();
  if (s.length > PROMPT_CHARS) s = s.slice(0, PROMPT_CHARS).replace(/\s+\S*$/, '');
  return s.length >= 20 ? s : null;
}

/** 枠の幅・高さ（数字・16〜4000 px）。読めなければ null */
export function slotSize(w: string | null, h: string | null): { w: number; h: number } | null {
  const a = Number(w), b = Number(h);
  return Number.isFinite(a) && Number.isFinite(b) && a >= 16 && b >= 16 && a <= 4000 && b <= 4000 ? { w: Math.round(a), h: Math.round(b) } : null;
}

/** 写真の枠が空いている（今のページの写真が入らなかった）か */
const emptyPhoto = (attrStr: string) => (attrVal(attrStr, 'data-slot') ?? '').trim().toLowerCase() === 'photo' && attrVal(attrStr, 'data-pimg') === '';
/** 枠の幅と高さから生成の縦横比 */
export function aspectOf(w: string | null, h: string | null): ArtImageRequest['aspect'] {
  const r = Number(w) / Number(h);
  if (!Number.isFinite(r) || r <= 0) return '4:3';
  return r >= 1.55 ? '16:9' : r >= 1.12 ? '4:3' : r <= 0.88 ? '3:4' : '1:1';
}

export interface ArtPlan {
  /** 空いた写真の枠の題材（重複なし・photoPerVariant まで）と縦横比 */
  photo: { subject: string; aspect: ArtImageRequest['aspect'] }[];
  /** 生成する挿絵の題材（重複なし・上限まで） */
  art: string[];
  /** 背景の題材（印のある要素が 1 つでもあれば） */
  bg: string | null;
  flags: number;
  /** 枠ごとの指示文と大きさ（鍵は「種類:題材」。最初の枠のもの） */
  detail?: ReadonlyMap<string, { prompt: string | null; size: { w: number; h: number } | null }>;
}

export const detailKey = (kind: ArtKind, subject: string) => `${kind}:${subject}`;

/** After の HTML の枠を数える（生成するものを決める） */
export function planArt(html: string, deny: readonly string[] = []): ArtPlan {
  const art: string[] = [];
  const photo: ArtPlan['photo'] = [];
  let bg: string | null = null;
  let flags = 0;
  const detail = new Map<string, { prompt: string | null; size: { w: number; h: number } | null }>();
  const note = (kind: ArtKind, subject: string, a: string) => {
    if (!detail.has(detailKey(kind, subject))) detail.set(detailKey(kind, subject), { prompt: cleanPrompt(attrVal(a, 'data-prompt'), deny), size: slotSize(attrVal(a, 'width'), attrVal(a, 'height')) });
  };
  for (const m of html.matchAll(TAG_RE)) {
    if (m[1] === '/' || !m[3] || !/data-slot/i.test(m[3])) continue;
    const slot = (attrVal(m[3], 'data-slot') ?? '').trim().toLowerCase();
    if (slot === 'photo' && m[2].toLowerCase() === 'img' && emptyPhoto(m[3])) {
      const s = cleanSubject(attrVal(m[3], 'data-subject'), deny);
      if (s && !photo.some((p) => p.subject === s) && photo.length < PRESENT_ART_LIMITS.photoPerVariant) {
        photo.push({ subject: s, aspect: aspectOf(attrVal(m[3], 'width'), attrVal(m[3], 'height')) });
        note('photo', s, m[3]);
      }
    } else if (slot === 'flag' || slot === 'map') {
      if (flagSvg(attrVal(m[3], 'data-country'))) flags++;
    } else if (slot === 'art' && m[2].toLowerCase() === 'img') {
      const s = cleanSubject(attrVal(m[3], 'data-subject'), deny) ?? cleanSubject(attrVal(m[3], 'alt'), deny);
      if (s && !art.includes(s) && art.length < PRESENT_ART_LIMITS.artPerVariant) {
        art.push(s);
        note('art', s, m[3]);
      }
    } else if (slot === 'bg' && bg === null) {
      bg = cleanSubject(attrVal(m[3], 'data-subject'), deny) ?? 'soft paper texture with gentle abstract shapes';
      // 背景の指示文は題材に関係なく 1 つ（業種の motif で題材を差し替えても使う）
      detail.set('bg', { prompt: cleanPrompt(attrVal(m[3], 'data-prompt'), deny), size: slotSize(attrVal(m[3], 'width'), attrVal(m[3], 'height')) });
    }
  }
  return { art, bg, flags, photo, detail };
}

// ---------------------------------------------------------------------------
// 国旗（flag-icons の 4x3 の SVG）
// ---------------------------------------------------------------------------

let flagDir: string | null | undefined;
function flagsDir(): string | null {
  if (flagDir !== undefined) return flagDir;
  try {
    flagDir = join(dirname(require.resolve('flag-icons/package.json')), 'flags', '4x3');
  } catch {
    flagDir = null;
  }
  return flagDir;
}
const flagCache = new Map<string, string | null>();
/** ISO 3166-1 alpha-2 → 国旗の SVG の data URL（無い・読めなければ null） */
export function flagSvg(code: string | null | undefined): string | null {
  const c = (code ?? '').trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(c)) return null;
  if (flagCache.has(c)) return flagCache.get(c) ?? null;
  const dir = flagsDir();
  const file = dir ? join(dir, `${c}.svg`) : null;
  const v = file && existsSync(file) ? `data:image/svg+xml;base64,${readFileSync(file).toString('base64')}` : null;
  flagCache.set(c, v);
  return v;
}

// ---------------------------------------------------------------------------
// 指示文（一般名詞の題材・配色・作風だけ）
// ---------------------------------------------------------------------------

const STYLE_EN: Record<PresentAngleTypeface, string> = {
  gothic: 'modern minimal flat vector illustration, crisp geometric shapes',
  rounded: 'friendly rounded illustration with soft edges and a warm hand-drawn feel',
  serif: 'refined editorial illustration, delicate lines with soft watercolor wash',
};

/** 枠ごとの指示文のあとに必ず足す決まり（文字・ロゴ無し。写真は人も無し。背景は文字が読める薄さ） */
export const PROMPT_TAIL: Record<ArtKind, string> = {
  photo: 'Photorealistic, high quality. No people, no faces, no hands, no text, no letters, no signage, no logos, no watermark.',
  art: 'Professional quality with careful detail. No text, no letters, no numbers, no logos, no watermark, no realistic human faces.',
  bg: 'Keep it light and low contrast so text placed on top stays readable. No text, no letters, no numbers, no logos, no people.',
};

export function artPrompt(kind: ArtKind, subject: string, typeface: PresentAngleTypeface, colors: readonly string[], custom: string | null = null): string {
  const pal = colors.length ? `Color palette: ${colors.join(', ')}.` : 'Calm, light color palette.';
  // 2026-12-16: デザインの AI の指示文があれば、それを主にする（配色と決まりだけ足す）
  if (custom) return `${custom} ${kind === 'photo' ? `Colors harmonious with ${colors.length ? colors.join(', ') : 'a light palette'}.` : pal} ${PROMPT_TAIL[kind]}`;
  if (kind === 'photo') {
    // イメージ写真（人は写さない＝実在の人・職員に見えないように。文字・看板・ロゴも無し）
    return `A natural, high-quality photograph of ${subject}, in a clean and bright real-world setting in Japan. Realistic documentary style, soft natural daylight, gentle depth of field, well composed with calm space, colors harmonious with ${colors.length ? colors.join(', ') : 'a light palette'}. No people, no faces, no hands, no text, no letters, no signage, no logos, no watermark.`;
  }
  if (kind === 'bg') {
    return `A very subtle seamless background texture inspired by ${subject}. Premium, refined quality like a finely rendered surface or a soft-focus photograph: fine detail, smooth tonal transitions, gentle natural light. Light, airy and low contrast, mostly pale tones with faint touches of the palette, large empty areas so that text placed on top stays readable. ${pal} Avoid crude flat polygons, clip art, blobs and simplified maps or continents. No text, no letters, no numbers, no logos, no people, no objects in sharp focus.`;
  }
  return `An illustration of ${subject}. Style: ${STYLE_EN[typeface]}, professional editorial quality with careful detail and consistent line weight. ${pal} Simple composition with the subject centered, plenty of clean space around it. Avoid crude clip art and childish shapes. No text, no letters, no numbers, no logos, no watermark, no realistic human faces.`;
}

/** tailwind.config の色（#rrggbb）を最大 4 つ */
export function paletteOf(config: { extend?: Record<string, unknown> } | null | undefined): string[] {
  const out: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (out.length >= 4) return;
    if (typeof v === 'string') {
      const t = v.trim();
      if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(t) && !out.includes(t.toLowerCase())) out.push(t.toLowerCase());
    } else if (v && typeof v === 'object' && depth < 2) for (const x of Object.values(v as Record<string, unknown>)) walk(x, depth + 1);
  };
  walk(config?.extend?.colors, 0);
  return out;
}

/** 使う範囲だけの sharp の型（resize.ts と同じ理由で require。初回に読む） */
interface SharpArt {
  resize(o: { width: number; height: number; fit: 'inside'; withoutEnlargement: boolean }): SharpArt;
  webp(o: { quality: number }): SharpArt;
  toBuffer(): Promise<Buffer>;
}
type SharpArtModule = (input: Buffer, opts: { limitInputPixels: number }) => SharpArt;

/** 生成画像を縮めて WebP の data URL に（読めなければ null） */
export async function toWebpDataUrl(bytes: Uint8Array, kind: ArtKind): Promise<string | null> {
  try {
    const px = kind === 'bg' ? PRESENT_ART_LIMITS.bgPx : kind === 'photo' ? PRESENT_ART_LIMITS.photoPx : PRESENT_ART_LIMITS.artPx;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sharp = require('sharp') as SharpArtModule;
    const out = await sharp(Buffer.from(bytes), { limitInputPixels: 40_000_000 })
      .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: PRESENT_ART_LIMITS.webpQuality })
      .toBuffer();
    return `data:image/webp;base64,${out.toString('base64')}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 枠に入れる
// ---------------------------------------------------------------------------

export interface ArtFills {
  art: ReadonlyMap<string, string>;
  bg: string | null;
  /** 空いた写真の枠のイメージ写真（題材 → data URL） */
  photo?: ReadonlyMap<string, string>;
}
export interface ArtApplyStats {
  flags: number;
  art: number;
  bg: number;
  photo?: number;
}

/** イメージ写真を入れた section の最後に添える注記 */
export const PGEN_NOTE = '<p class="pgen-note" style="margin:12px auto 0;max-width:1120px;padding:0 24px;font-size:12px;line-height:1.6;color:#6b7280;text-align:right">※写真はイメージです</p>';

/** data-pgen の画像のあとの最初の </section>（無ければ </main>・</body>）の前に注記を 1 つずつ */
export function addPgenNotes(html: string): string {
  const at: number[] = [];
  for (const m of html.matchAll(/<img\b[^>]*\bdata-pgen="1"[^>]*>/gi)) {
    const from = (m.index ?? 0) + m[0].length;
    const rest = html.slice(from);
    const c = /<\/section\s*>|<\/main\s*>|<\/body\s*>/i.exec(rest);
    const pos = c ? from + c.index : html.length;
    if (!at.includes(pos)) at.push(pos);
  }
  let out = html;
  for (const p of at.sort((a, b) => b - a)) out = out.slice(0, p) + PGEN_NOTE + out.slice(p);
  return out;
}

const NEUTRAL_RE = /background:#e5e7eb;?|object-fit:\s*(?:cover|contain);?/g;

/** 枠に国旗・挿絵・背景を入れる（入れられない枠はそのまま＝落ち着いた色の面） */
export function applyArt(html: string, fills: ArtFills, deny: readonly string[] = []): { html: string; stats: ArtApplyStats } {
  const stats: ArtApplyStats = { flags: 0, art: 0, bg: 0, photo: 0 };
  const uses = new Map<string, number>();
  const out = html.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string) => {
    if (close === '/' || !attrStr || !/data-slot/i.test(attrStr)) return m;
    const name = rawName.toLowerCase();
    let attrs = parseAttrsKeep(attrStr);
    const slot = (attrs.find((a) => a.name === 'data-slot')?.value ?? '').trim().toLowerCase();
    const styleOf = () => (attrs.find((a) => a.name === 'style')?.value ?? '').replace(NEUTRAL_RE, '');
    const setImg = (src: string, fit: 'cover' | 'contain') => {
      const style = `${styleOf()};object-fit:${fit}`.replace(/^;+/, '');
      attrs = attrs.filter((a) => !['src', 'data-pimg', 'style', 'srcset', 'sizes'].includes(a.name));
      attrs.push({ name: 'src', value: src }, { name: 'style', value: style });
    };
    if (name === 'img' && (slot === 'flag' || slot === 'map')) {
      const src = flagSvg(attrs.find((a) => a.name === 'data-country')?.value);
      if (!src) return m;
      setImg(src, 'cover');
      stats.flags++;
      return rebuildTag(name, attrs, selfClose);
    }
    if (name === 'img' && slot === 'photo' && fills.photo?.size && emptyPhoto(attrStr)) {
      const s = cleanSubject(attrs.find((a) => a.name === 'data-subject')?.value, deny);
      const src = s ? fills.photo.get(s) : undefined;
      if (!s || !src || (uses.get(s) ?? 0) >= PRESENT_ART_LIMITS.photoUses) return m;
      uses.set(s, (uses.get(s) ?? 0) + 1);
      // 全面の背景で隠していた枠も見せる
      attrs = attrs.filter((a) => a.name !== 'hidden');
      attrs = attrs.map((a) => (a.name === 'style' ? { name: a.name, value: (a.value ?? '').replace(/display:\s*none;?/g, '') } : a));
      setImg(src, 'cover');
      attrs.push({ name: 'data-pgen', value: '1' });
      stats.photo = (stats.photo ?? 0) + 1;
      return rebuildTag(name, attrs, selfClose);
    }
    if (name === 'img' && slot === 'art') {
      const s = cleanSubject(attrs.find((a) => a.name === 'data-subject')?.value, deny) ?? cleanSubject(attrs.find((a) => a.name === 'alt')?.value, deny);
      const src = s ? fills.art.get(s) : undefined;
      if (!src) return m;
      setImg(src, 'cover');
      stats.art++;
      return rebuildTag(name, attrs, selfClose);
    }
    if (slot === 'bg' && fills.bg) {
      if (name === 'img') {
        setImg(fills.bg, 'cover');
      } else {
        const style = `${styleOf()};background-image:url(${fills.bg});background-size:cover;background-position:center`.replace(/^;+/, '');
        attrs = attrs.filter((a) => a.name !== 'style');
        attrs.push({ name: 'style', value: style });
      }
      stats.bg++;
      return rebuildTag(name, attrs, selfClose);
    }
    return m;
  });
  return { html: stats.photo ? addPgenNotes(out) : out, stats };
}

/** PC 案の After から、題材 → 画像（挿絵）と背景を取り出す（スマホ案で使い回す） */
export function fillsFromHtml(html: string | null | undefined, deny: readonly string[] = []): ArtFills {
  const art = new Map<string, string>();
  const photo = new Map<string, string>();
  let bg: string | null = null;
  if (typeof html !== 'string') return { art, bg, photo };
  for (const m of html.matchAll(TAG_RE)) {
    if (m[1] === '/' || !m[3] || !/data-slot/i.test(m[3])) continue;
    const slot = (attrVal(m[3], 'data-slot') ?? '').trim().toLowerCase();
    if (slot === 'photo' && attrVal(m[3], 'data-pgen') === '1') {
      const src = attrVal(m[3], 'src');
      const s = cleanSubject(attrVal(m[3], 'data-subject'), deny);
      if (s && src && src.startsWith('data:image/webp')) photo.set(s, src);
    } else if (slot === 'art') {
      const src = attrVal(m[3], 'src');
      const s = cleanSubject(attrVal(m[3], 'data-subject'), deny) ?? cleanSubject(attrVal(m[3], 'alt'), deny);
      if (s && src && src.startsWith('data:image/webp')) art.set(s, src);
    } else if (slot === 'bg' && !bg) {
      const src = attrVal(m[3], 'src');
      const st = /url\((data:image\/webp;base64,[A-Za-z0-9+/=]+)\)/.exec(attrVal(m[3], 'style') ?? '')?.[1];
      bg = src?.startsWith('data:image/webp') ? src : st ?? null;
    }
  }
  return { art, bg, photo };
}

/** 生成した画像を入れたあとの大きさの上限（超えたら背景→後ろの挿絵の順に外す） */
export function fitArtFills(html: string, fills: ArtFills, deny: readonly string[] = []): { html: string; stats: ArtApplyStats } {
  const art = new Map(fills.art);
  const photo = new Map(fills.photo ?? []);
  let bg = fills.bg;
  // 超えたら 背景 → 後ろのイメージ写真 → 後ろの挿絵 の順に外す
  for (;;) {
    const r = applyArt(html, { art, bg, photo }, deny);
    if (Buffer.byteLength(r.html, 'utf8') <= PRESENT_ART_LIMITS.afterBytes) return r;
    if (bg) bg = null;
    else if (photo.size) photo.delete([...photo.keys()][photo.size - 1]);
    else if (art.size) art.delete([...art.keys()][art.size - 1]);
    else return { html, stats: { flags: 0, art: 0, bg: 0, photo: 0 } };
  }
}

/**
 * 最後まで空いた写真の枠（今の写真もイメージ写真も入らなかった）は隠す（灰色の箱を出さない）。
 * 隠した数も返す
 */
export function hideEmptyPhotos(html: string): { html: string; hidden: number } {
  let hidden = 0;
  const out = html.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string) => {
    if (close === '/' || !attrStr || rawName.toLowerCase() !== 'img' || !emptyPhoto(attrStr) || attrVal(attrStr, 'data-pgen') !== null) return m;
    let attrs = parseAttrsKeep(attrStr);
    if (attrs.some((a) => a.name === 'hidden')) return m;
    hidden++;
    const st = (attrs.find((a) => a.name === 'style')?.value ?? '').replace(NEUTRAL_RE, '');
    attrs = attrs.filter((a) => a.name !== 'style');
    attrs.push({ name: 'hidden', value: null }, { name: 'style', value: `${st};display:none`.replace(/^;+/, '') });
    return rebuildTag('img', attrs, selfClose);
  });
  return { html: out, hidden };
}

/** data-slot="bg" の印が 1 つも無ければ、最初の section に付ける（業種の題材の背景を敷く場所） */
export function ensureBgSlot(html: string): string {
  if (/\sdata-slot\s*=\s*["']?bg\b/i.test(html)) return html;
  return html.replace(/<section\b/i, '<section data-slot="bg"');
}
