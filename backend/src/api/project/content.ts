// U3b part 2b: stage content saves. requirements.put / schedule.put (CURRENT.wbs) / schedule.internal.put (draft, note, assignees; owns init) / sitemap.put / design.answers.put / design.memo.put.
// Every save: strict body, validation BEFORE the idempotent unit, status guard (a Check on the META stage summary that was read), versioned doc (docs.ts convention).
// Validation of per-question answers is shape-only here (types / sizes); question ids and kinds are checked in U8 (gap noted in the report).
import { ApiError } from '../../platform/errors.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Ctx, Handler } from '../common/pipeline.ts';
import { K, bad, boundedJson, iso, metaStageCheck, metaStageOp, pre, strictBody, summaryOf, ymd } from './common.ts';
import type { ProjEnv, Summary } from './common.ts';
import { ifMatchOf, saveDocOp } from './docs.ts';
import { writeHandler } from './write.ts';
import type { WriteOut } from './write.ts';

const reqApproved = (e: ProjEnv): void => { if (summaryOf(e.meta, 'requirements')?.status !== 'approved') throw pre('requirements-not-approved'); };
const KEY_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
// C0 except LF, DEL, bidi controls
// eslint-disable-next-line no-control-regex
const TEXT_CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
const cp = (s: string): number => [...s].length;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const out = (ver: number, extra: Record<string, AttrValue> = {}): WriteOut['body'] => ({ ver, ...extra });

// ---- requirements -------------------------------------------------------------------------------------------------------------
/** answers: { questionId: string | string[] } (shape only). Total <= 200 KB. */
export function answersShape(v: unknown, field: string, maxKeys: number, maxText: number): Record<string, AttrValue> {
  if (!isObj(v)) throw bad(field);
  const ents = Object.entries(v);
  if (ents.length > maxKeys) throw bad(field);
  const o: Record<string, AttrValue> = {};
  for (const [k, x] of ents) {
    if (!KEY_RE.test(k) || k === '__proto__') throw bad(field);
    if (typeof x === 'string') {
      if (TEXT_CONTROL.test(x) || cp(x) > maxText) throw bad(field);
      o[k] = x;
    } else if (Array.isArray(x) && x.length <= 100 && x.every((s) => typeof s === 'string' && s.length <= 500 && !TEXT_CONTROL.test(s))) o[k] = x as string[];
    else throw bad(field);
  }
  return boundedJson(o, field) as Record<string, AttrValue>;
}

export const contentHandlers: Record<string, Handler> = {
  'projects.requirements.put': writeHandler((ctx) => ({ answers: answersShape(strictBody(ctx.body, ['answers'], ['answers']).answers, 'answers', 200, 5000), expected: ifMatchOf(ctx) }), async (e, p): Promise<WriteOut> => {
    const sum = summaryOf(e.meta, 'requirements');
    if (!sum || sum.status !== 'draft') throw pre('state'); // only while draft; status itself is never accepted (C2)
    const cur = await e.t.get('main', K(e.org, e.p, 'REQUIREMENTS'));
    const s = saveDocOp(e, K(e.org, e.p, 'REQUIREMENTS'), cur, p.expected, { answers: p.answers }, 'REQUIREMENTS', 'requirements');
    return { ops: [s.op, metaStageCheck(e, 'requirements', sum)], body: out(s.ver) };
  }),
};

