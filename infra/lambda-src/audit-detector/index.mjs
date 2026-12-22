// 追記専用の表（cms-audit・cms-form-access）の上書き・削除を 1 件ごとに通知する（REQ-AWS-803・試作 S5）。
// 通知には表名・種類・件数のみ（項目の値・キーは入れない）。メトリクスは EMF（PutMetricData の権限を持たない）。
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { classify } from './detect.mjs';
const sns = new SNSClient({});
const TOPIC = process.env.ALERT_TOPIC_ARN;
export const handler = async (event) => {
  const records = event.Records ?? [];
  const bad = records.map((r) => ({ r, c: classify(r) })).filter((x) => x.c.violation);
  console.log(JSON.stringify({ _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: 'AfroCms/AppendOnly', Dimensions: [[]], Metrics: [{ Name: 'Violation', Unit: 'Count' }] }] }, Violation: bad.length, records: records.length }));
  for (const { r, c } of bad) {
    const table = String(r.eventSourceARN ?? '').split('/')[1] ?? 'unknown';
    await sns.send(new PublishCommand({ TopicArn: TOPIC, Subject: 'afro-cms append-only violation', Message: JSON.stringify({ table, eventName: r.eventName, reason: c.reason, sequence: r.dynamodb?.SequenceNumber }) }));
  }
};
