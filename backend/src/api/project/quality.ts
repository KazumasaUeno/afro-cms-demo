// Quality (port of functions/src/quality/{check,na,transition}.ts). Items live in QUALITY#CURRENT {checklistVersion, checklistHash, items, editSeq, ver};
// the summary (status/revision/checklistVersion/total/done) lives in META.quality. Transitions are chained approval records (ST-15).
import { ApiError } from '../../platform/errors.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import type { WriteCtx } from '../../platform/versioned.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Ctx, Handler } from '../common/pipeline.ts';
import { fromIdem } from '../identity/util.ts';
import { K, bad, intIn, iso, loadEnv, metaStageOp, noteOf, pre, strictBody, summaryOf } from './common.ts';
import type { ProjEnv, Summary } from './common.ts';
import { refinePending } from './stages.ts';
import { transition } from './transitions.ts';
import type { TEnv, TSpec } from './transitions.ts';
import { writeHandler } from './write.ts';
import { CHECKLISTS, QUALITY_OPS_MAX, checksHash, resolveChecklist, validateItemIds } from './lib/qualityRegistry.ts';
import type { Checklist } from './lib/qualityRegistry.ts';
import { checksDigest } from './lib/qualityRegistry.ts';
import { applyNa, applyOps, doneCount, missingItems, naIdsOf, sideOfRole } from './lib/qualityCore.ts';
import type { CheckOp, Items } from './lib/qualityCore.ts';
import { dueItemOp, firstDueYmd } from '../../jobs/diagnosis/model.ts';

void CHECKLISTS;
const ITEM_ID = /^[A-Za-z0-9_.-]{1,64}$/;
const NA_FORBIDDEN = /[\u200E\u200F\u061C\u2028\u2029]/;
const curKey = (e: { org: string; p: string }) => K(e.org, e.p, 'QUALITY', 'CURRENT');
const buildApproved = (m: Item): boolean => summaryOf(m, 'build')?.status === 'approved';
function gate(m: Item): void {
  if (!buildApproved(m)) throw pre('build-not-approved');
  if (refinePending(m)) throw pre('design-refine-pending'); // P-17
}
function checklistOf(version: unknown, sum: Summary | null, cur: Item | null): Checklist {
  const r = resolveChecklist(intIn(version, 'checklistVersion', 1, 1000));
  if (!r.ok) throw pre('checklist-missing');
  const cl = r.checklist;
  if (cur && (cur.checklistVersion !== cl.version || cur.checklistHash !== cl.hash)) throw pre('checklist-mismatch'); // F-3
  if (!cur && sum && typeof sum.checklistVersion === 'number' && sum.checklistVersion !== cl.version) throw pre('checklist-mismatch');
  return cl;
}
const itemsOf = (cur: Item | null): Items => ((cur?.items ?? {}) as unknown) as Items;
const wctx = (e: ProjEnv): WriteCtx => ({ credential: 'tenant', orgId: e.org, actorSub: e.ctx.actor.sub, now: e.ctx.now });

interface EditIn { version: number; ops?: CheckOp[]; ids?: string[]; na?: boolean; note?: string; proxy?: boolean }
/** Shared by checks.create and na.put: one CURRENT write (create or conditional update) + the META.quality summary (init as draft/0), ONE op per item per Tx. */
async function edit(e: ProjEnv, i: EditIn, mode: 'check' | 'na'): Promise<{ ops: TxOp[]; body: Record<string, AttrValue> }> {
  const { ctx } = e;
  gate(e.meta);
  const sum = summaryOf(e.meta, 'quality');
  if (sum?.status === 'completed') throw pre('completed');
  const role = ctx.actor.role;
  const side = i.proxy ? (role === 'admin' ? 'client' as const : null) : sideOfRole(role);
  if (mode === 'check') {
    if (side === null) throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
    if (side === 'client' && sum?.status !== 'requested') throw pre('not-requested');
  }
  const cur = await e.t.get('main', curKey(e));
  const cl = checklistOf(i.version, sum, cur);
  const ids = mode === 'check' ? (i.ops as CheckOp[]).map((o) => o.itemId) : [...new Set(i.ids)];
  if (!validateItemIds(cl, ids).ok) throw bad('itemId');
  const items = itemsOf(cur);
  const at = iso(ctx.now), name = ctx.actor.name ?? '';
  const next = mode === 'check'
    ? applyOps(items, i.ops as CheckOp[], { side: side as 'afro' | 'client', uid: ctx.actor.sub, name, at, ...(i.proxy ? { proxy: true } : {}) })
    : i.na ? applyNa(items, ids, { na: true, reason: i.note as string, uid: ctx.actor.sub, name, at }) : applyNa(items, ids, { na: false });
  const editSeq = typeof cur?.editSeq === 'number' ? cur.editSeq : 0;
  const done = doneCount(next, cl.itemIds), total = cl.itemIds.length;
  const changed = [...new Set(ids)].filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(items[k] ?? null)).length;
  if (changed === 0) return { ops: [], body: { changed: 0, editSeq, done, total } };
  const w = wctx(e);
  const cop = cur
    ? versionedUpdate(w, { table: 'main', key: curKey(e), expectedVersion: cur.ver as number, set: { items: next as unknown as AttrValue, editSeq: editSeq + 1 }, what: 'quality-current' })
    : versionedCreate(w, { table: 'main', key: curKey(e), attrs: { checklistVersion: cl.version, checklistHash: cl.hash, items: next as unknown as AttrValue, editSeq: 1 }, what: 'quality-current' });
  if (cop.op === 'Put') cop.item.entity = 'QUALITY_CURRENT';
  const after: Summary = sum ? { ...sum, done } : { status: 'draft', revision: 0, checklistVersion: cl.version, total, done };
  return { ops: [cop, metaStageOp(e, 'quality', sum, after)], body: { changed, editSeq: editSeq + 1, done, total } };
}

