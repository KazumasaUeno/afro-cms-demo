// U4 / U3d の結線（SEC M4）。AppSync は 3 つの名前空間・購読は本物の認可 Lambda・発行は IAM・発行できるのは signal の役だけ。0 件ヒットは失敗。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { GLOBAL_ASSUMERS, REALTIME_FNS, REALTIME_NAMESPACES, diagnosisFlowArn, fnArn, fnRoleName, pfx, realtimeGlobalRoleName } from '../lib/names.ts';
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
const roleIdOf = (t: Json, name: string): string => { const r = res(t, 'AWS::IAM::Role').find(([, x]) => x.Properties.RoleName === name); assert.ok(r, name); return r![0]; };
/** 関数ロールの Allow 文（インライン＋付随ポリシー） */
function allows(t: Json, role: string): Json[] {
  const out: Json[] = [];
  for (const [id, r] of res(t, 'AWS::IAM::Role')) if (id === role) for (const p of arr(r.Properties.Policies) as Json[]) out.push(...(arr(p.PolicyDocument.Statement) as Json[]));
  for (const [, p] of res(t, 'AWS::IAM::Policy')) if (flat(p.Properties.Roles).includes(`"${role}"`)) out.push(...(arr(p.Properties.PolicyDocument.Statement) as Json[]));
  return out.filter((s) => s.Effect === 'Allow');
}
const acts = (s: Json): string[] => arr(s.Action).map(String);

test('SEC M4: AppSync は名前空間 internal/customer/user の 3 つ・購読は LAMBDA（スタブでなく realtime-authorizer）・発行は IAM・既定も同じ', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const api = res(acc, 'AWS::AppSync::Api');
    assert.equal(api.length, 1);
    const ec = api[0][1].Properties.EventConfig;
    assert.deepEqual(ec.DefaultPublishAuthModes, [{ AuthType: 'AWS_IAM' }]);
    assert.deepEqual(ec.DefaultSubscribeAuthModes, [{ AuthType: 'AWS_LAMBDA' }]);
    assert.deepEqual(ec.ConnectionAuthModes, [{ AuthType: 'AWS_LAMBDA' }]);
    assert.ok(flat(ec.AuthProviders).includes('FnrealtimeAuthorizer'), '認可 Lambda は realtime-authorizer');
    const ns = res(acc, 'AWS::AppSync::ChannelNamespace');
    assert.deepEqual(ns.map(([, r]) => r.Properties.Name).sort(), [...REALTIME_NAMESPACES].sort());
    for (const [, r] of ns) {
      assert.deepEqual(r.Properties.SubscribeAuthModes, [{ AuthType: 'AWS_LAMBDA' }], r.Properties.Name);
      assert.deepEqual(r.Properties.PublishAuthModes, [{ AuthType: 'AWS_IAM' }], r.Properties.Name);
    }
    // 認可 Lambda の関数は backend の本物（ハンドラ）
    const f = res(acc, 'AWS::Lambda::Function').find(([, x]) => x.Properties.FunctionName === `${pfx(env)}-fn-realtime-authorizer`)![1].Properties;
    assert.equal(f.Handler, 'src/lambda/realtime-authorizer.handler');
    assert.equal(f.Timeout, 10);
    assert.ok(f.Environment.Variables.USER_POOL_CLIENT_IDS && f.Environment.Variables.USER_POOL_ID);
  }
});

test('SEC M4: appsync:EventPublish を持つのは realtime-stream の役だけ・資源は 3 つの名前空間の ARN だけ（API 全体でも * でもない）', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const holders: string[] = [];
    for (const part of ['data', 'access', 'auth', 'platform', 'api']) {
      const t = stack(env, part);
      for (const [id] of res(t, 'AWS::IAM::Role')) for (const s of allows(t, id)) if (acts(s).some((a) => a.startsWith('appsync:'))) holders.push(`${part}:${id}`);
    }
    assert.deepEqual(holders.length, 1, flat(holders));
    const sid = roleIdOf(acc, fnRoleName(env, 'realtimeStream'));
    const st = allows(acc, sid).filter((s) => acts(s).some((a) => a.startsWith('appsync:')));
    assert.equal(st.length, 1);
    assert.deepEqual(acts(st[0]), ['appsync:EventPublish']);
    const rs = arr(st[0].Resource);
    assert.equal(rs.length, REALTIME_NAMESPACES.length);
    for (const ns of REALTIME_NAMESPACES) assert.ok(rs.some((r) => flat(r).includes(`/channelNamespace/${ns}`)), ns);
    for (const r of rs) assert.ok(!flat(r).includes('*'));
  }
});

