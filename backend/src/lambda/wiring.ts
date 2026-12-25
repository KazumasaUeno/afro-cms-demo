// Composition root (untested glue: every decision lives in the modules it wires). Env keys are listed in the U3a report for infra.
// Tenant credentials: sts-broker Lambda (tenant only, #16). Global credentials: AssumeRole of GLOBAL_ROLE_ARN by the function's own role (@aws-sdk/client-sts is provided by the nodejs22 runtime).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { createLogger } from '../platform/redact.ts';
import type { Credentials } from '../platform/ports.ts';
import { dynamoCounterStore } from '../api/identity/adapters/counterDynamo.ts';
import { dynamoDataPort } from '../api/common/dynamoTx.ts';
import type { DataPort, DataPorts } from '../api/common/data.ts';
import type { AppDeps } from '../api/common/pipeline.ts';
import { HANDLERS } from '../api/handlers.ts';
import { sesMailer } from '../api/common/ses.ts';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { cognitoAdminPort, cognitoPasswordPort } from '../api/identity/adapters/cognitoAdmin.ts';
import { requireEnv as env } from '../platform/env.ts';

export const sink = (l: string): void => console.log(l);
const TABLES = () => ({ main: env('MAIN_TABLE'), audit: env('AUDIT_TABLE'), formAccess: env('FORM_ACCESS_TABLE') });

function portFrom(c: Credentials): DataPort {
  const raw = new DynamoDBClient({ region: process.env.AWS_REGION, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken } });
  return dynamoDataPort(DynamoDBDocumentClient.from(raw), TABLES());
}
const cache = new Map<string, { exp: number; port: DataPort }>();
async function cached(key: string, load: () => Promise<Credentials>): Promise<DataPort> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now() + 60_000) return hit.port;
  const c = await load();
  const port = portFrom(c);
  cache.set(key, { exp: c.expiration, port });
  return port;
}
/** DataPorts are synchronous in the handler API, so a port resolves its credential lazily on the first call. */
function lazy(key: string, load: () => Promise<Credentials>): DataPort {
  const p = () => cached(key, load);
  return { get: async (t, k) => (await p()).get(t, k), transact: async (o) => (await p()).transact(o), query: async (q) => (await p()).query(q) };
}
/** Tenant STS credential of one org from the broker Lambda (#16). Exported for adapters that need raw credentials (S3). */
export async function loadTenantCreds(orgId: string): Promise<Credentials> {
  const r = await new LambdaClient({}).send(new InvokeCommand({ FunctionName: env('BROKER_FUNCTION'), Payload: Buffer.from(JSON.stringify({ orgId, requestId: 'api' })) }));
  return (JSON.parse(Buffer.from(r.Payload ?? []).toString()) as { credentials: Credentials }).credentials;
}
export function dataPorts(): DataPorts {
  return {
    tenant: (orgId) => lazy(`t:${orgId}`, () => loadTenantCreds(orgId)),
    global: () => lazy('global', async () => {
      const sts = (await import('@aws-sdk/client-sts' as string)) as { STSClient: new (c: object) => { send(c: unknown): Promise<{ Credentials: { AccessKeyId: string; SecretAccessKey: string; SessionToken: string; Expiration: Date } }> }; AssumeRoleCommand: new (i: object) => unknown };
      const r = await new sts.STSClient({}).send(new sts.AssumeRoleCommand({ RoleArn: env('GLOBAL_ROLE_ARN'), RoleSessionName: `global-${process.env.AWS_LAMBDA_FUNCTION_NAME ?? 'fn'}`.slice(0, 64) }));
      return { accessKeyId: r.Credentials.AccessKeyId, secretAccessKey: r.Credentials.SecretAccessKey, sessionToken: r.Credentials.SessionToken, expiration: r.Credentials.Expiration.getTime() };
    }),
  };
}
export function appDeps(fn: string): AppDeps {
  const counter = dynamoCounterStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), env('COUNTER_TABLE'));
  return {
    now: () => Date.now(), log: (requestId) => createLogger(sink, { requestId, fn }), ports: dataPorts(), counter, handlers: HANDLERS,
    services: { ...(process.env.USER_POOL_ID ? { cognito: cognitoWithPassword() } : {}), mailer: sesMailer(new SESv2Client({}), { from: env('MAIL_FROM') }), signupUrl: env('SIGNUP_URL'), ...(process.env.AFRO_ORG_ID ? { afroOrgId: process.env.AFRO_ORG_ID } : {}) },
  };
}

function cognitoWithPassword(): NonNullable<AppDeps['services']['cognito']> {
  const c = new CognitoIdentityProviderClient({}), cfg = { userPoolId: env('USER_POOL_ID') };
  return { ...cognitoAdminPort(c, cfg), ...cognitoPasswordPort(c, cfg) };
}
