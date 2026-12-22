// 全環境をプレースホルダのメールで synth（AWS に触れない）。cdk.out-all に出力。
import { App } from 'aws-cdk-lib';
import { build } from '../lib/build.ts';
const app = new App({ outdir: 'cdk.out-all' });
const stacks = build(app, { envs: ['mgmt', 'stg', 'prod'], allowPlaceholderEmail: true, includeProdApp: true });
app.synth();
console.log(`synth OK: ${stacks.length} stacks: ${stacks.map((s) => s.stackName).join(', ')}`);
