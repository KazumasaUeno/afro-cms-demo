// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/studioAiImages.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * スタジオ AI 3 案の画像の共有契約（IMPL_PLAN_STUDIO_IMAGES_PINS U1。DATA_STUDIO_IMAGES_PINS §3・§4・§5、THREAT SO2-SEC-04・06・07・10）。
 * 純粋な定数・型・関数だけ（React・Firebase・sharp を import しない）。クライアントとサーバーで共有する。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs（npm run ai:gen）が写す
 */
import { sniffImageMime } from './presentContract.ts';

export const STUDIO_IMAGE_SCHEMA_VERSION = 1;
export const STUDIO_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type StudioImageMime = (typeof STUDIO_IMAGE_MIMES)[number];
export const STUDIO_IMAGE_ROLES = ['logo', 'photo', 'illustration'] as const;
export type StudioImageRole = (typeof STUDIO_IMAGE_ROLES)[number];
export const STUDIO_IMAGE_SOURCES = ['site', 'stitch'] as const;
export type StudioImageSource = (typeof STUDIO_IMAGE_SOURCES)[number];
export const STUDIO_IMAGE_STATUSES = ['ok', 'partial', 'none', 'error'] as const;
export const STUDIO_IMAGE_NOTES = ['site-partial', 'site-failed', 'stitch-partial', 'save-failed'] as const;
export const STUDIO_SITE_IMAGE_STATUSES = ['read', 'partial', 'none', 'failed'] as const;

/** 上限（DATA §2・§4.1・§4.3。THREAT SO2-SEC-06） */
export const STUDIO_IMAGE_LIMITS = {
  /** 1 ページ（run）の画像の数・合計バイト */
  perRun: 20,
  totalBytes: 4 * 1024 * 1024,
  /** 再エンコード後の 1 枚の上限 */
  eachBytes: 300 * 1024,
  /** 再エンコード後の画素数・幅。入力は同じ画素数を limitInputPixels にも使う */
  maxPixels: 8_000_000,
  maxWidth: 1200,
  /** 300KB を超えたときの 2 回目の幅 */
  fallbackWidth: 800,
  /** 受け取る生のバイト数（これを超えたら読まない） */
  fetchBytes: 5 * 1024 * 1024,
  /** 1 案で取る Stitch の画像の数 */
  stitchPerVariant: 6,
  /** 画面が 1 ページで差し込む画像の srcdoc の上限（R-7。超えたら打ち切り） */
  srcdocBytes: 12 * 1024 * 1024,
} as const;

/** 今のサイトの使える写真がこの枚数未満のときだけ、残りの枠を Stitch の画像で埋める（D-U1） */
export const STUDIO_SITE_PHOTO_MIN = 3;

/** HTML の画像参照の属性（afterHtml.ts の PRESENT_AFTER_ATTRS と同じ名前。値は数値 ID → 内容 sha に置き換わる） */
export const STUDIO_IMAGE_ATTRS = { img: 'data-pimg', bg: 'data-pbg' } as const;

const HEX64 = /^[0-9a-f]{64}$/;
export const isStudioImageSha = (v: unknown): v is string => typeof v === 'string' && HEX64.test(v);

/**
 * Stitch の画像 URL の許可リスト（コードの定数。設定値にしない。SO2-SEC-04）。ホストは完全一致・ワイルドカード禁止・https のみ。
 * **空のまま**: INV-1（Stitch の画像 URL のホスト・パス形・鍵の要否・有効期限・リダイレクト）の結果を Plan に追記し、Review を通してから値を入れる。
 * 空の間は Stitch の画像を一切取らない（今のサイトの写真だけ）。値を足したら tests/unit/studioAiImages.test.mjs の「許可リストは空」を意図して書き換える
 */
export interface StudioStitchImageAllow { host: string; pathPrefix: string }
export const STUDIO_STITCH_IMAGE_ALLOW: readonly StudioStitchImageAllow[] = [];

