// Automatic diagnosis tick (every 4 months per project; D-13). Scan-free: orgs from the ORG#LIST feed, then ONE partition per org (GSI1 T#o#DIAGDUE, ascending by due day; stop at the first
// item that is not due). Each due project is reserved exactly like the manual route (same counter, same job lease) with a deterministic job id per (due day, failure count), so a double fire is a no-op.
// Does NOT run unless site collector + queue + PDF + document store are wired (the PDF is part of the product: no half flow).
import { MESSAGE_ENVELOPE_VERSION } from '../../../contracts/index.ts';
import type { MessageEnvelope } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { tenantPk } from '../../platform/keys.ts';
import type { Logger } from '../../platform/redact.ts';
import { runTx } from '../../platform/tx.ts';
import type { DataPorts } from '../../api/common/data.ts';
import { listOrgIds } from '../../api/cms/tick.ts';
import { META } from '../../api/project/common.ts';
import { deriveJobId } from '../ai/store.ts';
import { aiRuntime } from '../ai/runtime.ts';
import { jstYmd } from './due.ts';
import { AUTO_MAX_FAILURES, dueKey } from './model.ts';
import { reserveDiagnosis } from './reserve.ts';
import { releaseDiagnosis } from './steps.ts';

export interface DiagTickDeps { ports: DataPorts; now(): number; log: Logger }
export interface DiagTickSummary { orgs: number; due: number; started: number; skipped: number; removed: number; failed: number; unwired: boolean }
const PAGES = 5;

export async function runDiagnosisTick(d: DiagTickDeps, o: { orgId?: string } = {}): Promise<DiagTickSummary> {
  const sum: DiagTickSummary = { orgs: 0, due: 0, started: 0, skipped: 0, removed: 0, failed: 0, unwired: false };
  const rt = aiRuntime();
  if (!rt.site || !rt.diagnosisFlow || !rt.pdf || !rt.docs) { d.log.warn('diagnosis.auto_unwired', { fn: 'diagnosis.tick' }); return { ...sum, unwired: true }; }
  const today = jstYmd(d.now());
  const orgs = o.orgId ? [o.orgId] : await listOrgIds(d.ports);
  for (const org of orgs) {
    sum.orgs++;
    try {
      const t = d.ports.tenant(org);
      let cursor: string | undefined;
      let page = 0, stop = false;
      do {
        const r = await t.query({ table: 'main', index: 'GSI1', pk: tenantPk(org, 'DIAGDUE'), limit: 100, ...(cursor ? { cursor } : {}) });
        for (const it of r.items) {
          if (String(it.GSI1SK ?? '').startsWith('PAUSED#')) { stop = true; break; } // paused rows sort after every date (CR-m3): nothing due is behind them
          const dueYmd = String(it.dueYmd ?? '');
          if (!dueYmd || dueYmd > today) { stop = true; break; } // ascending: nothing later is due
          const p = String(it.projectId);
          sum.due++;
          if (it.paused === true || Number(it.failures ?? 0) >= AUTO_MAX_FAILURES) { sum.skipped++; continue; }
          const meta = await t.get('main', META(org, p));
          if (!meta || meta.archived === true) { await runTx(t, [{ op: 'Delete', table: 'main', key: dueKey(org, p), label: 'state:diag-due' }]); d.log.info('diagnosis.due_removed', { fn: 'diagnosis.tick' }); sum.removed++; continue; }
          const seed = `${dueYmd}-f${Number(it.failures ?? 0)}`;
          const jobId = deriveJobId(org, p, 'diagnoses.auto', seed);
          try {
            const res = await reserveDiagnosis(t, { org, p, actorSub: 'system', role: 'system', jobId, requestId: `auto-${seed}`, now: d.now(), auto: true });
            if (res.kind === 'reused') { sum.skipped++; continue; }
            await runTx(t, res.ops);
            const envl = { v: MESSAGE_ENVELOPE_VERSION, requestId: `auto-${seed}`, orgId: org, actor: { sub: 'system', role: 'system' }, kind: 'diagnosis.site', payload: { jobId, projectId: p, auto: true } } as MessageEnvelope;
            try { await rt.diagnosisFlow.enqueue(envl); sum.started++; } catch {
              d.log.error('diagnosis.enqueue_failed', { fn: 'diagnosis.tick' });
              await releaseDiagnosis(d, { t, org, p, jobId, requestId: `auto-${seed}`, error: new ApiError('UNAVAILABLE'), code: 'diag-enqueue' });
              sum.failed++;
            }
          } catch (e) {
            // an expected refusal (not in operation, no site URL, cycle cap, lost a race) is logged and left on the feed for the next tick; never swallowed silently
            d.log.warn('diagnosis.auto_skipped', { fn: 'diagnosis.tick', errorCode: e instanceof ApiError ? e.code : 'INTERNAL' });
            sum.skipped++;
          }
        }
        cursor = stop ? undefined : r.nextCursor;
      } while (cursor && ++page < PAGES);
    } catch (e) { d.log.error('diagnosis.tick_org_failed', { fn: 'diagnosis.tick', errorCode: e instanceof ApiError ? e.code : 'INTERNAL' }); sum.failed++; }
  }
  return sum;
}
