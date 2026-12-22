// U1 の結び（スタブ）。ロジックは U3a。何も作らない（問いを出さない）。
export const handler = async (event) => {
  event.response = { publicChallengeParameters: {}, privateChallengeParameters: {}, challengeMetadata: 'STUB' };
  return event;
};
