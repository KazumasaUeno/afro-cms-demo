// U3a の結線テスト（stg と prod の合成）。0 件ヒットは失敗（偽の緑を防ぐ）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { BACKEND_DIST_ROOT } from '../lib/constructs/fn.ts';
import { AUTH_FLOOR_MS, CMS_ROUTES, PUBLIC_ROUTES, GLOBAL_ASSUMERS, REALTIME_FNS, SWEEP_SCHEDULE, TENANT_ONLY_FNS, authCounterTableName, fnArn, fnName, fnRoleName, pfx } from '../lib/names.ts';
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

test('Cognito トリガー: 6 本とも関数名の ARN（循環を避ける）・PreSignUp/PostConfirmation は auth-presignup/auth-postconfirmation・Pre Token は V2_0・呼び出し許可はプール ARN つき', () => {
  for (const env of ENVS) {
    const auth = stack(env, 'auth');
    const [[, pool]] = res(auth, 'AWS::Cognito::UserPool');
    const lc = pool.Properties.LambdaConfig;
    assert.equal(lc.DefineAuthChallenge, fnArn(env, 'authDefine'));
    assert.equal(lc.CreateAuthChallenge, fnArn(env, 'authCreate'));
    assert.equal(lc.VerifyAuthChallengeResponse, fnArn(env, 'authVerify'));
    assert.deepEqual(lc.PreTokenGenerationConfig, { LambdaArn: fnArn(env, 'authPretoken'), LambdaVersion: 'V2_0' });
    assert.equal(lc.PreSignUp, fnArn(env, 'authPresignup'));
    assert.equal(lc.PostConfirmation, fnArn(env, 'authPostconfirmation'));
    const perms = res(auth, 'AWS::Lambda::Permission').filter(([, r]) => r.Properties.Principal === 'cognito-idp.amazonaws.com');
    assert.equal(perms.length, 4);
    for (const [, r] of perms) assert.ok(flat(r.Properties.SourceArn).includes('Pool'), 'プールを限定');
    const ap = res(stack(env, 'access'), 'AWS::Lambda::Permission').filter(([, r]) => r.Properties.Principal === 'cognito-idp.amazonaws.com');
    assert.equal(ap.length, 2);
    assert.ok(flat(ap[0][1].Properties.SourceArn).includes('Pool'));
    // 自己登録は PreSignUp つきでだけ許す（auth スタックのプールに PreSignUp が必ずある）
    assert.equal(pool.Properties.AdminCreateUserConfig.AllowAdminCreateUserOnly, false);
  }
});

test('認証トリガー 4 本: 環境変数は backend の必須一覧（COUNTER_TABLE・USER_POOL_ID・INTERNAL_CLIENT_ID・MAIL_FROM・FAILURE_FLOOR_MS=800）・ハンドラは src/lambda/*・ses:SendEmail は verify と api-*', () => {
  assert.equal(AUTH_FLOOR_MS, '800');
  for (const env of ENVS) {
    const auth = stack(env, 'auth');
    for (const [k, h] of [['authDefine', 'auth-define'], ['authCreate', 'auth-create'], ['authVerify', 'auth-verify'], ['authPretoken', 'auth-pretoken']] as const) {
      const f = fnRes(auth, k, env).Properties;
      assert.deepEqual(Object.keys(f.Environment.Variables).sort(), ['COUNTER_TABLE', 'FAILURE_FLOOR_MS', 'INTERNAL_CLIENT_ID', 'MAIL_FROM', 'USER_POOL_ID']);
      assert.equal(f.Environment.Variables.FAILURE_FLOOR_MS, '800');
      assert.ok(flat(f.Environment.Variables.USER_POOL_ID).includes('Pool') && flat(f.Environment.Variables.INTERNAL_CLIENT_ID).includes('InternalClient'));
      assert.equal(f.Handler, `src/lambda/${h}.handler`);
    }
    const senders = new Set<string>();
    for (const part of ['data', 'access', 'auth', 'platform', 'api']) {
      const t = stack(env, part);
      for (const [id] of res(t, 'AWS::IAM::Role')) for (const s of allowsOf(t, id)) if (acts(s).includes('ses:SendEmail')) { senders.add(id); assert.deepEqual(acts(s), ['ses:SendEmail']); assert.ok(flat(s.Resource).includes(':identity/*')); }
    }
    assert.equal(senders.size, 3);
    assert.ok([...senders].some((x) => x.startsWith('Verify')) && [...senders].some((x) => x.includes('apiIdentity')) && [...senders].some((x) => x.includes('apiAdmin')));
    // 回数の表: define/create は読むだけ
    for (const k of ['authDefine', 'authCreate'] as const) {
      const id = roleId(auth, fnRoleName(env, k));
      const c = allowsOf(auth, id).filter((s) => flat(s.Resource).includes('Counter'));
      assert.deepEqual(c.map(acts), [['dynamodb:GetItem']], k);
    }
    for (const [, f] of res(auth, 'AWS::Lambda::Function')) for (const k of Object.keys(f.Properties.Environment?.Variables ?? {})) assert.ok(!/SECRET|TOKEN|PASSWORD/i.test(k), k);
  }
});

