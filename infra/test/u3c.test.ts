// U3c（CMS）の結線テスト。0 件ヒットは失敗（偽の緑を防ぐ）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { CMS_ROUTES, CMS_TICK_SCHEDULE, assetsBucketName, fnArn, fnName, fnRoleName, pfx } from '../lib/names.ts';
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
const flat = (x: unknown): string => JSON.stringify(x);
const arr = (x: unknown): unknown[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

test('CMS の 3 関数: ハンドラ・ロール名・時間・CMS_BUCKET は assets バケット・MAIL_FROM なし・CMS_WORKER_FUNCTION は api-cms だけ', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const want: Record<string, [string, number]> = { apiCms: ['api-cms', 25], cmsTick: ['cms-tick', 300], cmsWorker: ['cms-worker', 120] };
    for (const [k, [h, t]] of Object.entries(want)) {
      const f = res(acc, 'AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName(env, k as 'apiCms'));
      assert.ok(f, k);
      const p = f[1].Properties;
      assert.equal(p.Handler, `src/lambda/${h}.handler`);
      assert.equal(p.Timeout, t);
      assert.equal(p.Environment.Variables.CMS_BUCKET, assetsBucketName(env));
      assert.ok(!('MAIL_FROM' in p.Environment.Variables) && !('SIGNUP_URL' in p.Environment.Variables));
      assert.equal('CMS_WORKER_FUNCTION' in p.Environment.Variables, k === 'apiCms');
      assert.ok(res(acc, 'AWS::IAM::Role').some(([, r]) => r.Properties.RoleName === fnRoleName(env, k as 'apiCms')));
    }
  }
});

test('api-cms だけが cms-worker を呼べる（identity 側）・ses:SendEmail は CMS の 3 関数に無い', () => {
  for (const env of ENVS) {
    const acc = stack(env, 'access');
    const holders = res(acc, 'AWS::IAM::Policy').filter(([, p]) => (arr(p.Properties.PolicyDocument.Statement) as Json[]).some((s) => arr(s.Action).includes('lambda:InvokeFunction') && flat(s.Resource).includes(fnName(env, 'cmsWorker'))));
    assert.equal(holders.length, 1);
    assert.ok(flat(holders[0][1].Properties.Roles).includes('FnapiCms'));
    const ses = res(acc, 'AWS::IAM::Policy').filter(([, p]) => (arr(p.Properties.PolicyDocument.Statement) as Json[]).some((s) => arr(s.Action).includes('ses:SendEmail')));
    assert.ok(ses.length > 0);
    for (const [, p] of ses) assert.ok(!/FnapiCms|FncmsTick|FncmsWorker/.test(flat(p.Properties.Roles)));
  }
});

test('スケジュール: cms-tick は rate(15 minutes)・ENABLED・グループ内・cms-tick 宛・再試行は 1 回まで', () => {
  for (const env of ENVS) {
    const s = res(stack(env, 'platform'), 'AWS::Scheduler::Schedule').find(([, r]) => r.Properties.Name === `${pfx(env)}-${CMS_TICK_SCHEDULE.name}`);
    assert.ok(s);
    const p = s[1].Properties;
    assert.equal(p.ScheduleExpression, 'rate(15 minutes)');
    assert.equal(p.State, 'ENABLED');
    assert.equal(p.GroupName, pfx(env));
    assert.equal(p.Target.Arn, fnArn(env, 'cmsTick'));
    assert.ok(p.Target.RetryPolicy.MaximumRetryAttempts <= 1);
  }
});

test('HTTP API: CMS の経路はすべて api-cms 宛・JWT つき・汎用 proxy とは別の経路', () => {
  for (const env of ENVS) {
    const api = stack(env, 'api');
    const routes = res(api, 'AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties);
    for (const path of CMS_ROUTES) {
      for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        const r = routes.find((x: Json) => x.RouteKey === `${m} ${path}`);
        assert.ok(r, `${m} ${path}`);
        assert.equal(r.AuthorizationType, 'JWT');
      }
    }
    const integ = res(api, 'AWS::ApiGatewayV2::Integration');
    assert.equal(integ.filter(([, i]) => flat(i.Properties.IntegrationUri).includes('FnapiCms')).length, 1, '統合は 1 つを共有');
    assert.ok(routes.some((x: Json) => x.RouteKey === 'GET /v1/{proxy+}') && routes.some((x: Json) => x.RouteKey === 'DELETE /v1/admin/{proxy+}'));
  }
});

