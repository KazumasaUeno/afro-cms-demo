// Stage transition routes (spec tables for transition.ts). Stage items (tenant partition T#o#P#p):
//   REQUIREMENTS  SCHEDULE#CURRENT  SCHEDULE#INTERNAL  SITEMAP#CURRENT  SITEMAP#V#{rev}  DESIGN#ANSWERS  DESIGN#V#{rev}  QUALITY#CURRENT  CHAIN
// Rules kept from the Firebase code: requirements approved before schedule/sitemap (gate); design approve needs sitemap approved at the design's sitemapRevision (E-6),
// contentHash 3-way match (X-6), variant offered, SO-INT (customer never approves an internal-only version); build needs design approved and no refine pending (P-17);
// build/quality records are hash-chained (ST-15); reopen of build is refused once quality started (quality-started); reopen of design refused once build started (SO-D1).
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../common/pipeline.ts';
import { K, META, bad, iso, pre, sha256, stable, summaryOf, ymd } from './common.ts';
import type { Summary } from './common.ts';
import { transition } from './transitions.ts';
import type { TEnv, TSpec } from './transitions.ts';

const OK_REQ = (e: TEnv): void => { if (summaryOf(e.meta, 'requirements')?.status !== 'approved') throw pre('requirements-not-approved'); };
export const designApproved = (m: Item): boolean => summaryOf(m, 'design')?.status === 'approved';
export const refinePending = (m: Item): boolean => {
  const d = summaryOf(m, 'design');
  const r = d?.refine;
  return !!r && typeof r === 'object' && !Array.isArray(r) && (r as Record<string, AttrValue>).status === 'requested';
};
const HASH = /^[0-9a-f]{64}$/;

// ---- requirements (draft -> analyzed -> approved) ------------------------------------------------------------------------------
async function reqSnapshot(e: TEnv): Promise<void> {
  const r = await e.t.get('main', K(e.org, e.p, 'REQUIREMENTS'));
  if (!r) throw pre('state');
  e.stash.req = r;
}
const reqRecord = (e: TEnv): Record<string, AttrValue> => ({ answers: (e.stash.req.answers ?? {}) as AttrValue, ...(e.stash.req.proposal ? { proposal: e.stash.req.proposal as AttrValue } : {}) });
const approveReq = (proxy: boolean): TSpec => ({
  stage: 'requirements', action: 'approve', ...(proxy ? { proxy: true as const } : {}), from: ['analyzed'], to: 'approved', keys: proxy ? ['revision', 'note'] : ['revision'], required: proxy ? ['revision', 'note'] : ['revision'],
  note: proxy ? 'required' : 'none', pre: reqSnapshot, record: reqRecord,
});
export const requirementsHandlers: Record<string, Handler> = {
  'projects.requirements.submit': transition({
    stage: 'requirements', action: 'submit', from: ['draft'], to: 'analyzed', keys: ['revision'], next: true, pre: reqSnapshot, record: reqRecord,
    patch: (e) => ({ analyzedAt: iso(e.ctx.now) }),
    extra: (e) => [{ op: 'Update', table: 'main', key: K(e.org, e.p, 'REQUIREMENTS'), set: { proposalRevision: e.rev, updatedAt: iso(e.ctx.now), updatedBy: e.ctx.actor.sub }, cond: { kind: 'exists' }, label: 'state:requirements-body' }],
  }),
  'projects.requirements.withdraw': transition({ stage: 'requirements', action: 'withdraw', from: ['analyzed'], to: 'draft', keys: ['revision'], required: ['revision'], note: 'none' }),
  'projects.requirements.approve': transition(approveReq(false)),
  'projects.requirements.proxyApprove': transition(approveReq(true)),
};