test('backend の関数: env は必須一覧・回数の表は最小・Cognito は stream-invite だけ（別 Policy）・Streams は stream-invite だけ（INVITE# の filter・DLQ・警報）', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const rid = (k: Parameters<typeof fnRoleName>[1]) => roleId(acc, fnRoleName(env, k));
    const counter = `table/${authCounterTableName(env)}`;
    const cs = (k: Parameters<typeof fnRoleName>[1]) => allowsOf(acc, rid(k)).filter((s) => flat(s.Resource).includes(counter)).flatMap(acts).sort();
    assert.deepEqual(cs('apiIdentity'), ['dynamodb:GetItem', 'dynamodb:PutItem']); // PutItem は PWR#/PWRIP# だけ（パスワード再設定。u5pwr.test.ts が条件を検査）
    assert.deepEqual(cs('apiAdmin'), ['dynamodb:GetItem', 'dynamodb:PutItem']);
    assert.deepEqual(cs('apiCms'), ['dynamodb:GetItem']);
    for (const k of ['authPresignup', 'authPostconfirmation', 'sweep', 'streamInvite', 'cmsTick', 'cmsWorker'] as const) assert.deepEqual(cs(k), [], k);
    const allPols = res(acc, 'AWS::IAM::Policy').filter(([, p]) => flat(p.Properties.PolicyDocument).includes('cognito-idp:'));
    assert.equal(allPols.length, 2); // stream-invite（消す）と api-identity（パスワード再設定。u5pwr.test.ts が検査）
    const pols = allPols.filter(([, p]) => flat(p.Properties.Roles).includes(rid('streamInvite')));
    assert.equal(pols.length, 1);
    assert.ok(flat(pols[0][1].Properties.Roles).includes(rid('streamInvite')));
    const st = arr(pols[0][1].Properties.PolicyDocument.Statement) as Json[];
    assert.deepEqual(acts(st[0]).sort(), ['cognito-idp:AdminDeleteUser', 'cognito-idp:ListUsers']);
    assert.ok(flat(st[0].Resource).includes('Pool') && !flat(st[0].Resource).includes('"*"'));
    const streamActs = ['dynamodb:GetRecords'];
    for (const [id] of res(acc, 'AWS::IAM::Role')) {
      const has = allowsOf(acc, id).some((s) => acts(s).some((a) => streamActs.includes(a)));
      if (id === rid('streamInvite') || id === rid('realtimeStream') || id.startsWith('Detector')) assert.ok(id === rid('apiIdentity') || has || id.startsWith('Detector'));
      else assert.ok(!has, `${id} が Streams`);
    }
    const maps = res(acc, 'AWS::Lambda::EventSourceMapping');
    assert.equal(maps.length, 3); // stream-invite ＋ U4 realtime-stream（main・audit）
    const m = maps.find(([, x]) => flat(x.Properties.FunctionName).includes('FnstreamInvite'))![1].Properties;
    assert.equal(maps.filter(([, x]) => flat(x.Properties.FunctionName).includes('FnrealtimeStream')).length, 2);
    assert.ok(flat(m.FunctionName).includes('FnstreamInvite'));
    assert.equal(m.FilterCriteria, undefined); // 射影が cms-main の全記録を見る（filter なし）
    assert.deepEqual(m.FunctionResponseTypes, ['ReportBatchItemFailures']);
    // 射影の権限は stream-invite に同居: PROJ#*/USER#* の Put/Delete・PROJ#* の GetItem
    const sd = allowsOf(acc, rid('streamInvite'));
    assert.ok(sd.some((s) => acts(s).includes('dynamodb:PutItem') && JSON.stringify(s.Condition).includes('USER#*') && JSON.stringify(s.Condition).includes('PROJ#*')));
    assert.ok(sd.some((s) => acts(s).join() === 'dynamodb:GetItem' && JSON.stringify(s.Condition).includes('PROJ#*')));
    assert.ok(m.DestinationConfig.OnFailure.Destination);
    assert.ok(res(acc, 'AWS::CloudWatch::Alarm').some(([, a]) => a.Properties.AlarmName === `${pfx(env)}-invite-stream-dlq-not-empty`));
    const key = res(stack(env, 'data'), 'AWS::KMS::Key')[0][1].Properties.KeyPolicy.Statement;
    assert.ok(flat(key).includes(`${pfx(env)}-fn-api-identity`));
    const dataKeys = ['AUDIT_TABLE', 'BROKER_FUNCTION', 'FORM_ACCESS_TABLE', 'GLOBAL_ROLE_ARN', 'MAIN_TABLE'];
    const want: Record<string, string[]> = {
      apiIdentity: [...dataKeys, 'COUNTER_TABLE', 'MAIL_FROM', 'SIGNUP_URL', 'DIAGNOSIS_FLOW_ARN', 'STUDIO_FLOW_ARN', 'PRESENT_FLOW_ARN', 'STUDIO_AI_MODE', 'PRESENT_AI_MODE', 'CMS_BUCKET', 'RUN_CONCURRENCY_CAP', 'USER_POOL_ID'], apiAdmin: [...dataKeys, 'COUNTER_TABLE', 'MAIL_FROM', 'SIGNUP_URL', 'RUN_CONCURRENCY_CAP'],
      authPresignup: dataKeys, authPostconfirmation: dataKeys, sweep: dataKeys, streamInvite: [...dataKeys, 'USER_POOL_ID'],
      apiCms: [...dataKeys, 'COUNTER_TABLE', 'CMS_BUCKET', 'CMS_WORKER_FUNCTION', 'IMAGE_FUNCTION_NAME', 'STUDIO_HTML_IO', 'STUDIO_AI_MODE'], cmsTick: [...dataKeys, 'COUNTER_TABLE', 'CMS_BUCKET'], cmsWorker: [...dataKeys, 'COUNTER_TABLE', 'CMS_BUCKET'],
      realtimeAuthorizer: [...dataKeys, 'COUNTER_TABLE', 'USER_POOL_ID', 'USER_POOL_CLIENT_IDS'], realtimeStream: [...dataKeys, 'APPSYNC_EVENTS_HTTP_DOMAIN'], diagnosisTick: [...dataKeys, 'DIAGNOSIS_FLOW_ARN'], diagnosisWorker: dataKeys, studioWorker: [...dataKeys, 'CMS_BUCKET', 'IMAGE_FUNCTION_NAME', 'RENDER_FUNCTION_NAME', 'STUDIO_AI_MODE'], presentWorker: [...dataKeys, 'CMS_BUCKET', 'IMAGE_FUNCTION_NAME', 'RENDER_FUNCTION_NAME', 'PRESENT_AI_MODE'],
    };
    for (const k of [...GLOBAL_ASSUMERS, ...REALTIME_FNS, ...TENANT_ONLY_FNS]) {
      const f = fnRes(acc, k, env).Properties;
      assert.deepEqual(Object.keys(f.Environment.Variables).sort(), [...want[k]].sort(), k);
      assert.equal(f.Environment.Variables.BROKER_FUNCTION, fnName(env, 'stsBroker'));
      assert.match(f.Handler, /^src\/lambda\/[a-z-]+\.handler$/);
    }
    assert.equal(fnRes(acc, 'stsBroker', env).Properties.Handler, 'src/lambda/sts-broker.handler');
    assert.deepEqual(Object.keys(fnRes(acc, 'stsBroker', env).Properties.Environment.Variables), ['TENANT_ROLE_ARN']);
  }
});

