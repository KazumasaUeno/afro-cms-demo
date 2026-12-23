// U3a の結線テスト（stg と prod の合成）。0 件ヒットは失敗（偽の緑を防ぐ）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { BACKEND_DIST_ROOT } from '../lib/constructs/fn.ts';
import { AUTH_FLOOR_MS, SWEEP_SCHEDULE, authCounterTableName, fnArn, fnName, fnRoleName, pfx } from '../lib/names.ts';
import type { AppEnv } from '../lib/names.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ENVS: AppEnv[] = ['stg', 'prod'];
const T: Record<string, Json> = (() => {
  const app = new App();
  const stacks = build(app, { envs: ['stg', 'prod'], allowPlaceholderEmail: true, includeProdApp: true });
  return Object.fromEntries(stacks.map((s) => [s.stackName, Template.fromStack(s).toJSON()]));
})();
const stack = (env: AppEnv, part: string): Json => T[`${pfx(env)}-${part}`];
const res = (t: Json, type: string): [string, Json][] => Object.entries<Json>(t.Resources).filter(([, r]) => r.Type === type);
const arr = (x: unknown): unknown[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const flat = (x: unknown): string => JSON.stringify(x);
const roleId = (t: Json, name: string): string => {
  for (const [id, r] of res(t, 'AWS::IAM::Role')) if (r.Properties.RoleName === name) return id;
  throw new Error(name);
};
/** 関数ロールが持つ Allow 文（インライン＋ AWS::IAM::Policy）を集める。 */
function allowsOf(t: Json, role: string): Json[] {
  const out: Json[] = [];
  for (const [id, r] of res(t, 'AWS::IAM::Role')) if (id === role) for (const p of arr(r.Properties.Policies) as Json[]) out.push(...(arr(p.PolicyDocument.Statement) as Json[]));
  for (const [, p] of res(t, 'AWS::IAM::Policy')) if (flat(p.Properties.Roles).includes(`"${role}"`)) out.push(...(arr(p.Properties.PolicyDocument.Statement) as Json[]));
  return out.filter((s) => s.Effect === 'Allow');
}
const acts = (s: Json): string[] => arr(s.Action).map(String);
const fnRes = (t: Json, key: Parameters<typeof fnName>[1], env: AppEnv): Json => {
  const f = res(t, 'AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName(env, key));
  assert.ok(f, `${key} が無い`);
  return f[1];
};

test('Cognito トリガー: 6 本とも関数名の ARN（循環を避ける）・PreSignUp/PostConfirmation は api-identity・Pre Token は V2_0・呼び出し許可はプール ARN つき', () => {
  for (const env of ENVS) {
    const auth = stack(env, 'auth');
    const [[, pool]] = res(auth, 'AWS::Cognito::UserPool');
    const lc = pool.Properties.LambdaConfig;
    assert.equal(lc.DefineAuthChallenge, fnArn(env, 'authDefine'));
    assert.equal(lc.CreateAuthChallenge, fnArn(env, 'authCreate'));
    assert.equal(lc.VerifyAuthChallengeResponse, fnArn(env, 'authVerify'));
    assert.deepEqual(lc.PreTokenGenerationConfig, { LambdaArn: fnArn(env, 'authPretoken'), LambdaVersion: 'V2_0' });
    assert.equal(lc.PreSignUp, fnArn(env, 'apiIdentity'));
    assert.equal(lc.PostConfirmation, fnArn(env, 'apiIdentity'));
    const perms = res(auth, 'AWS::Lambda::Permission').filter(([, r]) => r.Properties.Principal === 'cognito-idp.amazonaws.com');
    assert.equal(perms.length, 4);
    for (const [, r] of perms) assert.ok(flat(r.Properties.SourceArn).includes('Pool'), 'プールを限定');
    const ap = res(stack(env, 'access'), 'AWS::Lambda::Permission').filter(([, r]) => r.Properties.Principal === 'cognito-idp.amazonaws.com');
    assert.equal(ap.length, 1);
    assert.ok(flat(ap[0][1].Properties.SourceArn).includes('Pool'));
    // 自己登録は PreSignUp つきでだけ許す（auth スタックのプールに PreSignUp が必ずある）
    assert.equal(pool.Properties.AdminCreateUserConfig.AllowAdminCreateUserOnly, false);
  }
});

test('確かめ Lambda: 環境変数（COUNTER_TABLE・USER_POOL_ID・INTERNAL_CLIENT_ID・FLOOR_MS=800）・ses:SendEmail は verify だけ', () => {
  assert.equal(AUTH_FLOOR_MS, '800');
  for (const env of ENVS) {
    const auth = stack(env, 'auth');
    const v = fnRes(auth, 'authVerify', env).Properties.Environment.Variables;
    assert.deepEqual(Object.keys(v).sort(), ['COUNTER_TABLE', 'FLOOR_MS', 'INTERNAL_CLIENT_ID', 'USER_POOL_ID']);
    assert.equal(v.FLOOR_MS, '800');
    assert.ok(flat(v.USER_POOL_ID).includes('Pool') && flat(v.INTERNAL_CLIENT_ID).includes('InternalClient'));
    assert.ok(flat(v.COUNTER_TABLE).includes('Counter'));
    let senders = 0;
    for (const part of ['data', 'access', 'auth', 'platform', 'api']) {
      const t = stack(env, part);
      for (const [id] of res(t, 'AWS::IAM::Role')) {
        for (const s of allowsOf(t, id)) if (acts(s).includes('ses:SendEmail')) {
          senders++;
          assert.ok(id.startsWith('Verify'), `${id} が ses:SendEmail`);
          assert.deepEqual(acts(s), ['ses:SendEmail']);
          assert.ok(flat(s.Resource).includes(':identity/*'));
        }
      }
    }
    assert.equal(senders, 1);
    // 他の関数に env の秘密を渡さない（鍵・トークン系の名前なし）
    for (const [, f] of res(auth, 'AWS::Lambda::Function')) for (const k of Object.keys(f.Properties.Environment?.Variables ?? {})) assert.ok(!/SECRET|TOKEN|PASSWORD|KEY/i.test(k), k);
  }
});

test('api-identity / api-admin: 回数の表は GetItem/UpdateItem だけ・Cognito の権限は別 Policy（プール ARN）・Streams は api-identity だけ・INVITE# の filter・DLQ と警報', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const idRole = roleId(acc, fnRoleName(env, 'apiIdentity'));
    const adRole = roleId(acc, fnRoleName(env, 'apiAdmin'));
    const counter = `table/${authCounterTableName(env)}`;
    for (const r of [idRole, adRole]) {
      const c = allowsOf(acc, r).filter((s) => flat(s.Resource).includes(counter));
      assert.equal(c.length, 1, r);
      assert.deepEqual(acts(c[0]).sort(), ['dynamodb:GetItem', 'dynamodb:UpdateItem']);
    }
    // Cognito: api-identity だけ・別の Policy・AdminGetUser/AdminDeleteUser だけ・プール ARN
    const pols = res(acc, 'AWS::IAM::Policy').filter(([, p]) => flat(p.Properties.PolicyDocument).includes('cognito-idp:'));
    assert.equal(pols.length, 1);
    assert.ok(flat(pols[0][1].Properties.Roles).includes(idRole));
    const st = arr(pols[0][1].Properties.PolicyDocument.Statement) as Json[];
    assert.deepEqual(acts(st[0]).sort(), ['cognito-idp:AdminDeleteUser', 'cognito-idp:AdminGetUser']);
    assert.ok(flat(st[0].Resource).includes('Pool') && !flat(st[0].Resource).includes('"*"'));
    // Streams: api-identity だけ（api-admin・他は無し）
    const streamActs = ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:ListStreams'];
    for (const [id] of res(acc, 'AWS::IAM::Role')) {
      const has = allowsOf(acc, id).some((s) => acts(s).some((a) => streamActs.includes(a)) && flat(s.Resource).includes('stream'));
      if (id === idRole || id.startsWith('Detector')) continue;
      assert.ok(!has || id.startsWith('Projection') === false, `${id} が Streams`);
    }
    assert.ok(allowsOf(acc, idRole).some((s) => acts(s).includes('dynamodb:GetRecords')));
    assert.ok(!allowsOf(acc, adRole).some((s) => acts(s).includes('dynamodb:GetRecords')));
    const maps = res(acc, 'AWS::Lambda::EventSourceMapping');
    assert.equal(maps.length, 1);
    const m = maps[0][1].Properties;
    assert.ok(flat(m.FunctionName).includes('FnapiIdentity'));
    assert.deepEqual(JSON.parse(m.FilterCriteria.Filters[0].Pattern), { dynamodb: { Keys: { PK: { S: [{ prefix: 'INVITE#' }] } } } });
    assert.ok(m.DestinationConfig.OnFailure.Destination, '失敗の行き先（DLQ）');
    assert.ok(res(acc, 'AWS::CloudWatch::Alarm').some(([, a]) => a.Properties.AlarmName === `${pfx(env)}-invite-stream-dlq-not-empty`));
    // 鍵の使用者に api-identity を足している（Streams の復号）
    const key = res(stack(env, 'data'), 'AWS::KMS::Key')[0][1].Properties.KeyPolicy.Statement;
    assert.ok(flat(key).includes(`${pfx(env)}-fn-api-identity`));
    // api の関数の env
    for (const k of ['apiIdentity', 'apiAdmin'] as const) {
      const v = fnRes(acc, k, env).Properties.Environment.Variables;
      assert.deepEqual(Object.keys(v).sort(), ['COUNTER_TABLE', 'STS_BROKER_GLOBAL_FN', 'STS_BROKER_TENANT_FN', 'USER_POOL_ID']);
      assert.equal(v.STS_BROKER_TENANT_FN, fnName(env, 'stsBrokerTenant'));
      assert.equal(v.STS_BROKER_GLOBAL_FN, fnName(env, 'stsBrokerGlobal'));
    }
  }
});

