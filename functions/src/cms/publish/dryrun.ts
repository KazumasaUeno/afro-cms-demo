/** DryRunPublisher（既定）。HTML を Storage の cms-dryrun/{pid}/{jobId}/{key} へ text/plain で書き、key・sha256・バイト数を記録する */
import crypto from 'node:crypto';
import { assertKeyAllowed, capInvalidation } from './keys';
import type { PutMeta, PutResult, SitePublisher } from './types';

export interface DryRunStorage { save(path: string, body: Buffer, contentType: string): Promise<unknown> }
export interface DryRunKey { key: string; sha256: string; bytes: number }

export class DryRunPublisher implements SitePublisher {
  readonly mode = 'dryrun' as const;
  readonly keys: DryRunKey[] = [];
  readonly removed: string[] = [];
  readonly invalidations: string[][] = [];
  private readonly pid: string;
  private readonly jobId: string;
  private readonly storage: DryRunStorage;

  constructor(o: { pid: string; jobId: string; storage: DryRunStorage }) {
    this.pid = o.pid;
    this.jobId = o.jobId;
    this.storage = o.storage;
  }

  async put(key: string, body: Buffer, _contentType: string, _cacheControl: string, _meta: PutMeta): Promise<PutResult> {
    assertKeyAllowed(key);
    await this.storage.save(`cms-dryrun/${this.pid}/${this.jobId}/${key}`, body, 'text/plain');
    this.keys.push({ key, sha256: crypto.createHash('sha256').update(body).digest('hex'), bytes: body.length });
    return {};
  }

  async remove(key: string, _meta: PutMeta): Promise<PutResult> {
    assertKeyAllowed(key);
    this.removed.push(key);
    return {};
  }

  async invalidate(paths: string[], _jobId: string, opts: { all?: boolean } = {}): Promise<void> {
    this.invalidations.push(capInvalidation(paths, opts));
  }
}
