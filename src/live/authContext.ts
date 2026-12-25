import { createContext, useContext } from 'react';
import type { LiveSession } from './session';

/** AuthContext と型（Firebase を import しない。AWS 版の AwsAuthProvider も同じ Context に値を入れる。値の作り方は live/auth.tsx と aws/auth/AwsAuthProvider.tsx） */
export type AuthState =
  | { kind: 'loading' }
  | { kind: 'signedOut'; reason?: string }
  | { kind: 'unverified'; email: string }
  | { kind: 'noInvite'; email: string }
  | { kind: 'active'; session: LiveSession };

/** AWS 版のログインの途中の段（認証アプリの 6 桁・初回の登録）。Firebase 版では常に undefined（ログインの画面は今のまま） */
export interface LoginExtra {
  step: 'totp' | 'enroll';
  email: string;
  /** enroll: 認証アプリに入れるキー（手入力用）と otpauth の URI。取得前は undefined */
  secret?: string;
  otpauthUri?: string;
  submitCode: (code: string) => Promise<void>;
  startEnroll: () => Promise<void>;
  confirmEnroll: (code: string) => Promise<void>;
  cancel: () => void;
}

export interface AuthValue {
  /** AWS 版だけ。ログインの途中の段があるとき */
  login?: LoginExtra | null;
  state: AuthState;
  /** remember = 「ログインしたままにする」（true: ブラウザを閉じても残る localStorage／false: タブを閉じると消える sessionStorage。既定 false） */
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  resendVerification: () => Promise<void>;
  /** パスワードの再設定メール。登録の無いメールでも成功として返す（どのメールが登録済みかを推測させない。security M1） */
  resetPassword: (email: string) => Promise<void>;
  /** AWS 版だけ: 再設定の確認（メールで届く 6 桁のコード＋新しいパスワード）。Firebase 版では undefined（メールのリンクで決める） */
  confirmReset?: (email: string, code: string, newPassword: string) => Promise<void>;
  /** AWS 版だけ: 招待を受けた方の初回登録（Cognito SignUp → メールの 6 桁 → ConfirmSignUp）。Firebase 版では undefined（招待メールのリンクでパスワードを決める） */
  signUp?: {
    start: (email: string, name: string, password: string) => Promise<void>;
    confirm: (email: string, code: string) => Promise<void>;
    resend: (email: string) => Promise<void>;
  };
  /** 確認メールのリンクを開いた後に押す（ユーザー情報と ID トークンを取り直す） */
  recheck: () => Promise<void>;
  signOut: (reason?: string) => Promise<void>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useLiveAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('LiveAuthProvider の内側で使う');
  return v;
}

