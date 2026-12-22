// S11 / 試作 S1: 複数表のトランザクション（A-03）。計画 PLAN_U1 §8。合成データのみ。
// 前提: `cdk deploy afrocms-stg-spk1-txn -c env=stg -c spike=spk1 --profile afro-cms-stg`。測定後に destroy。
import { ADMIN, aws, ok, denied, jfile, mustBeStg, assume, rec, summary, S, N, rid } from './_spike-lib.mjs';

mustBeStg();
const MAIN = 'afrocms-stg-spk1-main', AUDIT = 'afrocms-stg-spk1-audit', FORMS = 'afrocms-stg-spk1-forms-orgA';
const R = rid();
const A = assume(ADMIN, 'afrocms-stg-spk1-orgA', { session: 's1a' });
const B = assume(ADMIN, 'afrocms-stg-spk1-orgB', { session: 's1b' });
if (A.error || B.error) throw new Error('role 引き受け失敗: ' + (A.error ?? B.error));
const k = (org, n) => ({ PK: S(`T#org-${org}#${R}-${n}`), SK: S('X') });
const get = (t, key) => aws(ADMIN, ['dynamodb', 'get-item', '--table-name', t, '--key', jfile(key), '--consistent-read']).json().Item;
const txn = (ctx, items, extra = []) => aws(ctx, ['dynamodb', 'transact-write-items', '--transact-items', jfile(items), ...extra]);
const reasons = (r) => (/\[([^\]]*)\]/.exec(r.out) ?? [])[1] ?? r.out.slice(0, 120);

// seed（orgA 自身の権限）
for (const [t, key, extra] of [[MAIN, k('a', 'cnt'), { n: N(0) }], [FORMS, k('a', 'form'), { f: S('v') }]]) {
  const r = aws(A, ['dynamodb', 'put-item', '--table-name', t, '--item', jfile({ ...key, ...extra })]);
  if (!ok(r)) throw new Error('seed 失敗: ' + r.out.slice(0, 150));
}
const goodTxn = () => [
  { Put: { TableName: AUDIT, Item: { ...k('a', 'aud'), ev: S('approve') }, ConditionExpression: 'attribute_not_exists(PK)' } },
  { Update: { TableName: MAIN, Key: k('a', 'cnt'), UpdateExpression: 'ADD n :one', ExpressionAttributeValues: { ':one': N(1) } } },
  { ConditionCheck: { TableName: FORMS, Key: k('a', 'form'), ConditionExpression: 'attribute_exists(PK)' } },
];

// ① 3 表にまたがる 1 回の Put + Update + ConditionCheck
let r = txn(A, goodTxn());
let cnt = Number(get(MAIN, k('a', 'cnt'))?.n?.N);
rec('S1-1', '3 表 Put+Update+ConditionCheck', 'success; audit written, counter=1', `code=${r.code}; audit=${!!get(AUDIT, k('a', 'aud'))}; counter=${cnt}`, ok(r) && !!get(AUDIT, k('a', 'aud')) && cnt === 1);

// ② 条件不成立 → 全体取り消し
const bad = [
  { Put: { TableName: AUDIT, Item: { ...k('a', 'aud2'), ev: S('x') }, ConditionExpression: 'attribute_not_exists(PK)' } },
  { Update: { TableName: MAIN, Key: k('a', 'cnt'), UpdateExpression: 'ADD n :one', ExpressionAttributeValues: { ':one': N(1) } } },
  { ConditionCheck: { TableName: FORMS, Key: k('a', 'missing'), ConditionExpression: 'attribute_exists(PK)' } },
];
r = txn(A, bad);
cnt = Number(get(MAIN, k('a', 'cnt'))?.n?.N);
rec('S1-2', '条件不成立で全体取り消し', 'TransactionCanceled; reasons [None,None,ConditionalCheckFailed]; audit2 absent; counter still 1', `reasons=[${reasons(r)}]; audit2=${!!get(AUDIT, k('a', 'aud2'))}; counter=${cnt}`,
  !ok(r) && /TransactionCanceled/.test(r.out) && /None, ?None, ?ConditionalCheckFailed/.test(r.out) && !get(AUDIT, k('a', 'aud2')) && cnt === 1);

