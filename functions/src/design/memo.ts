/**
 * saveDesignMemo（onCall）。**U8b（DATA_STUDIO_IMAGES_PINS §6.6・D-U7・SO2-SEC-25）: 書き込みを拒否する（読むだけで残す）**。
 * メモはピン（designPin。functions/src/design/pins.ts）に置き換わった。既存の文書 projects/{pid}/design/memo・designMemoEvents は消さない・移行しない・Rules も変えない。
 * UI で隠すだけにしない: 旧経路（直呼び出し）もサーバーで止める。未ログインは unauthenticated のまま。それ以外は **入力検査の前に** failed-precondition `memo-readonly`
 * （入力・権限・案件の有無を見ない＝何も読まず何も書かない。ログは種別だけ）
 */
import { HttpsError } from 'firebase-functions/https';
import type { AuthLike } from '../ai/authz';
import type { DesignDeps } from './common';

export const MEMO_VARIANTS = ['minimal', 'creative', 'premium'] as const;
export type MemoVariant = (typeof MEMO_VARIANTS)[number];
export const MEMO_MAX_CHARS = 2000;
export interface SaveDesignMemoOutput { editSeq: number }

export async function handleSaveDesignMemo(req: { auth?: AuthLike | null; data: unknown }, deps: DesignDeps): Promise<SaveDesignMemoOutput> {
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  deps.log.info('design.memo', { event: 'design.memo', status: 'rejected', uid: req.auth.uid, errorCode: 'failed-precondition', reason: 'memo-readonly' });
  throw new HttpsError('failed-precondition', 'memo-readonly', { reason: 'memo-readonly' });
}
