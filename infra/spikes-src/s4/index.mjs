// S4 試作: Pre Token Generation (V2) — サーバー側で MFA 登録状況を署名つきトークンの要求へ入れる。
import { CognitoIdentityProviderClient, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
const c = new CognitoIdentityProviderClient({});
export const handler = async (event) => {
  const r = await c.send(new AdminGetUserCommand({ UserPoolId: event.userPoolId, Username: event.userName }));
  const enrolled = (r.UserMFASettingList ?? []).includes('SOFTWARE_TOKEN_MFA') ? 'true' : 'false';
  event.response = {
    claimsAndScopeOverrideDetails: {
      idTokenGeneration: { claimsToAddOrOverride: { mfa_enrolled: enrolled } },
      accessTokenGeneration: { claimsToAddOrOverride: { mfa_enrolled: enrolled } },
    },
  };
  return event;
};
