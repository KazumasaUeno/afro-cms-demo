// Log redaction + structured logger. REQ-AWS-805 / REQ-AWS-205(e): never log challengeAnswer, whole event, session, TOTP, passwords,
// tokens, signed URLs, prompts. Allow-list thinking: callers pass small field bags; anything matching below is replaced.
// Substring match on the KEY NAME (fail-closed), with a small allow-list of known-safe field names.
const SENSITIVE_KEY = /token|secret|password|passwd|session|answer|otp|totp|code|key|cookie|auth|challenge|signature|credential|email|phone|prompt|body|payload|event|url/i;
const SAFE_KEYS = new Set(['requestid', 'clientrequestid', 'errorcode', 'statuscode', 'orgid', 'projectid', 'routeid', 'skTail'.toLowerCase(), 'count', 'fn', 'kind', 'why', 'level', 'msg', 'durationms']);
const isSensitiveKey = (k: string): boolean => !SAFE_KEYS.has(k.toLowerCase()) && SENSITIVE_KEY.test(k);
const SENSITIVE_VALUE: RegExp[] = [
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, // JWT
  /X-Amz-(Signature|Credential|Security-Token)=[^&\s"']+/gi, // presigned URL parts
  /([?&](?:key|token|sig|signature|apikey|api_key)=)[^&\s"']+/gi, // ?key= style secrets
  /AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}/g, // access key ids
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, // email addresses (REQ: log emails only as hashes)
];
export const REDACTED = '[REDACTED]';
const MAX_DEPTH = 6;
const MAX_STRING = 2000;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[DEPTH]';
  if (value === null || typeof value === 'number' || typeof value === 'boolean' || value === undefined) return value;
  if (typeof value === 'string') {
    let s = value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...[TRUNCATED]` : value;
    for (const re of SENSITIVE_VALUE) s = s.replace(re, (m, p1) => (typeof p1 === 'string' && m.startsWith(p1) && /^[?&]/.test(p1) ? `${p1}${REDACTED}` : REDACTED));
    return s;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: redact(value.message, depth + 1) }; // no stack, no cause
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = isSensitiveKey(k) ? REDACTED : redact(v, depth + 1);
    return out;
  }
  return String(typeof value);
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export interface Logger {
  debug(msg: string, f?: Record<string, unknown>): void;
  info(msg: string, f?: Record<string, unknown>): void;
  warn(msg: string, f?: Record<string, unknown>): void;
  error(msg: string, f?: Record<string, unknown>): void;
}
export type LogSink = (line: string) => void;

/** JSON-lines logger bound to a request id. Everything is redacted on the way out. */
export function createLogger(sink: LogSink, base: { requestId: string; fn?: string }): Logger {
  const emit = (level: LogLevel, msg: string, f?: Record<string, unknown>): void => {
    const rec = { level, msg: redact(msg), ...(redact(f ?? {}) as Record<string, unknown>), requestId: base.requestId, ...(base.fn ? { fn: base.fn } : {}) };
    sink(JSON.stringify(rec));
  };
  return { debug: (m, f) => emit('debug', m, f), info: (m, f) => emit('info', m, f), warn: (m, f) => emit('warn', m, f), error: (m, f) => emit('error', m, f) };
}
