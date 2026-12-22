// Log redaction + structured logger. REQ-AWS-805 / REQ-AWS-205(e): never log challengeAnswer, whole event, session, TOTP, passwords,
// tokens, signed URLs, prompts. Allow-list thinking: callers pass small field bags; anything matching below is replaced.
const SENSITIVE_KEY = /^(challengeanswer|answer|password|newpassword|oldpassword|totp|otp|mfacode|event|session|authorization|cookie|set-cookie|token|accesstoken|refreshtoken|idtoken|secret|secretaccesskey|sessiontoken|apikey|api_key|key|signedurl|url|prompt|systemprompt|body|payload|privatekey)$/i;
const SENSITIVE_VALUE: RegExp[] = [
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, // JWT
  /X-Amz-(Signature|Credential|Security-Token)=[^&\s"']+/gi, // presigned URL parts
  /([?&](?:key|token|sig|signature|apikey|api_key)=)[^&\s"']+/gi, // ?key= style secrets
  /AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}/g, // access key ids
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
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redact(v, depth + 1);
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
