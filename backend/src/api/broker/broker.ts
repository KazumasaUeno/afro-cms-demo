// STS broker (security U2 #16): who is calling is decided by the PLATFORM, never by a payload field.
//  * A direct Lambda Invoke carries no caller principal in the event/context (clientContext is caller-supplied = untrusted), so the broker
//    (a) serves ONLY tenant credentials (the global role is assumed by api-identity / api-admin directly: their role policy + the role trust policy are the gate, infra access-stack),
//    (b) ignores any `caller` / `kind` the payload claims, (c) relies on the Lambda resource policy (infra) for who may invoke it, (d) takes orgId only in ORG_ID_RE shape.
//  * The calling side derives its own function name from the Lambda context (functionKeyFromContext), not from an argument.
import { ApiError } from '../../platform/errors.ts';
import { ORG_ID_RE } from '../../platform/keys.ts';
import type { CredentialProvider } from '../../platform/credentials.ts';
import { sessionName } from '../../platform/credentials.ts';
import type { Credentials } from '../../platform/ports.ts';
import type { Logger } from '../../platform/redact.ts';

/** `afrocms-stg-fn-api-admin` -> `api-admin`. null when the name is not one of ours. */
export function functionKeyFromContext(ctx: { functionName?: string }): string | null {
  const m = /^afrocms-(?:stg|prod)-fn-([a-z0-9-]+)$/.exec(ctx.functionName ?? '');
  return m ? (m[1] as string) : null;
}

/** The credential API handlers receive: the caller name is bound from the Lambda context, so handler code cannot pass another function's name. */
export interface BoundCredentials { tenant(orgId: string, requestId: string): Promise<Credentials>; global(requestId: string): Promise<Credentials> }
export function bindCredentials(provider: CredentialProvider, ctx: { functionName?: string }): BoundCredentials {
  const self = functionKeyFromContext(ctx);
  return {
    tenant: (o, r) => provider.tenant(o, r),
    global: async (r) => { if (!self) throw new ApiError('INTERNAL'); return provider.global(self, r); }, // provider checks GLOBAL_ASSUMER_FUNCTIONS
  };
}

export interface BrokerDeps { assumeTenant(orgId: string, sessionName: string): Promise<Credentials>; log: Logger }
export interface BrokerPayload { orgId?: unknown; requestId?: unknown; kind?: unknown; caller?: unknown }

export async function brokerHandle(d: BrokerDeps, p: BrokerPayload): Promise<{ credentials: Credentials }> {
  if (p.caller !== undefined || (p.kind !== undefined && p.kind !== 'tenant')) {
    d.log.warn('broker payload carried an identity/kind claim: ignored', { kindClaim: typeof p.kind === 'string' ? p.kind.slice(0, 16) : typeof p.kind });
    if (p.kind !== undefined && p.kind !== 'tenant') throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' }); // no global credential from the broker
  }
  if (typeof p.orgId !== 'string' || !ORG_ID_RE.test(p.orgId)) throw new ApiError('VALIDATION_FAILED');
  const requestId = typeof p.requestId === 'string' ? p.requestId : 'x';
  return { credentials: await d.assumeTenant(p.orgId, sessionName(requestId)) };
}
