/**
 * 移行作業中の表示（F-1。PLAN_FIREBASE_PREP.md §9.4・migration-runbook.md §9）。**既定は何も出ない・何もしない**。
 * 出る条件（どちらか）:
 *   (a) 公開フラグ VITE_MIGRATION_NOTICE=on でビルドした画面（切替の当日に Hosting だけ先に出して事前に知らせる）
 *   (b) functions の callable が、停止中の応答 { error: { status: 'UNAVAILABLE', details: { reason: 'migration' } } }（HTTP 503）を返したとき
 *       （functions/src/common/freeze.ts の migrationHttpsError）。呼び出し元が 11 ファイルに散るので、呼び出し 1 つ 1 つではなく
 *       window.fetch の応答を 1 か所で見る（cloudfunctions.net / run.app 宛の 503 だけ・応答は clone して読む）
 * 表示は読み取り専用の案内だけ（保存・承認は止まっている）。直るまで消さない（再読み込みで消える）。
 */
export const MIGRATION_EVENT = 'afro:migration';

/** callable のエラー応答の本文が「移行作業中」か */
export function isMigrationBody(body: unknown): boolean {
  const e = (body as { error?: { status?: unknown; details?: { reason?: unknown } } } | null)?.error;
  return !!e && e.status === 'UNAVAILABLE' && e.details?.reason === 'migration';
}

/** FirebaseError（callable の失敗）が「移行作業中」か。画面側の分類（toast など）で使える */
export function isMigrationError(e: unknown): boolean {
  const o = e as { code?: unknown; details?: { reason?: unknown } } | null;
  return !!o && typeof o.code === 'string' && o.code.endsWith('unavailable') && o.details?.reason === 'migration';
}

const CALLABLE_HOST = /(^|\.)(cloudfunctions\.net|run\.app)$/;

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

/** window.fetch を包んで、停止中の応答を見たら MIGRATION_EVENT を送る。戻り値は元に戻す関数（2 回呼ばれても二重に包まない） */
export function installMigrationWatch(target: Window & typeof globalThis = window): () => void {
  const original = target.fetch;
  if (typeof original !== 'function' || (original as { __migrationWatch?: boolean }).__migrationWatch) return () => {};
  const watched: typeof fetch = async (input, init) => {
    const res = await original.call(target, input, init);
    try {
      if (res.status === 503 && CALLABLE_HOST.test(new URL(urlOf(input), target.location.href).hostname)) {
        void res.clone().json().then((b) => { if (isMigrationBody(b)) target.dispatchEvent(new Event(MIGRATION_EVENT)); }, () => {});
      }
    } catch { /* 表示のための観測。失敗しても元の応答をそのまま返す */ }
    return res;
  };
  (watched as { __migrationWatch?: boolean }).__migrationWatch = true;
  target.fetch = watched;
  return () => { if (target.fetch === watched) target.fetch = original; };
}

/** 公開フラグ（ビルドに焼く）。'on' のときだけ出す */
export function migrationNoticeFlag(value: string | undefined = import.meta.env?.VITE_MIGRATION_NOTICE): boolean {
  return (value ?? '').trim().toLowerCase() === 'on';
}

export const MIGRATION_NOTICE_TEXT = '移行作業中です。いまは内容の閲覧だけできます（保存・確認依頼・承認は、作業が終わるまでお待ちください）。';