test('毎時の予約掃除（EventBridge Scheduler）: グループ内・毎時・api-admin 宛・実行ロールは api-admin の Invoke だけ追加', () => {
  for (const env of ENVS) {
    const pl = stack(env, 'platform');
    const sch = res(pl, 'AWS::Scheduler::Schedule');
    assert.equal(sch.length, 1);
    const p = sch[0][1].Properties;
    assert.equal(p.GroupName, pfx(env));
    assert.equal(p.ScheduleExpression, SWEEP_SCHEDULE.cron);
    assert.match(p.ScheduleExpression, /^cron\(\d+ \* \* \* \? \*\)$/); // 毎時
    assert.equal(p.Target.Arn, fnArn(env, 'apiAdmin'));
    assert.deepEqual(JSON.parse(p.Target.Input), { source: 'scheduler', job: 'projectReservationSweep' });
    assert.ok(p.Target.RetryPolicy.MaximumRetryAttempts <= 2);
    const roleSt = res(pl, 'AWS::IAM::Policy').flatMap(([, x]) => arr(x.Properties.PolicyDocument.Statement) as Json[]).filter((s) => acts(s).includes('lambda:InvokeFunction'));
    assert.equal(roleSt.length, 1);
    assert.equal(roleSt[0].Resource, fnArn(env, 'apiAdmin'));
  }
});

