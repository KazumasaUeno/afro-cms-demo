// U3e part 2（studio / present フロー・worker・api-identity の開始権限・S3 の work 置き場）。0 件ヒットは失敗。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { TENANT_BROKER_INVOKERS, GLOBAL_ASSUMERS, TENANT_ONLY_FNS, fnArn, assetsBucketName, fnName, fnRoleName, pfx, presentFlowArn, presentFlowName, studioFlowArn, studioFlowName } from '../lib/names.ts';
import type { AppEnv } from '../lib/names.ts';
import { PRESENT_MAP_CONCURRENCY, STUDIO_MAP_CONCURRENCY } from '../lib/constructs/worker-flows.ts';
import { tenantStatements } from '../lib/policies/data-access.ts';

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
const flat = (x: unknown): string => JSON.stringify(x);
const arr = (x: unknown): unknown[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const asl = (env: AppEnv, name: string): Json => {
  const sm = res(stack(env, 'platform'), 'AWS::StepFunctions::StateMachine').find(([, r]) => r.Properties.StateMachineName === name);
  assert.ok(sm, `${name} が無い`);
  const d = sm[1].Properties.DefinitionString;
  const text = typeof d === 'string' ? d : (d['Fn::Join'][1] as unknown[]).map((x) => (typeof x === 'string' ? x : '<REF>')).join('');
  return JSON.parse(text);
};
/** ネストした Map の中も含めて全状態を集める */
const allStates = (def: Json): [string, Json][] => Object.entries<Json>(def.States).flatMap(([n, s]) => [[n, s] as [string, Json], ...(s.ItemProcessor ? allStates(s.ItemProcessor) : [])]);
const tasksOf = (def: Json): [string, Json][] => allStates(def).filter(([, s]) => s.Type === 'Task');
const pl = (s: Json): Json => s.Parameters.Payload ?? s.Parameters; // payloadResponseOnly は Parameters がそのまま入力
const stepOf = (s: Json): string => pl(s).step;

test('worker 2 本: 15 分・tenant 専用（全社共通を引き受けない）・仲介役を呼べる・image と render だけ呼べる・AI は off・render/image 名が入る', () => {
  for (const env of ENVS) {
    for (const k of ['studioWorker', 'presentWorker'] as const) {
      assert.ok(TENANT_ONLY_FNS.includes(k) && TENANT_BROKER_INVOKERS.includes(k) && !GLOBAL_ASSUMERS.includes(k), k);
      const f = res(stack(env, 'access'), 'AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName(env, k));
      assert.ok(f, k);
      assert.equal(f[1].Properties.Timeout, 900); assert.deepEqual(f[1].Properties.Architectures, ['arm64']);
      const v = f[1].Properties.Environment.Variables;
      assert.equal(v[k === 'studioWorker' ? 'STUDIO_AI_MODE' : 'PRESENT_AI_MODE'], 'off');
      assert.equal(v.IMAGE_FUNCTION_NAME, fnName(env, 'image')); assert.equal(v.RENDER_FUNCTION_NAME, fnName(env, 'render'));
      assert.ok(!f[1].Properties.VpcConfig);
      assert.equal(v.CMS_BUCKET, assetsBucketName(env)); assert.ok(v.BROKER_FUNCTION);
      const role = res(stack(env, 'access'), 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === fnRoleName(env, k))![0];
      const stmts = res(stack(env, 'access'), 'AWS::IAM::Policy').filter(([, p]) => flat(p.Properties.Roles).includes(role)).flatMap(([, p]) => arr(p.Properties.PolicyDocument.Statement) as Json[]);
      const inv = stmts.filter((s) => arr(s.Action).includes('lambda:InvokeFunction'));
      assert.ok(inv.some((s) => flat(s.Resource).includes(fnName(env, 'render')) && flat(s.Resource).includes(fnName(env, 'image'))));
      assert.ok(inv.some((s) => flat(s.Resource).includes(fnName(env, 'stsBroker'))));
      assert.ok(!stmts.some((s) => arr(s.Action).includes('sts:AssumeRole')), '全社共通ロールを引き受けない');
      assert.ok(!stmts.some((s) => arr(s.Action).some((a) => /^(dynamodb|s3|kms|secretsmanager):/.test(a as string))), 'データ・Secret の直接権限なし');
    }
  }
});

test('api-identity: 2 つのフローの ARN（env）と states:StartExecution はその 2 本だけ。他の関数は開始できない', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const f = res(acc, 'AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName(env, 'apiIdentity'))![1];
    assert.equal(f.Properties.Environment.Variables.RUN_CONCURRENCY_CAP, '3'); assert.equal(f.Properties.Environment.Variables.CMS_BUCKET, assetsBucketName(env));
    assert.equal(f.Properties.Environment.Variables.STUDIO_FLOW_ARN, studioFlowArn(env)); assert.equal(f.Properties.Environment.Variables.PRESENT_FLOW_ARN, presentFlowArn(env));
    const starts = res(acc, 'AWS::IAM::Policy').flatMap(([, p]) => (arr(p.Properties.PolicyDocument.Statement) as Json[]).filter((s) => arr(s.Action).includes('states:StartExecution')).map((s) => ({ roles: flat(p.Properties.Roles), res: flat(s.Resource) })));
    const mine = starts.filter((s) => s.res.includes(studioFlowName(env)) || s.res.includes(presentFlowName(env)));
    assert.equal(mine.length, 1); assert.ok(mine[0].res.includes(studioFlowName(env)) && mine[0].res.includes(presentFlowName(env)));
    const role = res(acc, 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === fnRoleName(env, 'apiIdentity'))![0];
    assert.ok(mine[0].roles.includes(role));
  }
});

test('studio フロー: brief → Map(variants, 3) generate → finish。全 task が Catch→fail・Retry は Lambda サービス例外 1 回だけ・1800 秒・Standard', () => {
  for (const env of ENVS) {
    const d = asl(env, studioFlowName(env));
    assert.equal(d.TimeoutSeconds, 1800);
    const sm = res(stack(env, 'platform'), 'AWS::StepFunctions::StateMachine').find(([, r]) => r.Properties.StateMachineName === studioFlowName(env))![1];
    assert.equal(sm.Properties.StateMachineType, 'STANDARD');
    const states = allStates(d);
    const map = states.find(([, s]) => s.Type === 'Map')![1];
    assert.equal(map.MaxConcurrency, STUDIO_MAP_CONCURRENCY); assert.equal(map.ItemsPath, '$.envelope.payload.variants');
    assert.equal(STUDIO_MAP_CONCURRENCY, 3);
    const steps = tasksOf(d).map(([, s]) => stepOf(s));
    assert.deepEqual(steps.filter((s) => s !== 'fail').sort(), ['brief', 'finish', 'generate']);
    assert.ok(steps.filter((s) => s === 'fail').length >= 4);
    for (const [n, s] of tasksOf(d)) {
      assert.equal(s.Retry.length, 1, n); assert.deepEqual(s.Retry[0].ErrorEquals.sort(), ['Lambda.AWSLambdaException', 'Lambda.SdkClientException', 'Lambda.ServiceException', 'Lambda.TooManyRequestsException']);
      assert.equal(s.Retry[0].MaxAttempts, 1); assert.ok(s.Retry[0].BackoffRate >= 2);
      if (stepOf(s) !== 'fail') { assert.ok(s.TimeoutSeconds <= 900, n); assert.equal(s.Catch.length, 1); assert.deepEqual(s.Catch[0].ErrorEquals, ['States.ALL']); assert.ok(/fail/.test(s.Catch[0].Next)); assert.equal(s.Catch[0].ResultPath, '$.error'); }
    }
    assert.equal(map.Catch.length, 1); assert.ok(/fail/.test(map.Catch[0].Next));
    assert.ok(!states.some(([, s]) => s.Type === 'Fail'), 'fail 後は正常終了（失敗は DB に記録）');
  }
});

test('present フロー: start → (variants: そのまま / brief) → Map(targets, 2: image2html 900s → after → check は mobile=false のみ) → finalize。brief の Catch は fail して終わり・Map 内の Catch は fail して続行', () => {
  for (const env of ENVS) {
    const d = asl(env, presentFlowName(env));
    assert.equal(d.TimeoutSeconds, 1800);
    const states = allStates(d);
    const map = states.find(([, s]) => s.Type === 'Map')![1];
    assert.equal(map.MaxConcurrency, PRESENT_MAP_CONCURRENCY); assert.ok(PRESENT_MAP_CONCURRENCY <= 2); assert.equal(map.ItemsPath, '$.targets');
    assert.deepEqual(Object.keys(map.ItemSelector.v).map((k) => k.replace(/\.\$$/, '')).sort(), ['attempt', 'index', 'mobile']);
    const names = tasksOf(d).map(([, s]) => stepOf(s)).filter((s) => s !== 'fail').sort();
    assert.deepEqual(names, ['after', 'brief', 'check', 'finalize', 'image2html', 'start']);
    const i2h = states.find(([n]) => n === 'Present-image2html')![1]; assert.equal(i2h.TimeoutSeconds, 900);
    // check は mobile=false の Choice の先だけ
    const choice = states.find(([, s]) => s.Type === 'Choice' && flat(s).includes('$.v.mobile'))![1];
    assert.equal(choice.Choices.length, 1); assert.equal(choice.Choices[0].BooleanEquals, false); assert.equal(choice.Choices[0].Next, 'Present-check');
    for (const [n, s] of tasksOf(d)) {
      assert.equal(s.Retry.length, 1, n); assert.equal(s.Retry[0].MaxAttempts, 1);
      if (stepOf(s) !== 'fail') { assert.deepEqual(s.Catch[0].ErrorEquals, ['States.ALL']); assert.equal(s.Catch[0].ResultPath, '$.error'); assert.ok(s.TimeoutSeconds <= 900); }
    }
    // Map 内の task は fail の後に項目の終わりへ（実行全体は続く）・brief は fail の後に終了
    const inside = map.ItemProcessor.States as Record<string, Json>;
    assert.ok(inside['Present-image2html'].Catch[0].Next.startsWith('Present-fail-')); assert.equal(inside[inside['Present-image2html'].Catch[0].Next].Next, 'Present-item-done');
    const failBrief = d.States[d.States['Present-brief'].Catch[0].Next]; assert.equal(failBrief.Next, 'PresentDone');
    assert.ok(!states.some(([, s]) => s.Type === 'Fail'));
    // fail の入力に error が入る
    for (const [, s] of tasksOf(d)) if (stepOf(s) === 'fail') assert.ok(pl(s)['error.$']);
  }
});

test('警報: 各フロー 1 本（Failed + TimedOut）→ alerts。worker の Errors 警報は appFn が付ける', () => {
  for (const env of ENVS) {
    const al = res(stack(env, 'platform'), 'AWS::CloudWatch::Alarm').filter(([, r]) => /(studio|present)-flow-failed$/.test(String(r.Properties.AlarmName)));
    assert.equal(al.length, 2);
    for (const [, a] of al) { assert.ok(flat(a.Properties.AlarmActions).includes('Alerts') || a.Properties.AlarmActions.length === 1); assert.ok(flat(a.Properties.Metrics).includes('ExecutionsFailed') && flat(a.Properties.Metrics).includes('ExecutionsTimedOut')); }
    for (const k of ['studioWorker', 'presentWorker'] as const) assert.ok(res(stack(env, 'access'), 'AWS::CloudWatch::Alarm').some(([, r]) => r.Properties.AlarmName === `${fnName(env, k)}-errors`), k);
  }
});

test('S3: 会社用ロールは t/{org}/p/*/studio/** と t/{org}/present/** を Get/Put/Delete・List できる（既存の t/{org}/* の内側）・work のタグは cms-kind=work だけ・7 日で消える', () => {
  for (const env of ENVS) {
    const st = tenantStatements(env, 'arn:aws:kms:ap-northeast-1:000000000000:key/x') as Json[];
    const obj = st.find((s) => s.Sid === 'TenantFilesObjects');
    assert.ok(arr(obj.Action).includes('s3:GetObject') && arr(obj.Action).includes('s3:PutObject') && arr(obj.Action).includes('s3:DeleteObject'));
    assert.match(String(obj.Resource), /\/t\/\$\{aws:PrincipalTag\/org\}\/\*$/);
    const list = st.find((s) => s.Sid === 'TenantFilesList'); assert.deepEqual(list.Condition.StringLike['s3:prefix'], ['t/${aws:PrincipalTag/org}/*']);
    const tag = st.find((s) => s.Sid === 'TenantFilesTagging');
    const rs = arr(tag.Resource).map(String);
    assert.ok(rs.some((r) => r.endsWith('/p/*/studio/work/*')) && rs.some((r) => r.endsWith('/present/*/work/*')));
    assert.deepEqual(tag.Condition['ForAllValues:StringEquals']['s3:RequestObjectTagKeys'], ['cms-kind']);
    assert.ok(!rs.some((r) => /\*$/.test(r) && !/\/(cms-uploads|cms-dryrun|work|refine-export)\/\*$/.test(r)), 'タグを付けられるのは一時置き場だけ');
    const b = res(stack(env, 'data'), 'AWS::S3::Bucket').find(([, r]) => /assets/.test(flat(r.Properties.BucketName)))![1];
    const rule = (b.Properties.LifecycleConfiguration.Rules as Json[]).find((r) => r.Id === 'work-7d');
    assert.ok(rule); assert.equal(rule.ExpirationInDays, 7); assert.deepEqual(rule.TagFilters, [{ Key: 'cms-kind', Value: 'work' }]); assert.equal(rule.Status, 'Enabled');
  }
});

test('stg の render 予約同時実行は置かない（上限 10）。Map の同時数 studio 3 + present 2 = 5 で render の呼び出しが上限の内側', () => {
  assert.equal(STUDIO_MAP_CONCURRENCY + PRESENT_MAP_CONCURRENCY, 5);
  assert.ok(STUDIO_MAP_CONCURRENCY + PRESENT_MAP_CONCURRENCY < 10);
  void fnArn;
});

test('RUN_CONCURRENCY_CAP=3 は api-identity と api-admin・全社共通ロールの LeadingKeys に RUNCAP#*（共有の GlobalMain の中だけ）・tenant の ListBucket は自分の会社の接頭辞だけ', () => {
  for (const env of ENVS) {
    for (const k of ['apiIdentity', 'apiAdmin'] as const) {
      const f = res(stack(env, 'access'), 'AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName(env, k))![1];
      assert.equal(f.Properties.Environment.Variables.RUN_CONCURRENCY_CAP, '3', k);
    }
    const g = res(stack(env, 'access'), 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `${pfx(env)}-global-data`)![1];
    const main = (g.Properties.Policies[0].PolicyDocument.Statement as Json[]).find((s) => s.Sid === 'GlobalMain');
    assert.ok(main.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'].includes('RUNCAP#*'));
    const st = tenantStatements(env, 'arn:aws:kms:ap-northeast-1:000000000000:key/x') as Json[];
    assert.deepEqual(st.find((s) => s.Sid === 'TenantFilesList').Condition.StringLike['s3:prefix'], ['t/${aws:PrincipalTag/org}/*']);
  }
});
