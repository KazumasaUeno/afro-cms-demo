/**
 * AI 下書きの生出力の期限削除（docs/design/AI_DRAFT_PURGE.md §1〜§7・§12 P1）。駆動は ai/index.ts の makePurgeFunctions（onSchedule 毎日 03:30 JST）。
 * - 対象は projects/{pid}/aiDrafts/{sitemap|design|diagnosis} の generated と generatedAt の 2 項目だけ（文書は消さない。requirements は対象外。N-6）
 * - 条件は「generatedAt から N 日経過」だけ（承認を条件にしない。N-7）。N は対象ごとの環境変数。**コードに既定値を置かない**（未設定・不正はその対象を消さず ERROR）
 * - state・job・quota・usage・lastError・inputHash・configHash・updatedAt/By・internal・版・承認・aiUsage には触れない
 * - 競合は前提条件つきの更新（lastUpdateTime）で検出し、消さずに WARN ai.purge.raced（無音にしない）
 * - ログに本文・ページ名・案件名を出さない（projectId・target・時刻・件数だけ）
 *
 * **import type 以外を import しない**: デプロイの関門（scripts/deploy-firebase.mjs readBuiltPurgeTargets）が lib/ai/purge.js を単体で require し、
 * firebase-functions を読み込むと拒否する。Firestore・時刻・ログ・環境変数・FieldValue はすべて注入（deps）
 */
