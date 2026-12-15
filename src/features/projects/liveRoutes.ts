import type { ProjectRoutes } from './projectRoutes';

/** live に画面が無い行き先（素材ドライブ。live は未実装）。ボタンを出しても押せないので外す */
const NOT_IN_LIVE = new Set(['/assets', '/dev/assets']);
/** 管理者画面の demo の URL → live の URL（live の管理者は /cms・/cms/news。/portal/pages・/portal/news はお客様だけ） */
const ADMIN_LIVE_URL: Record<string, string> = { '/portal/pages': '/cms', '/portal/news': '/cms/news' };

/**
 * demo の行き先の表を live の画面に合わせる（2026-12-15。demo の表は変えない）。
 * 管理者: ページ・お知らせは /cms・/cms/news。素材ドライブは live に無いので外す。リリースは live の /release・/dev/release（読み取り専用）
 */
export function toLiveRoutes(r: ProjectRoutes): ProjectRoutes {
  const to = (u: string) => (r.dev ? u : ADMIN_LIVE_URL[u] ?? u);
  const stageLinks = Object.fromEntries(
    Object.entries(r.stageLinks).map(([k, links]) => [k, links.filter((l) => !NOT_IN_LIVE.has(l.to)).map((l) => ({ ...l, to: to(l.to) }))]),
  ) as ProjectRoutes['stageLinks'];
  return { ...r, stageLinks, cms: to(r.cms), news: to(r.news) };
}
