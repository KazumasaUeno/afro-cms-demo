// AppSync Events の Lambda 認可（スタブ）。実装は U4。全拒否（失敗側に倒す）。トークン・チャンネルはログに出さない。
export const handler = async () => ({ isAuthorized: false, ttlOverride: 0 });