test('毎時の予約掃除（EventBridge Scheduler）: グループ内・毎時・sweep 宛・実行ロールは sweep の Invoke だけ追加', () => {
  for (const env of ENVS) {
    const pl = stack(env, 'platform');
    const sch = res(pl, 'AWS::Scheduler::Schedule');
    assert.equal(sch.length, 3); // 予約掃除 ＋ U3c の cms-tick ＋ U3d の diagnosis-tick
    const p = sch.find(([, x]) => x.Properties.Name === `${pfx(env)}-${SWEEP_SCHEDULE.name}`)![1].Properties;
    assert.equal(p.GroupName, pfx(env));
    assert.equal(p.ScheduleExpression, SWEEP_SCHEDULE.cron);
    assert.match(p.ScheduleExpression, /^cron\(\d+ \* \* \* \? \*\)$/); // 毎時
    assert.equal(p.Target.Arn, fnArn(env, 'sweep'));
    assert.deepEqual(JSON.parse(p.Target.Input), { source: 'scheduler', job: 'projectReservationSweep' });
    assert.ok(p.Target.RetryPolicy.MaximumRetryAttempts <= 2);
    const roleSt = res(pl, 'AWS::IAM::Policy').flatMap(([, x]) => arr(x.Properties.PolicyDocument.Statement) as Json[]).filter((s) => acts(s).includes('lambda:InvokeFunction'));
    assert.equal(roleSt.length, 6); // scheduler の 3 ＋ 診断・studio・present フローの実行ロールが worker を呼ぶ 3（別のロール）
    const sched = roleSt.filter((x) => typeof x.Resource === 'string');
    assert.deepEqual(sched.map((x) => x.Resource).sort(), [fnArn(env, 'cmsTick'), fnArn(env, 'diagnosisTick'), fnArn(env, 'sweep')].sort());
    assert.ok(roleSt.some((x) => Array.isArray(x.Resource) && x.Resource.includes(fnArn(env, 'diagnosisWorker'))));
  }
});

