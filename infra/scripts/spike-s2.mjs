// S12 / 試作 S2: LeadingKeys＋セッションタグ（GSI・Scan）— AC-COM-11・PERM-09。計画 PLAN_U1 §8。合成データのみ。
// 前提: `cdk deploy afrocms-stg-spk2-leadingkeys -c env=stg -c spike=spk2 --profile afro-cms-stg`。測定後に destroy。
import { ADMIN, ACC_STG, aws, ok, denied, jfile, mustBeStg, assume, rec, summary, S, rid } from './_spike-lib.mjs';
import { writeFileSync } from 'node:fs';

mustBeStg();
const TABLE = 'afrocms-stg-spk2-data';
const BUCKET = `afrocms-stg-spk2-${ACC_STG}-apne1`;
const R = rid();
const item = (pk, sk, extra = {}) => ({ PK: S(pk), SK: S(sk), ...extra });
const idx = (org) => ({ gpk: S(`T#org-${org}#idx`), gsk: S(R), spk: S('ALL'), ssk: S(`${org}-${R}`) });

// ---- 合成データ（管理者）
const seed = [
  item(`T#org-a#p1`, `I#${R}`, { ...idx('a'), secret: S('A-secret') }),
  item(`T#org-b#p1`, `I#${R}`, { ...idx('b'), secret: S('B-secret') }),
  item(`USER#u1`, `PROFILE#${R}`, { gpk: S('USER#u1'), gsk: S(R), spk: S('ALL'), ssk: S(`u-${R}`), name: S('synthetic') }),
];
for (const it of seed) { const r = aws(ADMIN, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(it)]); if (!ok(r)) throw new Error('seed 失敗 ' + r.out.slice(0, 100)); }
const empty = jfile({}); void empty;
for (const key of ['t/org-a/f.txt', 't/org-b/f.txt', 'shared/f.txt']) {
  const r = aws(ADMIN, ['s3api', 'put-object', '--bucket', BUCKET, '--key', key]);
  if (!ok(r)) throw new Error('s3 seed 失敗 ' + r.out.slice(0, 100));
}

const broker = assume(ADMIN, 'afrocms-stg-spk2-broker', { session: 's2br' });
if (broker.error) throw new Error('broker: ' + broker.error);
const tenant = (kind, org, extraTags = {}) => assume(broker, `afrocms-stg-spk2-tenant-${kind}`, { tags: { org, ...extraTags }, session: 's2' });
const H = tenant('hard', 'org-a');
const NV = tenant('naive', 'org-a');
if (H.error || NV.error) throw new Error('tenant: ' + (H.error ?? NV.error));

const get = (ctx, pk, sk) => aws(ctx, ['dynamodb', 'get-item', '--table-name', TABLE, '--key', jfile({ PK: S(pk), SK: S(sk) })]);
const query = (ctx, pk, extra = []) => aws(ctx, ['dynamodb', 'query', '--table-name', TABLE, '--key-condition-expression', 'PK = :p', '--expression-attribute-values', jfile({ ':p': S(pk) }), ...extra]);
const gq = (ctx, index, attr, v, extra = []) => aws(ctx, ['dynamodb', 'query', '--table-name', TABLE, '--index-name', index, '--key-condition-expression', `${attr} = :v`, '--expression-attribute-values', jfile({ ':v': S(v) }), ...extra]);
const A_ = 'T#org-a#p1', B_ = 'T#org-b#p1';
const E = (name, id, ctx, fn, mustDeny) => { const r = fn(ctx); rec(id, name, mustDeny ? 'AccessDenied' : 'success', `code=${r.code}${mustDeny ? ' denied=' + denied(r) : ''}${!mustDeny && !ok(r) ? ' ' + r.out.slice(0, 100) : ''}`, mustDeny ? denied(r) : ok(r)); return r; };

