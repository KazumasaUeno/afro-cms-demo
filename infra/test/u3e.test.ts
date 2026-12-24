// U3e（render / image / 手直しの書き出し）の結線テスト。0 件ヒットは失敗（偽の緑を防ぐ）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { CMS_ROUTES, GLOBAL_ASSUMERS, TENANT_BROKER_INVOKERS, assetsBucketName, fnArn, fnName, fnRoleName, pfx, tableName } from '../lib/names.ts';
import type { AppEnv, FnKey } from '../lib/names.ts';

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
const fnOf = (env: AppEnv, k: FnKey): Json => {
  const f = res(stack(env, 'access'), 'AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName(env, k));
  assert.ok(f, `${k} が無い`);
  return f[1].Properties;
};
/** 関数のロールに付いた全ステートメント（インライン＋ Policy） */
const stmtsOf = (env: AppEnv, k: FnKey): Json[] => {
  const acc = stack(env, 'access');
  const role = res(acc, 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === fnRoleName(env, k));
  assert.ok(role, `${k} のロールが無い`);
  const out: Json[] = [];
  for (const [, p] of res(acc, 'AWS::IAM::Policy')) if (flat(p.Properties.Roles).includes(role[0])) out.push(...arr(p.Properties.PolicyDocument.Statement));
  assert.ok(out.length > 0);
  return out;
};

test('render: nodejs22.x / arm64 / 2048MB / 60s / Chromium レイヤー・環境変数なし・VPC なし・ログ以外の権限なし・仲介役の呼び出し側でも全社共通でもない', () => {
  for (const env of ENVS) {
    const p = fnOf(env, 'render');
    assert.equal(p.Runtime, 'nodejs22.x'); assert.deepEqual(p.Architectures, ['arm64']);
    assert.equal(p.Handler, 'src/lambda/render.handler'); assert.equal(p.MemorySize, 2048); assert.equal(p.Timeout, 60);
    assert.equal(arr(p.Layers).length, 1); assert.ok(!p.Environment && !p.VpcConfig);
    const acts = stmtsOf(env, 'render').flatMap((s) => arr(s.Action) as string[]);
    assert.deepEqual([...new Set(acts)].sort(), ['logs:CreateLogStream', 'logs:PutLogEvents']);
    assert.ok(!(TENANT_BROKER_INVOKERS as string[]).includes('render') && !(GLOBAL_ASSUMERS as string[]).includes('render'));
    const layer = res(stack(env, 'access'), 'AWS::Lambda::LayerVersion');
    assert.equal(layer.length, 1);
    assert.deepEqual(layer[0][1].Properties.CompatibleArchitectures, ['arm64']); assert.deepEqual(layer[0][1].Properties.CompatibleRuntimes, ['nodejs22.x']);
  }
});

test('image: arm64 / 1024MB / 30s / 環境変数は BROKER_FUNCTION と CMS_BUCKET だけ・権限は仲介役の呼び出し＋ログだけ・仲介役の資源ポリシーにある', () => {
  for (const env of ENVS) {
    const p = fnOf(env, 'image');
    assert.deepEqual(p.Architectures, ['arm64']); assert.equal(p.Handler, 'src/lambda/image.handler'); assert.equal(p.MemorySize, 1024); assert.equal(p.Timeout, 30);
    assert.deepEqual(p.Environment.Variables, { BROKER_FUNCTION: fnName(env, 'stsBroker'), CMS_BUCKET: assetsBucketName(env) });
    assert.ok(!p.Layers);
    const st = stmtsOf(env, 'image');
    assert.deepEqual([...new Set(st.flatMap((s) => arr(s.Action) as string[]))].sort(), ['lambda:InvokeFunction', 'logs:CreateLogStream', 'logs:PutLogEvents']);
    assert.ok(st.some((s) => arr(s.Action).includes('lambda:InvokeFunction') && flat(s.Resource).includes(fnName(env, 'stsBroker'))));
    const rid = res(stack(env, 'access'), 'AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === fnRoleName(env, 'image'))![0];
    const perms = res(stack(env, 'access'), 'AWS::Lambda::Permission').filter(([, r]) => flat(r.Properties.Principal).includes(rid) && flat(r.Properties.FunctionName).includes('Broker'));
    assert.equal(perms.length, 1);
    assert.ok(TENANT_BROKER_INVOKERS.includes('image'));
  }
});

test('api-cms: IMAGE_FUNCTION_NAME・STUDIO_AI_MODE=off・STUDIO_HTML_IO（stg=internal/prod=off）・image だけを呼べる追加権限', () => {
  for (const env of ENVS) {
    const v = fnOf(env, 'apiCms').Environment.Variables;
    assert.equal(v.IMAGE_FUNCTION_NAME, fnName(env, 'image')); assert.equal(v.STUDIO_AI_MODE, 'off'); assert.equal(v.STUDIO_HTML_IO, env === 'stg' ? 'internal' : 'off');
    assert.ok(v.CMS_BUCKET && v.BROKER_FUNCTION);
    const inv = stmtsOf(env, 'apiCms').filter((s) => arr(s.Action).includes('lambda:InvokeFunction') && flat(s.Resource).includes(fnName(env, 'image')));
    assert.equal(inv.length, 1);
    assert.equal(fnArn(env, 'image').endsWith(fnName(env, 'image')), true);
    // 他の関数は image を呼べない
    for (const k of ['apiIdentity', 'apiAdmin', 'cmsWorker', 'cmsTick', 'render'] as FnKey[]) assert.ok(!flat(stmtsOf(env, k)).includes(fnName(env, 'image')), k);
  }
});

test('手直しの書き込み経路（export/import/submit/withdraw/approve/proxyApprove の 6 本）は api-cms 宛。backend contracts/routes.ts の refine 書き込み経路と一致（汎用の proxy＝api-identity へ落とさない）', () => {
  // backend の契約から refine の POST 経路を読み取る（Services.refine を結線しているのは api-cms だけ）
  const src = readFileSync(new URL('../../backend/contracts/routes.ts', import.meta.url), 'utf8');
  const contract = [...src.matchAll(/'POST',\s*`\$\{PP\}(\/design\/refine:[A-Za-z]+)`/g)].map((m) => `/v1/projects/{p}${m[1]}`).sort();
  assert.equal(contract.length, 6, `contracts の refine POST 経路が 6 本でない: ${contract.join(',')}`);
  const mine = CMS_ROUTES.filter((k) => k.includes('/design/refine:')).slice().sort();
  assert.deepEqual(mine, contract);
  for (const env of ENVS) {
    const api = stack(env, 'api');
    const routes = res(api, 'AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties.RouteKey as string);
    for (const c of contract) assert.ok(routes.some((k) => k.endsWith(c)), `${env}: ${c}`);
  }
});

test('render バンドル: lock がコミットされ backend の lock と同じ解決（puppeteer-core / sharp と推移依存・linux-arm64 の optional を含む）。lock が無い・同期していなければスクリプトは拒否する', async () => {
  const { checkLock } = await import('../scripts/build-render-bundle.mjs');
  const be = JSON.parse(readFileSync(new URL('../../backend/package-lock.json', import.meta.url), 'utf8')).packages as Record<string, { version: string }>;
  const root = new URL('../render-bundle/', import.meta.url);
  const sets: Record<string, string[]> = { 'render-fn': ['puppeteer-core', 'sharp'], 'image-fn': ['sharp'] };
  for (const [name, deps] of Object.entries(sets)) {
    const dir = fileURLToPath(new URL(`${name}/`, root));
    checkLock(name, deps, dir); // 例外なし
    const lock = JSON.parse(readFileSync(`${dir}package-lock.json`, 'utf8')).packages as Record<string, { version: string }>;
    const keys = Object.keys(lock).filter((k) => k);
    assert.ok(keys.length > 0);
    for (const k of keys) assert.equal(lock[k].version, be[k]?.version, `${name}: ${k} が backend の lock と違う`);
    assert.ok(keys.some((k) => k.endsWith('@img/sharp-linux-arm64')), `${name}: linux-arm64 の optional が lock に無い`);
  }
  assert.throws(() => checkLock('x', ['sharp'], fileURLToPath(new URL('nonexistent/', root))), /lock が必須/);
  assert.throws(() => checkLock('x', ['sharp'], fileURLToPath(new URL('render-fn/', root))), /食い違う|同期していない/); // deps 不一致
});

test('Chromium レイヤー: render-layer.json の version が backend の @sparticuz/chromium（devDependency）と一致し、url・name に同じ版が入り、sha256 の出所が記録されている', () => {
  const layer = JSON.parse(readFileSync(new URL('../lib/render-layer.json', import.meta.url), 'utf8'));
  const pkg = JSON.parse(readFileSync(new URL('../../backend/package.json', import.meta.url), 'utf8'));
  const v = pkg.devDependencies['@sparticuz/chromium'];
  assert.match(v, /^\d+\.\d+\.\d+$/);
  assert.equal(layer.version, v);
  assert.ok(layer.url.includes(`/v${v}/`) && layer.name.includes(`v${v}`));
  assert.match(layer.sha256, /^[0-9a-f]{64}$/);
  assert.ok(typeof layer.sha256Source === 'string' && layer.sha256Source.length > 20);
});

test('S3: refine-export の 1 日ライフサイクル（upload と同じ形）・タグ付けは 3 つの接頭辞だけ・タグのキーは cms-kind だけ', () => {
  for (const env of ENVS) {
    const b = res(stack(env, 'data'), 'AWS::S3::Bucket').find(([, r]) => r.Properties.BucketName === assetsBucketName(env));
    assert.ok(b);
    const rule = arr(b[1].Properties.LifecycleConfiguration.Rules).find((r: Json) => r.Id === 'cms-refine-export-1d') as Json;
    assert.ok(rule);
    assert.deepEqual(rule.TagFilters, [{ Key: 'cms-kind', Value: 'refine-export' }]);
    assert.equal(rule.ExpirationInDays, 1); assert.equal(rule.NoncurrentVersionExpiration.NoncurrentDays, 1); assert.equal(rule.Status, 'Enabled');
    const up = arr(b[1].Properties.LifecycleConfiguration.Rules).find((r: Json) => r.Id === 'cms-upload-1d') as Json;
    assert.deepEqual({ ...rule, Id: 'x', TagFilters: 0 }, { ...up, Id: 'x', TagFilters: 0 });
    const roles = res(stack(env, 'access'), 'AWS::IAM::Role').filter(([, r]) => r.Properties.RoleName === `${pfx(env)}-tenant-data`);
    assert.equal(roles.length, 1);
    const st = (arr(roles[0][1].Properties.Policies) as Json[])[0].PolicyDocument.Statement as Json[];
    const tg = st.find((s) => s.Sid === 'TenantFilesTagging');
    assert.equal(arr(tg.Resource).length, 3);
    assert.ok(flat(tg.Resource).includes('/p/*/design/refine-export/*'));
    assert.deepEqual(tg.Condition['ForAllValues:StringEquals']['s3:RequestObjectTagKeys'], ['cms-kind']);
    const obj = st.find((s) => s.Sid === 'TenantFilesObjects');
    assert.ok(flat(obj.Resource).includes('/t/${aws:PrincipalTag/org}/*') || flat(obj.Resource).includes('t/${aws:PrincipalTag/org}/*'));
  }
});

test('cms-main の TTL は属性 ttl で有効', () => {
  for (const env of ENVS) {
    const t = res(stack(env, 'data'), 'AWS::DynamoDB::GlobalTable').find(([, r]) => r.Properties.TableName === tableName(env, 'main'));
    assert.ok(t);
    assert.deepEqual(t[1].Properties.TimeToLiveSpecification, { AttributeName: 'ttl', Enabled: true });
  }
});

test('Chromium レイヤーは版＋sha256 で固定（lib/render-layer.json）', () => {
  const j = JSON.parse(readFileSync(new URL('../lib/render-layer.json', import.meta.url), 'utf8'));
  assert.match(j.name, /^chromium-v158\.0\.1-layer\.arm64\.zip$/); assert.match(j.sha256, /^[0-9a-f]{64}$/); assert.ok(j.url.includes('/v158.0.1/'));
});