// ③ 同じ ClientRequestToken の再送
const tok = `s1-${R}-token-0001`;
const idem = [{ Update: { TableName: MAIN, Key: k('a', 'cnt'), UpdateExpression: 'ADD n :one', ExpressionAttributeValues: { ':one': N(1) } } }];
const r1 = txn(A, idem, ['--client-request-token', tok]);
const r2 = txn(A, idem, ['--client-request-token', tok]);
cnt = Number(get(MAIN, k('a', 'cnt'))?.n?.N);
rec('S1-3', '同一 ClientRequestToken の再送が二重に書かない（EX-12）', 'both succeed; counter=2 (1+1 once)', `codes=${r1.code},${r2.code}; counter=${cnt}`, ok(r1) && ok(r2) && cnt === 2);
const r3 = txn(A, [{ Update: { TableName: MAIN, Key: k('a', 'cnt'), UpdateExpression: 'ADD n :two', ExpressionAttributeValues: { ':two': N(2) } } }], ['--client-request-token', tok]);
rec('S1-3b', '同じ token で別内容 → 拒否', 'IdempotentParameterMismatch', r3.out.slice(0, 110), !ok(r3) && /IdempotentParameterMismatch/.test(r3.out));

// ④ 会社 B に縛ったロールで会社 A の項目を含める → 全体拒否（部分成功なし）
const mixed = [
  { Put: { TableName: MAIN, Item: { ...k('b', 'own'), v: S('b') } } },
  { Put: { TableName: AUDIT, Item: { ...k('b', 'aud'), v: S('b') } } },
  { Update: { TableName: MAIN, Key: k('a', 'cnt'), UpdateExpression: 'ADD n :one', ExpressionAttributeValues: { ':one': N(1) } } },
];
r = txn(B, mixed);
cnt = Number(get(MAIN, k('a', 'cnt'))?.n?.N);
rec('S1-4', '会社 B ロールが A の項目を含む txn → 全体拒否', 'AccessDenied; B own items absent; A counter unchanged(2)', `denied=${denied(r)}; bOwn=${!!get(MAIN, k('b', 'own'))}; bAud=${!!get(AUDIT, k('b', 'aud'))}; counter=${cnt}`,
  denied(r) && !get(MAIN, k('b', 'own')) && !get(AUDIT, k('b', 'aud')) && cnt === 2);
r = txn(B, mixed.slice(0, 2));
rec('S1-4c', '対照: B のみの 2 表 txn は成功', 'success', `code=${r.code}`, ok(r));

// ⑤ Streams（件数・イベント ID・シーケンス番号の有無のみ記録）
const stream = (t) => {
  const d = aws(ADMIN, ['dynamodb', 'describe-table', '--table-name', t]).json().Table;
  const arn = d.LatestStreamArn;
  const sh = aws(ADMIN, ['dynamodbstreams', 'describe-stream', '--stream-arn', arn]).json().StreamDescription.Shards;
  let recs = [];
  for (const s of sh) {
    const it = aws(ADMIN, ['dynamodbstreams', 'get-shard-iterator', '--stream-arn', arn, '--shard-id', s.ShardId, '--shard-iterator-type', 'TRIM_HORIZON']).json().ShardIterator;
    recs = recs.concat(aws(ADMIN, ['dynamodbstreams', 'get-records', '--shard-iterator', it]).json().Records);
  }
  return recs;
};
const sr = { main: stream(MAIN), audit: stream(AUDIT), forms: stream(FORMS) };
const withIds = Object.values(sr).every((a) => a.every((x) => x.eventID && x.dynamodb.SequenceNumber));
rec('S1-5', '3 表の Streams 到着', '各表に記録あり（EventID・SequenceNumber つき）', `main=${sr.main.length} audit=${sr.audit.length} forms=${sr.forms.length}; ids=${withIds}`, null,
  'Streams は表ごと・別シャード。表をまたぐ順序保証なし（INFO）');

// ⑥ 境界: 100 項目（成功）・101 項目（失敗）・4MB 超（失敗）
const many = (n) => Array.from({ length: n }, (_, i) => ({ Put: { TableName: MAIN, Item: { ...k('a', `m${i}`), v: S('x') } } }));
r = txn(A, many(100));
rec('S1-6a', '100 項目の txn', 'success', `code=${r.code}`, null, ok(r) ? '成功' : r.out.slice(0, 100));
r = txn(A, many(101));
rec('S1-6b', '101 項目の txn', 'ValidationException', r.out.slice(0, 120), null, /ValidationException/.test(r.out) ? '拒否（上限 100）' : '想定外');
const big = 'x'.repeat(380 * 1024);
r = txn(A, Array.from({ length: 12 }, (_, i) => ({ Put: { TableName: MAIN, Item: { ...k('a', `big${i}`), v: S(big) } } })));
rec('S1-6c', '合計 4MB 超（380KB x 12）の txn', 'ValidationException', r.out.slice(0, 140), null, /ValidationException/.test(r.out) ? '拒否（4MB 上限）' : '想定外');

const c = summary();
process.exitCode = c.FAIL ? 1 : 0;
