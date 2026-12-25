// Sign-in state machine (pure; the provider feeds it Cognito results). One failure text for everything but "no connection" (P0-9: no oracle for
// wrong password / unknown mail / locked / wrong code). A 3rd lock etc. is told by the mail the backend sends, not by this screen.
import { CognitoError, type Challenge, type Step, type Tokens } from './cognito';

export type LoginStep =
  | { kind: 'credentials' }
  | { kind: 'totp'; email: string; challenge: Challenge }
  | { kind: 'enroll'; email: string; tokens: Tokens; secret?: string }
  | { kind: 'done'; tokens: Tokens };

export const LOGIN_FAILED_TEXT = 'メールアドレスまたはパスワードが正しくありません';
export const CODE_FAILED_TEXT = '確認コードが正しくありません。認証アプリに表示されている最新の 6 桁を入力してください';
export const NETWORK_TEXT = '通信できませんでした。接続を確かめてもう一度お試しください';
export const TOTP_HELP_TEXT = '認証アプリに表示されている 6 桁のコードを入力してください。';

/** Text for a failed attempt. `phase` decides the single message of that screen. */
export function failureText(e: unknown, phase: 'password' | 'code'): string {
  if (e instanceof CognitoError && e.kind === 'network') return NETWORK_TEXT;
  return phase === 'code' ? CODE_FAILED_TEXT : LOGIN_FAILED_TEXT;
}

export const isSixDigits = (s: string): boolean => /^\d{6}$/.test(s);

export interface MfaStatus { enrolled: boolean; required: boolean }

/** After the password step. tokens + needs enrolment -> 'enroll' (tokens stay in memory only); tokens -> 'done'; challenge totp -> 'totp'. */
export function afterPassword(email: string, step: Step, mfa?: MfaStatus): LoginStep {
  if (step.kind === 'challenge') return step.challenge.kind === 'totp' ? { kind: 'totp', email, challenge: step.challenge } : { kind: 'credentials' };
  if (mfa && mfa.required && !mfa.enrolled) return { kind: 'enroll', email, tokens: step.tokens };
  return { kind: 'done', tokens: step.tokens };
}
export function afterTotp(step: Step): LoginStep {
  return step.kind === 'tokens' ? { kind: 'done', tokens: step.tokens } : { kind: 'credentials' }; // a second challenge is never expected: back to the start
}