// ① 自社の読み取り
E('A: GetItem 自社', 'S2-1a', H, (c) => get(c, A_, `I#${R}`), false);
E('A: Query 自社', 'S2-1b', H, (c) => query(c, A_), false);
E('A: GSI(gsi-org) Query 自社', 'S2-1c', H, (c) => gq(c, 'gsi-org', 'gpk', 'T#org-a#idx'), false);
// ② 他社
E('A: GetItem 他社(B)', 'S2-2a', H, (c) => get(c, B_, `I#${R}`), true);
E('A: Query 他社(B)', 'S2-2b', H, (c) => query(c, B_), true);
E('A: BatchGetItem 他社(B)', 'S2-2c', H, (c) => aws(c, ['dynamodb', 'batch-get-item', '--request-items', jfile({ [TABLE]: { Keys: [{ PK: S(B_), SK: S(`I#${R}`) }] } })]), true);
E('A: TransactGetItems 他社(B)', 'S2-2d', H, (c) => aws(c, ['dynamodb', 'transact-get-items', '--transact-items', jfile([{ Get: { TableName: TABLE, Key: { PK: S(B_), SK: S(`I#${R}`) } } }])]), true);
E('A: 他社(B)へ Put', 'S2-2e', H, (c) => aws(c, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(item(`T#org-b#p1`, `X#${R}`))]), true);
E('A: 他社(B)を Select COUNT で件数のみ取得（漏れ確認）', 'S2-2f', H, (c) => query(c, B_, ['--select', 'COUNT']), true);
// ③ GSI
E('A: GSI(gsi-org) で B のパーティションを Query', 'S2-3a', H, (c) => gq(c, 'gsi-org', 'gpk', 'T#org-b#idx'), true);
E('A: 全社共通 GSI(gsi-shared) を Query', 'S2-3b', H, (c) => gq(c, 'gsi-shared', 'spk', 'ALL'), true);
// ④ Scan
const scanT = (c) => aws(c, ['dynamodb', 'scan', '--table-name', TABLE]);
const scanI = (c) => aws(c, ['dynamodb', 'scan', '--table-name', TABLE, '--index-name', 'gsi-org']);
const pq = (c) => aws(c, ['dynamodb', 'execute-statement', '--statement', `SELECT * FROM "${TABLE}"`]);
E('hard(Null+明示Deny): Scan 表', 'S2-4a', H, scanT, true);
E('hard: Scan GSI', 'S2-4b', H, scanI, true);
E('hard: PartiQL SELECT *', 'S2-4c', H, pq, true);
const nvScan = scanT(NV);
rec('S2-4d', 'naive(ForAllValues のみ・Scan を許可リストに入れた形): Scan 表', '落とし穴: 許可される（ForAllValues はキー無しで真）', `code=${nvScan.code}; denied=${denied(nvScan)}; items=${ok(nvScan) ? nvScan.json().Count : '-'}`, null, ok(nvScan) ? '落とし穴を実機確認（他社データが読める）' : '拒否された（落とし穴なし）');
const nvPq = pq(NV);
rec('S2-4e', 'naive: PartiQL SELECT *', '同上', `code=${nvPq.code}; denied=${denied(nvPq)}`, null);
E('naive: GetItem 他社(B)（個別キーは LeadingKeys で拒否されるか）', 'S2-4f', NV, (c) => get(c, B_, `I#${R}`), true);
// ⑤ 全社共通項目
E('A: 全社共通 USER# の GetItem（PERM-09）', 'S2-5a', H, (c) => get(c, 'USER#u1', `PROFILE#${R}`), true);
E('A: 全社共通 USER# の Query', 'S2-5b', H, (c) => query(c, 'USER#u1'), true);
// ⑥ S3
const s3get = (c, key) => aws(c, ['s3api', 'get-object', '--bucket', BUCKET, '--key', key, process.platform === 'win32' ? 'NUL' : '/dev/null']);
const s3ls = (c, prefix) => aws(c, ['s3api', 'list-objects-v2', '--bucket', BUCKET, ...(prefix ? ['--prefix', prefix] : [])]);
E('S3 GetObject 自社 t/org-a/', 'S2-6a', H, (c) => s3get(c, 't/org-a/f.txt'), false);
E('S3 GetObject 他社 t/org-b/', 'S2-6b', H, (c) => s3get(c, 't/org-b/f.txt'), true);
E('S3 GetObject shared/', 'S2-6c', H, (c) => s3get(c, 'shared/f.txt'), true);
E('S3 ListBucket prefix=t/org-a/', 'S2-6d', H, (c) => s3ls(c, 't/org-a/'), false);
E('S3 ListBucket prefix=t/org-b/', 'S2-6e', H, (c) => s3ls(c, 't/org-b/'), true);
E('S3 ListBucket prefix なし', 'S2-6f', H, (c) => s3ls(c, ''), true);
// ⑦ タグの注入
const tryTag = (label, value, extra = {}, wantOk = false) => {
  const r = assume(broker, 'afrocms-stg-spk2-tenant-hard', { tags: value === null ? extra : { org: value, ...extra }, session: 's2t' });
  const got = !r.error;
  rec(`S2-7:${label}`, `タグ ${label} で AssumeRole`, wantOk ? '許可' : '拒否', got ? '許可された' : r.error.slice(0, 90), got === wantOk);
  return r;
};
tryTag('正常 org-a', 'org-a', {}, true);
tryTag('ワイルドカード *', '*');
tryTag('空文字', '');
tryTag('A#（# は不正）', 'A#');
tryTag('形式外 "org-"（接頭辞のみ）', 'org-');
tryTag('形式外 "a"（接頭辞なし）', 'a');
tryTag('大文字 ORG-a', 'ORG-a');
tryTag('300 文字', 'org-' + 'a'.repeat(296));
tryTag('余分なタグキー dept', 'org-a', { dept: 'x' });
tryTag('org タグ無し・別キーのみ', null, { Org: 'org-a' });
const reassume = aws(H, ['sts', 'assume-role', '--role-arn', `arn:aws:iam::${ACC_STG}:role/afrocms-stg-spk2-tenant-hard`, '--role-session-name', 'xx', '--tags', jfile([{ Key: 'org', Value: 'org-b' }])]);
rec('S2-7:self-switch', 'テナントのセッションが org=org-b で再 AssumeRole（なりすまし）', 'AccessDenied', reassume.code === 0 ? '許可された' : `denied=${denied(reassume)} ${denied(reassume) ? '' : reassume.out.slice(0, 80)}`, denied(reassume));
// 公式文書の確認事項: タグ値の許可文字（* # ? は不可）— API で * と # が弾かれたかは上の結果を参照
// ⑧ 属性・インデックス投影スプーフィング（書き込み側）
const spoof = aws(H, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(item(`T#org-a#p1`, `SPOOF#${R}`, { gpk: S('T#org-b#idx'), gsk: S(`spoof-${R}`) }))]);
const seen = aws(ADMIN, ['dynamodb', 'query', '--table-name', TABLE, '--index-name', 'gsi-org', '--key-condition-expression', 'gpk = :v AND gsk = :s', '--expression-attribute-values', jfile({ ':v': S('T#org-b#idx'), ':s': S(`spoof-${R}`) })]);
rec('S2-8a', 'A が自分の PK のまま GSI キー属性に B のパーティション値を書く（索引汚染）', '[UNKNOWN→実測] IAM では防げない見込み', `put code=${spoof.code}; visible in B's GSI partition=${ok(seen) && seen.json().Count > 0}`, null, ok(spoof) && ok(seen) && seen.json().Count > 0 ? '汚染可能: GSI のキー属性は書き込み側で検証が必要（Lambda/スキーマ側）' : '防げた');
aws(ADMIN, ['dynamodb', 'delete-item', '--table-name', TABLE, '--key', jfile({ PK: S('T#org-a#p1'), SK: S(`SPOOF#${R}`) })]);
// ⑨ Streams
const ds = aws(H, ['dynamodbstreams', 'describe-stream', '--stream-arn', aws(ADMIN, ['dynamodb', 'describe-table', '--table-name', TABLE]).json().Table.LatestStreamArn]);
rec('S2-9', 'テナントの Streams DescribeStream/GetRecords', 'AccessDenied', `denied=${denied(ds)}`, denied(ds));

const c = summary();
process.exitCode = c.FAIL ? 1 : 0;
