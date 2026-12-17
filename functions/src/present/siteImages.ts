/**
 * 0.70.0 今のサイト（Before）のロゴ・主な写真を、画像 AI・HTML AI へ添付する材料に取り出す（image2html だけ。task.ts が呼ぶ）。
 * - 元は run の Before HTML（presentParts の before / before-n。site.ts が取得・安全化・data:image に埋め込み済み）の `<img data-pid="n" src="data:image/…;base64,…">`
 *   と、run.beforeImages の目録（役割・寸法）。**新しい外部通信はない**（Firestore から読むだけ）
 * - 選ぶもの: ロゴ 1 枚（目録の role = logo。面積が大きい順）＋ 写真 最大 6 枚（role = photo・面積の大きい順）。小さい画像（アイコン・装飾。幅 or 高さ < 160px・面積 < 40,000）・
 *   極端な縦横比（> 5:1。バナー帯・罫線）・使えない画像（presentUsableImageIds）は選ばない
 * - 型は先頭のバイトで決める（宣言と一致しなければ捨てる）。1 枚 PRESENT_SITE_IMAGE_MAX_BYTES まで（Before の 1 枚は元から ≤300 KB）
 * - 画像の中身・alt・URL をログに出さない（この関数は何も記録しない）
 */
import { isPresentAfterDataUrl, presentUsableImageIds, sniffImageMime, type PresentBeforeImage } from '../ai/shared/presentContract';
import type { PresentSiteImage } from './ports';

export const PRESENT_SITE_IMAGE_LIMITS = { photos: 6, logos: 1, minSide: 160, minArea: 40_000, maxAspect: 5, logoMinW: 100, logoMinH: 30, logoMaxAspect: 8, maxBytes: 400 * 1024 } as const;

const IMG_RE = /<img\b[^>]*>/gi;
const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? '') : null;
};

/** 添付に使える画像か（目録の寸法で見る。決定は純粋関数＝テストできる） */
export function isUsableSiteImage(i: PresentBeforeImage): boolean {
  const L = PRESENT_SITE_IMAGE_LIMITS;
  // ロゴは横長で低いことが多い（アイコン・ファビコンは除く）
  if (i.role === 'logo') return i.w >= L.logoMinW && i.h >= L.logoMinH && Math.max(i.w / i.h, i.h / i.w) <= L.logoMaxAspect;
  if (i.w < L.minSide || i.h < L.minSide || i.w * i.h < L.minArea) return false;
  return Math.max(i.w / i.h, i.h / i.w) <= L.maxAspect;
}

/** 選ぶ ID（ロゴ → 写真の順。面積の大きい順） */
export function pickSiteImageIds(images: readonly PresentBeforeImage[] | null | undefined): { id: number; role: 'logo' | 'photo' }[] {
  const L = PRESENT_SITE_IMAGE_LIMITS;
  const usable = presentUsableImageIds(images);
  const ok = (images ?? []).filter((i) => usable.has(i.id) && isUsableSiteImage(i) && i.id >= 0 && i.id < 100);
  const byArea = (a: PresentBeforeImage, b: PresentBeforeImage) => b.w * b.h - a.w * a.h || a.id - b.id;
  const logos = ok.filter((i) => i.role === 'logo').sort(byArea).slice(0, L.logos).map((i) => ({ id: i.id, role: 'logo' as const }));
  const photos = ok.filter((i) => i.role === 'photo').sort(byArea).slice(0, L.photos).map((i) => ({ id: i.id, role: 'photo' as const }));
  return [...logos, ...photos];
}

/** Before HTML と目録から、添付する画像（バイト）を取り出す。読めない・型が合わない画像は黙って落とす（添付が減るだけ） */
export function extractSiteImages(beforeHtml: string, images: readonly PresentBeforeImage[] | null | undefined): PresentSiteImage[] {
  const picks = pickSiteImageIds(images);
  if (!picks.length || typeof beforeHtml !== 'string' || !beforeHtml) return [];
  const want = new Map(picks.map((p) => [p.id, p.role]));
  const meta = new Map((images ?? []).map((i) => [i.id, i]));
  const found = new Map<number, PresentSiteImage>();
  for (const m of beforeHtml.matchAll(IMG_RE)) {
    const pid = attr(m[0], 'data-pid');
    if (pid === null || !/^\d{1,2}$/.test(pid)) continue;
    const id = Number(pid);
    const role = want.get(id);
    const info = meta.get(id);
    const src = attr(m[0], 'src');
    if (!role || !info || found.has(id) || src === null || !isPresentAfterDataUrl(src)) continue;
    const bytes = new Uint8Array(Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'));
    const mime = sniffImageMime(bytes);
    if (!mime || bytes.length === 0 || bytes.length > PRESENT_SITE_IMAGE_LIMITS.maxBytes || src.slice(5, src.indexOf(';')) !== mime) continue;
    found.set(id, { id, role, w: info.w, h: info.h, mime, bytes });
  }
  return picks.map((p) => found.get(p.id)).filter((x): x is PresentSiteImage => x !== undefined);
}
