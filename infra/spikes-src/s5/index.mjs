import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { classify } from './detect.mjs';
const cw = new CloudWatchClient({});
export const handler = async (event) => {
  const n = (event.Records ?? []).filter((r) => classify(r).violation).length;
  console.log(JSON.stringify({ records: (event.Records ?? []).length, violations: n }));
  if (n > 0) {
    await cw.send(new PutMetricDataCommand({ Namespace: 'AfroCmsSpike5', MetricData: [{ MetricName: 'AppendOnlyViolation', Value: n, Unit: 'Count' }] }));
  }
};
