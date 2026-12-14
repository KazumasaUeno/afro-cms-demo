/**
 * スタジオ AI 3 案の画像（IMPL_PLAN_STUDIO_IMAGES_PINS U2。DATA_STUDIO_IMAGES_PINS §3・§4、THREAT SO2-SEC-01〜13・26）。
 * - 今のサイトの写真: present/site.ts の snapshotSite（変更なし）に「常に拒否する rasterizeSvg」を注入して取る（SVG は使わない＝ロゴが SVG なら隠す）
 * - Stitch の画像: 許可リスト（コードの定数・初期は空＝取らない）に完全一致した URL だけ・リダイレクトは追わない（maxRedirects 0）・ヘッダー・鍵を足さない（fetchFollow の固定ヘッダーのまま）
 * - 全部の画像を sharp で再エンコード（EXIF・GPS を落とす・≤800 万画素・幅 ≤1200・≤300KB・ラスターだけ）してから sha256 を ID に Firestore（Bytes）へ create だけ
 * - ログは件数と種別のコードだけ。URL（パス・クエリ）・本文・画像のバイトは出さない（SO2-SEC-05・TEST-26）
 * - 画像の失敗で案を失敗にしない（呼び出し側が imageStatus / imageNotes に反映する）
 */
import { createHash } from 'node:crypto';
import type { DocumentReference, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { errorCodeOf, type AiLogger } from '../ai/log';
import {
  STUDIO_IMAGE_LIMITS, STUDIO_IMAGE_SCHEMA_VERSION, isAllowedStitchImageUrl, isStudioImageDoc, isStudioImageSha, sniffStudioImageMime, studioImageRefs,
  type StudioImageMime, type StudioImageRef, type StudioImageRole, type StudioImageSource, type StudioStitchImageAllow,
} from '../ai/shared/studioAiImages';
import { fetchFollow, type FetchDeps } from '../ai/site/fetch';
import type { Resolver } from '../ai/site/lookup';
import { parseSiteUrl } from '../ai/site/url';
import { SHRINK_LIMIT_INPUT_PIXELS } from '../present/shrink';
import { snapshotSite, type SiteSnapshotDeps } from '../present/site';
import { loadSharp, serialSharp } from '../present/svg';

export const STUDIO_IMAGES_COLLECTION = 'studioAiImages';
/** GC の猶予（作成からこの時間は消さない。保存と commit の間の孤児を守る） */
export const STUDIO_IMAGES_GC_GRACE_MS = 30 * 60 * 1000;
const L = STUDIO_IMAGE_LIMITS;

/* ---------------- ① 再エンコード ---------------- */

interface Chain {
  metadata(): Promise<{ format?: string; width?: number; height?: number; hasAlpha?: boolean }>;
  rotate(): Chain;
  resize(o: { width: number; height: number; fit: 'inside'; withoutEnlargement: boolean }): Chain;
  jpeg(o: { quality: number; mozjpeg: boolean }): Chain;
  webp(o: { quality: number; alphaQuality: number }): Chain;
  toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }>;
}
type SharpFn = (input: Uint8Array, opts: { limitInputPixels: number; failOn: 'error'; sequentialRead: boolean }) => Chain;

export interface ReencodedImage { sha: string; mime: StudioImageMime; w: number; h: number; bytes: number; data: Buffer }
export interface StudioImageBlob extends ReencodedImage { role: StudioImageRole; source: StudioImageSource }

const STEPS = [{ width: L.maxWidth, quality: 78 }, { width: L.fallbackWidth, quality: 65 }] as const;

/**
 * 取った画像を必ず sharp で再エンコードする（300KB 以下でも通す。DATA §4.1）。PNG / JPEG / WebP の先頭バイトだけ受ける（GIF・SVG・HTML は null）。
 * EXIF・GPS・ICC は落とす（向きは反映）。透過あり → WebP・なし → JPEG。出力は ≤800 万画素・幅 ≤1200（超えたら 800・それでも 300KB 超なら null）。失敗は null（例外を投げない・文言を持たない）
 */
