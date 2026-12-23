// Shared by the U3c route handlers (handlers.ts, ops.ts): project/org guard, caller, post-Tx queue send. One copy (CR-M5).
import { ApiError } from '../../platform/errors.ts';
import type { Ctx } from '../common/pipeline.ts';
import type { CmsCaller } from './common.ts';

export const callerOf = (ctx: Ctx): CmsCaller => ({ uid: ctx.actor.sub, role: ctx.actor.role, name: ctx.actor.name ?? '', email: ctx.actor.email });
/** The verified project of an org-scoped route: ctx.project must belong to the decision org (C1). */
export const need = (ctx: Ctx): { org: string; p: string } => {
  if (!ctx.project || !ctx.orgId || ctx.project.orgId !== ctx.orgId) throw new ApiError('NOT_FOUND');
  return { org: ctx.orgId, p: ctx.project.id };
};
/** After the Tx. A queue failure is a WARN only: the 15-minute tick/sweep picks the queued job up (never lost, never silent). */
export async function enqueueDelivery(ctx: Ctx, org: string, p: string, jobId: string): Promise<void> {
  const q = ctx.deps.services.cms?.queue;
  if (!q) { ctx.log.warn('cms.enqueue.skipped', { orgId: org, projectId: p, why: 'no-queue' }); return; }
  try { await q.send({ v: 1, requestId: ctx.requestId, orgId: org, actor: { sub: ctx.actor.sub, role: ctx.actor.role }, kind: 'cms.publishDelivery', payload: { projectId: p, jobId } }); } catch { ctx.log.warn('cms.enqueue.failed', { orgId: org, projectId: p }); }
}
