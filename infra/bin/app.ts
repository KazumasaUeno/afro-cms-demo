import { App } from 'aws-cdk-lib';
import { build } from '../lib/build.ts';
import type { EnvName } from '../lib/config.ts';

const app = new App();
const env = app.node.tryGetContext('env') as EnvName | undefined;
if (env !== 'mgmt' && env !== 'stg' && env !== 'prod') {
  throw new Error('コンテキスト -c env=mgmt|stg|prod が必須です（取り違え防止）');
}
build(app, {
  envs: [env],
  callerAccount: process.env.CDK_DEFAULT_ACCOUNT,
  allowPlaceholderEmail: process.env.AFROCMS_SYNTH_ONLY === '1',
});
