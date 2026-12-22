// S15 / 試作 S5: 追記専用表の上書き防止 — AC-F27-01・BR-09。計画 PLAN_U1 §8。合成データのみ。
// 前提: `cdk deploy afrocms-stg-spk5-appendonly -c env=stg -c spike=spk5 --profile afro-cms-stg`（デプロイ後 60 秒待つ）。測定後すぐに destroy（アラーム $0.10/月 の消し忘れ防止）。
import { writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN, aws, ok, denied, jfile, mustBeStg, assume, stackOutputs, rec, summary, S, sleep, rid } from './_spike-lib.mjs';
import { classify } from '../spikes-src/s5/detect.mjs';

mustBeStg();
const out = stackOutputs('afrocms-stg-spk5-appendonly');
const TABLE = out.Table, FN = out.WriterFnName, SINK = out.SinkUrl;
const ALARM = 'afrocms-stg-spk5-append-only-violation';
const R = rid();
const APP = assume(ADMIN, 'afrocms-stg-spk5-app', { session: 's5app' });
if (APP.error) throw new Error('app role: ' + APP.error);
const key = (n) => ({ PK: S(`T#org-a#${R}-${n}`), SK: S('LOG#1') });
const item = (n, body) => ({ ...key(n), body: S(body) });
const invoke = (n, body = 'v1') => {
  const f = join(tmpdir(), `spk5-${R}-${n}.json`);
  const r = aws(ADMIN, ['lambda', 'invoke', '--function-name', FN, '--cli-binary-format', 'raw-in-base64-out', '--payload', JSON.stringify({ pk: key(n).PK.S, sk: 'LOG#1', body }), f]);
  let fe = null; try { fe = r.json().FunctionError ?? null; } catch { /* */ }
  let msg = ''; try { msg = readFileSync(f, 'utf8').slice(0, 200); } catch { /* */ }
  return { ok: ok(r) && !fe, fe, msg };
};
const streamRecords = () => {
  const arn = aws(ADMIN, ['dynamodb', 'describe-table', '--table-name', TABLE]).json().Table.LatestStreamArn;
  let recs = [];
  for (const s of aws(ADMIN, ['dynamodbstreams', 'describe-stream', '--stream-arn', arn]).json().StreamDescription.Shards) {
    const it = aws(ADMIN, ['dynamodbstreams', 'get-shard-iterator', '--stream-arn', arn, '--shard-id', s.ShardId, '--shard-iterator-type', 'TRIM_HORIZON']).json().ShardIterator;
    recs = recs.concat(aws(ADMIN, ['dynamodbstreams', 'get-records', '--shard-iterator', it]).json().Records ?? []);
  }
  return recs;
};
const count = (names) => streamRecords().filter((x) => names.includes(x.eventName)).length;

// ===== ② Lambda 経由: 初回は成功・同キー 2 回目は ConditionalCheckFailed
const w1 = invoke('w', 'v1');
const w2 = invoke('w', 'v2');
rec('S5-2', 'Lambda 経由の同キー Put（attribute_not_exists）', '1 回目 success／2 回目 ConditionalCheckFailedException', `first ok=${w1.ok}; second ok=${w2.ok} err=${/ConditionalCheckFailed/.test(w2.msg) ? 'ConditionalCheckFailedException' : w2.msg.slice(0, 60)}`, w1.ok && !w2.ok && /ConditionalCheckFailed/.test(w2.msg));
invoke('d', 'orig'); invoke('e', 'orig');
const chk = (n) => aws(ADMIN, ['dynamodb', 'get-item', '--table-name', TABLE, '--key', jfile(key(n)), '--consistent-read']).json().Item?.body?.S;
function mut(role, n) {
  const upd = aws(role, ['dynamodb', 'update-item', '--table-name', TABLE, '--key', jfile(key(n)), '--update-expression', 'SET body = :b', '--expression-attribute-values', jfile({ ':b': S('hack') })]);
  const del = aws(role, ['dynamodb', 'delete-item', '--table-name', TABLE, '--key', jfile(key(n))]);
  const bdel = aws(role, ['dynamodb', 'batch-write-item', '--request-items', jfile({ [TABLE]: [{ DeleteRequest: { Key: key(n) } }] })]);
  return { upd: denied(upd), del: denied(del), bdel: denied(bdel), val: chk(n) };
}
const m1 = mut(APP, 'd');
rec('S5-1', 'アプリ用ロール(Deny: UpdateItem/DeleteItem のみ)の Update/Delete/BatchWrite(Delete)', 'すべて AccessDenied・値は変わらない', `update=${m1.upd} delete=${m1.del} batchDelete=${m1.bdel}; value after=${m1.val ?? 'ITEM DELETED'}`, m1.upd && m1.del && m1.bdel && m1.val === 'orig', 'DeleteItem の Deny は BatchWriteItem の Delete に効かない場合は FAIL（BatchWriteItem 自体の Deny が必要）');
const APP2 = assume(ADMIN, 'afrocms-stg-spk5-app2', { session: 's5app2' });
if (APP2.error) throw new Error('app2 role: ' + APP2.error);
const m2 = mut(APP2, 'e');
rec('S5-1b', '対策: アプリ用ロール(Deny: UpdateItem/DeleteItem/BatchWriteItem)', 'すべて AccessDenied・値は変わらない', `update=${m2.upd} delete=${m2.del} batchDelete=${m2.bdel}; value after=${m2.val ?? 'ITEM DELETED'}`, m2.upd && m2.del && m2.bdel && m2.val === 'orig');
const body0 = chk('w');
void body0;

