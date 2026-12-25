// U3b part 2b: consult messages (CONSULT counter + audit MSG), build tasks, design pins (list/create).
import { createHash } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import { auditAppendOp } from '../../platform/audit.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import { T } from '../common/model.ts';
import type { Ctx, Handler } from '../common/pipeline.ts';
import { K, bad, iso, pre, sideOf, strictBody, summaryOf } from './common.ts';
import type { ProjEnv } from './common.ts';
import { view } from './docs.ts';
import { listAudit, listMain } from './reads.ts';
import { writeHandler } from './write.ts';
import type { WriteOut } from './write.ts';

const cp = (s: string): number => [...s].length;
const hex = (s: string): string => createHash('sha256').update(s).digest('hex');

// ---- messages (consult) ------------------------------------------------------------------------------------------------------
export const CONSULT_MAX = 5000;
export const CONSULT_MIN_INTERVAL_MS = 2000;
export const CHAT_TEXT_MAX = 1000;
const CONSULT_STRIP = /[\u202A-\u202E\u2066-\u2069\u0000-\u0008\u000B-\u001F\u007F]/g;
export const cleanConsultText = (t: string): string => t.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(CONSULT_STRIP, '');
export const seqId = (n: number): string => String(n).padStart(6, '0');
const consultKey = (e: ProjEnv) => K(e.org, e.p, 'CONSULT');

// authorUid: staff see every author; a customer only learns the uid of THEIR OWN messages ("mine"), never the uid of other people (u3b2 test pins this).
const messageView = (it: Item, caller: { sub: string; role: string }): Record<string, AttrValue> => {
  const v = view(it);
  const uid: Record<string, AttrValue> = typeof v.actorUid === 'string' && (caller.role !== 'client' || v.actorUid === caller.sub) ? { authorUid: v.actorUid } : {};
  return { seq: v.seq ?? null, text: v.text ?? '', side: v.side ?? null, authorName: v.authorName ?? '', ...uid, at: v.at ?? null };
};

// ---- tasks -------------------------------------------------------------------------------------------------------------------
export const TASK_TITLE_MAX = 60, TASK_PAGE_MAX = 40, TASK_ASSIGNEES_MAX = 20;
export const TASK_STATUSES = ['todo', 'doing', 'review', 'done'] as const;
const TASK_ID = /^\d{13}-[0-9a-f]{12}$/;
// eslint-disable-next-line no-control-regex
const LINE_CTRL = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
const line = (v: unknown, field: string, max: number): string => {
  if (typeof v !== 'string') throw bad(field);
  const t = v.trim();
  if (t.length < 1 || cp(t) > max || LINE_CTRL.test(t)) throw bad(field);
  return t;
};

// ---- pins --------------------------------------------------------------------------------------------------------------------
export const PIN_TEXT_MAX = 500, PIN_PROJECT_MAX = 5000, PIN_KEY_MAX = 200;
const PIN_FRAME_HEIGHT: Record<string, number> = { pc1280: 8000, tablet820: 10000, phone390: 14000 };
const PIN_VARIANTS = ['minimal', 'premium', 'creative'];
const PIN_CTX = /^(?:work|r[1-9][0-9]{0,5})$/;
const PIN_PAGE = /^[A-Za-z0-9_-]{1,128}$/;
const PIN_REQ = /^[A-Za-z0-9_-]{16,64}$/;
// eslint-disable-next-line no-control-regex
const PIN_BAD = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u2028\u2029\u061C\u180E]/;
interface PinIn { ctxId: string; pageKey: string; variant: string; device: string; x: number; y: number; text: string; requestId: string }
function pinOf(b: Record<string, unknown>): PinIn {
  strictBody(b, ['ctx', 'pageKey', 'variant', 'device', 'x', 'y', 'text', 'requestId'], ['ctx', 'pageKey', 'variant', 'device', 'x', 'y', 'text', 'requestId']);
  if (typeof b.ctx !== 'string' || !PIN_CTX.test(b.ctx)) throw bad('ctx');
  if (typeof b.pageKey !== 'string' || !PIN_PAGE.test(b.pageKey)) throw bad('pageKey');
  if (typeof b.variant !== 'string' || !PIN_VARIANTS.includes(b.variant)) throw bad('variant');
  if (typeof b.device !== 'string' || !(b.device in PIN_FRAME_HEIGHT)) throw bad('device');
  if (typeof b.x !== 'number' || !Number.isFinite(b.x) || b.x < 0 || b.x > 1) throw bad('x');
  if (typeof b.y !== 'number' || !Number.isInteger(b.y) || b.y < 0 || b.y >= PIN_FRAME_HEIGHT[b.device]!) throw bad('y');
  if (typeof b.requestId !== 'string' || !PIN_REQ.test(b.requestId)) throw bad('requestId');
  if (typeof b.text !== 'string') throw bad('text');
  const text = b.text.normalize('NFC').trim();
  if (!text || PIN_BAD.test(text) || cp(text) > PIN_TEXT_MAX) throw bad('text');
  return { ctxId: b.ctx, pageKey: b.pageKey, variant: b.variant, device: b.device, x: Math.round(b.x * 10_000) / 10_000, y: b.y, text, requestId: b.requestId };
}