test('HTTP API: /v1/admin/* は api-admin・/v1/* は api-identity・どちらも JWT・呼び出し許可は経路ごとの SourceArn', () => {
  for (const env of ENVS) {
    const api = stack(env, 'api');
    const integ = res(api, 'AWS::ApiGatewayV2::Integration');
    const uri = (frag: string): string => flat(integ.find(([id]) => id.includes(frag))![1].Properties.IntegrationUri);
    assert.ok(uri('ANYv1adminproxy').includes('FnapiAdmin'));
    assert.ok(uri('ANYv1proxy').includes('FnapiIdentity'));
    const perms = res(api, 'AWS::Lambda::Permission');
    assert.equal(perms.length, 3);
    for (const [, r] of perms) { assert.equal(r.Properties.Principal, 'apigateway.amazonaws.com'); assert.ok(flat(r.Properties.SourceArn).includes('/v1/')); }
  }
});

test('スタックの依存: access は auth の後・platform は access の後・auth は access に依存しない（循環なし）', () => {
  const app = new App();
  const stacks = build(app, { envs: ['stg'], allowPlaceholderEmail: true });
  const by = Object.fromEntries(stacks.map((s) => [s.stackName, s]));
  const deps = (n: string): string[] => by[n].dependencies.map((d) => d.stackName);
  assert.ok(deps('afrocms-stg-access').includes('afrocms-stg-auth'));
  assert.ok(deps('afrocms-stg-platform').includes('afrocms-stg-access'));
  assert.ok(!deps('afrocms-stg-auth').includes('afrocms-stg-access'));
  assert.ok(deps('afrocms-stg-api').includes('afrocms-stg-access'));
});

test('backend の成果物が無い実デプロイは失敗する（スタブを本物にしない）。合成だけならスタブで通る', () => {
  if (existsSync(`${BACKEND_DIST_ROOT}auth-define/`)) return; // 成果物がある環境では検査対象外（実物が使われる）
  const saved = process.env.AFROCMS_ALERT_EMAIL;
  process.env.AFROCMS_ALERT_EMAIL = 'ops@example.invalid';
  try {
    assert.throws(() => build(new App(), { envs: ['stg'], allowPlaceholderEmail: false }), /backend の成果物が無い/);
  } finally {
    if (saved === undefined) delete process.env.AFROCMS_ALERT_EMAIL; else process.env.AFROCMS_ALERT_EMAIL = saved;
  }
  assert.doesNotThrow(() => build(new App(), { envs: ['stg'], allowPlaceholderEmail: true }));
});

test('仲介 Lambda のコード: 会社用は org タグ付き・全社共通は入力から素性を受けない・資格情報をログに出さない', () => {
  const t = readFileSync(new URL('../lambda-src/sts-broker-tenant/index.mjs', import.meta.url), 'utf8');
  const g = readFileSync(new URL('../lambda-src/sts-broker-global/index.mjs', import.meta.url), 'utf8');
  assert.ok(t.includes("Key: 'org'") && t.includes('TENANT_ROLE_ARN') && !t.includes('GLOBAL_ROLE_ARN'));
  assert.ok(g.includes('GLOBAL_ROLE_ARN') && !g.includes('TENANT_ROLE_ARN') && !g.includes('Tags:') && !g.includes('caller'));
  for (const c of [t, g]) assert.ok(!/console\.(log|info|debug)/.test(c));
});
