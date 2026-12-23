// U3d: 通知先の複数化（安定した論理 ID）・S3 タグ別の期限・cms-worker の失敗先・hard_locked 警報。0 件ヒットは失敗。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { parseAlertEmails } from '../lib/config.ts';
import { pfx } from '../lib/names.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const res = (t: Json, type: string): [string, Json][] => Object.entries<Json>(t.Resources).filter(([, r]) => r.Type === type);
const flat = (x: unknown): string => JSON.stringify(x);

function synth(emails: string | undefined, single?: string): Record<string, Json> {
  const keep = { a: process.env.AFROCMS_ALERT_EMAILS, b: process.env.AFROCMS_ALERT_EMAIL };
  if (emails === undefined) delete process.env.AFROCMS_ALERT_EMAILS; else process.env.AFROCMS_ALERT_EMAILS = emails;
  if (single === undefined) delete process.env.AFROCMS_ALERT_EMAIL; else process.env.AFROCMS_ALERT_EMAIL = single;
  try {
    const stacks = build(new App(), { envs: ['mgmt', 'stg'], allowPlaceholderEmail: true });
    return Object.fromEntries(stacks.map((s) => [s.stackName, Template.fromStack(s).toJSON()]));
  } finally {
    if (keep.a === undefined) delete process.env.AFROCMS_ALERT_EMAILS; else process.env.AFROCMS_ALERT_EMAILS = keep.a;
    if (keep.b === undefined) delete process.env.AFROCMS_ALERT_EMAIL; else process.env.AFROCMS_ALERT_EMAIL = keep.b;
  }
}
const subs = (t: Json) => res(t, 'AWS::SNS::Subscription').filter(([, r]) => r.Properties.Protocol === 'email');

test('parseAlertEmails: CR・空白除去・小文字化・重複除去・@ の無い値は捨てる', () => {
  assert.deepEqual(parseAlertEmails(' A@x.invalid ,b@x.invalid\r,a@X.invalid,,nope, c d@x.invalid'), ['a@x.invalid', 'b@x.invalid']);
  assert.deepEqual(parseAlertEmails(undefined), []);
  assert.deepEqual(parseAlertEmails(''), []);
});

test('stg data: 2 宛先 → 購読 2 件。論理 ID はアドレスの hash で順序・追加に依存しない', () => {
  const t1 = synth('a@x.invalid,b@x.invalid')['afrocms-stg-data'];
  const t2 = synth('b@x.invalid\r,a@x.invalid,c@x.invalid')['afrocms-stg-data'];
  const s1 = subs(t1), s2 = subs(t2);
  assert.equal(s1.length, 2);
  assert.equal(s2.length, 3);
  assert.ok(s1.every(([id]) => /^AlertsEmail[0-9a-f]{10}[0-9A-F]{8}$/.test(id)));
  const ids2 = new Set(s2.map(([id]) => id));
  for (const [id] of s1) assert.ok(ids2.has(id), `${id} は並べ替え・追加後も同じ ID`);
  assert.equal(new Set(s1.map(([, r]) => r.Properties.Endpoint)).size, 2);
  assert.ok(!('AlertsEmail' in t1.Resources));
});

test('単数の AFROCMS_ALERT_EMAIL へ戻る・mgmt / baseline は複数指定に影響されない', () => {
  assert.equal(subs(synth(undefined, 'solo@x.invalid')['afrocms-stg-data']).length, 1);
  const one = synth(undefined, 'solo@x.invalid');
  const two = synth('a@x.invalid,b@x.invalid', 'solo@x.invalid');
  for (const n of ['afrocms-mgmt-trail', 'afrocms-mgmt-governance', 'afrocms-stg-baseline']) {
    assert.ok(one[n], n);
    assert.deepEqual(two[n], one[n], `${n} は変わらない`);
  }
});

