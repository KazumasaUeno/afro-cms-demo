// Publish port + AppSync Events HTTP adapter (POST https://{http-domain}/event, IAM SigV4, service "appsync", <= 5 events per request).
import { signPost } from './sigv4.ts';
import type { AwsCreds } from './sigv4.ts';

export const MAX_EVENTS_PER_PUBLISH = 5;
export class PublishError extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) { super(message); this.name = 'PublishError'; this.retryable = retryable; }
}
export interface PublisherPort { publish(channel: string, events: string[]): Promise<void> }

export interface AppSyncPublisherCfg {
  /** HTTP domain of the Events API, no scheme (env APPSYNC_EVENTS_HTTP_DOMAIN). */
  httpDomain: string;
  region: string;
  creds(): AwsCreds;
  now?: () => Date;
  fetch?: typeof fetch;
  timeoutMs?: number;
}
export function appSyncPublisher(cfg: AppSyncPublisherCfg): PublisherPort {
  const doFetch = cfg.fetch ?? fetch;
  return {
    async publish(channel, events) {
      if (events.length === 0 || events.length > MAX_EVENTS_PER_PUBLISH) throw new PublishError('bad batch size', false);
      const body = JSON.stringify({ channel, events });
      const headers = signPost({ host: cfg.httpDomain, path: '/event', body, region: cfg.region, service: 'appsync', creds: cfg.creds(), now: (cfg.now ?? (() => new Date()))() });
      let res: Response;
      try {
        res = await doFetch(`https://${cfg.httpDomain}/event`, { method: 'POST', headers, body, signal: AbortSignal.timeout(cfg.timeoutMs ?? 5000) });
      } catch { throw new PublishError('publish transport error', true); } // never echo the cause (may carry the URL)
      if (res.ok) {
        // Partial failures are reported in the body (`failed`); treat any as retryable (signals are idempotent).
        const j = (await res.json().catch(() => null)) as { failed?: unknown[] } | null;
        if (j && Array.isArray(j.failed) && j.failed.length > 0) throw new PublishError('publish partially failed', true);
        return;
      }
      throw new PublishError(`publish http ${res.status}`, res.status >= 500 || res.status === 429);
    },
  };
}
