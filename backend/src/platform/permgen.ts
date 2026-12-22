// Permission generation (REQ-AWS-603 / 603-b, security findings 12-22). One counter per project; covers internal+customer channels.
// Order: persist the revocation FIRST (or in the SAME Tx), then bump. Subscribe only when claimed generation == current (strong read).
import type { ChannelAudience } from '../../contracts/index.ts';
import { SCHEMA_VERSION } from '../../contracts/index.ts';
import { ApiError } from './errors.ts';
import { assertOrgId, isTenantPk, KeyError, TenantKeys } from './keys.ts';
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
 * Grouped by org; portFor(orgId) must return a port backed by that org's tenant credential. No global credential path exists.
 */
export async function bumpPermGeneration(portFor: (orgId: string) => TxPort, targets: BumpTarget[], now: number): Promise<void> {
  const byOrg = new Map<string, Set<string>>();
  for (const t of targets) { assertOrgId(t.orgId); (byOrg.get(t.orgId) ?? byOrg.set(t.orgId, new Set()).get(t.orgId)!).add(t.projectId); }
  for (const [orgId, projects] of byOrg) {
    const ids = [...projects];
    for (let i = 0; i < ids.length; i += MAX_TX_OPS) {
      const ops = ids.slice(i, i + MAX_TX_OPS).map((p) => bumpOp(orgId, p, now));
      assertSingleOrg(ops, orgId);
      await runTx(portFor(orgId), ops); // per-org TENANT credential: a Tx never mixes orgs (IAM would reject it)
    }
  }
}
export function assertSingleOrg(ops: TxOp[], orgId: string): void {
  for (const o of ops) if (o.op === 'Put' ? !isTenantPk(o.item.PK as string, orgId) : !isTenantPk(o.key.PK, orgId)) throw new KeyError('Tx mixes orgs');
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

export type SubscriberKind = 'staff' | 'client-viewer' | 'none';
/**
 * Subscription rule: generation must equal the current one (strong read; no look-ahead) AND the audience must fit the caller:
 * internal => staff only (S(p)); customer => staff or client with can_view. `projectOrgId` MUST be derived from the project (PROJ# map).
 * Senders must also read the current generation with a strong read at send time.
 */
export async function assertSubscribableGeneration(port: TxPort, a: { projectOrgId: string; channel: string; caller: SubscriberKind }): Promise<void> {
  assertOrgId(a.projectOrgId);
  const c = parseChannel(a.channel);
  if (!c) throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
  const okAudience = c.audience === 'internal' ? a.caller === 'staff' : a.caller !== 'none';
  if (!okAudience) throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
  const current = await readPermGen(port, a.projectOrgId, c.projectId);
  if (c.generation !== current) throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
}
