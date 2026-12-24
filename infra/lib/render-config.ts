import type { AppEnv } from './names.ts';

/** SEC C2: フォントは render バンドルに同梱（scripts/build-render-bundle.mjs が /var/task/fonts と fontconfig を作る）。RENDER_FONT_DIR があると backend の許可ホストは空になる。 */
export const RENDER_ENV: Record<string, string> = { RENDER_FONT_DIR: '/var/task/fonts', FONTCONFIG_PATH: '/var/task/fontconfig' };

/**
 * SEC C3: 予約同時実行数。未設定＝予約なし。
 * stg アカウントの同時実行上限は 10（未予約 10。AWS は未予約を 10 以上に保つ必要があり、予約は 1 つも置けない = 2026-12-24 get-account-settings）。
 * 代わりに呼び出し側（backend の結線）で同時呼び出しを制限する。上限が引き上げられたら stg に 5 を入れる。prod は上限を確認してから決める（未確認）。
 */
export const RENDER_RESERVED_CONCURRENCY: Record<AppEnv, number | undefined> = { stg: undefined, prod: undefined };