// ---- schedule ----------------------------------------------------------------------------------------------------------------
export const WBS_IDS = ['sitemap', 'design', 'build', 'buildApproval', 'quality', 'release'] as const;
const inRange = (s: string): boolean => /^20\d\d-/.test(s);
const dateOf = (v: unknown, field: string): string => { const s = ymd(v, field); if (!inRange(s)) throw bad(field); return s; };
export interface Draft { deliveryDate: string; releaseDate: string; buildDue?: string }
export function draftOf(v: unknown, field = 'draft'): Draft {
  if (!isObj(v)) throw bad(field);
  strictBody(v, ['deliveryDate', 'releaseDate', 'buildDue'], ['deliveryDate', 'releaseDate']);
  const deliveryDate = dateOf(v.deliveryDate, field), releaseDate = dateOf(v.releaseDate, field);
  const buildDue = v.buildDue === undefined ? undefined : dateOf(v.buildDue, field);
  if (buildDue !== undefined && buildDue > deliveryDate) throw bad(field);
  if (deliveryDate > releaseDate) throw bad(field);
  return { deliveryDate, releaseDate, ...(buildDue !== undefined ? { buildDue } : {}) };
}
const sameDraft = (a: Item | undefined, b: Draft): boolean => !!a && a.deliveryDate === b.deliveryDate && a.releaseDate === b.releaseDate && (a.buildDue ?? null) === (b.buildDue ?? null);
function noteClean(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw bad('note');
  const t = v.replace(/\r\n?/g, '\n').replace(/[\u202A-\u202E\u2066-\u2069\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim();
  if (cp(t) > 200) throw bad('note');
  return t || undefined;
}
// eslint-disable-next-line no-control-regex
const ASSIGNEE_CTRL = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
function assigneesOf(v: unknown): Record<string, string> | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) throw bad('assignees');
  const o: Record<string, string> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!(WBS_IDS as readonly string[]).includes(k) || typeof x !== 'string') throw bad('assignees');
    const t = x.replace(/[\r\n\t]/g, ' ').replace(ASSIGNEE_CTRL, '').trim();
    if (cp(t) > 30) throw bad('assignees');
    if (t) o[k] = t;
  }
  return Object.keys(o).length ? o : undefined;
}
interface WbsIn { start: string; end: string; done?: boolean }
function wbsOf(v: unknown): Record<string, WbsIn> {
  if (!isObj(v)) throw bad('wbs');
  const keys = Object.keys(v);
  if (keys.length !== WBS_IDS.length || !WBS_IDS.every((id) => keys.includes(id))) throw bad('wbs'); // exactly the 6 rows
  const o: Record<string, WbsIn> = {};
  for (const id of WBS_IDS) {
    const r = v[id];
    if (!isObj(r)) throw bad('wbs');
    strictBody(r, id === 'build' ? ['start', 'end'] : ['start', 'end', 'done'], ['start', 'end']);
    const start = dateOf(r.start, 'wbs'), end = dateOf(r.end, 'wbs');
    if (start > end) throw bad('wbs');
    if (r.done !== undefined && typeof r.done !== 'boolean') throw bad('wbs');
    o[id] = { start, end, ...(r.done !== undefined ? { done: r.done } : {}) };
  }
  return o;
}