export const qualityEditHandlers: Record<string, Handler> = {
  'projects.quality.checks.create': writeHandler((ctx) => {
    const b = strictBody(ctx.body, ['checklistVersion', 'ops', 'proxyClient'], ['checklistVersion', 'ops']);
    if (!Array.isArray(b.ops) || b.ops.length < 1 || b.ops.length > QUALITY_OPS_MAX) throw bad('ops');
    const ops = b.ops.map((o: unknown): CheckOp => {
      if (!o || typeof o !== 'object' || Array.isArray(o)) throw bad('ops');
      const x = strictBody(o as Record<string, unknown>, ['itemId', 'checked'], ['itemId', 'checked']);
      if (typeof x.itemId !== 'string' || !ITEM_ID.test(x.itemId) || typeof x.checked !== 'boolean') throw bad('ops');
      return { itemId: x.itemId, checked: x.checked };
    });
    if (b.proxyClient !== undefined && b.proxyClient !== true) throw bad('proxyClient');
    return { version: intIn(b.checklistVersion, 'checklistVersion', 1, 1000), ops, proxy: b.proxyClient === true };
  }, (e, i) => edit(e, i, 'check')),
  'projects.quality.na.put': writeHandler((ctx) => {
    const b = strictBody(ctx.body, ['checklistVersion', 'itemIds', 'na', 'note'], ['checklistVersion', 'itemIds', 'na']);
    if (!Array.isArray(b.itemIds) || b.itemIds.length < 1 || b.itemIds.length > QUALITY_OPS_MAX || b.itemIds.some((x) => typeof x !== 'string' || !ITEM_ID.test(x))) throw bad('itemIds');
    if (typeof b.na !== 'boolean') throw bad('na');
    let note: string | undefined;
    if (b.na) { note = noteOf(b.note); if (NA_FORBIDDEN.test(note)) throw bad('note'); } else if (b.note !== undefined) throw bad('note');
    return { version: intIn(b.checklistVersion, 'checklistVersion', 1, 1000), ids: b.itemIds as string[], na: b.na, ...(note !== undefined ? { note } : {}) };
  }, (e, i) => edit(e, i, 'na')),
};

