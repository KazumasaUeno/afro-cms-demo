// AWS design pins (backend feat/aws-integ-u3 social.ts: projects.pins.list GET /pins, projects.pins.create POST /pins body {ctx,pageKey,variant,device,x,y,text,requestId}).
// The server has NO edit / resolve / reopen / delete route and no htmlSha / seq / authorKey: those ops fail with a clear message (gap reported to the backend), htmlSha is a fixed placeholder, seq = creation order.
import type { ApiClient } from '../api/client';
import { AwsApiError } from '../api/errors';
import { dataBus, projectTag } from './bus';
import type { DesignPinsPort, PinLocationQuery } from '@/features/studioAi/pins/pinPort';
import type { PinView } from '@/features/studioAi/pins/pinGeometry';
import { PIN_DEVICE_IDS, PIN_VARIANTS, type PinCallInput } from '@/shared/ai/designPins';
import { previousRevisions, type PinStats } from '@/features/studioAi/pins/pinDocs';

type Raw = Record<string, unknown>;
const NO_SHA = '0'.repeat(64);
const ms = (v: unknown): number => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };
const pp = (pid: string) => `/projects/${encodeURIComponent(pid)}`;

/** server pin -> the screen's PinView (null = malformed, skipped). `mine` = authorUid is the caller (the server tells a customer only their own uid). */
export function pinViewFromAws(it: Raw, uid: string, seq: number): PinView | null {
  const id = typeof it.pinId === 'string' ? it.pinId : '';
  if (!id || typeof it.ctx !== 'string' || typeof it.pageKey !== 'string' || typeof it.text !== 'string') return null;
  if (!(PIN_VARIANTS as readonly unknown[]).includes(it.variant) || !(PIN_DEVICE_IDS as readonly unknown[]).includes(it.device)) return null;
  if (typeof it.x !== 'number' || typeof it.y !== 'number') return null;
  return {
    id, pageKey: it.pageKey, variant: it.variant as PinView['variant'], device: it.device as PinView['device'], ctx: it.ctx, htmlSha: NO_SHA, x: it.x, y: it.y, text: it.text,
    status: it.status === 'resolved' ? 'resolved' : 'open', authorSide: it.authorSide === 'client' ? 'client' : 'afro', mine: typeof it.authorUid === 'string' && it.authorUid === uid, seq, createdAt: ms(it.createdAt),
  };
}
export function pinViewsFromAws(items: readonly Raw[], uid: string): PinView[] {
  const sorted = [...items].sort((a, b) => ms(a.createdAt) - ms(b.createdAt) || String(a.pinId).localeCompare(String(b.pinId)));
  const out: PinView[] = [];
  for (const it of sorted) { const v = pinViewFromAws(it, uid, out.length + 1); if (v) out.push(v); }
  return out;
}
export function pinStatsFromAws(items: readonly Raw[]): { total: PinStats; byPage: Record<string, PinStats>; bad: number } {
  const total: PinStats = { open: 0, openClient: 0 };
  const byPage: Record<string, PinStats> = {};
  for (const it of items) {
    if (typeof it.pageKey !== 'string' || it.status === 'resolved') continue;
    const s = (byPage[it.pageKey] ??= { open: 0, openClient: 0 });
    s.open++; total.open++;
    if (it.authorSide === 'client') { s.openClient++; total.openClient++; }
  }
  return { total, byPage, bad: 0 };
}

export function createAwsPinsPort(api: () => ApiClient, a: { projectId: string; uid: string; previousUpTo: number | null }): DesignPinsPort {
  const read = async (): Promise<Raw[]> => api().listAll<Raw>(`${pp(a.projectId)}/pins`);
  const of = (items: Raw[], ctx: string, q: Omit<PinLocationQuery, 'ctx'>) =>
    pinViewsFromAws(items.filter((x) => x.ctx === ctx && x.pageKey === q.pageKey && x.variant === q.variant && x.device === q.device), a.uid);
  return {
    list: async (q) => of(await read(), q.ctx, q),
    async listPrevious(q) {
      const revs = previousRevisions(a.previousUpTo).map((n) => `r${n}`);
      if (!revs.length) return [];
      const items = await read().catch(() => [] as Raw[]);
      return revs.flatMap((c) => of(items, c, q));
    },
    async call(input: PinCallInput) {
      if (input.op !== 'create') { const e = new AwsApiError('failed-precondition', '現在このバックエンドでは、ピンの編集・解決・削除はできません', 400, 'UNSUPPORTED'); e.reason = 'unsupported'; throw e; }
      await api().send('POST', `${pp(a.projectId)}/pins`, {
        key: input.requestId,
        body: { ctx: input.ctx, pageKey: input.pageKey, variant: input.variant, device: input.device, x: input.x, y: input.y, text: input.text, requestId: input.requestId },
      });
      dataBus.emit(projectTag(a.projectId, 'pins'));
    },
  };
}
