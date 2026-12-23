import { ApiError } from '../../platform/errors.ts';
import { normalizeEmail } from '../common/model.ts';
import type { Item } from '../../platform/ports.ts';
import type { HandlerOut } from '../common/pipeline.ts';

export const ok = (body: unknown, version?: number): HandlerOut => ({ statusCode: 200, body, ...(version !== undefined ? { version } : {}) });
export const created = (body: unknown, version?: number): HandlerOut => ({ statusCode: 201, body, ...(version !== undefined ? { version } : {}) });
export const bad = (field?: string): ApiError => new ApiError('VALIDATION_FAILED', field ? { details: { field } } : {});

export function reqString(b: Record<string, unknown>, k: string, max = 100): string {
  const v = b[k];
  if (typeof v !== 'string') throw bad(k);
  const t = v.trim();
  if (t.length === 0 || t.length > max || /[\u0000-\u001f]/.test(t)) throw bad(k);
  return t;
}
export const optString = (b: Record<string, unknown>, k: string, max = 100): string | undefined => (b[k] === undefined ? undefined : reqString(b, k, max));
export function reqEmail(b: Record<string, unknown>, k = 'email'): string {
  const e = normalizeEmail(reqString(b, k, 254));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad(k);
  return e;
}
export const num = (v: unknown, d = 0): number => (typeof v === 'number' ? v : d);
export const strOf = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
export function item(it: Item | null | undefined): Item { if (!it) throw new ApiError('NOT_FOUND'); return it; }

import type { IdemResult } from '../../platform/idempotency.ts';
import { isoOf as iso } from '../../platform/env.ts';
export { iso };
/** Stored/fresh idempotent result -> HTTP result (version from body.ver). */
export function fromIdem(r: IdemResult, extra: Record<string, unknown> = {}): HandlerOut {
  const body = r.response.body;
  const ver = body && typeof body === 'object' && !Array.isArray(body) && typeof (body as Record<string, unknown>).ver === 'number' ? ((body as Record<string, unknown>).ver as number) : undefined;
  return { statusCode: r.response.statusCode, body: body && typeof body === 'object' && !Array.isArray(body) && !r.replayed ? { ...body, ...extra } : body, ...(ver !== undefined ? { version: ver } : {}) };
}