export function reencodeStudioImage(input: Uint8Array): Promise<ReencodedImage | null> {
  if (!(input instanceof Uint8Array) || input.length === 0 || input.length > L.fetchBytes) return Promise.resolve(null);
  const kind = sniffStudioImageMime(input);
  if (kind === null) return Promise.resolve(null);
  return serialSharp(async (): Promise<ReencodedImage | null> => {
    try {
      const sharp = loadSharp() as unknown as SharpFn;
      const opts = { limitInputPixels: kind === 'image/jpeg' ? SHRINK_LIMIT_INPUT_PIXELS.jpeg : SHRINK_LIMIT_INPUT_PIXELS.other, failOn: 'error' as const, sequentialRead: true };
      const meta = await sharp(input, opts).metadata();
      if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'webp') return null;
      if (!meta.width || !meta.height || meta.width * meta.height > opts.limitInputPixels) return null;
      const alpha = meta.hasAlpha === true;
      for (const step of STEPS) {
        const chain = sharp(input, opts).rotate().resize({ width: step.width, height: Math.max(1, Math.floor(L.maxPixels / step.width)), fit: 'inside', withoutEnlargement: true });
        const r = await (alpha ? chain.webp({ quality: step.quality, alphaQuality: 80 }) : chain.jpeg({ quality: step.quality, mozjpeg: true })).toBuffer({ resolveWithObject: true });
        const mime = sniffStudioImageMime(r.data);
        if (mime === null || r.data.length === 0 || r.data.length > L.eachBytes) continue;
        if (r.info.width * r.info.height > L.maxPixels) continue;
        return { sha: createHash('sha256').update(r.data).digest('hex'), mime, w: r.info.width, h: r.info.height, bytes: r.data.length, data: r.data };
      }
      return null;
    } catch {
      return null;
    }
  });
}

/* ---------------- ② 今のサイトの写真 ---------------- */

export interface SiteImageDeps {
  resolve: Resolver;
  /** テスト専用（URL・IP の検査の後でだけ効く。本番は渡さない） */
  route?: { address: string; port: number };
  now?: () => number;
  /** テストの差し替え（既定 present/site.ts の snapshotSite） */
  snapshot?: typeof snapshotSite;
  deadlineMs?: number;
}
export type SiteImageStatus = 'read' | 'partial' | 'none' | 'failed';
export interface SiteImage extends StudioImageBlob { id: number }
export interface SiteImagesResult { status: SiteImageStatus; logo: 'page' | 'top' | null; images: SiteImage[] }

/** SVG は画像にしない（生の SVG を入れず、PNG にも描かない＝ロゴが SVG なら隠す。DATA §4.2）。site.ts は変えず、この注入で止める */
const rejectSvg = (): Promise<Uint8Array> => Promise.reject(new Error('svg-not-used'));

const TAG_RE = /<([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const attrOf = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? '') : null;
};
const DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** snapshot の Before HTML から data-pid → バイト列（寸法の ID と同じ）。data URL でないものは含めない */
function beforeImageBytes(html: string): Map<number, Buffer> {
  const out = new Map<number, Buffer>();
  for (const m of html.matchAll(TAG_RE)) {
    if (m[1].toLowerCase() !== 'img') continue;
    const pid = attrOf(m[2], 'data-pid'); const src = attrOf(m[2], 'src');
    const d = src === null ? null : DATA_URL_RE.exec(src);
    if (pid === null || !/^\d{1,4}$/.test(pid) || !d || out.has(Number(pid))) continue;
    out.set(Number(pid), Buffer.from(d[1], 'base64'));
  }
  return out;
}

/**
 * その案件の今のページ（siteUrl + path）の写真を取り、再エンコードして返す（保存は呼び出し側＝saveStudioImages）。
 * 取れた分だけ使う（0 枚でも run は続く）。finalHost が siteUrl のホストと違えば使わない。ロゴが無く path≠'/' ならトップを 1 回取り、ロゴだけ使う
 */
