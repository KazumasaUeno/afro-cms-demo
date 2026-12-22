// Two credential types (REQ-AWS-305). The STS call itself is behind StsBrokerPort (the `sts-broker` Lambda in infra U1).
//  * tenant: AssumeRole with ONE session tag org={orgId} -> IAM LeadingKeys `T#${org}#*` + S3 t/{org}/
//  * global: shared items (USER#/INVITE#/SITEKEY#/ORG#/DOMAIN#/IDEM# + global indexes). Only GLOBAL_ASSUMERS functions.
import { ORG_ID_RE } from './keys.ts';
import { ApiError } from './errors.ts';
import type { Credentials, StsBrokerPort } from './ports.ts';

/** Mirrors infra/lib/names.ts GLOBAL_ASSUMERS (api-identity, api-admin). Keep in sync; a test pins the list. */
export const GLOBAL_ASSUMER_FUNCTIONS = ['api-identity', 'api-admin'] as const;

/** STS session name: [\w+=,.@-]{2,64}. Derived from the request id so CloudTrail ties credentials to a request. */
export function sessionName(requestId: string): string {
  const s = requestId.replace(/[^\w+=,.@-]/g, '-').slice(0, 56);
  return `req-${s || 'x'}`.slice(0, 64);
}

export interface CredentialProvider {
  tenant(orgId: string, requestId: string): Promise<Credentials>;
  global(callerFunction: string, requestId: string): Promise<Credentials>;
}

export function createCredentialProvider(broker: StsBrokerPort, opts: { globalAssumers?: readonly string[] } = {}): CredentialProvider {
  const allowed = opts.globalAssumers ?? GLOBAL_ASSUMER_FUNCTIONS;
  return {
    async tenant(orgId, requestId) {
      // orgId must come from the server-side tenant resolution (judge). Shape check = same condition IAM enforces (`org-?*`).
      if (!ORG_ID_RE.test(orgId)) throw new ApiError('INTERNAL');
      return broker.assume({ kind: 'tenant', orgId, sessionName: sessionName(requestId), tags: { org: orgId } });
    },
    async global(callerFunction, requestId) {
      if (!allowed.includes(callerFunction)) throw new ApiError('INTERNAL'); // programming error: a non-listed Lambda asked for global
      return broker.assume({ kind: 'global', caller: callerFunction, sessionName: sessionName(requestId) });
    },
  };
}
