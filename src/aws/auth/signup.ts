// Invited self sign-up (AWS): maps a Cognito failure of SignUp / ConfirmSignUp / ResendConfirmationCode to the screen text (existing wording reused).
import { CognitoError } from './cognito';
import { AWS_PASSWORD_TEXT } from './passwordPolicy';
import { authErrorMessage } from '../../live/authErrors';

export const SIGNUP_NO_INVITE = 'このメールアドレスでは利用できる招待が見つかりませんでした。招待を受けたメールアドレスか確かめ、わからない場合はアフロの担当者にお問い合わせください。';
export const SIGNUP_BAD_CODE = '確認コードが正しくないか、期限が切れています。';

export function signUpMessage(e: unknown): string {
  if (!(e instanceof CognitoError)) return authErrorMessage(e);
  if (e.kind === 'network') return authErrorMessage({ code: 'auth/network-request-failed' });
  switch (e.awsType) {
    case 'UserLambdaValidationException': return SIGNUP_NO_INVITE; // PreSignUp rejected (no invite)
    case 'UsernameExistsException': return authErrorMessage({ code: 'auth/email-already-in-use' });
    case 'CodeMismatchException':
    case 'ExpiredCodeException': return SIGNUP_BAD_CODE;
    case 'InvalidPasswordException': return AWS_PASSWORD_TEXT;
    case 'TooManyRequestsException':
    case 'LimitExceededException': return authErrorMessage({ code: 'auth/too-many-requests' });
    default: return authErrorMessage({});
  }
}
