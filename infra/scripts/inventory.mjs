// S16: 残存確認（読み取りのみ）。3 アカウント x 東京・バージニア。計画 PLAN_U1 §7.1・§12。
// 範囲: ap-northeast-1・us-east-1 の 2 リージョンのみ（他リージョンは SCP で操作不可。確認していない）。
// 出力: 使い捨て(Disposable=true)スタックの状態・タグ付き資源・失敗状態スタック。終了コード: 残存があれば 1。
import { spawnSync } from 'node:child_process';

const ACCS = { mgmt: ['afro-cms', '431983837826'], stg: ['afro-cms-stg', '226609361066'], prod: ['afro-cms-prod', '966038456814'] };
const REGIONS = ['ap-northeast-1', 'us-east-1'];
const FAILED = ['ROLLBACK_COMPLETE', 'ROLLBACK_FAILED', 'DELETE_FAILED', 'CREATE_FAILED', 'UPDATE_ROLLBACK_FAILED', 'UPDATE_ROLLBACK_COMPLETE', 'IMPORT_ROLLBACK_FAILED'];
function aws(profile, region, args) {
  const r = spawnSync('aws', [...args, '--profile', profile, '--region', region, '--output', 'json'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${args.slice(0, 2).join(' ')} 失敗(${profile}/${region}): ${(r.stderr ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : {};
}
let residue = 0;
const rows = [];
for (const [env, [profile, account]] of Object.entries(ACCS)) {
  const who = aws(profile, 'ap-northeast-1', ['sts', 'get-caller-identity']);
  if (who.Account !== account) throw new Error(`${profile} が ${account} ではない。中止`);
  for (const region of REGIONS) {
    const stacks = aws(profile, region, ['cloudformation', 'list-stacks']).StackSummaries ?? [];
    const live = stacks.filter((s) => s.StackStatus !== 'DELETE_COMPLETE');
    const failed = live.filter((s) => FAILED.includes(s.StackStatus) && s.StackStatus !== 'UPDATE_ROLLBACK_COMPLETE');
    const spikes = stacks.filter((s) => /-spk\d|probe/.test(s.StackName));
    const spikeLive = spikes.filter((s) => s.StackStatus !== 'DELETE_COMPLETE');
    const tagged = (aws(profile, region, ['resourcegroupstaggingapi', 'get-resources', '--tag-filters', 'Key=Disposable,Values=true']).ResourceTagMappingList ?? []).map((x) => x.ResourceARN);
    residue += failed.length + spikeLive.length + tagged.length;
    rows.push({ env, region, stacksLive: live.length, disposableStacksEver: spikes.length, disposableStacksNotDeleted: spikeLive.map((s) => `${s.StackName}:${s.StackStatus}`), failedStates: failed.map((s) => `${s.StackName}:${s.StackStatus}`), taggedDisposableResources: tagged.length });
  }
}
console.table(rows.map((r) => ({ ...r, disposableStacksNotDeleted: r.disposableStacksNotDeleted.length, failedStates: r.failedStates.length })));
for (const r of rows) if (r.disposableStacksNotDeleted.length || r.failedStates.length) console.log('RESIDUE', r.env, r.region, JSON.stringify([...r.disposableStacksNotDeleted, ...r.failedStates]));
console.log(`RESIDUE_TOTAL=${residue} (checked: 3 accounts x ap-northeast-1,us-east-1; other regions NOT checked)`);
process.exitCode = residue ? 1 : 0;
