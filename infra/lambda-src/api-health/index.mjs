// U1 の骨組み: 認証つきの health だけ。値・環境変数・イベントの中身を返さない・ログに出さない。
export const handler = async () => ({
  statusCode: 200,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify({ ok: true }),
});
