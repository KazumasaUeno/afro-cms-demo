/**
 * 方式B の違和感チェック: 枠に画像を入れたあと・保存する前に、枠ごとの画像と周りの文字を Gemini（画像を読めるデザインの AI）に見せ、
 * 「合う／もっと合う写真に替える／外す」を決めてもらう（例: トップの背景にチャット画面・アメリカのカードに展示会場の写真・粗い生成背景）。
 * - 見せるのは今のページの公開の写真（縮めた JPEG）・生成した挿絵と背景・見出しなどの文字だけ。お客様が渡した写真（9000 番台）と国旗は対象外
 * - 失敗・形違い・時間切れはチェック前の HTML のまま（例外を投げない）
 * - 画像生成の AI には何も送らない（ここは判断用の generateContent）
 */
import { isPresentPhotoImageId, type PresentBeforeImage } from '../ai/shared/presentContract';
import { parseAttrsKeep, rebuildTag } from './imageInventory';
import { TAG_RE } from './sanitize';

export const PRESENT_REVIEW_LIMITS = Object.freeze({
  /** 見せる枠の上限 */
  slots: 12,
  /** 替えの候補（使っていない今のページの写真）の上限 */
  candidates: 6,
  /** 縮めた画像の長辺（px） */
  thumbPx: 384,
  /** 周りの文字の字数 */
  contextChars: 80,
  timeoutMs: 60_000,
  /** 最悪の入力・出力のトークン（予約額の計算用。画像 1 枚 ≈ 260 トークン） */
  maxInputTokens: 12_000,
  /** 思考の分も含む（2000 では途中で切れて JSON が閉じないことがあった: 6 回中 2 回） */
  maxOutputTokens: 8_000,
});

export type ReviewSlotKind = 'hero' | 'bg' | 'image';
export interface ReviewSlot {
  n: number;
  kind: ReviewSlotKind;
  /** 今の中身: 今のページの写真の ID か、生成した画像（data URL） */
  current: { site: number } | { gen: string };
  /** 直前の見出し・枠の説明（alt / data-subject）・直後の文字 */
  heading: string;
  label: string;
  after: string;
}

const textOf = (html: string) => html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const FULL_BLEED = (cls: string) => /(?:^|\s)absolute(?:\s|$)/.test(cls) && (/(?:^|\s)inset-0(?:\s|$)/.test(cls) || (/(?:^|\s)w-full(?:\s|$)/.test(cls) && /(?:^|\s)h-full(?:\s|$)/.test(cls)));
const GEN_BG_RE = /background-image:url\((data:image\/webp;base64,[A-Za-z0-9+/=]+)\)/;

/** チェックしない画像（ロゴ・オープニングの幕の中）。外してしまうとヘッダーのロゴが灰色の四角になった（2026-12-16 aigran） */
const skipTag = (attrs: { name: string; value: string | null }[], skip: ReadonlySet<number>) => {
  const pimg = attrs.find((a) => a.name === 'data-pimg')?.value;
  const cls = attrs.find((a) => a.name === 'class')?.value ?? '';
  return (!!pimg && /^\d+$/.test(pimg) && skip.has(Number(pimg))) || /(?:^|\s)popen-/.test(cls);
};

