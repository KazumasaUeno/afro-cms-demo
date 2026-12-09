/** サーバーの slug ⇔ View の slug（ページは /slug・お知らせは /journal/slug。トップは /）。純関数（firebase を import しない。単体テストが直接読む） */
export const viewSlug = (m: { slug: string; type: string; isTop: boolean }): string => (m.isTop ? '/' : m.type === 'news' ? `/journal/${m.slug}` : `/${m.slug}`);
export function serverSlug(view: string, type: string): string {
  const v = view.trim();
  const prefix = type === 'news' ? '/journal/' : '/';
  return v.startsWith(prefix) ? v.slice(prefix.length) : v.replace(/^\//, '');
}
