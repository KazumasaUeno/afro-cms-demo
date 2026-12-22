// Permission generation (REQ-AWS-603 / 603-b, security findings 12-22). One counter per project; covers internal+customer channels.
// Order: persist the revocation FIRST (or in the SAME Tx), then bump. Subscribe only when claimed generation == current (strong read).
import type { ChannelAudience } from '../../contracts/index.ts';
import { SCHEMA_VERSION } from '../../contracts/index.ts';
import { ApiError } from './errors.ts';
import { assertOrgId, TenantKeys } from './keys.ts';
import { MAX_TX_OPS } from './ports.ts';
import type { TxOp, TxPort } from './ports.ts';
import { runTx } from './tx.ts';

/** Strongly consistent read; absent item = generation 0. */
export async function readPermGen(port: TxPort, orgId: string, projectId: string): Promise<number> {
  const it = await port.get('main', TenantKeys.permGen(orgId, projectId));
  const g = it?.gen;
  return typeof g === 'number' ? g : 0;
}

/** Tx op that bumps the generation by 1 (creates it at 1). Put it in the SAME Tx as the permission revocation when possible. */
export function bumpOp(orgId: string, projectId: string, now: number): TxOp {
  return {
    op: 'Update', table: 'main', key: TenantKeys.permGen(orgId, projectId),
    add: { gen: 1 }, set: { updatedAt: new Date(now).toISOString(), entity: 'PERMGEN', schema_version: SCHEMA_VERSION }, label: 'permgen',
  };
}

export interface BumpTarget { orgId: string; projectId: string }

/**
 * Bump many projects (member removal: all projects of the org; developer disabled: all visible projects). Call AFTER the revocation
 * is committed. Chunked to the 100-op Tx limit; each chunk is idempotent-safe to retry only as a whole (a double bump is harmless).
 * Cross-org targets need a global credential (a tenant credential can only write its own T#{org}#): the caller picks the port.
 */
export async function bumpPermGeneration(port: TxPort, targets: BumpTarget[], now: number): Promise<void> {
  const uniq = [...new Map(targets.map((t) => [`${t.orgId}|${t.projectId}`, t])).values()];
  for (let i = 0; i < uniq.length; i += MAX_TX_OPS) {
    await runTx(port, uniq.slice(i, i + MAX_TX_OPS).map((t) => bumpOp(t.orgId, t.projectId, now)));
  }
}

/** Channel name: /{internal|customer}/{project}/{generation}. */
export function channelName(audience: ChannelAudience, projectId: string, generation: number): string {
  if (!/^[A-Za-z0-9_.:@+-]{1,128}$/.test(projectId) || !Number.isInteger(generation) || generation < 0) throw new ApiError('VALIDATION_FAILED');
  return `/${audience}/${projectId}/${generation}`;
}
export function parseChannel(ch: string): { audience: ChannelAudience; projectId: string; generation: number } | null {
  const m = /^\/(internal|customer)\/([A-Za-z0-9_.:@+-]{1,128})\/(\d{1,12})$/.exec(ch);
  return m ? { audience: m[1] as ChannelAudience, projectId: m[2] as string, generation: Number(m[3]) } : null;
}

/** Subscription rule: allowed only when claimed == current. A future generation is refused too (no look-ahead subscriptions). */
export async function assertSubscribableGeneration(port: TxPort, orgId: string, channel: string): Promise<void> {
  assertOrgId(orgId);
  const c = parseChannel(channel);
  if (!c) throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
  const current = await readPermGen(port, orgId, c.projectId);
  if (c.generation !== current) throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
}