/** After の HTML から見せる枠を集める（文書の順・上限まで）。skip はロゴなど見せない今のページの画像の ID */
export function collectReviewSlots(html: string, skip: ReadonlySet<number> = new Set()): ReviewSlot[] {
  const heads: { at: number; text: string }[] = [];
  for (const m of html.matchAll(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]\s*>/gi)) heads.push({ at: m.index ?? 0, text: textOf(m[1]).slice(0, PRESENT_REVIEW_LIMITS.contextChars) });
  const out: ReviewSlot[] = [];
  for (const m of html.matchAll(TAG_RE)) {
    if (out.length >= PRESENT_REVIEW_LIMITS.slots) break;
    if (m[1] === '/' || !m[3]) continue;
    const name = m[2].toLowerCase();
    const attrs = parseAttrsKeep(m[3]);
    const get = (k: string) => attrs.find((a) => a.name === k)?.value ?? null;
    const at = m.index ?? 0;
    if (skipTag(attrs, skip)) continue;
    let current: ReviewSlot['current'] | null = null;
    let kind: ReviewSlotKind = 'image';
    if (name === 'img') {
      const pimg = get('data-pimg');
      const src = get('src') ?? '';
      if (pimg && /^\d+$/.test(pimg) && !isPresentPhotoImageId(Number(pimg))) current = { site: Number(pimg) };
      else if (src.startsWith('data:image/webp')) current = { gen: src };
      if (FULL_BLEED(get('class') ?? '')) kind = 'hero';
      if ((get('data-slot') ?? '') === 'bg') kind = 'bg';
    } else {
      const g = GEN_BG_RE.exec(get('style') ?? '');
      if (g) {
        current = { gen: g[1] };
        kind = 'bg';
      }
    }
    if (!current) continue;
    const head = [...heads].reverse().find((h) => h.at < at)?.text ?? '';
    const after = textOf(html.slice(at + m[0].length, at + m[0].length + 1200)).slice(0, PRESENT_REVIEW_LIMITS.contextChars);
    const label = (get('data-subject') ?? get('alt') ?? '').slice(0, PRESENT_REVIEW_LIMITS.contextChars);
    out.push({ n: out.length + 1, kind, current, heading: head, label, after });
  }
  return out;
}

/**
 * 替えの候補: 写真の役割の今のページの写真。まだどの枠にも入っていないものを先に、1 か所だけで使っているものを後ろに（面積の大きい順）。
 * 2026-12-16: 使っていない写真だけにしていたため、写真の少ないサイトでは候補が 0 で「外す」しか選べなかった
 */
export function reviewCandidates(slots: readonly ReviewSlot[], images: readonly PresentBeforeImage[], srcs: ReadonlyMap<number, string>): number[] {
  const uses = new Map<number, number>();
  for (const s of slots) if ('site' in s.current) uses.set(s.current.site, (uses.get(s.current.site) ?? 0) + 1);
  const ok = images.filter((i) => i.role === 'photo' && srcs.has(i.id) && !isPresentPhotoImageId(i.id) && (uses.get(i.id) ?? 0) < 2).sort((a, b) => b.w * b.h - a.w * a.h);
  return [...ok.filter((i) => !uses.has(i.id)), ...ok.filter((i) => uses.has(i.id))].slice(0, PRESENT_REVIEW_LIMITS.candidates).map((i) => i.id);
}

/** Before の HTML（塊をつないだもの）から data-pid → data URL */
export function beforeImageSrcs(beforeHtml: string | null | undefined): Map<number, string> {
  const out = new Map<number, string>();
  if (typeof beforeHtml !== 'string') return out;
  for (const m of beforeHtml.matchAll(/<img\b[^>]*>/gi)) {
    const attrs = parseAttrsKeep(m[0].slice(4, -1).replace(/\/$/, ''));
    const pid = attrs.find((a) => a.name === 'data-pid')?.value;
    const src = attrs.find((a) => a.name === 'src')?.value;
    if (pid && /^\d+$/.test(pid) && src && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(src) && !out.has(Number(pid))) out.set(Number(pid), src);
  }
  return out;
}

export interface ReviewDecision {
  slot: number;
  action: 'keep' | 'swap' | 'remove';
  candidate: number | null;
}

/** Gemini の答えの検査（知らない枠・候補に無い ID・形違いは捨てる。swap で候補が無ければ keep） */
export function validateDecisions(raw: unknown, slots: readonly ReviewSlot[], candidates: readonly number[]): ReviewDecision[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { slots?: unknown }).slots) ? (raw as { slots: unknown[] }).slots : [];
  const out: ReviewDecision[] = [];
  const seen = new Set<number>();
  const taken = new Set<number>();
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const slot = typeof o.slot === 'number' && Number.isInteger(o.slot) ? o.slot : -1;
    const s = slots.find((y) => y.n === slot);
    if (!s || seen.has(slot) || !['keep', 'swap', 'remove'].includes(o.action as string)) continue;
    seen.add(slot);
    let action = o.action as ReviewDecision['action'];
    const cand = typeof o.candidate === 'number' && candidates.includes(o.candidate) && !taken.has(o.candidate) ? o.candidate : null;
    if (action === 'swap' && (cand === null || 'gen' in s.current)) action = 'gen' in s.current ? 'remove' : 'keep';
    if (action === 'swap' && cand !== null) taken.add(cand);
    out.push({ slot, action, candidate: action === 'swap' ? cand : null });
  }
  return out;
}