import type { DocumentData, Firestore, Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import type { AiLogger } from './log';

/** 削除の対象（デプロイの関門がこの宣言を src と lib の両方で確かめる。§8） */
export const AI_DRAFT_PURGE_TARGETS: readonly string[] = ['sitemap', 'design', 'diagnosis'] as const;

export type PurgeTarget = 'sitemap' | 'design' | 'diagnosis';

/** 対象ごとの保持日数の環境変数（functions/.env.<projectId>。§3.3） */
export const RETENTION_ENV_KEYS: Readonly<Record<PurgeTarget, string>> = {
  sitemap: 'AI_SITEMAP_RETENTION_DAYS',
  design: 'AI_DESIGN_RETENTION_DAYS',
  diagnosis: 'AI_DIAGNOSIS_RETENTION_DAYS',
};

export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 400;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 保持日数の解釈（§3.1・§8.2 G-3。関門 deploy-firebase.mjs の parseRetentionDays と同じ規則。表 tests/unit/aiPurgeCases.mjs で一致を固定）。
 * 文字列だけ・前後の空白を除く（parseMode と同じ）・10 進の数字だけ（符号・小数点・指数・16 進は不可）・1〜400。それ以外は null（＝削除しない）
 */
export function parseRetentionDays(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= RETENTION_MIN_DAYS && n <= RETENTION_MAX_DAYS ? n : null;
}

/** 期限（ミリ秒）: now − days × 24h。暦・JST の日付の境界で丸めない */
export function purgeCutoffMs(nowMs: number, days: number): number {
  return nowMs - days * DAY_MS;
}

/** パスから対象名を取る（projects/{pid}/aiDrafts/{target} の形で target が AI_DRAFT_PURGE_TARGETS にあるときだけ。他は null） */
export function purgeTargetOfPath(path: string): { projectId: string; target: PurgeTarget } | null {
  const m = /^projects\/([^/]+)\/aiDrafts\/([^/]+)$/.exec(String(path));
  if (!m || !AI_DRAFT_PURGE_TARGETS.includes(m[2])) return null;
  return { projectId: m[1], target: m[2] as PurgeTarget };
}

/** 削除の対象のパスか（§5「対象の確認」。sitemap・design だけ。requirements・他の階層は外れ） */
export function isPurgeTargetPath(path: string): boolean {
  return purgeTargetOfPath(path) !== null;
}

/** 書き込みの形（§2.1）: generated と generatedAt を消し、purgedAt だけを足す。他の項目に触れない */
export function purgePatch(fv: { deleteField: () => unknown; serverTimestamp: () => unknown }): Record<'generated' | 'generatedAt' | 'purgedAt', unknown> {
  return { generated: fv.deleteField(), generatedAt: fv.deleteField(), purgedAt: fv.serverTimestamp() };
}

export interface PurgeLimits {
  pageSize: number;
  maxPages: number;
  concurrency: number;
}

export interface PurgeDeps {
  db: Firestore;
  /** 今の時刻（ミリ秒）。テストは注入して時刻を進める */
  now: () => number;
  log: AiLogger;
  /** 保持日数の環境変数（本番は process.env） */
  env: Record<string, string | undefined>;
  deleteField: () => unknown;
  serverTimestamp: () => unknown;
  limits: PurgeLimits;
  /** 試験用のフック（クエリの後・書き込みの前に文書のパスで呼ぶ）。本番は渡さない */
  beforeWrite?: (path: string) => Promise<void> | void;
}

export interface PurgeResult {
  targets: string[];
  cutoff: Record<string, string>;
  scanned: number;
  purged: Record<string, number>;
  skippedNotTarget: number;
  skippedYoung: number;
  skippedConfigInvalid: number;
  raced: number;
  pages: number;
  hitPageLimit: boolean;
  durationMs: number;
}

const OVERDUE_GRACE_MS = 2 * DAY_MS;

/**
 * 走査の続き（§6）。1 回の上限（pageSize × maxPages）に届いたら、最後に読んだ generatedAt を保存し、次の実行はそこから読む。
 * 末尾まで読み切ったら先頭へ戻り、先頭の区間も読み切ったら消す（一巡）。対象外のパス・日数が長い対象の若い文書・日数が不正な対象の文書が先頭のページを
 * 占め続けても、後ろの期限切れの文書に毎回届かなくなることがない（F8・F5）。書くのは Functions（Admin SDK）だけ。firestore.rules に
 * match が無い＝クライアントは読めも書けもしない。中身は時刻（ミリ秒）だけで、本文・案件名・パスを持たない
 */
export const AI_PURGE_CURSOR_PATH = 'aiPurgeState/cursor';

interface PurgeCursor {
  /** 次の実行はこの generatedAt（ミリ秒）以上から読む（同じ時刻の文書は読み直す。冪等なので害なし） */
  afterMs: number;
  /** いまの一巡を始めた時刻（ミリ秒）。一巡が OVERDUE_GRACE_MS より長いと overdue（期限切れが後ろで待たされている） */
  cycleStartedMs: number;
}

const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

async function readCursor(db: Firestore): Promise<PurgeCursor | null> {
  const snap = await db.doc(AI_PURGE_CURSOR_PATH).get();
  if (!snap.exists) return null;
  const afterMs = snap.get('afterMs');
  const cycleStartedMs = snap.get('cycleStartedMs');
  // 読めない値は無いものとして先頭から（消し漏れより読み直しに倒す。上限に届けば次の set で上書きされる）
  return isMs(afterMs) && isMs(cycleStartedMs) ? { afterMs, cycleStartedMs } : null;
}

/** 例外から種別だけを取る（message は使わない。log.ts の errorCodeOf と同じ規則。log.ts は firebase-functions を読むので値を import しない） */
function codeOf(e: unknown): string {
  const c = (e as { code?: unknown } | null)?.code;
  if (typeof c === 'string' && /^[\w./-]{1,64}$/.test(c)) return c;
  if (typeof c === 'number') return String(c);
  return 'unknown';
}

/** 前提条件（lastUpdateTime）の不一致 = 読んだ後に誰かが書いた */
function isPreconditionFailure(e: unknown): boolean {
  const c = (e as { code?: unknown } | null)?.code;
  return c === 9 || c === 'failed-precondition' || c === 'FAILED_PRECONDITION';
}

function millisOf(v: unknown): number | null {
  const t = v as { toMillis?: () => number } | null | undefined;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : null;
}

/**
 * 1 回分の削除（§3・§5・§6・§7）。collectionGroup('aiDrafts') を generatedAt の昇順で、最も短い日数の期限まで pageSize 件ずつ maxPages ページ読む。
 * 上限に届いたら続きの位置（AI_PURGE_CURSOR_PATH）を残し、次の実行はそこから読む（末尾まで届いたら先頭へ戻る）。
 * 1 文書ずつ前提条件つきで更新（TX・WriteBatch は使わない。§5）。成功時も必ず ai.purge status:'done' を 1 行出す
 */
export async function runPurge(deps: PurgeDeps): Promise<PurgeResult> {
  const started = Date.now();
  const nowMs = deps.now();
  const { pageSize, maxPages, concurrency } = deps.limits;
  const targets = [...AI_DRAFT_PURGE_TARGETS] as PurgeTarget[];

  // 対象ごとの期限。日数が未設定・不正の対象は消さない（ERROR。他の対象は続ける。§3.1）
  const cutoffMs = new Map<PurgeTarget, number>();
  for (const target of targets) {
    const days = parseRetentionDays(deps.env[RETENTION_ENV_KEYS[target]]);
    if (days === null) {
      deps.log.error('ai.purge', { status: 'config-invalid', target, envKey: RETENTION_ENV_KEYS[target] });
      continue;
    }
    cutoffMs.set(target, purgeCutoffMs(nowMs, days));
  }

  const result: PurgeResult = {
    targets: [...targets],
    cutoff: {},
    scanned: 0,
    purged: Object.fromEntries(targets.map((t) => [t, 0])),
    skippedNotTarget: 0,
    skippedYoung: 0,
    skippedConfigInvalid: 0,
    raced: 0,
    pages: 0,
    hitPageLimit: false,
    durationMs: 0,
  };
  for (const [t, c] of cutoffMs) result.cutoff[t] = new Date(c).toISOString();

  try {
    if (cutoffMs.size > 0) {
      // クエリの上限は最も短い日数の期限（＝最も新しい期限）。日数が長い対象の若い文書は skippedYoung（§6）
      const queryCutoff = Math.max(...cutoffMs.values());
      const group = deps.db.collectionGroup('aiDrafts');
      const base: Query<DocumentData> = group
        .where('generatedAt', '<=', new Date(queryCutoff))
        .orderBy('generatedAt');

      // 前回の続きから読み、末尾まで届いてページが残っていれば先頭へ戻って続きの手前まで読む（一巡）
      const cursor = await readCursor(deps.db);
      const segments: { query: Query<DocumentData>; fromMs: number | null; resumed: boolean }[] = cursor
        ? [
          { query: group.where('generatedAt', '>=', new Date(cursor.afterMs)).where('generatedAt', '<=', new Date(queryCutoff)).orderBy('generatedAt'), fromMs: cursor.afterMs, resumed: true },
          { query: group.where('generatedAt', '<', new Date(cursor.afterMs)).where('generatedAt', '<=', new Date(queryCutoff)).orderBy('generatedAt'), fromMs: null, resumed: false },
        ]
        : [{ query: base, fromMs: null, resumed: false }];

      let next: PurgeCursor | null = null;
      for (const seg of segments) {
        if (result.pages >= maxPages) {
          // 続きの末尾にちょうど上限で届き、先頭の区間を読む余りが無い。カーソルを消さず（一巡を終えたことにしない）、次の実行で先頭から読む。
          // 先頭から読むのは新しい一巡（先頭の区間が上限に届いたときと同じ扱い）。afterMs 0 ＝先頭から末尾まで（続きの区間として読む＝一巡の開始時刻を保つ）
          result.hitPageLimit = true;
          next = { afterMs: 0, cycleStartedMs: nowMs };
          break;
        }
        const end = await scanSegment(seg.query, deps, cutoffMs, result, pageSize, maxPages, concurrency);
        if (end.reachedEnd) continue;
        result.hitPageLimit = true;
        // 1 ページ全部が同じミリ秒でも進むように、続きは少なくとも 1 ミリ秒先へ
        const lastMs = end.lastMs ?? seg.fromMs ?? 0;
        const afterMs = seg.fromMs !== null && lastMs <= seg.fromMs ? seg.fromMs + 1 : lastMs;
        next = { afterMs, cycleStartedMs: seg.resumed && cursor ? cursor.cycleStartedMs : nowMs };
        break;
      }

      if (next) {
        await deps.db.doc(AI_PURGE_CURSOR_PATH).set({ afterMs: next.afterMs, cycleStartedMs: next.cycleStartedMs, updatedAt: deps.serverTimestamp() });
      } else if (cursor) {
        await deps.db.doc(AI_PURGE_CURSOR_PATH).delete();
      }

      if (result.hitPageLimit) {
        deps.log.warn('ai.purge', { status: 'backlog', hitPageLimit: true, pages: result.pages, scanned: result.scanned });
      }
      // 一巡が猶予より長い＝期限切れの文書が後ろで待たされている（先頭のページが対象外・若い文書で埋まっていても検知する）
      if (next && nowMs - next.cycleStartedMs > OVERDUE_GRACE_MS) {
        deps.log.warn('ai.purge.overdue', { status: 'slow-cycle', cycleStartedAt: new Date(next.cycleStartedMs).toISOString() });
      }
      await checkOverdue(base, deps, cutoffMs, pageSize);
    }
  } catch (e) {
    deps.log.error('ai.purge', { status: 'error', errorCode: codeOf(e), durationMs: Date.now() - started });
    throw e;
  }

  result.durationMs = Date.now() - started;
  deps.log.info('ai.purge', { status: 'done', ...result });
  return result;
}

/** 1 本のクエリを pageSize ずつ、全体の上限（maxPages）まで読む。末尾まで届いたか・最後に読んだ generatedAt を返す */
async function scanSegment(
  query: Query<DocumentData>,
  deps: PurgeDeps,
  cutoffMs: Map<PurgeTarget, number>,
  result: PurgeResult,
  pageSize: number,
  maxPages: number,
  concurrency: number,
): Promise<{ reachedEnd: boolean; lastMs: number | null }> {
  let last: QueryDocumentSnapshot<DocumentData> | null = null;
  while (result.pages < maxPages) {
    const page = await (last ? query.startAfter(last) : query).limit(pageSize).get();
    result.pages++;
    result.scanned += page.size;
    await processPage(page.docs, deps, cutoffMs, result, concurrency);
    if (page.size < pageSize) return { reachedEnd: true, lastMs: null };
    last = page.docs[page.docs.length - 1];
  }
  return { reachedEnd: false, lastMs: last ? millisOf(last.get('generatedAt')) : null };
}

async function processPage(
  docs: QueryDocumentSnapshot<DocumentData>[],
  deps: PurgeDeps,
  cutoffMs: Map<PurgeTarget, number>,
  result: PurgeResult,
  concurrency: number,
): Promise<void> {
  const width = Math.max(1, Math.floor(concurrency));
  for (let i = 0; i < docs.length; i += width) {
    await Promise.all(docs.slice(i, i + width).map((snap) => purgeOne(snap, deps, cutoffMs, result)));
  }
}

async function purgeOne(
  snap: QueryDocumentSnapshot<DocumentData>,
  deps: PurgeDeps,
  cutoffMs: Map<PurgeTarget, number>,
  result: PurgeResult,
): Promise<void> {
  const where = purgeTargetOfPath(snap.ref.path);
  if (!where) {
    result.skippedNotTarget++;
    return;
  }
  const cutoff = cutoffMs.get(where.target);
  if (cutoff === undefined) {
    result.skippedConfigInvalid++;
    return;
  }
  const at = millisOf(snap.get('generatedAt'));
  if (at === null || at > cutoff) {
    result.skippedYoung++;
    return;
  }
  if (deps.beforeWrite) await deps.beforeWrite(snap.ref.path);
  try {
    await snap.ref.update(purgePatch(deps), { lastUpdateTime: snap.updateTime });
  } catch (e) {
    if (!isPreconditionFailure(e)) throw e;
    // 読んだ後に worker が新しい generated を書いた。消さずに飛ばす（新しい generated は次回の判定に回る。§5）
    result.raced++;
    deps.log.warn('ai.purge.raced', { projectId: where.projectId, target: where.target });
    return;
  }
  result.purged[where.target] = (result.purged[where.target] ?? 0) + 1;
  deps.log.info('ai.purge.doc', { projectId: where.projectId, target: where.target, generatedAt: new Date(at).toISOString() });
}

/**
 * 停止の検知（§7）: 実行の最後に、期限 − 2 日より古い対象が残っていれば WARN ai.purge.overdue。
 * 対象外のパス（requirements・他の階層）は数えないので 1 ページだけ読んで判定する。先頭のページが対象外・若い文書で埋まって
 * 届かない場合は、上の一巡の長さ（status:'slow-cycle'）で検知する
 */
async function checkOverdue(base: Query<DocumentData>, deps: PurgeDeps, cutoffMs: Map<PurgeTarget, number>, pageSize: number): Promise<void> {
  const page = await base.limit(pageSize).get();
  for (const snap of page.docs) {
    const where = purgeTargetOfPath(snap.ref.path);
    if (!where) continue;
    const cutoff = cutoffMs.get(where.target);
    const at = millisOf(snap.get('generatedAt'));
    if (cutoff === undefined || at === null || at > cutoff - OVERDUE_GRACE_MS) continue;
    deps.log.warn('ai.purge.overdue', { projectId: where.projectId, target: where.target, generatedAt: new Date(at).toISOString() });
    return;
  }
}
