/** スタジオの費用の帳簿（DATA §7.2）。円は studioUsage、Stitch の天井は present と共有の presentUsage/{m}.stitchUnits（合計 300）。月の円の上限は無い（null） */
import type { LedgerBook } from '../present/cost';
import { presentUsagePath } from '../ai/shared/presentContract';
import { STUDIO_AI_COLLECTIONS as C, STUDIO_CAPS } from '../ai/shared/studioAiContract';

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
  };
}
