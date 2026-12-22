// cms-audit append (REQ-AWS-803): Put + attribute_not_exists only. There is deliberately NO update/delete builder in this module,
// and tx.assertAppendOnly rejects any non-Put on 'audit'/'formAccess'. Actor/side/time are server-stamped, never from input.
import { SCHEMA_VERSION } from '../../contracts/index.ts';
import { assertNoServerOwned } from './versioned.ts';
import { deriveIndexKeys, sk, tenantPk } from './keys.ts';
import type { AttrValue, Item, TxOp } from './ports.ts';
import { redact } from './redact.ts';

export type AuditKind = 'APPROVAL' | 'MSG' | 'CMSEVT';

export interface AuditAppend {
  kind: AuditKind;
  orgId: string;
  projectId: string;
  /** Sort-key tail, built by the caller from trusted parts: APPROVAL: `${approvalKind}#r${rev}#${action}`; MSG: zero-padded seq; CMSEVT: `${iso}#${id}` */
  skTail: string;
  actorSub: string;
  side: 'afro' | 'client'; // server-derived from role
  now: number;
  payload: Record<string, AttrValue>;
  proxy?: { note: string };
}

/** Credential note: APPROVAL entries carry a global index (GSI2 APPROVALS) => call with a global credential and `withGlobalIndex`. */
export function auditAppendOp(a: AuditAppend, opts: { withGlobalIndex?: boolean } = {}): TxOp {
  assertNoServerOwned(a.payload);
  const at = new Date(a.now).toISOString();
  const item: Item = {
    ...a.payload,
    PK: tenantPk(a.orgId, 'P', a.projectId), SK: sk(a.kind, a.skTail),
    entity: a.kind, actorUid: a.actorSub, side: a.side, at, schema_version: SCHEMA_VERSION,
    ...(a.proxy ? { approvedVia: 'proxy', proxyNote: a.proxy.note } : {}),
  };
  if (opts.withGlobalIndex && a.kind === 'APPROVAL') Object.assign(item, deriveIndexKeys('APPROVAL', { orgId: a.orgId, projectId: a.projectId, at }, 'global'));
  return { op: 'Put', table: 'audit', item, cond: { kind: 'notExists' }, label: `create:audit-${a.kind}` };
}

/** Safe summary for logging an audit write (no payload). */
export const auditLogFields = (a: AuditAppend): Record<string, unknown> => redact({ kind: a.kind, orgId: a.orgId, projectId: a.projectId, skTail: a.skTail }) as Record<string, unknown>;
