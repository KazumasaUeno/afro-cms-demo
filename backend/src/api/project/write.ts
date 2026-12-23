// Small wrapper for non-transition writes: validate first, then one idempotent unit that re-reads META and returns { ops, body }.
import type { AttrValue, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../common/pipeline.ts';
import type { Ctx } from '../common/pipeline.ts';
import { fromIdem } from '../identity/util.ts';
import { META, loadEnv, pre, withArchivedGuard } from './common.ts';
import type { ProjEnv } from './common.ts';

export interface WriteOut { ops: TxOp[]; body: Record<string, AttrValue>; statusCode?: number }
export function writeHandler<P>(parse: (ctx: Ctx) => P, fn: (e: ProjEnv, p: P) => Promise<WriteOut>): Handler {
  return async (ctx) => {
    const env0 = await loadEnv(ctx);
    const p = parse(ctx);
    if (env0.meta.archived === true) throw pre('archived');
    const r = await ctx.idem(env0.t, env0.org, async () => {
      const env = { ...env0, meta: (await env0.t.get('main', META(env0.org, env0.p))) ?? env0.meta };
      const out = await fn(env, p);
      return { ops: withArchivedGuard(env, out.ops), response: { statusCode: out.statusCode ?? 200, body: out.body } };
    });
    return fromIdem(r);
  };
}