export const socialHandlers: Record<string, Handler> = {
  'projects.messages.list': (ctx) => listAudit(ctx, 'MSG#', (it) => messageView(it, ctx.actor)),
  'projects.messages.create': writeHandler((ctx) => {
    const b = strictBody(ctx.body, ['text'], ['text']);
    if (typeof b.text !== 'string') throw bad('text');
    const text = cleanConsultText(b.text).trim();
    if (text.length < 1 || cp(text) > CHAT_TEXT_MAX) throw bad('text');
    return { text };
  }, async (e, p): Promise<WriteOut> => {
    // counter item: seq = count + 1 (conditional on the count that was read: two senders can never get the same seq)
    const cur = await e.t.get('main', consultKey(e));
    const count = typeof cur?.count === 'number' ? cur.count : 0;
    if (count >= CONSULT_MAX) throw pre('consult-full');
    if (typeof cur?.lastAtMs === 'number' && e.ctx.now - cur.lastAtMs <= CONSULT_MIN_INTERVAL_MS) throw new ApiError('RATE_LIMITED', { reason: 'THROTTLED', retryAfter: 2 });
    const seq = count + 1;
    const side = sideOf(e.ctx);
    const name = e.ctx.actor.name ?? '';
    const next: Record<string, AttrValue> = { count: seq, lastAtMs: e.ctx.now, lastAt: iso(e.ctx.now), lastSide: side, lastName: name };
    const counter: TxOp = cur
      ? { op: 'Update', table: 'main', key: consultKey(e), set: { ...next, updatedAt: iso(e.ctx.now) }, cond: { kind: 'attrEquals', attr: 'count', value: count }, label: 'state:consult' }
      : { op: 'Put', table: 'main', item: { ...consultKey(e), entity: 'CONSULT', schema_version: 1, ...next }, cond: { kind: 'notExists' }, label: 'create:consult' };
    const msg = auditAppendOp({ kind: 'MSG', orgId: e.org, projectId: e.p, skTail: seqId(seq), actorSub: e.ctx.actor.sub, side, now: e.ctx.now, payload: { seq, text: p.text, authorName: name } });
    return { ops: [msg, counter], body: { seq }, statusCode: 201 };
  }),

  'projects.tasks.list': (ctx) => listMain(ctx, 'TASK#', (it) => view(it)),
  'projects.tasks.create': writeHandler((ctx) => {
    const b = strictBody(ctx.body, ['title', 'page', 'assigneeUids'], ['title', 'page', 'assigneeUids']);
    const title = line(b.title, 'title', TASK_TITLE_MAX), page = line(b.page, 'page', TASK_PAGE_MAX);
    if (!Array.isArray(b.assigneeUids) || b.assigneeUids.length < 1 || b.assigneeUids.length > TASK_ASSIGNEES_MAX || !b.assigneeUids.every((u) => typeof u === 'string' && /^[A-Za-z0-9_.:@+-]{1,128}$/.test(u))) throw bad('assigneeUids');
    return { title, page, assigneeUids: [...new Set(b.assigneeUids as string[])], reqId: ctx.reqId ?? '' };
  }, async (e, p): Promise<WriteOut> => {
    // assignees must be AFRO-side members of THIS project (developers; L-5)
    for (const u of p.assigneeUids) {
      const m = await e.t.get('main', T.projectMember(e.org, e.p, u));
      if (!m || m.memberRole !== 'developer') throw bad('assigneeUids');
    }
    // deterministic id from the Idempotency-Key: a retry can never create a second task. Time-prefixed => chronological list order.
    const id = `${String(e.ctx.now).padStart(13, '0')}-${hex(`${e.p}:${e.ctx.actor.sub}:${p.reqId}`).slice(0, 12)}`;
    const item: Item = { ...K(e.org, e.p, 'TASK', id), entity: 'TASK', schema_version: 1, id, title: p.title, page: p.page, assigneeUids: p.assigneeUids, status: 'todo', createdAt: iso(e.ctx.now), createdBy: e.ctx.actor.sub, updatedAt: iso(e.ctx.now), updatedBy: e.ctx.actor.sub };
    return { ops: [{ op: 'Put', table: 'main', item, cond: { kind: 'notExists' }, label: 'create:task' }], body: { id }, statusCode: 201 };
  }),
  'projects.tasks.update': writeHandler((ctx) => {
    const id = ctx.params.t ?? '';
    if (!TASK_ID.test(id)) throw new ApiError('NOT_FOUND');
    const b = strictBody(ctx.body, ['status'], ['status']);
    if (typeof b.status !== 'string' || !(TASK_STATUSES as readonly string[]).includes(b.status)) throw bad('status');
    return { id, status: b.status };
  }, async (e, p): Promise<WriteOut> => {
    const key = K(e.org, e.p, 'TASK', p.id);
    const cur = await e.t.get('main', key);
    if (!cur) throw new ApiError('NOT_FOUND');
    if (cur.status === p.status) return { ops: [], body: { id: p.id, status: p.status } };
    return { ops: [{ op: 'Update', table: 'main', key, set: { status: p.status, updatedAt: iso(e.ctx.now), updatedBy: e.ctx.actor.sub }, cond: { kind: 'attrEquals', attr: 'status', value: cur.status as AttrValue }, label: 'state:task' }], body: { id: p.id, status: p.status } };
  }),

  'projects.pins.list': (ctx) => listMain(ctx, 'PIN#', (it) => view(it)),
  'projects.pins.create': writeHandler((ctx) => pinOf(ctx.body), async (e, p): Promise<WriteOut> => {
    const ctx: Ctx = e.ctx;
    const role = ctx.actor.role;
    const design = summaryOf(e.meta, 'design');
    if (role === 'developer' && (ctx.actor as { affiliation?: string }).affiliation !== 'internal') throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' }); // partner developers never pin
    const rev = p.ctxId === 'work' ? null : Number(p.ctxId.slice(1));
    if (rev !== null) {
      const v = await e.t.get('main', K(e.org, e.p, 'DESIGN', 'V', String(rev)));
      if (!v) throw pre('version-missing');
      const current = design?.revision === rev && design.status === 'requested';
      if (role === 'client') {
        if (!current || v.customerVisible !== true) throw pre('not-open'); // customers pin only the version under review, and only if it is customer-visible
      } else if (design?.status === 'approved' && design.revision === rev) throw pre('not-open');
      else if (!current) throw pre('old-version');
    } else if (role === 'client') throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' }); // customers have no pins on the working draft
    const pinId = hex(`${e.p}:${ctx.actor.sub}:${p.requestId}`).slice(0, 32); // idempotent by requestId (M-2)
    if (await e.t.get('main', K(e.org, e.p, 'PIN', pinId))) return { ops: [], body: { pinId }, statusCode: 201 }; // same requestId again: return the existing pin, no second counter bump
    const metaKey = K(e.org, e.p, 'PINMETA');
    const m = await e.t.get('main', metaKey);
    const total = typeof m?.total === 'number' ? m.total : 0;
    const bucket = `k${hex(`${p.ctxId}|${p.pageKey}|${p.variant}|${p.device}`).slice(0, 16)}`;
    const keyCount = typeof (m?.keys as Record<string, AttrValue> | undefined)?.[bucket] === 'number' ? (m!.keys as Record<string, number>)[bucket]! : 0;
    if (total >= PIN_PROJECT_MAX || keyCount >= PIN_KEY_MAX) throw pre('limit');
    const keys = { ...((m?.keys as Record<string, AttrValue> | undefined) ?? {}), [bucket]: keyCount + 1 };
    const counter: TxOp = m
      ? { op: 'Update', table: 'main', key: metaKey, set: { total: total + 1, keys, updatedAt: iso(ctx.now) }, cond: { kind: 'attrEquals', attr: 'total', value: total }, label: 'state:pinmeta' }
      : { op: 'Put', table: 'main', item: { ...metaKey, entity: 'PINMETA', schema_version: 1, total: 1, keys, updatedAt: iso(ctx.now) }, cond: { kind: 'notExists' }, label: 'create:pinmeta' };
    const item: Item = {
      ...K(e.org, e.p, 'PIN', pinId), entity: 'PIN', schema_version: 1, pinId, ctx: p.ctxId, pageKey: p.pageKey, variant: p.variant, device: p.device, x: p.x, y: p.y, text: p.text,
      status: 'open', authorSide: sideOf(ctx), authorUid: ctx.actor.sub, authorName: ctx.actor.name ?? '', createdAt: iso(ctx.now), createdBy: ctx.actor.sub, updatedAt: iso(ctx.now), updatedBy: ctx.actor.sub,
    };
    return { ops: [{ op: 'Put', table: 'main', item, cond: { kind: 'notExists' }, label: 'create:pin' }, counter], body: { pinId }, statusCode: 201 };
  }),
};