export async function fetchStudioSiteImages(a: { siteUrl: unknown; path: unknown }, deps: SiteImageDeps, log: AiLogger, ctx: Record<string, unknown> = {}): Promise<SiteImagesResult> {
  const fail = (code: string, status: SiteImageStatus = 'failed'): SiteImagesResult => { log.info('studio.images.site', { event: 'studio.images', ...ctx, source: 'site', status, code }); return { status, logo: null, images: [] }; };
  let base: URL;
  try { base = parseSiteUrl(String(a.siteUrl ?? '')); } catch { return fail('bad-site-url', 'none'); }
  const path = a.path;
  if (typeof path !== 'string' || !/^\/[^\\@\s]*$/.test(path) || path.startsWith('//')) return fail('bad-path', 'none');
  let pageUrl: URL;
  try { pageUrl = parseSiteUrl(new URL(path, base.origin).href); } catch { return fail('bad-path', 'none'); }
  if (pageUrl.origin !== base.origin) return fail('origin-mismatch', 'none');

  const snap = deps.snapshot ?? snapshotSite;
  const sdeps: SiteSnapshotDeps = { resolve: deps.resolve, rasterizeSvg: rejectSvg, ...(deps.route ? { route: deps.route } : {}), ...(deps.now ? { now: deps.now } : {}), ...(deps.deadlineMs ? { deadlineMs: deps.deadlineMs } : {}) };
  const take = async (url: string) => {
    let r;
    try { r = await snap(url, sdeps); } catch (e) { return { ok: false as const, code: errorCodeOf(e) }; }
    if (!r.ok) return { ok: false as const, code: r.code };
    if (r.snapshot.finalHost !== base.hostname) return { ok: false as const, code: 'host-mismatch' };
    return { ok: true as const, html: r.snapshot.beforeHtml, imgs: r.snapshot.beforeImages };
  };
  const page = await take(pageUrl.href);
  if (!page.ok) return fail(page.code);

  type Cand = { role: StudioImageRole; bytes: Buffer };
  const cands: Cand[] = [];
  const collect = (html: string | null, imgs: readonly { id: number; role: string }[] | null | undefined, onlyLogo: boolean): void => {
    if (!html || !Array.isArray(imgs)) return;
    const bytes = beforeImageBytes(html);
    for (const im of imgs) {
      const b = bytes.get(im.id);
      if (!b || (im.role !== 'logo' && im.role !== 'photo' && im.role !== 'illustration')) continue;
      if (onlyLogo && im.role !== 'logo') continue;
      cands.push({ role: im.role, bytes: b });
    }
  };
  collect(page.html, page.imgs, false);
  let logo: 'page' | 'top' | null = cands.some((c) => c.role === 'logo') ? 'page' : null;
  if (logo === null && path !== '/') {
    const top = await take(new URL('/', base.origin).href);
    if (top.ok) { const before = cands.length; collect(top.html, top.imgs, true); if (cands.length > before) logo = 'top'; }
  }
  // ロゴを先に（予算が足りないときに残す）。取れた順に再エンコード → 上限（20 枚・合計 4MB）
  const ordered = [...cands.filter((c) => c.role === 'logo').slice(0, 1), ...cands.filter((c) => c.role !== 'logo')];
  const images: SiteImage[] = []; let total = 0; let failed = 0; let dropped = 0;
  for (const c of ordered) {
    const r = await reencodeStudioImage(c.bytes);
    if (!r) { failed += 1; if (c.role === 'logo') logo = images.some((i) => i.role === 'logo') ? logo : null; continue; }
    if (images.length >= L.perRun || total + r.bytes > L.totalBytes) { dropped += 1; continue; }
    total += r.bytes;
    images.push({ ...r, id: images.length, role: c.role, source: 'site' });
  }
  if (!images.some((i) => i.role === 'logo')) logo = null;
  const status: SiteImageStatus = images.length === 0 ? 'none' : failed + dropped > 0 ? 'partial' : 'read';
  log.info('studio.images.site', { event: 'studio.images', ...ctx, source: 'site', status, candidates: ordered.length, adopted: images.length, failed, dropped, bytes: total });
  return { status, logo, images };
}

/* ---------------- ③ Stitch の画像 URL（その案の応答だけ） ---------------- */

