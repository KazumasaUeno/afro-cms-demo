// S3 試作: AppSync Events の Lambda 認可（接続・購読）。権限の正は DynamoDB の合成データ。値・トークンはログに出さない。
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
const ddb = new DynamoDBClient({});
const T = process.env.PERM_TABLE;
const get = async (pk) => (await ddb.send(new GetItemCommand({ TableName: T, Key: { PK: { S: pk } }, ConsistentRead: true }))).Item;

export const handler = async (event) => {
  const rc = event.requestContext ?? {};
  const op = rc.operation;
  const channel = rc.channel ?? '';
  const cfg = await get('CFG#ttl');

  const token = String(event.authorizationToken ?? '');
  const userId = token.startsWith('tok-') ? token.slice(4) : '';
  let ttl = Number(cfg?.ttl?.N ?? '300');
  const deny = () => ({ isAuthorized: false, ttlOverride: ttl });
  console.log(JSON.stringify({ op, channel, rcKeys: Object.keys(rc), evKeys: Object.keys(event), ttl }));
  if (!userId) return deny();
  const user = await get(`USER#${userId}`);
  if (!user) return deny();
  if (user.ttl) ttl = Number(user.ttl.N); // 利用者ごとの TTL（試験用）
  if (op === 'EVENT_PUBLISH') return deny(); // クライアントからの発行は常に拒否
  const ctx = { userId };
  if (op !== 'EVENT_SUBSCRIBE') return { isAuthorized: true, handlerContext: ctx, ttlOverride: ttl }; // 接続: 実在ユーザーなら可
  const m = /^\/(internal|client)\/([a-z0-9]+)(\/.*)?$/.exec(channel);
  if (!m) return deny();
  const [, kind, pid] = m;
  const proj = await get(`PROJECT#${pid}`);
  if (!proj) return deny();
  const canView = user.can_view?.BOOL === true;
  const sameOrg = user.org?.S === proj.org?.S;
  const role = user.role?.S;
  const roleOk = kind === 'internal' ? role === 'staff' : role === 'staff' || role === 'client';
  return canView && sameOrg && roleOk ? { isAuthorized: true, handlerContext: ctx, ttlOverride: ttl } : deny();
};
