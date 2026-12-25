// U5: パスワード再設定の公開経路（JWT なし）・api-identity の権限（Cognito は対象プールだけ・回数表は PWR#/PWRIP# だけ書ける）。0 件ヒットは失敗。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { PUBLIC_ROUTES, pfx } from '../lib/names.ts';
import type { AppEnv } from '../lib/names.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const T: Record<string, Json> = (() => {
  const stacks = build(new App(), { envs: ['stg', 'prod'], allowPlaceholderEmail: true, includeProdApp: true });
  return Object.fromEntries(stacks.map((s) => [s.stackName, Template.fromStack(s).toJSON()]));
})();
const res = (t: Json, type: string): [string, Json][] => Object.entries<Json>(t.Resources).filter(([, r]) => r.Type === type);
const ENVS: AppEnv[] = ['stg', 'prod'];

test('公開経路は POST だけ・認可なし・具体的な経路（proxy より先に当たる）。他の経路は JWT のまま', () => {
  for (const env of ENVS) {
    const routes = res(T[`${pfx(env)}-api`], 'AWS::ApiGatewayV2::Route');
    assert.ok(routes.length > 0);
    for (const p of PUBLIC_ROUTES) {
      const hit = routes.filter(([, r]) => r.Properties.RouteKey === `POST ${p}`);
      assert.equal(hit.length, 1, p);
      assert.ok(!hit[0]![1].Properties.AuthorizationType || hit[0]![1].Properties.AuthorizationType === 'NONE', `${p} は認可なし`);
    }
    const open = routes.filter(([, r]) => !r.Properties.AuthorizationType || r.Properties.AuthorizationType === 'NONE').map(([, r]) => r.Properties.RouteKey);
    assert.deepEqual(open.sort(), PUBLIC_ROUTES.map((p) => `POST ${p}`).sort(), '認可なしの経路はこの 2 本だけ');
  }
});
test('api-identity: Cognito は AdminGetUser / AdminSetUserPassword / AdminUserGlobalSignOut をこのプールだけに・回数表の PutItem は PWR#/PWRIP# だけ', () => {
  for (const env of ENVS) {
    const t = T[`${pfx(env)}-access`];
    const pol = res(t, 'AWS::IAM::Policy').find(([, r]) => /fn-api-identity-pool$/.test(String(r.Properties.PolicyName)));
    assert.ok(pol, 'api-identity のプール権限');
    const st = pol[1].Properties.PolicyDocument.Statement as Json[];
    assert.deepEqual([...st[0].Action].sort(), ['cognito-idp:AdminGetUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminUserGlobalSignOut']);
    assert.ok(!JSON.stringify(st).includes('"*"'), 'プール限定（* なし）');
    const put = res(t, 'AWS::IAM::Policy').flatMap(([, r]) => r.Properties.PolicyDocument.Statement as Json[]).filter((s) => JSON.stringify(s.Condition ?? {}).includes('PWR#'));
    assert.equal(put.length, 1);
    assert.deepEqual(put[0].Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'], ['PWR#*', 'PWRIP#*']);
    assert.equal(put[0].Condition.Null['dynamodb:LeadingKeys'], 'false'); // SEC L3: キー無しの書き込みは通さない
    assert.equal(put[0].Action, 'dynamodb:PutItem');
    const fn = res(t, 'AWS::Lambda::Function').find(([, r]) => /api-identity$/.test(String(r.Properties.FunctionName)));
    assert.ok(fn?.[1].Properties.Environment.Variables.USER_POOL_ID, 'USER_POOL_ID');
  }
});
