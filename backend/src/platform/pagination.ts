// List-route paging (contracts/protocol.ts Page<T>). Pure: parses ?limit&cursor. Cursor is opaque to clients; here only its shape is bounded.
import { PAGE_CURSOR_PARAM, PAGE_DEFAULT_LIMIT, PAGE_LIMIT_PARAM, PAGE_MAX_LIMIT } from '../../contracts/index.ts';
import type { Page } from '../../contracts/index.ts';
import { ApiError } from './errors.ts';

const CURSOR_SHAPE = /^[A-Za-z0-9_-]{1,1024}$/;

export interface PageParams { limit: number; cursor?: string }
/** Out-of-range / non-integer limit or a malformed cursor => 400 VALIDATION_FAILED (never silently clamped: a client bug stays visible). */
export function parsePageParams(query: Readonly<Record<string, string | undefined>>): PageParams {
  const rawLimit = query[PAGE_LIMIT_PARAM];
  let limit = PAGE_DEFAULT_LIMIT;
  if (rawLimit !== undefined) {
    if (!/^[1-9]\d{0,3}$/.test(rawLimit) || Number(rawLimit) > PAGE_MAX_LIMIT) throw new ApiError('VALIDATION_FAILED', { details: { param: PAGE_LIMIT_PARAM } });
    limit = Number(rawLimit);
  }
  const cursor = query[PAGE_CURSOR_PARAM];
  if (cursor !== undefined && !CURSOR_SHAPE.test(cursor)) throw new ApiError('VALIDATION_FAILED', { details: { param: PAGE_CURSOR_PARAM } });
  return cursor === undefined ? { limit } : { limit, cursor };
}
export const page = <T>(items: T[], nextCursor?: string): Page<T> => (nextCursor === undefined ? { items } : { items, nextCursor });