export const scheduleContentHandlers: Record<string, Handler> = {
  /** draft / note / assignees (+ init of META.schedule, CURRENT, INTERNAL). Full replace of those three. */
  'projects.schedule.internal.put': writeHandler((ctx) => {
    const b = strictBody(ctx.body, ['draft', 'note', 'assignees'], ['draft']);
    return { draft: draftOf(b.draft), note: noteClean(b.note), assignees: assigneesOf(b.assignees), expected: ifMatchOf(ctx) };
  }, async (e, p): Promise<WriteOut> => {
    reqApproved(e);
    const sum = summaryOf(e.meta, 'schedule');
    const ik = K(e.org, e.p, 'SCHEDULE', 'INTERNAL'), ck = K(e.org, e.p, 'SCHEDULE', 'CURRENT');
    const attrs: Record<string, AttrValue> = { draft: p.draft as unknown as AttrValue, savedByName: e.ctx.actor.name ?? '', ...(p.note !== undefined ? { note: p.note } : {}), ...(p.assignees ? { assignees: p.assignees } : {}) };
    if (!sum) {
      // init (none -> draft): summary, CURRENT and INTERNAL in one Tx; WBS and done marks are not created here (owned by schedule.put)
      const [c0, i0] = await Promise.all([e.t.get('main', ck), e.t.get('main', ik)]);
      if (c0 || i0) throw pre('state');
      const s = saveDocOp(e, ik, null, p.expected, attrs, 'SCHEDULE_INTERNAL', 'schedule-internal');
      const cur: TxOp = { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:schedule-current', item: { ...ck, entity: 'SCHEDULE_CURRENT', revision: 0, ver: 1, schema_version: 1, createdAt: iso(e.ctx.now), createdBy: e.ctx.actor.sub, updatedAt: iso(e.ctx.now), updatedBy: e.ctx.actor.sub } };
      return { ops: [s.op, cur, metaStageOp(e, 'schedule', null, { status: 'draft', revision: 0 })], body: out(s.ver) };
    }
    const int = await e.t.get('main', ik);
    if (!int) throw pre('state');
    if (!sameDraft(int.draft as Item | undefined, p.draft)) {
      if (sum.status === 'requested') throw pre('requested'); // withdraw first
      if (sum.status === 'approved') throw pre('approved'); // re-plan (reopen) first
    }
    const remove = [...(p.note === undefined ? ['note'] : []), ...(p.assignees ? [] : ['assignees'])].filter((a) => int[a] !== undefined);
    const s = saveDocOp(e, ik, int, p.expected, attrs, 'SCHEDULE_INTERNAL', 'schedule-internal', remove);
    return { ops: [s.op, metaStageCheck(e, 'schedule', sum)], body: out(s.ver) };
  }),
  /** CURRENT.wbs: 6 rows (start, end, done marks -> doneAt/doneBy in the row; build has no mark). Independent of internal.put. */
  'projects.schedule.put': writeHandler((ctx) => ({ wbs: wbsOf(strictBody(ctx.body, ['wbs'], ['wbs']).wbs), expected: ifMatchOf(ctx) }), async (e, p): Promise<WriteOut> => {
    reqApproved(e);
    const sum = summaryOf(e.meta, 'schedule');
    const ck = K(e.org, e.p, 'SCHEDULE', 'CURRENT');
    const cur = sum ? await e.t.get('main', ck) : null;
    if (!sum || !cur) throw pre('state'); // save the dates (internal.put) first
    const before = (isObj(cur.wbs) ? cur.wbs : {}) as Record<string, Record<string, AttrValue>>;
    const rows: Record<string, AttrValue> = {};
    for (const id of WBS_IDS) {
      const r = p.wbs[id]!;
      const had = before[id]?.doneAt;
      const row: Record<string, AttrValue> = { start: r.start, end: r.end };
      if (id !== 'build') {
        if (r.done === true && had === undefined) { row.doneAt = iso(e.ctx.now); row.doneBy = e.ctx.actor.sub; }
        else if (r.done === false) { /* mark removed */ }
        else if (had !== undefined) { row.doneAt = had; if (before[id]?.doneBy !== undefined) row.doneBy = before[id]!.doneBy as string; }
      }
      rows[id] = row;
    }
    const s = saveDocOp(e, ck, cur, p.expected, { wbs: rows }, 'SCHEDULE_CURRENT', 'schedule-current');
    return { ops: [s.op, metaStageCheck(e, 'schedule', sum)], body: out(s.ver) };
  }),
};

// ---- sitemap -----------------------------------------------------------------------------------------------------------------
const NODE_ID = /^[ab]-[a-z0-9-]{1,40}$/;
function pagesOf(v: unknown): AttrValue {
  if (!Array.isArray(v) || v.length < 1 || v.length > 60) throw bad('pages');
  const ids = new Set<string>();
  for (const n of v) {
    if (!isObj(n) || typeof n.id !== 'string' || !NODE_ID.test(n.id) || ids.has(n.id)) throw bad('pages');
    ids.add(n.id);
  }
  return boundedJson(v, 'pages');
}
export const sitemapContentHandlers: Record<string, Handler> = {
  'projects.sitemap.put': writeHandler((ctx) => ({ pages: pagesOf(strictBody(ctx.body, ['pages'], ['pages']).pages), expected: ifMatchOf(ctx) }), async (e, p): Promise<WriteOut> => {
    reqApproved(e);
    const sum = summaryOf(e.meta, 'sitemap');
    if (sum && sum.status !== 'draft') throw pre('state'); // not while requested / approved (C2: status never accepted)
    const key = K(e.org, e.p, 'SITEMAP', 'CURRENT');
    const cur = await e.t.get('main', key);
    const s = saveDocOp(e, key, cur, p.expected, { pages: p.pages }, 'SITEMAP_CURRENT', 'sitemap-current');
    const guard: TxOp = sum ? metaStageCheck(e, 'sitemap', sum) : metaStageOp(e, 'sitemap', null, { status: 'draft', revision: 0 } as Summary);
    return { ops: [s.op, guard], body: out(s.ver) };
  }),
};

// ---- design ------------------------------------------------------------------------------------------------------------------
function designAnswersOf(v: unknown): Record<string, AttrValue> {
  const a = answersShape(v, 'answers', 12, 600);
  for (const x of Object.values(a)) if (typeof x !== 'string' || x.trim().length < 1) throw bad('answers'); // strings only, no empty answers (omit the key)
  return a;
}
export const designContentHandlers: Record<string, Handler> = {
  'projects.design.answers.put': writeHandler((ctx) => ({ answers: designAnswersOf(strictBody(ctx.body, ['answers'], ['answers']).answers), expected: ifMatchOf(ctx) }), async (e, p): Promise<WriteOut> => {
    reqApproved(e);
    const sum = summaryOf(e.meta, 'design');
    if (sum && sum.status !== 'draft') throw pre('state'); // only while the design is editable
    const key = K(e.org, e.p, 'DESIGN', 'ANSWERS');
    const cur = await e.t.get('main', key);
    const s = saveDocOp(e, key, cur, p.expected, { answers: p.answers }, 'DESIGN_ANSWERS', 'design-answers');
    const guard: TxOp = sum ? metaStageCheck(e, 'design', sum) : metaStageOp(e, 'design', null, { status: 'draft', revision: 0 } as Summary);
    return { ops: [s.op, guard], body: out(s.ver) };
  }),
  // the memo feature is off (Firebase saveDesignMemo rejects all input: memo-readonly). Fail-closed; nothing is parsed or stored.
  'projects.design.memo.put': async (_ctx: Ctx) => { throw new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' }); },
};