// ===== ③⑦ 上書き（IAM では止められない）と Streams の MODIFY / 検知
const m0 = count(['MODIFY']);
const tOver = Date.now();
const over = aws(ADMIN, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(item('w', 'OVERWRITTEN'))]);
const nowBody = aws(ADMIN, ['dynamodb', 'get-item', '--table-name', TABLE, '--key', jfile(key('w'))]).json().Item?.body?.S;
await sleep(2500);
const mm1 = count(['MODIFY']);
rec('S5-3', '条件を外した PutItem での上書き（IAM は止めない）＋Streams に MODIFY', '上書き成功・MODIFY +1', `put ok=${ok(over)}; body=${nowBody}; MODIFY ${m0}->${mm1}`, ok(over) && nowBody === "OVERWRITTEN" && mm1 === m0 + 1, '管理者（IAM 無制限）の主体で実施。アプリ用ロールの PutItem も同じく無条件なら上書きできる（条件は Lambda 側の約束事）');
// アプリ用ロール自身が無条件 PutItem で上書きできるか（Deny は Update/Delete のみ）
const over2 = aws(APP, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(item('w', 'OVERWRITTEN-BY-APP-ROLE'))]);
rec('S5-3b', 'アプリ用ロールが無条件 PutItem で上書きできるか', '[実測] できる＝IAM では防げない', `ok=${ok(over2)}`, null);
// ⑦ BatchWrite の Put・Transact の Put による上書き
const b0 = count(['MODIFY']);
const bw = aws(APP, ['dynamodb', 'batch-write-item', '--request-items', jfile({ [TABLE]: [{ PutRequest: { Item: item('w', 'BATCH-OVERWRITE') } }] })]);
const tw = aws(ADMIN, ['dynamodb', 'transact-write-items', '--transact-items', jfile([{ Put: { TableName: TABLE, Item: item('w', 'TXN-OVERWRITE') } }])]);
const twc = aws(ADMIN, ['dynamodb', 'transact-write-items', '--transact-items', jfile([{ Put: { TableName: TABLE, Item: item('w', 'TXN-COND'), ConditionExpression: 'attribute_not_exists(PK)' } }])]);
await sleep(2500);
const b1 = count(['MODIFY']);
rec('S5-7', 'BatchWrite(Put)・Transact(Put) の上書きも Streams に MODIFY が出る', 'batch+txn の 2 件で MODIFY +2（条件つき Transact は失敗）', `batch ok=${ok(bw)}; txn ok=${ok(tw)}; txn(cond) failed=${!ok(twc)}; MODIFY ${b0}->${b1}`, ok(bw) && ok(tw) && !ok(twc) && b1 === b0 + 2);
// ⑤ 同一内容の上書き
aws(ADMIN, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(item('same', 'x'))]);
await sleep(1000);
const s0 = streamRecords().length;
aws(ADMIN, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(item('same', 'x'))]);
await sleep(2500);
const s1 = streamRecords().length;
rec('S5-5', '同一内容の PutItem 上書きは Streams に出るか', '[実測]', `stream records ${s0}->${s1} (${s1 === s0 ? '出ない＝検知できない' : '出る'})`, null, s1 === s0 ? '同一内容の上書きは検知不能だが内容は変わらない（実害なし）' : '');
// ⑥ TTL 除外は合成イベントで（実機の TTL は削除が最大数日遅れるため未検証）
const synth = [
  [{ eventName: 'REMOVE', userIdentity: { type: 'Service', principalId: 'dynamodb.amazonaws.com' } }, false],
  [{ eventName: 'REMOVE', userIdentity: { type: 'Service', principalId: 'other' } }, true],
  [{ eventName: 'REMOVE' }, true],
  [{ eventName: 'MODIFY' }, true],
  [{ eventName: 'INSERT' }, false],
];
const synthOk = synth.every(([e, v]) => classify(e).violation === v);
rec('S5-6', 'TTL の REMOVE を除外する分類（合成イベント 5 件の単体検証）', '5/5 一致', `${synth.filter(([e, v]) => classify(e).violation === v).length}/5`, synthOk, '実機の TTL 削除は最大数日遅れるため【未検証】。userIdentity の実形（type=Service, principalId=dynamodb.amazonaws.com）は公式記載に基づく仮定');

// ===== ④ 警報（時刻記録）。③の上書き時刻 tOver を起点にする
let alarmAt = null, sqsAt = null, alarmState = '';
for (let i = 0; i < 70 && (!alarmAt || !sqsAt); i++) {
  const d = aws(ADMIN, ['cloudwatch', 'describe-alarms', '--alarm-names', ALARM]).json().MetricAlarms?.[0];
  alarmState = d?.StateValue ?? '';
  if (!alarmAt && alarmState === 'ALARM') alarmAt = Date.now();
  const q = aws(ADMIN, ['sqs', 'receive-message', '--queue-url', SINK, '--max-number-of-messages', '10', '--wait-time-seconds', '5', '--attribute-names', 'SentTimestamp']);
  for (const m of q.json().Messages ?? []) if (m.Body.includes(ALARM) && m.Body.includes('ALARM')) { sqsAt ??= Date.now(); }
  if (!alarmAt || !sqsAt) await sleep(3000);
}
rec('S5-4a', '警報が 5 分以内に発火（上書き〜ALARM 状態）', '≤ 300 秒', alarmAt ? `${((alarmAt - tOver) / 1000).toFixed(0)}s (検知 Lambda→メトリクス→1 分周期のアラーム)` : `未発火 state=${alarmState}`, !!alarmAt && alarmAt - tOver <= 300000);
rec('S5-4b', 'SNS の到着（SQS 受信側で確認。メールは使わない）', '≤ 300 秒', sqsAt ? `${((sqsAt - tOver) / 1000).toFixed(0)}s` : '未到着', !!sqsAt && sqsAt - tOver <= 300000);
const c = summary();
process.exitCode = c.FAIL ? 1 : 0;
