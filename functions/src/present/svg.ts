/**
 * Before の SVG 画像を PNG にする（0.57.3。PRESENT_LIVE_PLAN §15 決定 C の続き）。
 * 生の SVG は Before に入れない（SVG は script・外部参照を持てる）。sharp（librsvg）で PNG へ描いて、PNG のバイトだけを data: にする。
 * - sharp は resize.ts と同じく初めて使うときに require する（ネイティブの読み込み失敗をほかの関数へ広げない）。型は ESM 形のため最小の型で使う
 * - 入力はバッファだけ（ファイルの基準 URL が無い → 外部・ローカルのファイルを読みに行かない [INFERENCE librsvg の既定]）
 * - limitInputPixels（2048 × 2048）・failOn error。描く幅は最大 SVG_MAX_WIDTH（拡大しない）。density 144（ロゴを 2 倍の解像度で描く）
 * - startPresentRun は 256MiB。画素の上限で 1 枚の展開を約 16 MB（RGBA）に抑える
 * - 失敗は例外を投げるだけ（文言は呼ぶ側で捨てる。ログに出さない）
 */

export const SVG_LIMIT_INPUT_PIXELS = 2048 * 2048;
export const SVG_MAX_WIDTH = 1200;
export const SVG_DENSITY = 144;

interface SharpChain {
  resize(o: { width: number; withoutEnlargement: boolean }): SharpChain;
  png(o: { compressionLevel: number }): SharpChain;
  toBuffer(): Promise<Buffer>;
}
interface SharpModule {
  (input: Uint8Array, opts: { limitInputPixels: number; failOn: 'error'; density: number }): SharpChain;
  cache(on: boolean): unknown;
}
let sharpMod: SharpModule | null = null;
function loadSharp(): SharpModule {
  if (!sharpMod) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const s = require('sharp') as SharpModule;
    s.cache(false);
    sharpMod = s;
  }
  return sharpMod;
}

/** 先頭が SVG の文書か（BOM・空白・XML 宣言・コメント・DOCTYPE の後に <svg）。Content-Type は見ない */
export function looksLikeSvg(body: Uint8Array): boolean {
  const head = Buffer.from(body.subarray(0, 2048)).toString('utf8').replace(/^﻿/, '');
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!doctype[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head);
}

/** 1 つずつ描く（画像は並行で取るが、展開を同時に持たない。256MiB の startPresentRun で 20 枚が重ならないように） */
let queue: Promise<unknown> = Promise.resolve();

/** SVG を PNG にする（失敗は例外）。出力は PNG のバイト。同時には 1 枚だけ描く */
export function rasterizeSvg(svg: Uint8Array): Promise<Buffer> {
  const run = queue.then(() =>
    loadSharp()(svg, { limitInputPixels: SVG_LIMIT_INPUT_PIXELS, failOn: 'error', density: SVG_DENSITY })
      .resize({ width: SVG_MAX_WIDTH, withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer(),
  );
  queue = run.catch(() => undefined);
  return run;
}