const URL_IN_STYLE_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/i;
const isBgStyle = (s: string) => /url\(/i.test(s) && /background/i.test(s);

interface RawSlots { imgs: (string | null)[]; bgs: (string | null)[] }
function rawSlots(rawHtml: string): RawSlots {
  const out: RawSlots = { imgs: [], bgs: [] };
  for (const m of rawHtml.matchAll(TAG_RE)) {
    const name = m[1].toLowerCase();
    if (name === 'img') { out.imgs.push(attrOf(m[2], 'src')?.trim() ?? null); continue; }
    const style = attrOf(m[2], 'style');
    if (style !== null && isBgStyle(style)) { const u = URL_IN_STYLE_RE.exec(style); out.bgs.push(u ? (u[1] ?? u[2] ?? u[3] ?? '').trim() || null : null); }
  }
  return out;
}

/** その案の Stitch の生の応答 HTML にあった URL のうち、許可リストに完全一致するもの（文書の順・重複なし）。許可リストが空なら空 */
export function stitchImageUrls(rawHtml: string, allow?: readonly StudioStitchImageAllow[]): string[] {
  if (typeof rawHtml !== 'string') return [];
  const s = rawSlots(rawHtml); const seen = new Set<string>(); const out: string[] = [];
  for (const u of [...s.imgs, ...s.bgs]) if (u && isAllowedStitchImageUrl(u, allow) && !seen.has(u)) { seen.add(u); out.push(u); }
  return out;
}

export interface StitchFetchDeps { resolve: Resolver; route?: { address: string; port: number }; now?: () => number; allow?: readonly StudioStitchImageAllow[]; deadlineMs?: number; perFetchMs?: number }

/**
 * Stitch の画像を取る: 許可リストの再確認・maxRedirects 0（3xx は不採用）・ヘッダー・鍵を足さない → 再エンコード。
 * budget: 件数と再エンコード後の合計バイト。遅い・失敗は捨てる（案は ready のまま）。ログは件数と種別のコードだけ
 */
export async function fetchStitchImages(urls: readonly string[], deps: StitchFetchDeps, budget: { maxCount: number; maxBytes: number }, log: AiLogger, ctx: Record<string, unknown> = {}): Promise<Map<string, StudioImageBlob>> {
  const out = new Map<string, StudioImageBlob>(); const codes: Record<string, number> = {};
  const now = deps.now ?? Date.now; const deadline = now() + (deps.deadlineMs ?? 20_000);
  let left = budget.maxBytes; let tried = 0; let rejected = 0;
  const fdeps: FetchDeps = { resolve: deps.resolve, ...(deps.route ? { route: deps.route } : {}), limits: { maxRedirects: 0, maxBytes: L.fetchBytes, totalMs: deps.perFetchMs ?? 5_000 } as unknown as FetchDeps['limits'] };
  for (const url of urls) {
    if (out.size >= Math.min(L.stitchPerVariant, budget.maxCount) || left <= 0 || now() >= deadline) break;
    if (!isAllowedStitchImageUrl(url, deps.allow)) { rejected += 1; continue; }
    tried += 1;
    try {
      const r = await fetchFollow(url, fdeps);
      if (r.status < 200 || r.status >= 300) { codes[`http-${r.status >= 300 && r.status < 400 ? '3xx' : 'other'}`] = (codes[`http-${r.status >= 300 && r.status < 400 ? '3xx' : 'other'}`] ?? 0) + 1; continue; }
      const enc = await reencodeStudioImage(r.body);
      if (!enc) { codes.unusable = (codes.unusable ?? 0) + 1; continue; }
      if (enc.bytes > left) { codes.budget = (codes.budget ?? 0) + 1; continue; }
      left -= enc.bytes;
      out.set(url, { ...enc, role: 'photo', source: 'stitch' });
    } catch (e) {
      const c = errorCodeOf(e); codes[c] = (codes[c] ?? 0) + 1;
    }
  }
  log.info('studio.images.stitch', { event: 'studio.images', ...ctx, source: 'stitch', requested: urls.length, tried, rejected, adopted: out.size, codes });
  return out;
}

/* ---------------- ⑤ 枠への割り当て（M-3） ---------------- */

const attrRe = (name: string) => new RegExp(`(^|\\s)(${name}=)("[^"]*"|'[^']*')`, 'i');
const setAttr = (attrs: string, name: string, value: string): string => attrs.replace(attrRe(name), (_m, p1: string, p2: string) => `${p1}${p2}"${value}"`);

interface Slot { kind: 'img' | 'bg'; k: number; empty: boolean }
function builtSlots(built: string): Slot[] {
  const slots: Slot[] = []; let imgK = 0; let bgK = 0;
  for (const m of built.matchAll(TAG_RE)) {
    const name = m[1].toLowerCase();
    if (name === 'img') {
      const k = imgK++; const v = attrOf(m[2], 'data-pimg');
      if (v !== null) slots.push({ kind: 'img', k, empty: v === '' && !/(?:^|\s)hidden(?:\s|=|$)/i.test(m[2]) });
    }
    const pb = attrOf(m[2], 'data-pbg');
    if (pb !== null) slots.push({ kind: 'bg', k: bgK++, empty: pb === '' });
  }
  return slots;
}
const countOf = (built: string) => { let img = 0; let bg = 0; for (const m of built.matchAll(TAG_RE)) { if (m[1].toLowerCase() === 'img') img += 1; if (attrOf(m[2], 'data-pbg') !== null) bg += 1; } return { img, bg }; };

/**
 * built の空き枠（data-pimg="" / data-pbg=""）ごとの Stitch の生の URL（許可済みだけ。無ければ null）。文書の順。
 * 対応の規則（DATA §4.4）: 生の <img> の k 番目 ↔ built の <img> の k 番目（背景も同様）。数が一致しないときは使わず、許可済みの URL を文書の順に 1 枠 1 つずつ
 */
export function stitchSlotUrls(built: string, rawHtml: string, allow?: readonly StudioStitchImageAllow[]): (string | null)[] {
  const slots = builtSlots(built).filter((s) => s.empty);
  const raw = rawSlots(rawHtml); const cnt = countOf(built);
  const ok = (u: string | null | undefined): string | null => (u && isAllowedStitchImageUrl(u, allow) ? u : null);
  if (cnt.img === raw.imgs.length && cnt.bg === raw.bgs.length) return slots.map((s) => ok(s.kind === 'img' ? raw.imgs[s.k] : raw.bgs[s.k]));
  const docOrder = stitchImageUrls(rawHtml, allow);
  return slots.map((_s, i) => docOrder[i] ?? null);
}

export interface AssignInput {
  /** buildAfterHtml の出力（data-pimg / data-pbg は数値 ID か空） */
  built: string;
  /** その案の Stitch の生の応答 HTML（null なら Stitch の画像は使わない） */
  raw: string | null;
  /** 今のサイトの画像（数値 ID → 内容） */
  site: readonly { id: number; sha: string; role: StudioImageRole }[];
  /** URL → 取れた Stitch の画像 */
  stitch: ReadonlyMap<string, { sha: string }>;
  allow?: readonly StudioStitchImageAllow[];
}
export interface AssignResult { html: string; refs: StudioImageRef[]; stitchUsed: number }

/** 数値 ID → sha に置き換え、空き枠へ Stitch の画像を入れる。出力の data-pimg / data-pbg は hex64 か空だけ（AC-I-05）。参照は HTML から数える（HTML が正） */
export function assignStudioImages(i: AssignInput): AssignResult {
  const siteBy = new Map(i.site.map((s) => [s.id, s]));
  const urls = i.raw === null ? [] : stitchSlotUrls(i.built, i.raw, i.allow);
  let emptyIdx = 0; let stitchUsed = 0;
  const stitchShas = new Set<string>();
  const html = i.built.replace(TAG_RE, (m, name: string, attrs: string) => {
    let a = attrs; let changed = false;
    const fix = (attr: 'data-pimg' | 'data-pbg', hidden: boolean): void => {
      const v = attrOf(a, attr);
      if (v === null) return;
      let next = '';
      if (/^\d{1,4}$/.test(v)) next = siteBy.get(Number(v))?.sha ?? '';
      else if (isStudioImageSha(v)) next = v;
      else if (v === '' && !hidden) {
        const u = urls[emptyIdx++] ?? null; const got = u ? i.stitch.get(u) : undefined;
        if (got && isStudioImageSha(got.sha)) { next = got.sha; stitchUsed += 1; stitchShas.add(got.sha); }
      }
      if (next !== v) { a = setAttr(a, attr, next); changed = true; }
    };
    const hidden = /(?:^|\s)hidden(?:\s|=|$)/i.test(a);
    if (name.toLowerCase() === 'img') fix('data-pimg', hidden);
    fix('data-pbg', false);
    return changed ? `<${name}${a}>` : m;
  });
  const siteMeta = new Map(i.site.map((s) => [s.sha, s.role]));
  const refs: StudioImageRef[] = studioImageRefs(html).slice(0, L.perRun).map((sha) => (siteMeta.has(sha) ? { sha, role: siteMeta.get(sha)!, source: 'site' as const } : { sha, role: 'photo' as const, source: 'stitch' as const }));
  return { html, refs, stitchUsed };
}

/* ---------------- ⑥ 保存・⑦ GC ---------------- */

export const studioImagePath = (pid: string, pageKey: string, sha: string) => `projects/${pid}/studioAiPages/${pageKey}/${STUDIO_IMAGES_COLLECTION}/${sha}`;

export interface SaveResult { created: number; existed: number; failed: number; rejected?: boolean }
/** 保存の関門: TX の中で refs を読み、ok が偽なら 1 枚も書かない（run が今も有効・ページが削除中でない・purge の lock が無い）。読めなければ書かない（閉じる側に倒す） */
export interface SaveGuard { refs: readonly DocumentReference[]; ok: (snaps: readonly DocumentSnapshot[]) => boolean }
/**
 * 作成だけ（同じ sha は既にあれば再利用＝existed。件数を info に出す）。並行 4。失敗は件数だけ（呼び出し側が save-failed の注記にする）。
 * 1 枚ごとに 1 TX: guard の文書と同じ画像の文書を読み、関門が通るときだけ create する（確認と書き込みの間に削除・purge が割り込めない）。
 * 関門が閉じたらそれ以降は書かず（rejected）、後始末の削除もしない（同じ sha を新しい worker が作っていても消さない）
 */
export async function saveStudioImages(db: Firestore, pid: string, pageKey: string, images: readonly StudioImageBlob[], deps: { now: () => number; log: AiLogger; guard?: SaveGuard }, ctx: Record<string, unknown> = {}): Promise<SaveResult> {
  const uniq = [...new Map(images.map((x) => [x.sha, x])).values()];
  const res: SaveResult = { created: 0, existed: 0, failed: 0 };
  let next = 0;
  let closed = false;
  const run = async () => {
    for (;;) {
      if (closed) return;
      const x = uniq[next++];
      if (!x) return;
      const doc = { schemaVersion: STUDIO_IMAGE_SCHEMA_VERSION, data: x.data, mime: x.mime, w: x.w, h: x.h, bytes: x.bytes, role: x.role, source: x.source, createdAt: deps.now() };
      // 中身と ID の一致・上限をここでも確かめる（呼び出し側の誤りを書かない）
      if (!isStudioImageDoc(doc) || x.data.length !== x.bytes || createHash('sha256').update(x.data).digest('hex') !== x.sha) { res.failed += 1; continue; }
      const ref = db.doc(studioImagePath(pid, pageKey, x.sha));
      try {
        const out = await db.runTransaction(async (tx) => {
          const snaps = deps.guard ? await Promise.all(deps.guard.refs.map((r) => tx.get(r))) : [];
          const mine = await tx.get(ref);
          if (deps.guard && !deps.guard.ok(snaps)) return 'rejected' as const;
          if (mine.exists) return 'existed' as const;
          tx.create(ref, doc);
          return 'created' as const;
        });
        if (out === 'created') res.created += 1;
        else if (out === 'existed') res.existed += 1;
        else { closed = true; res.rejected = true; }
      } catch (e) {
        res.failed += 1; deps.log.warn('studio.images.save-failed', { event: 'studio.images', ...ctx, errorCode: errorCodeOf(e) });
        if (deps.guard) closed = true; // 関門を読めなかった（または競合の再試行が尽きた）: これ以上書かない
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, uniq.length) }, run));
  if (res.rejected || closed) {
    res.failed = uniq.length - res.created - res.existed; // 書かなかった分は失敗として数える（呼び出し側は画像なしに倒す）
    deps.log.warn('studio.images.save-rejected', { event: 'studio.images', ...ctx, created: res.created, existed: res.existed, notWritten: res.failed });
  }
  deps.log.info('studio.images.saved', { event: 'studio.images', ...ctx, ...res });
  return res;
}

/** そのページの作業中の画像のうち、参照の集合に無く、作成から猶予を過ぎたものを消す（best effort。件数だけログ） */
export async function gcStudioImages(db: Firestore, pid: string, pageKey: string, referenced: ReadonlySet<string>, deps: { now: () => number; log: AiLogger }, ctx: Record<string, unknown> = {}): Promise<number> {
  let deleted = 0;
  try {
    const snap = await db.collection(`projects/${pid}/studioAiPages/${pageKey}/${STUDIO_IMAGES_COLLECTION}`).select('createdAt').get();
    const now = deps.now();
    for (const d of snap.docs) {
      const created = d.get('createdAt');
      if (referenced.has(d.id) || typeof created !== 'number' || created + STUDIO_IMAGES_GC_GRACE_MS > now) continue;
      await d.ref.delete(); deleted += 1;
    }
    deps.log.info('studio.images.gc', { event: 'studio.images', ...ctx, scanned: snap.size, deleted });
  } catch (e) { deps.log.warn('studio.images.gc-failed', { event: 'studio.images', ...ctx, errorCode: errorCodeOf(e) }); }
  return deleted;
}
