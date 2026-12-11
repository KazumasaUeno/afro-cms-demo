/**
 * 画面のエラー（React Router の errorElement）の判定。2026-12-11 「Unexpected Application Error!」がたまに出る。
 * 主な原因: 本番を更新すると古い版の画面のファイル（assets/*.js。名前に版のハッシュ）が無くなり、更新前から開いていたタブで
 * まだ開いていない画面へ移ると読み込みに失敗する（Hosting は知らないパスを index.html で返すので JS として読めない）。
 * その場合は 1 回だけ自動で再読み込みして新しい版を読む。同じタブで続けて失敗したら（ネットワーク断など）ループせずボタンを出す
 */

/** 画面のファイル（動的 import）の読み込み失敗か。Chrome・Firefox・Safari・Vite の文言 */
const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|is not a valid JavaScript MIME type|ChunkLoadError|Loading chunk [\w-]+ failed/i;

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = typeof error === 'object' && 'name' in error ? String((error as { name: unknown }).name) : '';
  const message = typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : String(error);
  return CHUNK_ERROR.test(`${name} ${message}`);
}

/** 自動の再読み込みを覚えるキー（sessionStorage＝そのタブだけ） */
export const RELOAD_KEY = 'afro-cms:chunk-reload-at';
/** この時間の中で 2 回目の失敗なら、自動では読み直さない（ループ防止） */
export const RELOAD_WINDOW_MS = 30_000;

type SessionLike = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * 自動で読み直してよいか。よいなら時刻を記録して true。
 * sessionStorage が使えない（プライベートモード等）ときは、ループを避けるため読み直さない
 */
export function claimAutoReload(storage: SessionLike | null | undefined, now: number): boolean {
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(RELOAD_KEY) ?? 0);
    if (Number.isFinite(last) && last > 0 && now - last < RELOAD_WINDOW_MS) return false;
    storage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/**
 * 画面の下に小さく出すエラーの 1 行（問い合わせ用）。お客様も見るので本文（message）は出さず、種類だけ
 * （message にパス・権限・データの値が入りうる。code review 2026-12-11 Minor）
 */
export function errorSummary(error: unknown): string {
  if (isChunkLoadError(error)) return 'エラーの種類: chunk-load';
  if (error && typeof error === 'object') {
    const e = error as { status?: unknown; name?: unknown };
    if (typeof e.status === 'number') return `エラーの種類: http-${e.status}`;
    if (typeof e.name === 'string' && /^[A-Za-z]{1,40}$/.test(e.name)) return `エラーの種類: ${e.name}`;
  }
  return 'エラーの種類: unknown';
}