test('SEC M4: authorizer / stream の役は共有の global-data に入らない（GLOBAL_ASSUMERS 外）・専用の読み取りロールは GetItem のみ（USER#・PROJ#）で信頼は 2 本だけ', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    for (const k of REALTIME_FNS) assert.ok(!(GLOBAL_ASSUMERS as string[]).includes(k), k);
    const shared = res(acc, 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `${pfx(env)}-global-data`)![1];
    for (const k of REALTIME_FNS) assert.ok(!flat(shared.Properties.AssumeRolePolicyDocument).includes(roleIdOf(acc, fnRoleName(env, k))), `${k} が共有ロールの信頼に居る`);
    const rg = res(acc, 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === realtimeGlobalRoleName(env))![1];
    const trust = flat(rg.Properties.AssumeRolePolicyDocument);
    for (const k of REALTIME_FNS) assert.ok(trust.includes(roleIdOf(acc, fnRoleName(env, k))), `${k} が信頼に無い`);
    assert.equal((arr(rg.Properties.AssumeRolePolicyDocument.Statement.flatMap?.((s: Json) => arr(s.Principal?.AWS)) ?? [])).length, REALTIME_FNS.length);
    const pol = (arr(rg.Properties.Policies) as Json[])[0].PolicyDocument.Statement as Json[];
    const allowsOnly = pol.filter((s) => s.Effect === 'Allow' && !flat(s.Resource).includes('Key'));
    assert.equal(allowsOnly.length, 1);
    assert.deepEqual(acts(allowsOnly[0]), ['dynamodb:GetItem']);
    assert.deepEqual(allowsOnly[0].Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'], ['USER#*', 'PROJ#*']);
    assert.ok(pol.some((s) => s.Effect === 'Deny' && flat(s.Condition).includes('T#*')));
    // 各役の「引き受け」先は専用ロールだけ（共有の global-data は引き受けない）
    for (const k of REALTIME_FNS) {
      const asm = allows(acc, roleIdOf(acc, fnRoleName(env, k))).filter((s) => acts(s).includes('sts:AssumeRole'));
      assert.equal(asm.length, 1, k);
      assert.ok(flat(asm[0].Resource).includes(realtimeGlobalRoleName(env)) || flat(asm[0].Resource).includes(`${pfx(env)}-realtime-global`), k);
    }
  }
});

test('SEC M4: authorizer の役は DynamoDB に GetItem だけ（認証の回数表）・stream の役は表への直接の権限なし（Streams 読み取りと KMS のみ）', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const a = allows(acc, roleIdOf(acc, fnRoleName(env, 'realtimeAuthorizer')));
    const ddb = a.filter((s) => acts(s).some((x) => x.startsWith('dynamodb:')));
    assert.deepEqual(ddb.flatMap(acts), ['dynamodb:GetItem']);
    assert.ok(flat(ddb[0].Resource).includes('auth-counter') || flat(ddb[0].Resource).includes('Counter'));
    const s = allows(acc, roleIdOf(acc, fnRoleName(env, 'realtimeStream')));
    const sd = s.flatMap((x) => acts(x)).filter((x) => x.startsWith('dynamodb:')).sort();
    // 監査の射影を同居（cms-audit の 3 本目の読み手を作らない）: Streams 4 つ ＋ PROJ#* だけの GetItem/PutItem/DeleteItem（USER#・T# には届かない）
    assert.deepEqual(sd, ['dynamodb:DeleteItem', 'dynamodb:DescribeStream', 'dynamodb:GetItem', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:ListStreams', 'dynamodb:PutItem']);
    for (const x of s.filter((y) => acts(y).some((a) => ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'].includes(a)))) {
      assert.deepEqual(x.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'], ['PROJ#*'], flat(x));
      assert.equal(x.Condition.Null['dynamodb:LeadingKeys'], 'false');
    }
    assert.ok(!s.some((y) => acts(y).includes('dynamodb:Query') || acts(y).includes('dynamodb:Scan')));
    for (const x of [...a, ...s]) assert.ok(!acts(x).includes('*') && !acts(x).some((y) => y.endsWith(':*')), flat(x));
  }
});

test('U4: signal は cms-main と cms-audit の Streams（ReportBatchItemFailures・DLQ・警報）・U3d: 診断フロー・毎日 JST 7:00 の tick・worker は会社用だけ', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const maps = res(acc, 'AWS::Lambda::EventSourceMapping').filter(([, m]) => flat(m.Properties.FunctionName).includes('FnrealtimeStream'));
    assert.equal(maps.length, 2);
    for (const [, m] of maps) { assert.deepEqual(m.Properties.FunctionResponseTypes, ['ReportBatchItemFailures']); assert.ok(m.Properties.DestinationConfig.OnFailure.Destination); }
    assert.ok(res(acc, 'AWS::CloudWatch::Alarm').some(([, a]) => a.Properties.AlarmName === `${pfx(env)}-realtime-stream-dlq-not-empty`));
    const pl = stack(env, 'platform');
    const sm = res(pl, 'AWS::StepFunctions::StateMachine').find(([, m]) => m.Properties.StateMachineName === `${pfx(env)}-diagnosis-flow`);
    assert.ok(sm);
    const def = flat(sm![1].Properties.DefinitionString);
    for (const s of ['start', 'run', 'pdf', 'fail']) assert.ok(def.includes(`"step\\":\\"${s}\\"`) || def.includes(`\\"step\\":\\"${s}\\"`) || def.includes(`${s}`), s);
    assert.ok(def.includes('States.ALL'), 'Catch');
    const sch = res(pl, 'AWS::Scheduler::Schedule').find(([, x]) => x.Properties.Name === `${pfx(env)}-diagnosis-tick`)![1].Properties;
    assert.equal(sch.ScheduleExpression, 'cron(0 7 * * ? *)');
    assert.equal(sch.ScheduleExpressionTimezone, 'Asia/Tokyo');
    assert.equal(sch.Target.Arn, fnArn(env, 'diagnosisTick'));
    // 開始できるのは tick と api-identity の 2 本だけ・資源は診断フロー 1 本
    const starters: string[] = [];
    for (const [id] of res(acc, 'AWS::IAM::Role')) for (const s of allows(acc, id)) if (acts(s).includes('states:StartExecution') && !flat(s.Resource).includes('-studio-flow')) { starters.push(id); assert.equal(flat(s.Resource), JSON.stringify(diagnosisFlowArn(env))); }
    assert.equal(starters.length, 2);
    // worker: 全社共通を引き受けない
    const w = allows(acc, roleIdOf(acc, fnRoleName(env, 'diagnosisWorker')));
    assert.ok(!w.some((s) => acts(s).includes('sts:AssumeRole')));
  }
});
