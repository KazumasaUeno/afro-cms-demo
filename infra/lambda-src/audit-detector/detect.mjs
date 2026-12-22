// S5 試作: 追記専用表の上書き・削除の検知。分類は純関数（Lambda 単体テストで TTL 除外を検証）。
/** MODIFY / REMOVE のみ違反。TTL による REMOVE（userIdentity が dynamodb サービス）は除外。 */
export function classify(record) {
  const n = record?.eventName;
  if (n === 'MODIFY') return { violation: true, reason: 'MODIFY' };
  if (n === 'REMOVE') {
    const u = record.userIdentity;
    if (u && u.type === 'Service' && u.principalId === 'dynamodb.amazonaws.com') return { violation: false, reason: 'TTL' };
    return { violation: true, reason: 'REMOVE' };
  }
  return { violation: false, reason: 'INSERT' };
}
