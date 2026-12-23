// Redaction BEFORE any text goes to an external AI provider (REQ-AWS-609 / law L-03). Pure. Port of functions/src/ai/shared/redact.ts (same regexes).
// email -> [メール], phone -> [電話], URL -> [URL], postal code -> [郵便番号]. URLs are removed first (an e-mail-like string inside a URL goes with it).
// Defense in depth: keys / tokens / signed URL parts that look like secrets are also removed (a prompt must never carry a credential).
const D = '[0-9０-９]';
const SEP = '[-‐‑–—−－ー ]';
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'「」（）()、。]+/giu;
const EMAIL_RE = /[A-Za-z0-9._%+-]+[@＠][A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu;
const POSTAL_RE = new RegExp(`〒 ?${D}{3}${SEP}?${D}{4}|(?<![-0-9０-９－ー])${D}{3}[-－ー]${D}{4}(?![-0-9０-９－ー])`, 'gu');
const PHONE_RE = new RegExp(`(?<![0-9０-９])(?:[+＋] ?(?:81|８１)${SEP}?[(（]?0?[)）]?|0|０)${D}(?:${SEP}?[()（）]?${D}){7,11}(?![0-9０-９])`, 'gu');
const SECRET_RES: RegExp[] = [
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, // JWT
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\bsk-[A-Za-z0-9_-]{16,}\b/g, // provider-style secret key
  /\bAIza[0-9A-Za-z_-]{20,}\b/g, // Google API key
];
const digitsOf = (s: string): string => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, '');
function isPhone(m: string): boolean {
  const d = digitsOf(m);
  if (/^[+＋]/.test(m)) return d.length >= 11 && d.length <= 13;
  return d.length >= 10 && d.length <= 11 && d.startsWith('0');
}
export function redactText(s: string): string {
  let out = s;
  for (const re of SECRET_RES) out = out.replace(re, '[SECRET]');
  return out.replace(URL_RE, '[URL]').replace(EMAIL_RE, '[メール]').replace(POSTAL_RE, '[郵便番号]').replace(PHONE_RE, (m) => (isPhone(m) ? '[電話]' : m));
}
export function hostnameOf(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase().replace(/^www\./, '') : '';
  } catch { return ''; }
}
/** Question ids that may be sent (q-infra / q-dns-* never). */
export const AI_SENT_QUESTION_IDS = ['q-url', 'q-purpose', 'q-issue', 'q-competitor', 'q-improve', 'q-keep', 'q-target', 'q-strength', 'q-market', 'q-content', 'q-feature', 'q-cv', 'q-seo', 'q-ops', 'q-schedule', 'q-other'] as const;
export const AI_REQUIRED_QUESTION_IDS = ['q-url', 'q-purpose', 'q-issue', 'q-improve'] as const;
export type Sent = Record<string, string | string[]>;
const asText = (v: unknown): string => (Array.isArray(v) ? v.join('\n') : typeof v === 'string' ? v : '');
/** Answers as sent: allow-listed ids only; q-url as host name only; q-competitor never (hosts are sent separately); free text redacted. */
export function buildSentAnswers(answers: Record<string, unknown>): Sent {
  const out: Sent = {};
  for (const id of AI_SENT_QUESTION_IDS) {
    const v = answers[id];
    if (id === 'q-competitor') continue;
    if (id === 'q-url') { const h = hostnameOf(asText(v)); if (h) out[id] = h; continue; }
    if (Array.isArray(v)) { const l = v.map((x) => redactText(String(x)).trim()).filter(Boolean); if (l.length) out[id] = l; }
    else if (typeof v === 'string' && v.trim()) out[id] = redactText(v).trim();
  }
  return out;
}
export function competitorHostsOf(answers: Record<string, unknown>): string[] {
  return [...new Set(asText(answers['q-competitor']).split(/[\s、,，]+/u).map(hostnameOf).filter(Boolean))].slice(0, 5);
}
export const isAnswered = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0);
export const missingRequired = (answers: Record<string, unknown>): string[] => AI_REQUIRED_QUESTION_IDS.filter((id) => !isAnswered(answers[id]));
