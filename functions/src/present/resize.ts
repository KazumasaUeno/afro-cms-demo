/**
 * Stitch のスクリーンショットの縮小（F5。2026-12-02 ユーザー承認: sharp を functions の依存に追加。FIFE の =w1280 は live で 6/6 回 404 のため使えない）。
 * stitch.ts の StitchGeneratorDeps.resizeImage の本物。復号後の画像が PRESENT_SIZE_LIMITS.imageBytes（4 MiB）を超えたときだけ呼ばれる。
 * - 幅 > 1280 なら幅 1280 へ縮小（縦横比を保つ・拡大しない）。live の DESKTOP は 2560 × 6600〜10600 → 約 1280 × 3300〜5300
 * - 縮小後の高さ > 8000 なら上 8000 px だけ残して切る（warn で残す）
 * - JPEG（quality 80・mozjpeg）。メタデータは付けない（sharp の既定: withMetadata を呼ばない＝EXIF・ICC 等を落とす）
 * - 入力の画素数は limitInputPixels（2560 × 24000。0.57.1 で 12000 から）で守る。sequentialRead で上から順に読み、メモリを抑える。締め切りは min(RESIZE_TIMEOUT_MS, 呼ぶ側の残り時間 opts.timeoutMs)。超えたら失敗（呼ぶ側が step screenshot-resize にする）
 * - sharp の処理は途中で止められない（m5 受け入れ）。締め切りは「待つのをやめる」だけで、裏の処理は終わるまで走る（worker は concurrency 1）
 * - 失敗は例外を投げるだけ（文言は呼ぶ側で捨てる。sharp のエラー文をログ・結果に出さない）
 */
import type { AiLogger } from '../ai/log';
import type { PresentImageMime } from '../ai/shared/presentContract';

export const RESIZE_MAX_WIDTH = 1280;
export const RESIZE_MAX_HEIGHT = 8000;
export const RESIZE_JPEG_QUALITY = 80;
export const RESIZE_LIMIT_INPUT_PIXELS = 2560 * 24000;
/** 1 枚の縮小の締め切りの上限（呼ぶ側の残り時間が短ければそちら。ローカル実測 2560×10600 PNG で約 0.6 秒） */
export const RESIZE_TIMEOUT_MS = 30_000;

/**
 * sharp（ネイティブ）は初回の縮小で読む。functions の全関数が同じコードを読み込むため、起動時に読むと
 * ネイティブの読み込み失敗が招待などほかの関数まで止める。ここで失敗しても step screenshot-resize で 1 案が落ちるだけ
 */
/**
 * 使う範囲だけの型。sharp 0.35.6 の types は "types": index.d.mts（ESM 形）を指し、moduleResolution node10 + commonjs では
 * 既定の関数として呼べない型になる（実体の require('sharp') は関数）。そのため require して、この最小の型で使う
 */
interface SharpChain {
  metadata(): Promise<{ width?: number; height?: number; orientation?: number }>;
  rotate(): SharpChain;
  resize(o: { width: number; height: number; fit: 'fill'; withoutEnlargement: boolean }): SharpChain;
  extract(o: { left: number; top: number; width: number; height: number }): SharpChain;
  flatten(o: { background: string }): SharpChain;
  jpeg(o: { quality: number; mozjpeg: boolean }): SharpChain;
  toBuffer(): Promise<Buffer>;
}
interface SharpModule {
  (input: Uint8Array, opts: { limitInputPixels: number; failOn: 'error'; sequentialRead: boolean }): SharpChain;
  cache(on: boolean): unknown;
}
let sharpMod: SharpModule | null = null;
function loadSharp(): SharpModule {
  if (!sharpMod) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const s = require('sharp') as SharpModule;
    // 長く生きるインスタンスでメモリを持ち続けない（worker は concurrency 1・1 タスク 1 案）
    s.cache(false);
    sharpMod = s;
  }
  return sharpMod;
}

export function createImageResizer(deps: { logger?: AiLogger; timeoutMs?: number } = {}) {
  const timeoutMs = deps.timeoutMs ?? RESIZE_TIMEOUT_MS;
  return async function resizeImage(bytes: Uint8Array, _mime: PresentImageMime, call: { timeoutMs?: number } = {}): Promise<{ bytes: Uint8Array; mime: PresentImageMime }> {
    const limitMs = Math.max(0, Math.min(timeoutMs, call.timeoutMs ?? Number.POSITIVE_INFINITY));
    const work = (async () => {
      // 初回の require は同期でここ（work の中）で走る。締め切りでは止められないが、失敗はこの Promise の reject＝screenshot-resize になる
      const sharp = loadSharp();
      const opts = { limitInputPixels: RESIZE_LIMIT_INPUT_PIXELS, failOn: 'error' as const, sequentialRead: true };
      const meta = (await sharp(bytes, opts).metadata()) as { width?: number; height?: number; orientation?: number };
      // rotate() は EXIF の向き（5〜8 は 90° 回転）を反映する → 縦横は回転後の値で計算する（向きつき JPEG を歪ませない）
      const turned = typeof meta.orientation === 'number' && meta.orientation >= 5 && meta.orientation <= 8;
      const w = (turned ? meta.height : meta.width) ?? 0;
      const h = (turned ? meta.width : meta.height) ?? 0;
      if (!w || !h) throw new Error('no-dimensions');
      const tw = Math.min(w, RESIZE_MAX_WIDTH);
      const th = Math.max(1, Math.round((h * tw) / w));
      let img = sharp(bytes, opts).rotate();
      if (tw !== w) img = img.resize({ width: tw, height: th, fit: 'fill', withoutEnlargement: true });
      if (th > RESIZE_MAX_HEIGHT) {
        img = img.extract({ left: 0, top: 0, width: tw, height: RESIZE_MAX_HEIGHT });
        deps.logger?.warn('present stitch screenshot cropped', { step: 'screenshot-resize', width: tw, height: th, keptHeight: RESIZE_MAX_HEIGHT });
      }
      const out = await img.flatten({ background: '#ffffff' }).jpeg({ quality: RESIZE_JPEG_QUALITY, mozjpeg: true }).toBuffer();
      return { bytes: new Uint8Array(out), mime: 'image/jpeg' as const };
    })();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error('resize-timeout')), limitMs);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
      work.catch(() => undefined);
    }
  };
}
