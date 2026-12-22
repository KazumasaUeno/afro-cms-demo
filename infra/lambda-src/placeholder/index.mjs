// U2 以降で置き換える枠。何もせず 501 を返す（公開面ではない。呼び出し元の API は未作成）。
export const handler = async () => ({ statusCode: 501, body: 'not implemented' });