const NEUTRAL_IMG = 'background:#e5e7eb;object-fit:cover';

/** 決めたことを HTML に当てる（文書の順に枠を数え直す。collectReviewSlots と同じ数え方） */
export function applyDecisions(html: string, decisions: readonly ReviewDecision[], skip: ReadonlySet<number> = new Set()): { html: string; swapped: number; removed: number } {
  const by = new Map(decisions.filter((d) => d.action !== 'keep').map((d) => [d.slot, d]));
  let n = 0;
  let swapped = 0;
  let removed = 0;
  const out = html.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string) => {
    if (close === '/' || !attrStr || n >= PRESENT_REVIEW_LIMITS.slots) return m;
    const name = rawName.toLowerCase();
    let attrs = parseAttrsKeep(attrStr);
    const get = (k: string) => attrs.find((a) => a.name === k)?.value ?? null;
    if (skipTag(attrs, skip)) return m;
    let isSlot = false;
    if (name === 'img') {
      const pimg = get('data-pimg');
      isSlot = (!!pimg && /^\d+$/.test(pimg) && !isPresentPhotoImageId(Number(pimg))) || (get('src') ?? '').startsWith('data:image/webp');
    } else isSlot = GEN_BG_RE.test(get('style') ?? '');
    if (!isSlot) return m;
    n++;
    const d = by.get(n);
    if (!d) return m;
    if (d.action === 'swap' && d.candidate !== null) {
      attrs = attrs.map((a) => (a.name === 'data-pimg' ? { name: a.name, value: String(d.candidate) } : a));
      swapped++;
      return rebuildTag(name, attrs, selfClose);
    }
    removed++;
    if (name !== 'img') {
      attrs = attrs.map((a) => (a.name === 'style' ? { name: a.name, value: (a.value ?? '').replace(/;?background-image:url\(data:image\/webp;base64,[A-Za-z0-9+/=]+\);background-size:cover;background-position:center/, '') } : a));
      return rebuildTag(name, attrs, selfClose);
    }
    const hero = FULL_BLEED(get('class') ?? '');
    attrs = attrs.filter((a) => !['src', 'data-pimg', 'style', 'hidden'].includes(a.name));
    attrs.push({ name: 'data-pimg', value: '' }, { name: 'src', value: 'data:,' });
    if (hero) attrs.push({ name: 'hidden', value: null }, { name: 'style', value: 'display:none' });
    else attrs.push({ name: 'style', value: NEUTRAL_IMG });
    return rebuildTag(name, attrs, selfClose);
  });
  return { html: out, swapped, removed };
}

/**
 * 外した写真の枠に、今のページの写真を入れ直す（イメージ写真を作る前）。
 * 使うのは写真の役割で、チェックで外されていない（banned に無い）・この案でまだ 2 か所未満のもの。使用回数の少ない順・面積の大きい順。
 * すぐ前の写真の枠と同じ写真は入れない（並んで同じ写真に見えないように）。
 * 2026-12-16: 使える写真が 2 枚あるのに 1 回ずつしか使わず、残りの枠にイメージ写真を作っていた（JVREX）
 */
export function refillFromSite(html: string, images: readonly PresentBeforeImage[], banned: ReadonlySet<number>, skip: ReadonlySet<number> = new Set()): { html: string; refilled: number } {
  const pool = images.filter((i) => i.role === 'photo' && !banned.has(i.id) && !skip.has(i.id) && !isPresentPhotoImageId(i.id)).sort((a, b) => b.w * b.h - a.w * a.h);
  if (pool.length === 0) return { html, refilled: 0 };
  const uses = new Map<number, number>();
  for (const m of html.matchAll(/<img\b[^>]*\bdata-pimg="(\d+)"/gi)) uses.set(Number(m[1]), (uses.get(Number(m[1])) ?? 0) + 1);
  let prev: number | null = null;
  let refilled = 0;
  const out = html.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string) => {
    if (close === '/' || !attrStr || rawName.toLowerCase() !== 'img') return m;
    let attrs = parseAttrsKeep(attrStr);
    const get = (k: string) => attrs.find((a) => a.name === k)?.value ?? null;
    const pimg = get('data-pimg');
    if (pimg && /^\d+$/.test(pimg)) { if (!skip.has(Number(pimg))) prev = Number(pimg); return m; }
    if (pimg !== '' || (get('data-slot') ?? '').trim().toLowerCase() !== 'photo' || get('data-pgen') !== null || (get('data-site') ?? '').trim().toLowerCase() === 'no') return m;
    const pick = [...pool].sort((a, b) => (uses.get(a.id) ?? 0) - (uses.get(b.id) ?? 0)).find((i) => (uses.get(i.id) ?? 0) < 2 && i.id !== prev);
    if (!pick) return m;
    uses.set(pick.id, (uses.get(pick.id) ?? 0) + 1);
    prev = pick.id;
    refilled++;
    attrs = attrs.filter((a) => !['data-pimg', 'style', 'hidden'].includes(a.name));
    attrs.push({ name: 'data-pimg', value: String(pick.id) }, { name: 'style', value: 'object-fit:cover' });
    return rebuildTag('img', attrs, selfClose);
  });
  return { html: out, refilled };
}

