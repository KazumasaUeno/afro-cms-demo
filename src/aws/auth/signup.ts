// Invited self sign-up (AWS): maps a Cognito failure of SignUp / ConfirmSignUp / ResendConfirmationCode to the screen text (existing wording reused).
import { CognitoError } from './cognito';
import { AWS_PASSWORD_TEXT } from './passwordPolicy';
import { authErrorMessage } from '../../live/authErrors';

// ONE text for "no invite" / "already registered" / "the pool refused" (security M7: the screen must not tell which e-mail has an invite or an account)
export const SIGNUP_NO_INVITE = '登録を進められませんでした。招待を受けたメールアドレスか確かめてください。すでに登録済みの場合は「ログイン」または「パスワードを忘れた方」からお進みください。わからない場合はアフロの担当者にお問い合わせください。';
export const SIGNUP_BAD_CODE = '確認コードが正しくないか、期限が切れています。';

export function signUpMessage(e: unknown): string {
  if (!(e instanceof CognitoError)) return authErrorMessage(e);
  if (e.kind === 'network') return authErrorMessage({ code: 'auth/network-request-failed' });
  switch (e.awsType) {
    case 'UserLambdaValidationException': // PreSignUp rejected (no invite)
    case 'UsernameExistsException': // already registered
    case 'UserNotFoundException': // confirm / resend for an address that never signed up
    case 'NotAuthorizedException':
    case 'InvalidParameterException':
    case 'AliasExistsException': return SIGNUP_NO_INVITE;
    case 'CodeMismatchException':
    case 'ExpiredCodeException': return SIGNUP_BAD_CODE;
    case 'InvalidPasswordException': return AWS_PASSWORD_TEXT;
    case 'TooManyRequestsException':
    case 'LimitExceededException': return authErrorMessage({ code: 'auth/too-many-requests' });
    default: return authErrorMessage({});
  }
}
