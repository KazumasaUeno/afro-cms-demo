/** スタジオの費用の帳簿（DATA §7.2）。円は studioUsage、Stitch の天井は present と共有の presentUsage/{m}.stitchUnits（合計 300）。月の円の上限は無い（null） */
import type { LedgerBook } from '../present/cost';
import { presentUsagePath } from '../ai/shared/presentContract';
import { STUDIO_AI_COLLECTIONS as C, STUDIO_CAPS } from '../ai/shared/studioAiContract';

/** 1 日の円の合計がこれを超えたら ERROR ログ（止めない。IMPL_PLAN §7 H1・C-10e。lead 決定の値） */
export const STUDIO_DAY_JPY_ALERT = 5_000;
/** JST の日付 yyyymmdd */
export const studioDayKey = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10).replace(/-/g, '');
export const studioRunPath = (pid: string, runId: string): string => `projects/${pid}/${C.runs}/${runId}`;
export const studioUsagePath = (monthKey: string): string => `${C.usage}/${monthKey}`;

export function studioBook(pid: string): LedgerBook {
  return {
    runPath: (runId) => studioRunPath(pid, runId),
    reservationPath: (runId, callKey) => `${studioRunPath(pid, runId)}/${C.reservations}/${callKey}`,
    reservationsOf: (runRef) => runRef.collection(C.reservations),
    usagePaths: (m) => [studioUsagePath(m), `${studioUsagePath(m)}/byProject/${pid}`],
    caps: { runJpy: STUDIO_CAPS.runJpy, monthJpy: null, stitchMonthUnits: STUDIO_CAPS.stitchMonthUnits },
    stitchCeilingPath: presentUsagePath,
    logPrefix: 'studio.ledger',
    stitchShare: true,
    ceilingAlert: { event: 'ai.stitch.ceiling', source: 'studio' },
    dayJpy: { keyOf: studioDayKey, threshold: STUDIO_DAY_JPY_ALERT, event: 'studio.cost.daily-exceeded' },
  };
}
