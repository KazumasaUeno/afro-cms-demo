// build:declare / build:updateUrl (port of functions/src/build/transition.ts declare/updateUrl). Submit/withdraw/reopen/approve are in stages.ts.
// After approval a URL change is a chained, append-only record (APPROVAL#build#u{seq}, up to 50), written in the same Tx as the summary update.
import type { Handler } from '../common/pipeline.ts';
import { K, approvalOps, iso, metaStageOp, pre, strictBody, summaryOf } from './common.ts';
import type { Summary } from './common.ts';
import { designApproved, refinePending, stagingUrlOf } from './stages.ts';
import { writeHandler } from './write.ts';
import type { WriteOut } from './write.ts';

const MAX_URL_CHANGES = 50;
const parseUrl = (ctx: { body: Record<string, unknown> }): string => stagingUrlOf(strictBody(ctx.body, ['stagingUrl'], ['stagingUrl']).stagingUrl);

export const buildHandlers: Record<string, Handler> = {
  'projects.build.declare': writeHandler(parseUrl, async (e, url): Promise<WriteOut> => {
    const sum = summaryOf(e.meta, 'build');
    if (sum) {
      if (sum.status === 'declared' && sum.stagingUrl === url && sum.declaredBy === e.ctx.actor.sub) return { ops: [], body: { status: 'declared', revision: sum.revision ?? 0, duplicate: true } };
      throw pre('state');
    }
    if (!designApproved(e.meta)) throw pre('design-not-approved');
    if (refinePending(e.meta)) throw pre('design-refine-pending'); // P-17
    const after: Summary = { status: 'declared', revision: 0, stagingUrl: url, declaredAt: iso(e.ctx.now), declaredBy: e.ctx.actor.sub };
    return {
      // the marker makes two concurrent first declares fail (create: => 409) although META has no attribute-level notExists
      ops: [{ op: 'Put', table: 'main', item: { ...K(e.org, e.p, 'BUILD', 'DECLARED'), entity: 'BUILD_MARK', schema_version: 1, createdAt: iso(e.ctx.now), createdBy: e.ctx.actor.sub }, cond: { kind: 'notExists' }, label: 'create:build-declared' }, metaStageOp(e, 'build', null, after)],
      body: { status: 'declared', revision: 0 },
    };
  }),
  'projects.build.updateUrl': writeHandler(parseUrl, async (e, url): Promise<WriteOut> => {
    const sum = summaryOf(e.meta, 'build');
    if (!sum || (sum.status !== 'declared' && sum.status !== 'approved') || typeof sum.revision !== 'number') throw pre('state');
    const decl = { declaredAt: iso(e.ctx.now), declaredBy: e.ctx.actor.sub };
    if (sum.status === 'declared') return { ops: [metaStageOp(e, 'build', sum, { ...sum, stagingUrl: url, ...decl })], body: { status: 'declared', revision: sum.revision } };
    if (sum.stagingUrl === url) return { ops: [], body: { status: 'approved', revision: sum.revision, duplicate: true } };
    const seq = (typeof sum.urlSeq === 'number' ? sum.urlSeq : 0) + 1;
    if (seq > MAX_URL_CHANGES) throw pre('revision-limit');
    const rec = await approvalOps(e, { kind: 'build', rev: sum.revision, action: 'urlChange', idTail: `build#u${seq}`, chained: true, payload: { stagingUrl: url, previousUrl: (sum.stagingUrl as string | undefined) ?? null } });
    return { ops: [...rec, metaStageOp(e, 'build', sum, { ...sum, stagingUrl: url, urlSeq: seq, ...decl })], body: { status: 'approved', revision: sum.revision } };
  }),
};