// ---- schedule ---------------------------------------------------------------------------------------------------------------
const dateCopy = (c: Item): Record<string, AttrValue> => ({
  deliveryDate: c.deliveryDate as AttrValue, releaseDate: c.releaseDate as AttrValue, ...(c.buildDue !== undefined ? { buildDue: c.buildDue } : {}), ...(c.wbs !== undefined ? { wbs: c.wbs } : {}),
});
async function schedLoad(e: TEnv): Promise<void> {
  const [cur, int] = await Promise.all([e.t.get('main', K(e.org, e.p, 'SCHEDULE', 'CURRENT')), e.t.get('main', K(e.org, e.p, 'SCHEDULE', 'INTERNAL'))]);
  if (!cur || !int) throw pre('state');
  e.stash.cur = cur; e.stash.int = int;
}
const approveSched = (proxy: boolean): TSpec => ({
  stage: 'schedule', action: 'approve', ...(proxy ? { proxy: true as const } : {}), from: ['requested'], to: 'approved', keys: proxy ? ['revision', 'ver', 'note'] : ['revision', 'ver'], required: proxy ? ['revision', 'ver', 'note'] : ['revision', 'ver'],
  note: proxy ? 'required' : 'none',
  pre: async (e) => {
    OK_REQ(e); await schedLoad(e);
    const cur = e.stash.cur as Item;
    // shown version (L-18): the approved copy is exactly what the approver saw
    if (cur.revision !== e.sum.revision || cur.ver !== e.body.ver) throw pre('changed');
  },
  record: (e) => dateCopy(e.stash.cur as Item),
});
const dateFields = (d: unknown, field: string): { deliveryDate: string; releaseDate: string; buildDue?: string } => {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw bad(field);
  const o = d as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!['deliveryDate', 'releaseDate', 'buildDue'].includes(k)) throw bad(field);
  return { deliveryDate: ymd(o.deliveryDate, field), releaseDate: ymd(o.releaseDate, field), ...(o.buildDue !== undefined ? { buildDue: ymd(o.buildDue, field) } : {}) };
};
export const scheduleHandlers: Record<string, Handler> = {
  'projects.schedule.submit': transition({
    stage: 'schedule', action: 'submit', from: ['draft'], to: 'requested', keys: ['revision'], next: true,
    pre: async (e) => { OK_REQ(e); await schedLoad(e); },
    // current's dates are a copy of the saved draft (schedDraftCopy); the approval record copies current after that
    record: (e) => ({ ...dateCopy({ ...(e.stash.cur as Item), ...(e.stash.int.draft as Item) }) }),
    patch: (e) => ({ releaseDate: (e.stash.int.draft as Item).releaseDate as AttrValue }),
    extra: (e): TxOp[] => {
      const cur = e.stash.cur as Item, d = e.stash.int.draft as Item;
      const set: Record<string, AttrValue> = { revision: e.rev, deliveryDate: d.deliveryDate as AttrValue, releaseDate: d.releaseDate as AttrValue, ver: (cur.ver as number) + 1, updatedAt: iso(e.ctx.now), updatedBy: e.ctx.actor.sub };
      const op: TxOp = { op: 'Update', table: 'main', key: K(e.org, e.p, 'SCHEDULE', 'CURRENT'), set, cond: { kind: 'attrEquals', attr: 'ver', value: cur.ver as number }, label: 'version:schedule-current' };
      if (d.buildDue !== undefined) set.buildDue = d.buildDue; else if (cur.buildDue !== undefined) op.remove = ['buildDue'];
      return [op];
    },
  }),
  'projects.schedule.withdraw': transition({ stage: 'schedule', action: 'withdraw', from: ['requested'], to: 'draft', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required', pre: OK_REQ }),
  'projects.schedule.reopen': transition({
    stage: 'schedule', action: 'reopen', from: ['approved'], to: 'draft', keys: ['revision', 'note', 'edit'], required: ['revision', 'note'], note: 'required',
    clear: ['approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'approvedVia'],
    pre: async (e) => {
      OK_REQ(e);
      const int = await e.t.get('main', K(e.org, e.p, 'SCHEDULE', 'INTERNAL'));
      if (!int) throw pre('state');
      e.stash.int = int;
      const ed = e.body.edit;
      if (ed !== undefined) {
        if (!ed || typeof ed !== 'object' || Array.isArray(ed)) throw bad('edit');
        const x = ed as Record<string, unknown>;
        for (const k of Object.keys(x)) if (!['ver', 'draft', 'note'].includes(k)) throw bad('edit');
        if (x.ver !== int.ver) throw pre('changed');
        e.stash.edit = { draft: dateFields(x.draft, 'edit'), ...(x.note !== undefined ? { note: x.note } : {}) };
      }
    },
    extra: (e): TxOp[] => {
      const ed = e.stash.edit as { draft: Record<string, AttrValue>; note?: string } | undefined;
      if (!ed) return [];
      const int = e.stash.int as Item;
      const set: Record<string, AttrValue> = { draft: ed.draft, ver: (int.ver as number) + 1, updatedAt: iso(e.ctx.now), updatedBy: e.ctx.actor.sub };
      if (ed.note !== undefined) set.note = typeof ed.note === 'string' && ed.note.length <= 200 ? ed.note : (() => { throw bad('edit'); })();
      return [{ op: 'Update', table: 'main', key: K(e.org, e.p, 'SCHEDULE', 'INTERNAL'), set, cond: { kind: 'attrEquals', attr: 'ver', value: int.ver as number }, label: 'version:schedule-internal' }];
    },
  }),
  'projects.schedule.approve': transition(approveSched(false)),
  'projects.schedule.proxyApprove': transition(approveSched(true)),
};

// ---- sitemap ---------------------------------------------------------------------------------------------------------------
const approveSite = (proxy: boolean): TSpec => ({
  stage: 'sitemap', action: 'approve', ...(proxy ? { proxy: true as const } : {}), from: ['requested'], to: 'approved', keys: proxy ? ['revision', 'contentHash', 'note'] : ['revision', 'contentHash'], required: proxy ? ['revision', 'contentHash', 'note'] : ['revision', 'contentHash'],
  note: proxy ? 'required' : 'none',
  pre: (e) => {
    OK_REQ(e);
    if (typeof e.body.contentHash !== 'string' || !HASH.test(e.body.contentHash)) throw bad('contentHash');
    if (e.sum.contentHash !== e.body.contentHash) throw pre('changed'); // P-3: approve exactly the content that was shown
  },
  record: (e) => ({ contentHash: e.body.contentHash as string }),
});
export const sitemapHandlers: Record<string, Handler> = {
  'projects.sitemap.submit': transition({
    stage: 'sitemap', action: 'submit', from: ['draft'], to: 'requested', keys: ['revision'], next: true,
    pre: async (e) => {
      OK_REQ(e);
      const cur = await e.t.get('main', K(e.org, e.p, 'SITEMAP', 'CURRENT'));
      if (!cur || cur.pages === undefined) throw pre('state');
      e.stash.cur = cur; e.stash.hash = sha256(stable(cur.pages));
    },
    patch: (e) => ({ contentHash: e.stash.hash as string }),
    record: (e) => ({ contentHash: e.stash.hash as string }),
    extra: (e): TxOp[] => [
      // immutable snapshot of the requested content (versions.get serves it; the approver sees exactly this)
      { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:sitemap-version', item: { ...K(e.org, e.p, 'SITEMAP', 'V', String(e.rev)), entity: 'SITEMAP_VERSION', revision: e.rev, pages: (e.stash.cur as Item).pages as AttrValue, contentHash: e.stash.hash as string, schema_version: 1, ver: 1, createdAt: iso(e.ctx.now), createdBy: e.ctx.actor.sub, updatedAt: iso(e.ctx.now), updatedBy: e.ctx.actor.sub } },
      // the live content is pinned by a version guard so an edit between read and write cannot change what is being requested
      { op: 'Check', table: 'main', key: K(e.org, e.p, 'SITEMAP', 'CURRENT'), cond: { kind: 'attrEquals', attr: 'ver', value: (e.stash.cur as Item).ver as number }, label: 'version:sitemap' },
    ],
  }),
  'projects.sitemap.withdraw': transition({ stage: 'sitemap', action: 'withdraw', from: ['requested'], to: 'draft', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required', pre: OK_REQ }),
  'projects.sitemap.reopen': transition({
    stage: 'sitemap', action: 'reopen', from: ['approved'], to: 'draft', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required',
    clear: ['approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'approvedVia'], pre: OK_REQ,
  }),
  'projects.sitemap.approve': transition(approveSite(false)),
  'projects.sitemap.proxyApprove': transition(approveSite(true)),
};

// ---- design (withdraw / reopen / approve; design:submit* are U3d/U3e: they create the versions) -----------------------------------
const approveDesign = (proxy: boolean): TSpec => ({
  stage: 'design', action: 'approve', ...(proxy ? { proxy: true as const } : {}), from: ['requested'], to: 'approved',
  keys: proxy ? ['revision', 'contentHash', 'variant', 'note'] : ['revision', 'contentHash', 'variant'], required: proxy ? ['revision', 'contentHash', 'variant', 'note'] : ['revision', 'contentHash', 'variant'],
  note: proxy ? 'required' : 'none',
  pre: async (e) => {
    OK_REQ(e);
    const sm = summaryOf(e.meta, 'sitemap');
    if (sm?.status !== 'approved') throw pre('sitemap-not-approved');
    if (sm.revision !== e.sum.sitemapRevision) throw pre('sitemap-version-mismatch'); // E-6
    const { contentHash: ch, variant } = e.body;
    if (typeof ch !== 'string' || !HASH.test(ch)) throw bad('contentHash');
    if (typeof variant !== 'string' || !/^[a-z]{1,20}$/.test(variant)) throw bad('variant');
    const v = await e.t.get('main', K(e.org, e.p, 'DESIGN', 'V', String(e.rev)));
    if (!v || v.revision !== e.rev) throw pre('state');
    if (v.contentHash !== ch || e.sum.contentHash !== ch) throw pre('changed'); // X-6: input, version and summary agree
    if (!Array.isArray(v.offered) || !v.offered.includes(variant)) throw bad('variant');
    // SO-INT: an internal-only AI version is never approvable by the customer (the admin proxy may)
    if (!proxy && v.source === 'studio-ai' && v.customerVisible !== true) throw pre('not-customer-visible');
    e.stash.variant = variant;
  },
  patch: (e) => ({ selected: e.stash.variant as string, contentHash: e.body.contentHash as string }),
  record: (e) => ({ contentHash: e.body.contentHash as string, variant: e.stash.variant as string }),
});
export const designHandlers: Record<string, Handler> = {
  'projects.design.withdraw': transition({ stage: 'design', action: 'withdraw', from: ['requested'], to: 'draft', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required' }),
  'projects.design.reopen': transition({
    stage: 'design', action: 'reopen', from: ['approved'], to: 'draft', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required',
    clear: ['approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'approvedVia', 'selected'],
    pre: (e) => {
      const bs = summaryOf(e.meta, 'build')?.status;
      if (bs === 'requested' || bs === 'approved') throw pre('build-started'); // SO-D1
      if (refinePending(e.meta)) throw pre('refine-pending');
    },
  }),
  'projects.design.approve': transition(approveDesign(false)),
  'projects.design.proxyApprove': transition(approveDesign(true)),
};

// ---- build (declare / updateUrl are in build.ts) ----------------------------------------------------------------------------
const STAGING = /^https:\/\/[^\s/?#]+(?:[/?#]\S*)?$/;
export const STAGING_URL_MAX = 300;
export function stagingUrlOf(v: unknown): string {
  if (typeof v !== 'string' || v.length > STAGING_URL_MAX || !STAGING.test(v)) throw bad('stagingUrl');
  try { new URL(v); } catch { throw bad('stagingUrl'); }
  return v;
}
function buildGate(e: TEnv): void {
  if (!designApproved(e.meta)) throw pre('design-not-approved');
  if (refinePending(e.meta)) throw pre('design-refine-pending'); // P-17
}
const approveBuild = (proxy: boolean): TSpec => ({
  stage: 'build', action: 'approve', ...(proxy ? { proxy: true as const } : {}), from: ['requested'], to: 'approved', chained: true,
  keys: proxy ? ['revision', 'stagingUrl', 'note'] : ['revision', 'stagingUrl'], required: proxy ? ['revision', 'note'] : ['revision'], note: proxy ? 'required' : 'none',
  pre: (e) => { buildGate(e); if (e.body.stagingUrl !== undefined && stagingUrlOf(e.body.stagingUrl) !== e.sum.stagingUrl) throw pre('changed'); }, // the customer saw another URL
  record: (e) => ({ stagingUrl: e.sum.stagingUrl as AttrValue }),
});
export const buildTransitions: Record<string, Handler> = {
  'projects.build.submit': transition({
    stage: 'build', action: 'submit', from: ['declared'], to: 'requested', keys: ['revision'], next: true, chained: true,
    pre: (e) => { buildGate(e); if (typeof e.sum.stagingUrl !== 'string') throw pre('state'); },
    record: (e) => ({ stagingUrl: e.sum.stagingUrl as AttrValue }),
  }),
  'projects.build.withdraw': transition({ stage: 'build', action: 'withdraw', from: ['requested'], to: 'declared', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required', chained: true }),
  'projects.build.reopen': transition({
    stage: 'build', action: 'reopen', from: ['approved'], to: 'declared', keys: ['revision', 'note'], required: ['revision', 'note'], note: 'required', chained: true,
    clear: ['approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'approvedVia'],
    pre: (e) => { const qs = summaryOf(e.meta, 'quality')?.status; if (qs === 'requested' || qs === 'completed') throw pre('quality-started'); },
  }),
  'projects.build.approve': transition(approveBuild(false)),
  'projects.build.proxyApprove': transition(approveBuild(true)),
};

export type { Summary };
void META;
