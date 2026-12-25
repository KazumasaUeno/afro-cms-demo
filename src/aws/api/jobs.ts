// 202 JobRef polling (protocol.ts JobStatus). States only move forward. Interval: Retry-After is not exposed by the client, so a clamp 1..5 s is used
// (U5 review: 5 s or less for the live-present screen that is used in front of a customer).
import type { ApiClient, JobRef } from './client';
import { AwsApiError, mapApiError } from './errors';

export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export interface JobStatus {
  jobId: string; kind: string; state: JobState; createdAt: string; updatedAt: string;
  progress?: { done: number; total: number };
  result?: Record<string, string | number | boolean>;
  error?: { code?: string; reason?: string; message?: string; details?: Record<string, unknown> };
}
const TERMINAL: readonly JobState[] = ['succeeded', 'failed', 'canceled'];
export const isTerminal = (s: JobState): boolean => TERMINAL.includes(s);

export interface PollOptions {
  intervalMs?: number;
  /** Give up after this long (the job keeps running on the server; the caller shows "stopped midway, try again"). */
  timeoutMs?: number;
  signal?: { aborted: boolean };
  onProgress?(s: JobStatus): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}
export class JobTimeoutError extends Error { constructor() { super('job-timeout'); this.name = 'JobTimeoutError'; } }

export async function pollJob(api: ApiClient, ref: JobRef | string, o: PollOptions = {}): Promise<JobStatus> {
  const path = typeof ref === 'string' ? ref : ref.statusUrl;
  const interval = Math.min(5000, Math.max(1000, o.intervalMs ?? 2000));
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const t0 = now();
  for (;;) {
    if (o.signal?.aborted) throw new JobTimeoutError();
    const r = await api.get<JobStatus>(path);
    const s = r.body;
    o.onProgress?.(s);
    if (isTerminal(s.state)) return s;
    if (o.timeoutMs !== undefined && now() - t0 + interval > o.timeoutMs) throw new JobTimeoutError();
    await sleep(interval);
  }
}

/** A failed job -> the same error shape as a failed request (the job's `error` is an API error body's error). */
export function jobError(s: JobStatus): AwsApiError {
  return mapApiError(s.error?.code === 'RATE_LIMITED' ? 429 : s.error?.code === 'FORBIDDEN' ? 403 : s.error?.code === 'UNAVAILABLE' ? 503 : s.error?.code === 'CONFLICT' ? 409 : 500, { error: s.error ?? {} });
}
