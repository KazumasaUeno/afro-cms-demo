/**
 * 公開 URL の Before を本番の snapshotSite（createSiteFetcher）で取る（AI なし・費用 0・GET だけ）。
 *   node prototypes/present-layout-live/site.mjs aigran
 * 出力: out/<id>/site.json（outline・siteStyle・beforeImages。お客様の公開情報＝コミットしない。out/ は gitignore）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lib } from '../present-art-eval/common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SITE_URLS = Object.freeze({ aigran: 'https://aigran-recruit.net/' });

export async function snapshotTo(id) {
  const url = SITE_URLS[id];
  if (!url) throw new Error(`unknown site ${id}`);
  const { createSiteFetcher } = lib('present/site.js');
  const r = await createSiteFetcher().snapshot(url);
  if (!r.ok) throw new Error(`site snapshot failed: ${r.code}`);
  const s = r.snapshot;
  const dir = path.join(here, 'out', id);
  fs.mkdirSync(dir, { recursive: true });
  const keep = { url, finalHost: s.finalHost, outline: s.outline, siteStyle: s.siteStyle, siteStyleStatus: s.siteStyleStatus, beforeImages: s.beforeImages, cssFiles: s.cssFiles, bytes: s.bytes };
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify(keep, null, 2));
  if (s.beforeHtml) fs.writeFileSync(path.join(dir, 'before.html'), s.beforeHtml, 'utf8');
  return keep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const s = await snapshotTo(process.argv[2] ?? 'aigran');
  console.log(JSON.stringify({ finalHost: s.finalHost, siteStyle: s.siteStyle, status: s.siteStyleStatus, images: s.beforeImages?.length ?? 0, title: s.outline?.title, headings: s.outline?.headings, nav: s.outline?.nav, bodyChars: s.outline?.body?.length }, null, 1));
}
