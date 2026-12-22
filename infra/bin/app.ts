import { App } from 'aws-cdk-lib';
import { build } from '../lib/build.ts';
import { buildSpike } from '../lib/spikes.ts';
import type { SpikeKey } from '../lib/spikes.ts';
import type { EnvName } from '../lib/config.ts';

const app = new App();
const env = app.node.tryGetContext('env') as EnvName | undefined;
if (env !== 'mgmt' && env !== 'stg' && env !== 'prod') {
  throw new Error('コンテキスト -c env=mgmt|stg|prod が必須です（取り違え防止）');
}
const spike = app.node.tryGetContext('spike') as SpikeKey | undefined;
if (spike) {
  // U1b: 試作は stg のみ。-c env=stg -c spike=spk1..spk5
  if (env !== 'stg') throw new Error('試作は -c env=stg のみ');
  buildSpike(app, spike, { callerAccount: process.env.CDK_DEFAULT_ACCOUNT });
} else {
  build(app, {
    envs: [env],
    callerAccount: process.env.CDK_DEFAULT_ACCOUNT,
    allowPlaceholderEmail: process.env.AFROCMS_SYNTH_ONLY === '1',
  });
}