test('assets バケット: タグ cms-kind=upload は 1 日・dryrun は 30 日で期限切れ（既存の規則は残る）', () => {
  const t = synth('a@x.invalid')['afrocms-stg-data'];
  const b = res(t, 'AWS::S3::Bucket').find(([, r]) => r.Properties.BucketName === 'afrocms-stg-assets' || flat(r.Properties.BucketName).includes('assets'));
  assert.ok(b);
  const rules: Json[] = b[1].Properties.LifecycleConfiguration.Rules;
  const up = rules.find((r) => r.Id === 'cms-upload-1d'), dr = rules.find((r) => r.Id === 'cms-dryrun-30d');
  assert.ok(up && dr);
  assert.deepEqual(up.TagFilters, [{ Key: 'cms-kind', Value: 'upload' }]);
  assert.equal(up.ExpirationInDays, 1);
  assert.deepEqual(dr.TagFilters, [{ Key: 'cms-kind', Value: 'dryrun' }]);
  assert.equal(dr.ExpirationInDays, 30); // lead DECISION 2026-12-24（設計表 [TARGET]）
  assert.ok(rules.some((r) => r.NoncurrentVersionExpiration && r.AbortIncompleteMultipartUpload));
  // SEC M3: 一時オブジェクトの規則は古い版も 1 日で消す（残す世代数なし）・削除マーカーの後始末は別の規則
  for (const r of [up, dr]) { assert.equal(r.NoncurrentVersionExpiration.NoncurrentDays, 1); assert.equal(r.NoncurrentVersionExpiration.NewerNoncurrentVersions, undefined); }
  const gen = rules.find((r) => r.NoncurrentVersionExpiration && !r.TagFilters && r.Id !== 'cms-delete-marker-cleanup');
  assert.equal(gen.NoncurrentVersionExpiration.NewerNoncurrentVersions, 3); // 一般の規則は変えない（3 世代）
  assert.ok(rules.some((r) => r.Id === 'cms-delete-marker-cleanup' && r.ExpiredObjectDeleteMarker === true && !r.TagFilters));
});

test('cms-worker: 失敗先は SSE-SQS・14 日のキュー 1 本・警報は alerts へ・送信権限はそのキューだけ', () => {
  const t = synth('a@x.invalid')['afrocms-stg-access'];
  const q = res(t, 'AWS::SQS::Queue').find(([, r]) => r.Properties.QueueName === 'afrocms-stg-cms-worker-failed');
  assert.ok(q);
  assert.equal(q[1].Properties.SqsManagedSseEnabled, true);
  assert.equal(q[1].Properties.MessageRetentionPeriod, 14 * 86400);
  const cfg = res(t, 'AWS::Lambda::EventInvokeConfig');
  assert.equal(cfg.length, 1);
  assert.ok(flat(cfg[0][1].Properties.FunctionName).includes('cms-worker') || flat(cfg[0][1].Properties.FunctionName).includes('FncmsWorker'));
  assert.ok(flat(cfg[0][1].Properties.DestinationConfig.OnFailure.Destination).includes(q[0]));
  const send = res(t, 'AWS::IAM::Policy').filter(([, p]) => flat(p.Properties.PolicyDocument).includes('sqs:SendMessage') && flat(p.Properties.PolicyDocument).includes(q[0]));
  assert.ok(send.length >= 1);
  const al = res(t, 'AWS::CloudWatch::Alarm').find(([, r]) => r.Properties.AlarmName === 'afrocms-stg-cms-worker-failed-not-empty');
  assert.ok(al);
  assert.equal(al[1].Properties.MetricName, 'ApproximateNumberOfMessagesVisible');
  assert.equal(al[1].Properties.TreatMissingData, 'notBreaching');
  assert.equal(al[1].Properties.AlarmActions.length, 1);
});

test('auth: hard_locked の metric filter（verify のログ）と警報（5 分・1 以上・notBreaching・alerts へ）', () => {
  const t = synth('a@x.invalid')['afrocms-stg-auth'];
  const f = res(t, 'AWS::Logs::MetricFilter');
  assert.equal(f.length, 1);
  assert.equal(f[0][1].FilterPattern ?? f[0][1].Properties.FilterPattern, '"verify done" "hard_locked"');
  assert.ok(flat(f[0][1].Properties.LogGroupName).includes('Verify'));
  const al = res(t, 'AWS::CloudWatch::Alarm').find(([, r]) => r.Properties.AlarmName === `${pfx('stg')}-auth-hard-locked`);
  assert.ok(al);
  assert.equal(al[1].Properties.Period, 300);
  assert.equal(al[1].Properties.Threshold, 1);
  assert.equal(al[1].Properties.TreatMissingData, 'notBreaching');
  assert.equal(al[1].Properties.AlarmActions.length, 1);
});
