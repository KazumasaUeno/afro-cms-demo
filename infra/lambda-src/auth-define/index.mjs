// U1 の結び（スタブ）。ロジックは U3a。失敗側に倒す: 常に認証失敗を返し、トークンは発行しない。
// 値（event 全体・答え・セッション）はログに出さない。
export const handler = async (event) => {
  event.response = { issueTokens: false, failAuthentication: true };
  return event;
};
