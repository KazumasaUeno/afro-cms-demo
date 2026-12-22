// U1 の結び（スタブ）。ロジックは U3a。常に不正解（失敗側に倒す）。答え（challengeAnswer）は読まない・ログに出さない。
export const handler = async (event) => {
  event.response = { answerCorrect: false };
  return event;
};
