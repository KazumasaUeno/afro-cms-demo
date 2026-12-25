// AWS design pins (backend feat/aws-integ-u3 social.ts, amend-6): GET /pins (items carry seq + htmlSha), POST /pins {ctx,pageKey,variant,device,x,y,text,requestId,expectHtmlSha?},
// PATCH /pins/{id} {text} (If-Match-Version = pin seq), POST /pins/{id}:resolve|:reopen {baseSeq}, DELETE /pins/{id}?baseSeq=N. 409 details.reason -> the screen's pin texts (pinFailureReason).
import type { ApiClient } from '../api/client';
import { AwsApiError } from '../api/errors';
import { dataBus, projectTag } from './bus';
import type { DesignPinsPort, PinLocationQuery } from '@/features/studioAi/pins/pinPort';
import type { PinView } from '@/features/studioAi/pins/pinGeometry';
import { PIN_DEVICE_IDS, PIN_VARIANTS, type PinCallInput } from '@/shared/ai/designPins';
import { previousRevisions, type PinStats } from '@/features/studioAi/pins/pinDocs';

type Raw = Record<string, unknown>;
const NO_SHA = '0'.repeat(64);
const HEX64 = /^[0-9a-f]{64}$/;
const ms = (v: unknown): number => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };
const pp = (pid: string) => `/projects/${encodeURIComponent(pid)}`;

/** server pin -> the screen's PinView (null = malformed, skipped). `mine` = authorUid is the caller (the server tells a customer only their own uid). */
export function pinViewFromAws(it: Raw, uid: string, seq: number): PinView | null {
  const id = typeof it.pinId === 'string' ? it.pinId : '';
  if (!id || typeof it.ctx !== 'string' || typeof it.pageKey !== 'string' || typeof it.text !== 'string') return null;
  if (!(PIN_VARIANTS as readonly unknown[]).includes(it.variant) || !(PIN_DEVICE_IDS as readonly unknown[]).includes(it.device)) return null;
  if (typeof it.x !== 'number' || typeof it.y !== 'number') return null;
  return {
    id, pageKey: it.pageKey, variant: it.variant as PinView['variant'], device: it.device as PinView['device'], ctx: it.ctx, htmlSha: typeof it.htmlSha === 'string' && HEX64.test(it.htmlSha) ? it.htmlSha : NO_SHA, x: it.x, y: it.y, text: it.text,
    status: it.status === 'resolved' ? 'resolved' : 'open', authorSide: it.authorSide === 'client' ? 'client' : 'afro', mine: typeof it.authorUid === 'string' && it.authorUid === uid, seq: typeof it.seq === 'number' && Number.isInteger(it.seq) && it.seq >= 0 ? it.seq : seq, createdAt: ms(it.createdAt),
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
      const base = `${pp(a.projectId)}/pins`;
      const one = (id: string | undefined) => `${base}/${encodeURIComponent(String(id))}`;
      try {
        if (input.op === 'create') {
          await api().send('POST', base, {
            key: input.requestId,
            body: { ctx: input.ctx, pageKey: input.pageKey, variant: input.variant, device: input.device, x: input.x, y: input.y, text: input.text, requestId: input.requestId, ...(input.expectHtmlSha ? { expectHtmlSha: input.expectHtmlSha } : {}) },
          });
        } else if (input.op === 'edit') await api().send('PATCH', one(input.pinId), { body: { text: input.text }, ifMatch: input.baseSeq });
        else if (input.op === 'delete') await api().send('DELETE', one(input.pinId), { query: { baseSeq: input.baseSeq } });
        else await api().send('POST', `${one(input.pinId)}:${input.op}`, { body: { baseSeq: input.baseSeq } });
      } catch (e) {
        if (e instanceof AwsApiError && e.code === 'aborted' && !e.details?.reason) e.reason = 'conflict'; // baseSeq moved (VERSION_CONFLICT)
        throw e;
      } finally { dataBus.emit(projectTag(a.projectId, 'pins')); }
    },
  };
}
