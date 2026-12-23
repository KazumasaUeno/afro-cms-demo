// Lambda entry: sts-broker. Handler: sts-broker.handler. Env: TENANT_ROLE_ARN. Tenant credentials only (#16).
import { createLogger } from '../platform/redact.ts';
import { brokerHandle } from '../api/broker/broker.ts';
import type { BrokerPayload } from '../api/broker/broker.ts';

export const handler = async (p: BrokerPayload) => {
  const sts = (await import('@aws-sdk/client-sts' as string)) as { STSClient: new (c: object) => { send(c: unknown): Promise<{ Credentials: { AccessKeyId: string; SecretAccessKey: string; SessionToken: string; Expiration: Date } }> }; AssumeRoleCommand: new (i: object) => unknown };
  return brokerHandle({
    log: createLogger((l) => console.log(l), { requestId: typeof p.requestId === 'string' ? p.requestId : 'broker', fn: 'sts-broker' }),
    assumeTenant: async (orgId, sessionName) => {
      const r = await new sts.STSClient({}).send(new sts.AssumeRoleCommand({ RoleArn: process.env.TENANT_ROLE_ARN, RoleSessionName: sessionName, DurationSeconds: 900, Tags: [{ Key: 'org', Value: orgId }] }));
      return { accessKeyId: r.Credentials.AccessKeyId, secretAccessKey: r.Credentials.SecretAccessKey, sessionToken: r.Credentials.SessionToken, expiration: r.Credentials.Expiration.getTime() };
    },
  }, p);
};
