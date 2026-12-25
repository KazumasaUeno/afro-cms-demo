// Public password reset (no caller credential): POST /public/auth/password-reset:start {email} -> always 200; :confirm {email, code, newPassword} -> 400 details.field = 'code' | 'newPassword'.
// The login Frame shows the code step after start (LiveLoginPage, AWS only): `resetConfirmMessage` maps the 400 field to the screen text.
import { mapApiError } from '../api/errors';
import { AWS_PASSWORD_TEXT } from './passwordPolicy';

async function post(base: string, path: string, body: unknown, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  const res = await fetchFn(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2, 14)}`.padEnd(16, '0')) }, body: JSON.stringify(body) });
  if (res.ok) return;
  let b: unknown; try { b = await res.json(); } catch { b = undefined; }
  throw mapApiError(res.status, b, res.headers.get('Retry-After'));
}
export const startPasswordReset = (base: string, email: string, fetchFn?: typeof fetch): Promise<void> => post(base, '/public/auth/password-reset:start', { email: email.trim() }, fetchFn);
export const confirmPasswordReset = (base: string, a: { email: string; code: string; newPassword: string }, fetchFn?: typeof fetch): Promise<void> => post(base, '/public/auth/password-reset:confirm', { email: a.email.trim(), code: a.code, newPassword: a.newPassword }, fetchFn);

/** 400 details.field -> screen text (code: wrong or expired; newPassword: the signup policy wording of authErrors.ts). Anything else: the common text. */
export function resetConfirmMessage(e: unknown): string {
  const f = typeof e === 'object' && e && 'details' in e ? (e as { details?: { field?: unknown } }).details?.field : undefined;
  if (f === 'code') return '確認コードが正しくないか、期限が切れています。';
  if (f === 'newPassword') return AWS_PASSWORD_TEXT;
  return 'うまくいきませんでした。もう一度お試しください';
}