/** URL が許可リスト（既定は定数）に完全一致するか。https・既定ポート・ユーザー情報なし・host 完全一致・パスが接頭辞（`/` 区切りまで）。クエリは見ない（取得側が捨てる） */
export function isAllowedStitchImageUrl(raw: unknown, allow: readonly StudioStitchImageAllow[] = STUDIO_STITCH_IMAGE_ALLOW): boolean {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096 || allow.length === 0) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '' || u.hash !== '') return false;
  if (/%2e|%2f|%5c|\\/i.test(u.pathname) || u.pathname.split('/').includes('..')) return false;
  return allow.some((a) => a.host === u.hostname && a.host !== '' && !a.host.includes('*')
    && a.pathPrefix.startsWith('/') && (u.pathname === a.pathPrefix || u.pathname.startsWith(a.pathPrefix.endsWith('/') ? a.pathPrefix : `${a.pathPrefix}/`)));
}

/**
 * HTML が参照する画像の sha を、現れた順・重複なしで返す（`data-pimg="<hex64>"` / `data-pbg="<hex64>"`。空・数値 ID・hex64 でない値は参照ではない）。
 * コメントの中は見ない。属性名は完全一致（前が空白・引用符・`/` のときだけ）。画面と server が同じ関数を使う（DATA §4.5 の参照集合）
 */
export function studioImageRefs(html: string): string[] {
  if (typeof html !== 'string' || html.length === 0) return [];
  const body = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /(?<=[\s"'/])data-p(?:img|bg)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const v = m[1] ?? m[2] ?? '';
    if (isStudioImageSha(v) && !seen.has(v)) { seen.add(v); out.push(v); }
  }
  return out;
}

/** 案の文書の images[]・目録の形（DATA §3.2） */
export interface StudioImageRef { sha: string; role: StudioImageRole; source: StudioImageSource }

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** 画像の文書（studioAiImages/{sha}・aiImg/{sha}）の形の検査。data は含めない（中身は loadStudioImages / submit が sha・型・画素を再検査する） */
export interface StudioImageMeta { schemaVersion: 1; mime: StudioImageMime; w: number; h: number; bytes: number; role: StudioImageRole; source: StudioImageSource; createdAt: number }
export function isStudioImageDoc(d: unknown): d is StudioImageMeta {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const o = d as Record<string, unknown>;
  return o.schemaVersion === STUDIO_IMAGE_SCHEMA_VERSION
    && (STUDIO_IMAGE_MIMES as readonly unknown[]).includes(o.mime)
    && isInt(o.w, 1, 100_000) && isInt(o.h, 1, 100_000)
    && (o.w as number) * (o.h as number) <= STUDIO_IMAGE_LIMITS.maxPixels
    && isInt(o.bytes, 1, STUDIO_IMAGE_LIMITS.eachBytes)
    && (STUDIO_IMAGE_ROLES as readonly unknown[]).includes(o.role)
    && (STUDIO_IMAGE_SOURCES as readonly unknown[]).includes(o.source)
    && typeof o.createdAt === 'number' && Number.isFinite(o.createdAt);
}

/** 先頭バイトの種類。PNG / JPEG / WebP だけ（GIF・SVG・HTML は null）。presentContract.sniffImageMime と同じ判定 */
export const sniffStudioImageMime = (b: Uint8Array): StudioImageMime | null => sniffImageMime(b);

/**
 * 「イメージ画像（AI 生成）」の表示が要るか（D-U2・AC-I-12）: 案が参照し、読めた画像に source==='stitch' が 1 枚以上。
 * refs は案の HTML の参照（studioImageRefs）、loaded は読めて検査を通った画像の sha → source
 */
export function usesAiGeneratedImages(refs: readonly string[], loaded: ReadonlyMap<string, { source: StudioImageSource }> | Readonly<Record<string, { source: StudioImageSource }>>): boolean {
  const get = (s: string) => (loaded instanceof Map ? loaded.get(s) : (loaded as Record<string, { source: StudioImageSource }>)[s]);
  return refs.some((s) => get(s)?.source === 'stitch');
}
