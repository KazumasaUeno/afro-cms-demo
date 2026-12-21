/**
 * 移行の書き込み停止（F-2。PLAN_FIREBASE_PREP.md §9.4・migration-runbook.md §9）。**既定は off（差分 0）**。
 *
 * - 切り替え: functions のパラメータ MIGRATION_FREEZE（'off' | 'on'。デプロイ時に決まる。値の置き場は functions/.env.<projectId>）。
 *   未設定・空・'off' は停止しない。'on' は停止。**それ以外の値も停止**（fail-closed: 切替の当日に綴りを間違えて書き込みが続くのを防ぐ。
 *   scripts/deploy-firebase.mjs が functions のデプロイ前に on / off 以外を拒否する）
 * - 関数の登録はこの 4 つの包みだけを通す（直接 onCall などを呼ばない。tests/unit/migrationFreeze.test.mjs が検査する）。
 *   各包みは common/freezeTable.ts の分類表に名前がなければ読み込みで落ちる（登録漏れ・分類漏れをデプロイ前に止める）
 * - 種別ごとの停止中の動き（理由は下）:
 *   callable:write … HttpsError('unavailable', …, { reason: 'migration' })。callable:read は通す
 *   task(onTaskDispatched) … 新しい作業を始めず例外を投げる（成功として畳まない）。retryConfig が許す worker は Cloud Tasks が後で再試行する。
 *     maxAttempts 1 の worker（AI・配信）は再試行されず、その run は未完了のまま残る → 切替の手順は「停止する前に排水する」（runbook §9 排水）。
 *     成功で畳む（ack）案は、書かれなかった仕事が成功と同じに見えるので採らない
 *   schedule(onSchedule) … 何もしない（warn ログだけ）。次の周期（毎日・15 分ごと）で停止が解けていれば拾う。例外にすると Scheduler の再試行・アラートが無駄に鳴る
 *   trigger(onDocumentUpdated) … 例外を投げる。retry: true の関数は期限（最大 7 日）まで再試行されるので、停止が解けた（ロールバック）場合は処理される
 */
import { logger } from 'firebase-functions';
import type { Change } from 'firebase-functions';
import { onDocumentUpdated, type DocumentOptions, type FirestoreEvent, type QueryDocumentSnapshot } from 'firebase-functions/firestore';
import { HttpsError, onCall, type CallableOptions, type CallableRequest, type CallableResponse } from 'firebase-functions/https';
import { defineString } from 'firebase-functions/params';
import { onSchedule, type ScheduleOptions, type ScheduledEvent } from 'firebase-functions/scheduler';
import { onTaskDispatched, type Request as TaskRequest, type TaskQueueOptions } from 'firebase-functions/tasks';
import { FREEZE_CLASSES, type FreezeClass } from './freezeTable';

export const MIGRATION_FREEZE_PARAM = 'MIGRATION_FREEZE';
export const MIGRATION_REASON = 'migration';
const freezeParam = defineString(MIGRATION_FREEZE_PARAM, { default: 'off' });

/** 'off'・未設定・空以外はすべて停止（fail-closed）。純粋な関数（テスト用） */
export function parseFreeze(raw: unknown): boolean {
  if (raw === undefined || raw === null) return false;
  const v = String(raw).trim().toLowerCase();
  return !(v === '' || v === 'off');
}

/** 実行のたびに読む（キャッシュしない）。値の取得に失敗したら停止側に倒す */
export function isMigrationFrozen(read: () => unknown = () => freezeParam.value()): boolean {
  try {
    return parseFreeze(read());
  } catch (e) {
    logger.error('migration.freeze.read-failed', { event: 'migration.freeze', status: 'read-failed', errorCode: e instanceof Error ? e.name : 'unknown' });
    return true;
  }
}

/** 登録された関数（名前 → 種別）。tests/unit/migrationFreeze.test.mjs が export 一覧と突き合わせる */
const registry = new Map<string, FreezeClass>();
export function registeredFreezeGuards(): ReadonlyMap<string, FreezeClass> {
  return registry;
}

function register(name: string, kind: 'callable' | 'task' | 'schedule' | 'trigger'): FreezeClass {
  const cls = FREEZE_CLASSES[name];
  const ok = cls !== undefined && (kind === 'callable' ? cls.startsWith('callable:') : cls === kind);
  if (!ok) throw new Error(`freezeTable.ts の分類が無い・種別が違う関数です: ${name}（${kind}。実際の分類: ${cls ?? '無し'}）`);
  if (registry.has(name)) throw new Error(`同じ名前の関数を 2 回登録しています: ${name}`);
  registry.set(name, cls);
  return cls;
}

export class MigrationFreezeError extends Error {
  fn: string;
  constructor(fn: string) {
    super(`migration freeze: ${fn} は移行作業中のため実行しません`);
    this.fn = fn;
    this.name = 'MigrationFreezeError';
  }
}

export function migrationHttpsError(): HttpsError {
  return new HttpsError('unavailable', 'migration in progress', { reason: MIGRATION_REASON });
}

/** onCall の包み。name は export 名と同じにする（テストが検査） */
export function guardedOnCall<T = any, Return = any | Promise<any>, Stream = unknown>(
  name: string,
  opts: CallableOptions<T>,
  handler: (request: CallableRequest<T>, response?: CallableResponse<Stream>) => Return,
) {
  const readOnly = register(name, 'callable') === 'callable:read';
  return onCall<T, Return, Stream>(opts, (request, response) => {
    if (!readOnly && isMigrationFrozen()) {
      logger.warn('migration.freeze.blocked', { event: 'migration.freeze', status: 'blocked', kind: 'callable', fn: name });
      throw migrationHttpsError();
    }
    return handler(request, response);
  });
}

/** onTaskDispatched の包み */
export function guardedOnTask<Args = any>(name: string, opts: TaskQueueOptions, handler: (request: TaskRequest<Args>) => void | Promise<void>) {
  register(name, 'task');
  return onTaskDispatched<Args>(opts, (request) => {
    if (isMigrationFrozen()) {
      logger.warn('migration.freeze.blocked', { event: 'migration.freeze', status: 'blocked', kind: 'task', fn: name });
      throw new MigrationFreezeError(name);
    }
    return handler(request);
  });
}

/** onSchedule の包み */
export function guardedOnSchedule(name: string, opts: ScheduleOptions, handler: (event: ScheduledEvent) => void | Promise<void>) {
  register(name, 'schedule');
  return onSchedule(opts, (event) => {
    if (isMigrationFrozen()) {
      logger.warn('migration.freeze.skipped', { event: 'migration.freeze', status: 'skipped', kind: 'schedule', fn: name });
      return;
    }
    return handler(event);
  });
}

/** onDocumentUpdated の包み */
export function guardedOnDocumentUpdated<Document extends string>(
  name: string,
  opts: DocumentOptions<Document>,
  handler: (event: FirestoreEvent<Change<QueryDocumentSnapshot> | undefined, Record<string, string>>) => any | Promise<any>,
) {
  register(name, 'trigger');
  return onDocumentUpdated<Document>(opts, ((event: FirestoreEvent<Change<QueryDocumentSnapshot> | undefined, Record<string, string>>) => {
    if (isMigrationFrozen()) {
      logger.warn('migration.freeze.blocked', { event: 'migration.freeze', status: 'blocked', kind: 'trigger', fn: name });
      throw new MigrationFreezeError(name);
    }
    return handler(event);
  }) as never);
}
