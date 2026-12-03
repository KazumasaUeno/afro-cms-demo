/**
 * Before の大きな写真を上限まで縮める（0.57.3。site.ts の SiteSnapshotDeps.shrinkImage の本物）。
 * 取った PNG / JPEG / WebP（または SVG を描いた PNG）が上限（<img> 300 KB・CSS の背景 150 KB）を超えたときだけ呼ばれる。
 * - 幅を SHRINK_STEPS の順に縮めて（拡大しない）符号化し、上限以下になった最初の結果を返す。どれも超えるなら例外（呼ぶ側が消す）
 * - 透過あり（hasAlpha）→ WebP（透過を保ったまま写真並みの大きさ。PNG だと 1200 px の写真は上限を超えやすい・白で塗るとロゴの背景が変わる）。
 *   透過なし → JPEG（mozjpeg）。どちらも sniffImageMime が受ける型。メタデータは付けない（EXIF・ICC 等を落とす）。rotate() で EXIF の向きは反映する
 * - limitInputPixels: JPEG は 8192 × 8192（縮小は読み込み時に 1/2〜1/8 で行われ展開が小さい。ローカル実測 6000×4000 で +21 MB）、
 *   PNG / WebP は 4096 × 4096（全体を展開する。実測 4096×4096 PNG で +60 MB）。256MiB の startPresentRun で 1 枚ずつ（svg.ts の serialSharp）
 * - sequentialRead・failOn error。sharp の処理は途中で止められない（呼ぶ側の締め切りは「待つのをやめる」だけ）
 * - 失敗は例外を投げるだけ（文言は呼ぶ側で捨てる。ログに出さない）
 */
import { sniffImageMime } from '../ai/shared/presentContract';
import { loadSharp, serialSharp } from './svg';

export const SHRINK_LIMIT_INPUT_PIXELS = { jpeg: 8192 * 8192, other: 4096 * 4096 } as const;
/** 試す順（幅は拡大しない）。最初の段で上限以下になれば次は試さない */
export const SHRINK_STEPS = [
  { width: 1200, jpegQuality: 70, webpQuality: 70 },
  { width: 800, jpegQuality: 60, webpQuality: 60 },
] as const;

/** PNG / JPEG / WebP を maxBytes 以下の JPEG（透過ありは WebP）にする（失敗・縮めても超えるなら例外）。同時には 1 枚だけ */
export function shrinkImage(input: Uint8Array, maxBytes: number): Promise<Buffer> {
  return serialSharp(async () => {
    const mime = sniffImageMime(input);
    if (mime === null) throw new Error('not-raster');
    const sharp = loadSharp();
    const opts = { limitInputPixels: mime === 'image/jpeg' ? SHRINK_LIMIT_INPUT_PIXELS.jpeg : SHRINK_LIMIT_INPUT_PIXELS.other, failOn: 'error' as const, sequentialRead: true };
    const alpha = (await sharp(input, opts).metadata()).hasAlpha === true;
    for (const step of SHRINK_STEPS) {
      const chain = sharp(input, opts).rotate().resize({ width: step.width, withoutEnlargement: true });
      const out = await (alpha ? chain.webp({ quality: step.webpQuality, alphaQuality: 80 }) : chain.jpeg({ quality: step.jpegQuality, mozjpeg: true })).toBuffer();
      if (out.length > 0 && out.length <= maxBytes) return out;
    }
    throw new Error('too-large');
  });
}
