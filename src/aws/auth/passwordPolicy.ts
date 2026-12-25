// AWS pool password policy (infra/lib/stacks/auth-stack.ts:65): 12+ chars, lower, upper, digit, symbol. Firebase path keeps 8 (authErrors.ts).
export const AWS_PASSWORD_MIN = 12;
export const AWS_PASSWORD_TEXT = 'パスワードは 12 文字以上で、英大文字・英小文字・数字・記号をそれぞれ含めて入力してください';
export function awsPasswordOk(p: string): boolean {
  return p.length >= AWS_PASSWORD_MIN && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);
}
