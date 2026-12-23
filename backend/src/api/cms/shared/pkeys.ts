// COPIED (pure) from functions/src/cms/publish/keys.ts (relative-key checks only) and functions/src/cms/hash.ts for U3c.
/**
 * 公開キーの組み立てと検査（LIVE_STAGES_5_8_DATA §6.4・§6.6。ST-02 / ST-04 / ST-23）。
 * - audience は保存せず、毎回 pid から組み立てる（ST-02）
 * - 書いてよいのは news/ _cms/ p/ の下だけ（ST-04）。予約語・正規化されないキーは拒否
 */

export type KeyKind = 'page' | 'news' | 'newsIndex' | 'asset';

const ALLOWED_ROOTS = ['news/', '_cms/', 'p/'];
const RESERVED_SLUGS = new Set(['index.html', 'index', '_cms', 'news', 'assets', '.well-known', 'robots.txt', 'sitemap.xml']);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;
export const MAX_INVALIDATION_PATHS = 5;

export function buildAudience(pid: string): string {
  if (typeof pid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(pid)) throw new Error('invalid pid');
  return `afro-cms-4a6ff/publish/${pid}`;
}

/** 正規化されていないキー（.. / %・バックスロッシュ・先頭 /・空セグメント・制御文字）を拒否する */
function assertNormalized(key: string): void {
  if (typeof key !== 'string' || key.length === 0 || key.length > 1024) throw new Error('invalid key');
  if (key.startsWith('/') || key.includes('\\') || key.includes('%') || /[\u0000-\u001f\u007f]/.test(key)) throw new Error('invalid key');
  for (const seg of key.split('/')) if (seg === '' || seg === '.' || seg === '..') throw new Error('invalid key');
}

/** prefix を含まない相対キーが CMS のパスか（news/ _cms/ p/ の下だけ） */
export function assertKeyAllowed(key: string): void {
  assertNormalized(key);
  if (!ALLOWED_ROOTS.some((r) => key.startsWith(r) && key.length > r.length)) throw new Error('key outside CMS paths');
}

export function assertPrefix(prefix: string): void {
  if (typeof prefix !== 'string' || !/^[a-z0-9][a-z0-9/-]{0,100}\/$/.test(prefix)) throw new Error('invalid prefix');
  assertNormalized(prefix.slice(0, -1));
  // 許可ルート（news/ p/ _cms/）と同じ名前で始まる prefix は相対キーと区別できないので禁止
  if (ALLOWED_ROOTS.some((r) => prefix.startsWith(r))) throw new Error('invalid prefix');
}

/** AWS 側の完全キー（prefix 付き）を検査し、prefix を除いた相対キーを返す */
export function stripPrefix(fullKey: string, prefix: string): string {
  assertPrefix(prefix);
  assertNormalized(fullKey);
  if (!fullKey.startsWith(prefix)) throw new Error('key outside prefix');
  const rel = fullKey.slice(prefix.length);
  assertKeyAllowed(rel);
  return rel;
}

export function assertSlug(slug: string, excludedPaths: readonly string[] = []): void {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug) || excludedPaths.includes(slug)) throw new Error('invalid slug');
}

const ASSET_ID_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;
/** 画像ファイルの相対キー（prefix なし。配信先・DryRun 共通）。assetId が形式外なら throw */
export function assetRelKey(assetId: string): string {
  if (typeof assetId !== 'string' || !ASSET_ID_RE.test(assetId)) throw new Error('invalid asset id');
  const rel = `_cms/assets/${assetId}.webp`;
  assertKeyAllowed(rel);
  return rel;
}

export function buildKey(kind: KeyKind, slug: string, prefix: string, opts: { excludedPaths?: readonly string[] } = {}): string {
  assertPrefix(prefix);
  let rel: string;
  if (kind === 'newsIndex') rel = 'news/index.json';
  else if (kind === 'asset') {
    rel = assetRelKey(slug);
  } else {
    assertSlug(slug, opts.excludedPaths);
    rel = kind === 'page' ? `p/${slug}/index.html` : `news/${slug}/index.html`;
  }
  assertKeyAllowed(rel);
  return prefix + rel;
}

/** 無効化パス: ≦5 本。`/*` は all=true のときだけ 1 本（ST-23） */
export function capInvalidation(paths: readonly string[], opts: { all?: boolean } = {}): string[] {
  if (opts.all) {
    if (paths.length > 0) throw new Error('all invalidation takes no paths');
    return ['/*'];
  }
  if (paths.length > MAX_INVALIDATION_PATHS) throw new Error('too many invalidation paths');
  for (const p of paths) if (typeof p !== 'string' || !p.startsWith('/') || p === '/*' || /[\u0000-\u001f]/.test(p)) throw new Error('invalid invalidation path');
  return [...paths];
}

const ALLOWED_CONTENT_TYPES = new Set(['text/html; charset=utf-8', 'application/json', 'image/webp']);
export function assertContentType(ct: unknown): asserts ct is string {
  if (typeof ct !== 'string' || !ALLOWED_CONTENT_TYPES.has(ct)) throw new Error('content-type not allowed');
}