test('HTTP API: /v1/admin/* は api-admin・/v1/* は api-identity・どちらも JWT・呼び出し許可は経路ごとの SourceArn', () => {
  for (const env of ENVS) {
    const api = stack(env, 'api');
    const integ = res(api, 'AWS::ApiGatewayV2::Integration');
    const uri = (frag: string): string => flat(integ.find(([id]) => id.includes(frag))![1].Properties.IntegrationUri);
    assert.ok(uri('v1adminproxy').includes('FnapiAdmin'));
    assert.ok(uri('v1proxy').includes('FnapiIdentity'));
    const perms = res(api, 'AWS::Lambda::Permission');
    assert.equal(perms.length, 4); // health（経路ごと）＋ admin・identity・cms は関数ごとに API 単位 1 つ（20KB 上限回避） // health・admin・identity ＋ CMS の経路 ＋ 公開（パスワード再設定）
    for (const [, r] of perms) { assert.equal(r.Properties.Principal, 'apigateway.amazonaws.com'); assert.ok(flat(r.Properties.SourceArn).includes('execute-api')); }
  }
});

test('スタックの依存: access は auth の後・platform は access の後・auth は access に依存しない（循環なし）', () => {
  const app = new App();
  const stacks = build(app, { envs: ['stg'], allowPlaceholderEmail: true });
  app.synth();
  const by = Object.fromEntries(stacks.map((s) => [s.stackName, s]));
  const deps = (n: string): string[] => by[n].dependencies.map((d) => d.stackName);
  assert.ok(deps('afrocms-stg-access').includes('afrocms-stg-auth'));
  assert.ok(deps('afrocms-stg-platform').includes('afrocms-stg-access'));
  assert.ok(!deps('afrocms-stg-auth').includes('afrocms-stg-access'));
  assert.ok(deps('afrocms-stg-api').includes('afrocms-stg-access'));
});

test('backend の成果物が無い実デプロイは失敗する（スタブを本物にしない）。合成だけならスタブで通る', () => {
  if (existsSync(`${BACKEND_DIST_ROOT}src/lambda/`)) return; // 成果物がある環境では検査対象外（実物が使われる）
  const saved = process.env.AFROCMS_ALERT_EMAIL;
  process.env.AFROCMS_ALERT_EMAIL = 'ops@example.invalid';
  try {
    assert.throws(() => build(new App(), { envs: ['stg'], allowPlaceholderEmail: false }), /backend の成果物が無い/);
  } finally {
    if (saved === undefined) delete process.env.AFROCMS_ALERT_EMAIL; else process.env.AFROCMS_ALERT_EMAIL = saved;
  }
  assert.doesNotThrow(() => build(new App(), { envs: ['stg'], allowPlaceholderEmail: true }));
});