// ---------------------------------------------------------------------------
// Gemini（画像を読める generateContent）
// ---------------------------------------------------------------------------

export const REVIEW_SYSTEM = [
  'You are a senior web designer reviewing a Japanese web page design before it is shown to a client.',
  'For each numbered image slot you see the image currently placed there and the text around it (heading, slot label, following text).',
  'Images from the current site (not marked GEN) are the business\'s own real pictures, including renders or screenshots of its own product or venue; they show what the business really offers. Keep them by default. The slot label is only a rough hint written before the picture was chosen: never remove a site image just because it differs from the label wording.',
  'Remove or swap a site image only when it is clearly wrong for that place: a chat or form screenshot, an admin screen or a page capture used as a large hero background; a banner or an image made mostly of text; a collage of several flags or logos where one picture is needed; a picture that contradicts the section.',
  'When a card, label or heading names a specific country, city, region, dish or product, the picture must show that thing; a site image that does not (for example a venue render or a generic office on a card titled "United States") is clearly wrong: remove it so a matching image can be generated.',
  'Actions: "keep" if it is acceptable; "swap" with one of the candidate photos (C-numbers) if the current one is clearly wrong and a candidate fits better; "remove" only if it is clearly wrong and no candidate fits. Prefer swap over remove.',
  'Generated images (marked GEN) can only be kept or removed; remove them if they look crude, distorted or off-topic.',
  'Write the reason in Japanese, under 40 characters.',
].join('\n');

export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    slots: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          slot: { type: 'integer' },
          action: { type: 'string', enum: ['keep', 'swap', 'remove'] },
          candidate: { type: 'integer', nullable: true },
          reason: { type: 'string' },
        },
        required: ['slot', 'action', 'reason'],
      },
    },
  },
  required: ['slots'],
};

export type ReviewResult =
  | { ok: true; raw: unknown; tokens: { input: number; output: number }; durationMs: number }
  | { ok: false; code: 'review-failed' | 'review-timeout' | 'review-bad-shape'; sent: boolean; httpStatus: number | null; durationMs: number; finish?: string };
export interface ImageReviewer {
  review(parts: ReviewPart[]): Promise<ReviewResult>;
}
export type ReviewPart = { text: string } | { inlineData: { mimeType: string; data: string } };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
const HOST = 'generativelanguage.googleapis.com';

