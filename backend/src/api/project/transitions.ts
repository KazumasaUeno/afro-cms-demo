// Generic stage transition (the 24 client-side Firestore transactions of IA 1-B, rewritten as server handlers; IA U-03: logic rewritten, Firestore-typed Deps NOT ported).
// One request = one Tx: [IDEM, approval record (+chain), stage summary Update conditional on the summary that was read, stage-specific ops].
// Status changes are conditional (C2): the summary map read must still be the stored one. Approval records are append-only (audit table).
import { ApiError } from '../../platform/errors.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../common/pipeline.ts';
import { fromIdem } from '../identity/util.ts';
import { MAX_REVISION, META, approvalOps, bad, intIn, iso, loadEnv, metaStageOp, noteOf, pre, strictBody, summaryOf } from './common.ts';
import type { ProjEnv, Stage, Summary } from './common.ts';

export interface TEnv extends ProjEnv {
  sum: Summary;
  /** revision the record is about */
  rev: number;
  body: Record<string, unknown>;
  note: string | undefined;
  /** scratch space `pre` fills for `record` / `extra` (reads done once, inside the idempotent unit) */
  stash: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
export interface TSpec {
  stage: Stage;
  /** audit action. Proxy approvals record 'approve' (+ proxy note), like the Firebase records. */
  action: 'submit' | 'withdraw' | 'approve' | 'reopen';
  proxy?: true;
  from: readonly string[];
  to: string;
  /** body keys allowed (and required subset). `revision` is the revision the caller SAW. */
  keys: readonly string[];
  required?: readonly string[];
  note?: 'required' | 'none';
  /** submit: new revision = seen + 1 (<= 50). Others: revision must equal the stored one. */
  next?: true;
  /** Revision is optional in the body (submit of a stage that has no 'seen' revision to compare). */
  chained?: true;
  /** summary keys to drop (approval marks on reopen / withdraw) */
  clear?: readonly string[];
  /** approve without the generic approvedRevision/approvedAt/... marks (quality complete writes its own completed* fields) */
  noApproveMarks?: true;
  pre?: (e: TEnv) => Promise<void> | void;
  patch?: (e: TEnv) => Record<string, AttrValue>;
  record?: (e: TEnv) => Record<string, AttrValue>;
  extra?: (e: TEnv) => Promise<TxOp[]> | TxOp[];
  /** extra attributes for the META Update (never a second op on META: one op per item per Tx) */
  metaSet?: (e: TEnv) => Record<string, AttrValue>;
}

const FAIL_BODY = 'revision';

/** The only entry to change a stage status. Returns the handler. */
export function transition(spec: TSpec): Handler {
  return async (ctx) => {
    const env0 = await loadEnv(ctx);
    const body = strictBody(ctx.body, spec.keys, spec.required ?? []);
    let note: string | undefined;
    if (spec.note === 'required') note = noteOf(body.note);
    else if (body.note !== undefined) throw bad('note');
    const seen = body.revision === undefined ? undefined : intIn(body.revision, FAIL_BODY, 0, MAX_REVISION);
    if (env0.meta.archived === true) throw pre('archived');
    const t = env0.t;

    const r = await ctx.idem(t, env0.org, async () => {
      // re-read INSIDE the idempotent unit: the summary used for the guard is the one the Tx is conditional on
      const env = { ...env0, meta: (await t.get('main', META(env0.org, env0.p))) ?? env0.meta };
      const sum = summaryOf(env.meta, spec.stage);
      if (!sum || typeof sum.status !== 'string' || typeof sum.revision !== 'number') throw pre('state');
      if (!spec.from.includes(sum.status)) throw pre('state');
      let rev = sum.revision;
      if (spec.next) {
        if (seen !== undefined && seen !== sum.revision) throw pre('revision');
        rev = sum.revision + 1;
        if (rev > MAX_REVISION) throw pre('revision-limit');
      } else {
        if (seen === undefined || seen !== sum.revision) throw pre('revision');
        if (rev < 1) throw pre('state');
      }
      const e: TEnv = { ...env, sum, rev, body, note, stash: {} };
      await spec.pre?.(e);
      const after: Summary = { ...sum, status: spec.to, revision: rev };
      for (const k of spec.clear ?? []) delete after[k];
      if (spec.action === 'submit') after.requestedAt = iso(ctx.now);
      if (spec.action === 'approve' && !spec.noApproveMarks) {
        Object.assign(after, { approvedRevision: rev, approvedAt: iso(ctx.now), approvedBy: ctx.actor.sub, approvalId: `${spec.stage}#r${rev}#approve` });
        if (spec.proxy) after.approvedVia = 'proxy'; else delete after.approvedVia;
      }
      Object.assign(after, spec.patch?.(e) ?? {});
      const recPayload: Record<string, AttrValue> = { ...(note !== undefined ? { note } : {}), ...(spec.record?.(e) ?? {}) };
      const ops: TxOp[] = [
        ...(await approvalOps(e, { kind: spec.stage, rev, action: spec.action, payload: recPayload, ...(spec.proxy ? { proxyNote: note ?? '' } : {}), ...(spec.chained ? { chained: true } : {}) })),
        metaStageOp(e, spec.stage, sum, after, spec.metaSet?.(e) ?? {}),
        ...((await spec.extra?.(e)) ?? []),
      ];
      return { ops, response: { statusCode: 200, body: { status: spec.to, revision: rev } } };
    });
    return fromIdem(r);
  };
}

/** Helper for handlers that need the stage summary (and a guard) but are not transitions. */
export async function requireStage(env: ProjEnv, stage: Stage, statuses: readonly string[]): Promise<Summary> {
  const s = summaryOf(env.meta, stage);
  if (!s || typeof s.status !== 'string' || !statuses.includes(s.status)) throw pre('state');
  return s;
}
export type { Item };
void ApiError;
