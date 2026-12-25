// Public password reset (no caller credential): POST /public/auth/password-reset:start {email} -> always 200; :confirm {email, code, newPassword} -> 400 details.field = 'code' | 'newPassword'.
// The existing reset screen only has the email step; `confirmPasswordReset` is ready for the code step (no new screen in this part).
import { mapApiError } from '../api/errors';

async function post(base: string, path: string, body: unknown, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  const res = await fetchFn(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2, 14)}`.padEnd(16, '0')) }, body: JSON.stringify(body) });
  if (res.ok) return;
  let b: unknown; try { b = await res.json(); } catch { b = undefined; }
  throw mapApiError(res.status, b, res.headers.get('Retry-After'));
}
export const startPasswordReset = (base: string, email: string, fetchFn?: typeof fetch): Promise<void> => post(base, '/public/auth/password-reset:start', { email: email.trim() }, fetchFn);
export const confirmPasswordReset = (base: string, a: { email: string; code: string; newPassword: string }, fetchFn?: typeof fetch): Promise<void> => post(base, '/public/auth/password-reset:confirm', { email: a.email.trim(), code: a.code, newPassword: a.newPassword }, fetchFn);