// ---- transitions ---------------------------------------------------------------------------------------------------------------
const pinnedIds = (sum: Summary): readonly string[] => {
  const r = typeof sum.checklistVersion === 'number' ? resolveChecklist(sum.checklistVersion) : undefined;
  return r?.ok ? r.checklist.itemIds : [];
};
async function counts(e: TEnv): Promise<void> {
  e.stash.cur = await e.t.get('main', curKey(e));
}
const countRecord = (e: TEnv): Record<string, AttrValue> => ({
  checklistVersion: e.sum.checklistVersion as AttrValue, total: e.sum.total as AttrValue, done: typeof e.sum.done === 'number' ? e.sum.done : 0,
  naCount: e.stash.cur ? naIdsOf(itemsOf(e.stash.cur as Item), pinnedIds(e.sum)).length : 0,
});
const completeSpec = (proxy: boolean): TSpec => ({
  stage: 'quality', action: 'approve', ...(proxy ? { proxy: true as const } : {}), from: ['requested'], to: 'completed', chained: true, noApproveMarks: true,
  keys: proxy ? ['revision', 'editSeq', 'checksHash', 'note'] : ['revision', 'editSeq', 'checksHash'], required: proxy ? ['revision', 'editSeq', 'checksHash', 'note'] : ['revision', 'editSeq', 'checksHash'],
  note: proxy ? 'required' : 'none',
  pre: async (e) => {
    gate(e.meta);
    const cur = await e.t.get('main', curKey(e));
    if (!cur || typeof e.sum.checklistVersion !== 'number') throw pre('state');
    const cl = checklistOf(e.sum.checklistVersion, e.sum, cur);
    intIn(e.body.editSeq, 'editSeq', 0, 1_000_000_000);
    if (cur.editSeq !== e.body.editSeq) throw pre('changed'); // the items changed after the approver saw them
    const items = itemsOf(cur);
    const missing = missingItems(items, cl.itemIds);
    if (missing.length > 0) throw new ApiError('CONFLICT', { details: { reason: 'incomplete', count: missing.length } });
    const hash = checksHash({ projectId: e.p, revision: e.rev, checklistVersion: cl.version, checklistHash: cl.hash, items: checksDigest(items, cl.itemIds) });
    if (typeof e.body.checksHash !== 'string' || e.body.checksHash !== hash) throw pre('changed');
    e.stash.cur = cur; e.stash.cl = cl; e.stash.hash = hash;
  },
  patch: (e) => ({ done: (e.stash.cl as Checklist).itemIds.length, completedAt: iso(e.ctx.now), completedBy: e.ctx.actor.sub, approvalId: `quality#r${e.rev}#approve`, ...(proxy ? { completedVia: 'proxy' } : {}) }),
  record: (e) => {
    const cl = e.stash.cl as Checklist; const naIds = naIdsOf(itemsOf(e.stash.cur as Item), cl.itemIds);
    return { checklistVersion: cl.version, total: cl.itemIds.length, done: cl.itemIds.length, checksHash: e.stash.hash as string, naCount: naIds.length, naIds };
  },
  // the items are pinned: an edit between this read and the Tx fails the Tx
  extra: (e): TxOp[] => {
    const ops: TxOp[] = [{ op: 'Check', table: 'main', key: curKey(e), cond: { kind: 'attrEquals', attr: 'ver', value: (e.stash.cur as Item).ver as number }, label: 'version:quality-current' }];
    // U3d: the first automatic diagnosis is due 4 months after acceptance (D-13). Same Tx as the acceptance; overwrites an older due item (reopen + complete again restarts the cycle, like operation.diagnosis.count)
    const due = firstDueYmd(iso(e.ctx.now));
    if (due) ops.push(dueItemOp(e.org, e.p, due, iso(e.ctx.now)));
    return ops;
  },
  // delivery acceptance and the start of operation in the SAME Tx (DATA 2.3). ONE op on META: it rides on the summary update.
  metaSet: (e) => ({ operation: { acceptedAt: iso(e.ctx.now), reviewCount: 0, diagnosis: { count: 0 } } }),
});
export const qualityTransitions: Record<string, Handler> = {
  'projects.quality.submit': transition({
    stage: 'quality', action: 'submit', from: ['draft'], to: 'requested', keys: ['revision'], required: ['revision'], next: true, chained: true,
    pre: async (e) => { gate(e.meta); if (typeof e.sum.checklistVersion !== 'number' || typeof e.sum.total !== 'number') throw pre('state'); await counts(e); },
    record: countRecord,
  }),
  'projects.quality.withdraw': transition({
    stage: 'quality', action: 'withdraw', from: ['requested'], to: 'draft', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required', chained: true,
    pre: counts, record: countRecord,
  }),
  'projects.quality.complete': transition(completeSpec(false)),
  'projects.quality.proxyComplete': transition(completeSpec(true)),
};

export const qualityGet: Handler = async (ctx) => {
  const e = await loadEnv(ctx);
  const sum = summaryOf(e.meta, 'quality');
  if (ctx.actor.role === 'client' && (!sum || (sum.status !== 'requested' && sum.status !== 'completed'))) throw new ApiError('NOT_FOUND');
  const cur = await e.t.get('main', curKey(e));
  const { PK: _a, SK: _b, entity: _c, schema_version: _d, ...pub } = cur ?? ({} as Item);
  return { statusCode: 200, body: { summary: sum, current: cur ? pub : null }, ...(typeof cur?.ver === 'number' ? { version: cur.ver } : {}) };
};
void fromIdem; void ({} as Ctx);
