// Public password reset (no caller credential): POST /public/auth/password-reset:start {email} -> always 200; :confirm {email, code, newPassword} -> 400 details.field = 'code' | 'newPassword'.
// The login Frame shows the code step after start (LiveLoginPage, AWS only): `resetConfirmMessage` maps the 400 field to the screen text.
import { mapApiError } from '../api/errors';
import { defaultKey } from '../api/client';
import { authErrorMessage } from '../../live/authErrors';
import { AWS_PASSWORD_TEXT } from './passwordPolicy';

async function post(base: string, path: string, body: unknown, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  const res = await fetchFn(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': defaultKey() }, body: JSON.stringify(body) });
  if (res.ok) return;
  let b: unknown; try { b = await res.json(); } catch { b = undefined; }
  throw mapApiError(res.status, b, res.headers.get('Retry-After'));
}
export const startPasswordReset = (base: string, email: string, fetchFn?: typeof fetch): Promise<void> => post(base, '/public/auth/password-reset:start', { email: email.trim() }, fetchFn);
export const confirmPasswordReset = (base: string, a: { email: string; code: string; newPassword: string }, fetchFn?: typeof fetch): Promise<void> => post(base, '/public/auth/password-reset:confirm', { email: a.email.trim(), code: a.code, newPassword: a.newPassword }, fetchFn);

/** 400 details.field -> screen text (code: wrong or expired; newPassword: the signup policy wording of authErrors.ts). Anything else: the common text. */
/** throttled (429) / no connection: the common sign-in texts (not "wrong code"). */
function transientMessage(e: unknown): string | null {
  const code = typeof e === 'object' && e && 'code' in e ? String((e as { code: unknown }).code) : '';
  if (code === 'resource-exhausted') return authErrorMessage({ code: 'auth/too-many-requests' });
  if (code === 'unavailable') return authErrorMessage({ code: 'auth/network-request-failed' });
  return null;
}
/** The send-code step: always 200 on success, so a failure is throttling / no connection / the common text. */
export const resetStartMessage = (e: unknown): string => transientMessage(e) ?? authErrorMessage(e);
export function resetConfirmMessage(e: unknown): string {
  const t = transientMessage(e);
  if (t) return t;
  const f = typeof e === 'object' && e && 'details' in e ? (e as { details?: { field?: unknown } }).details?.field : undefined;
  if (f === 'code') return '確認コードが正しくないか、期限が切れています。';
  if (f === 'newPassword') return AWS_PASSWORD_TEXT;
  return 'うまくいきませんでした。もう一度お試しください';
}