export function createGeminiImageReviewer(deps: { apiKey: string; model: string; fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number }): ImageReviewer {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? Date.now;
  const model = /^[a-z0-9.-]{3,64}$/i.test(deps.model) ? deps.model : '';
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    async review(parts) {
      const t0 = now();
      const dur = () => Math.max(0, now() - t0);
      if (!deps.apiKey || !model) return { ok: false, code: 'review-failed', sent: false, httpStatus: null, durationMs: 0 };
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), deps.timeoutMs ?? PRESENT_REVIEW_LIMITS.timeoutMs);
      try {
        const res = await fetchImpl(`https://${HOST}/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          redirect: 'manual',
          signal: ac.signal,
          headers: { 'content-type': 'application/json', 'x-goog-api-key': deps.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: REVIEW_SYSTEM }] },
            contents: [{ role: 'user', parts }],
            generationConfig: { responseMimeType: 'application/json', responseSchema: REVIEW_SCHEMA, maxOutputTokens: PRESENT_REVIEW_LIMITS.maxOutputTokens },
          }),
        });
        if (!res.ok) return { ok: false, code: 'review-failed', sent: true, httpStatus: res.status, durationMs: dur() };
        const j = (await res.json()) as { candidates?: { finishReason?: unknown; content?: { parts?: { text?: string; thought?: boolean }[] } }[]; usageMetadata?: Record<string, unknown> };
        const fr = j.candidates?.[0]?.finishReason;
        const finish = typeof fr === 'string' && /^[A-Z_]{1,40}$/.test(fr) ? fr : 'none';
        const text = (j.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
        const tokens = { input: num(j.usageMetadata?.promptTokenCount), output: num(j.usageMetadata?.candidatesTokenCount) + num(j.usageMetadata?.thoughtsTokenCount) };
        try {
          return { ok: true, raw: JSON.parse(text), tokens, durationMs: dur() };
        } catch {
          return { ok: false, code: 'review-bad-shape', sent: true, httpStatus: res.status, durationMs: dur(), finish };
        }
      } catch (e) {
        return { ok: false, code: (e as { name?: string })?.name === 'AbortError' ? 'review-timeout' : 'review-failed', sent: true, httpStatus: null, durationMs: dur() };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** 使う範囲だけの sharp の型（resize.ts と同じ理由で require） */
interface SharpThumb {
  resize(o: { width: number; height: number; fit: 'inside'; withoutEnlargement: boolean }): SharpThumb;
  flatten(o: { background: string }): SharpThumb;
  jpeg(o: { quality: number }): SharpThumb;
  toBuffer(): Promise<Buffer>;
}
type SharpThumbModule = (input: Buffer, opts: { limitInputPixels: number }) => SharpThumb;

/** data URL → 縮めた JPEG の base64（読めなければ null） */
export async function thumbOf(dataUrl: string): Promise<string | null> {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sharp = require('sharp') as SharpThumbModule;
    const px = PRESENT_REVIEW_LIMITS.thumbPx;
    const out = await sharp(Buffer.from(dataUrl.slice(comma + 1), 'base64'), { limitInputPixels: 40_000_000 })
      .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 70 }).toBuffer();
    return out.toString('base64');
  } catch {
    return null;
  }
}

const KIND_EN: Record<ReviewSlotKind, string> = { hero: 'full-width background behind the first view', bg: 'section background texture', image: 'image in the content' };

/** Gemini へ渡す parts（文字と縮めた画像を交互に）。画像が読めない枠は外す */
export async function buildReviewParts(slots: readonly ReviewSlot[], candidates: readonly number[], srcs: ReadonlyMap<number, string>): Promise<{ parts: ReviewPart[]; slots: ReviewSlot[]; candidates: number[] }> {
  const parts: ReviewPart[] = [{ text: 'Slots on the page (in order):' }];
  const okSlots: ReviewSlot[] = [];
  for (const s of slots) {
    const src = 'site' in s.current ? srcs.get(s.current.site) : s.current.gen;
    const b64 = src ? await thumbOf(src) : null;
    if (!b64) continue;
    okSlots.push(s);
    const ctx = [`Slot ${s.n} (${KIND_EN[s.kind]}${'gen' in s.current ? ', GEN' : ''})`, s.heading && `heading: ${s.heading}`, s.label && `label: ${s.label}`, s.after && `following text: ${s.after}`].filter(Boolean).join(' / ');
    parts.push({ text: ctx.replace(/</g, '＜') }, { inlineData: { mimeType: 'image/jpeg', data: b64 } });
  }
  const okCands: number[] = [];
  for (const id of candidates) {
    const src = srcs.get(id);
    const b64 = src ? await thumbOf(src) : null;
    if (!b64) continue;
    if (okCands.length === 0) parts.push({ text: 'Candidate photos from the current site that are not used yet:' });
    okCands.push(id);
    parts.push({ text: `Candidate C${id}` }, { inlineData: { mimeType: 'image/jpeg', data: b64 } });
  }
  if (okCands.length === 0) parts.push({ text: 'There are no candidate photos; use only keep or remove.' });
  parts.push({ text: 'Return one entry per slot. For swap, set candidate to the C-number (integer only).' });
  return { parts, slots: okSlots, candidates: okCands };
}
