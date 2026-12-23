// COPIED (pure, no Firebase) from functions/src/shared/cms/slug.ts for U3c. Keep in sync until the Firebase side is retired.
// CMS のスラッグ（AC-O15・ST-04）: 小文字 ASCII・数字・- だけ、1〜100 字。予約語と案件の除外リストは不可
export const RESERVED_SLUGS: readonly string[] = ['index.html', 'index', '_cms', 'news', 'assets', '.well-known', 'robots.txt', 'sitemap.xml'];
const RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateCmsSlug(slug: string, opts: { excluded: readonly string[] }): { ok: true } | { ok: false; reason: string } {
  if (typeof slug !== 'string' || slug.length < 1 || slug.length > 100) return { ok: false, reason: 'length' };
  if (RESERVED_SLUGS.includes(slug)) return { ok: false, reason: 'reserved' };
  if (!RE.test(slug)) return { ok: false, reason: 'format' };
  if (opts.excluded.includes(slug)) return { ok: false, reason: 'excluded' };
  return { ok: true };
}