test('assets バケット: CORS は PUT だけ・CMS の配信元だけ・署名の 2 ヘッダだけ。会社用ロールの S3 は会社の接頭辞の中だけ（DeleteObject を含む）', () => {
  for (const env of ENVS) {
    const data = stack(env, 'data');
    const b = res(data, 'AWS::S3::Bucket').find(([, r]) => r.Properties.BucketName === assetsBucketName(env));
    assert.ok(b);
    const rules = b[1].Properties.CorsConfiguration.CorsRules;
    assert.equal(rules.length, 2);
    assert.deepEqual(rules[0].AllowedMethods, ['PUT']);
    assert.deepEqual(rules[1].AllowedMethods, ['GET', 'HEAD']);
    assert.deepEqual(rules[1].AllowedOrigins, rules[0].AllowedOrigins);
    assert.equal(rules[1].AllowedHeaders, undefined);
    assert.equal(rules[0].AllowedOrigins.length, 1);
    assert.match(rules[0].AllowedOrigins[0], /^https:\/\/[a-z0-9.-]+$/);
    assert.deepEqual(rules[0].AllowedHeaders, ['Content-Type', 'Content-Length', 'x-amz-tagging']);
    const access = stack(env, 'access');
    const tenant = res(access, 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `${pfx(env)}-tenant-data`)!;
    const st = arr(tenant[1].Properties.Policies[0].PolicyDocument.Statement) as Json[];
    const o = st.find((s) => s.Sid === 'TenantFilesObjects')!;
    assert.deepEqual(arr(o.Action), ['s3:GetObject', 's3:PutObject', 's3:DeleteObject']);
    const tg = st.find((s) => s.Sid === 'TenantFilesTagging')!; // SEC L4: タグは 3 つの接頭辞だけ（U3e: refine-export を追加）・キーは cms-kind だけ
    assert.equal(tg.Action, 's3:PutObjectTagging');
    assert.deepEqual(arr(tg.Resource).map((r: unknown) => flat(r)).map((r: string) => r.replace(/^.*\/t\/\$\{aws:PrincipalTag\/org\}\//, '').replace('"', '')).sort(), ['cms-dryrun/*', 'cms-uploads/*', 'p/*/design/refine-export/*', 'p/*/studio/work/*', 'present/*/work/*']);
    assert.deepEqual(tg.Condition, { 'ForAllValues:StringEquals': { 's3:RequestObjectTagKeys': ['cms-kind'] } });
    assert.ok(flat(o.Resource).includes('/t/${aws:PrincipalTag/org}/*'));
    assert.ok(flat(st.find((s) => s.Sid === 'TenantFilesList')).includes('t/${aws:PrincipalTag/org}/*'));
  }
});

test('HTTP API の CORS: 許可元は画面の 1 つだけ・資格情報なし・OPTIONS の経路（JWT 付き）は作らない', () => {
  for (const env of ENVS) {
    const apis = res(stack(env, 'api'), 'AWS::ApiGatewayV2::Api');
    assert.equal(apis.length, 1);
    const c = apis[0][1].Properties.CorsConfiguration;
    assert.equal(c.AllowOrigins.length, 1);
    assert.match(c.AllowOrigins[0], /^https:\/\/[a-z0-9.-]+$/);
    assert.deepEqual([...c.AllowMethods].sort(), ['DELETE', 'GET', 'PATCH', 'POST', 'PUT']);
    for (const h of ['authorization', 'content-type', 'idempotency-key', 'if-match-version', 'x-active-org']) assert.ok(c.AllowHeaders.includes(h), h);
    assert.ok(c.ExposeHeaders.includes('x-version') && c.ExposeHeaders.includes('retry-after'));
    assert.equal(c.MaxAge, 600);
    assert.ok(!c.AllowCredentials);
    const routes = res(stack(env, 'api'), 'AWS::ApiGatewayV2::Route');
    assert.ok(routes.length > 0);
    assert.ok(!routes.some(([, r]) => /^(OPTIONS|ANY) /.test(r.Properties.RouteKey)), 'ANY/OPTIONS の経路があるとプリフライトが JWT に当たる');
  }
});
