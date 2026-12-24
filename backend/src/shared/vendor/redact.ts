// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/redact.ts (redactText only) @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
const D = '[0-9０-９]';
const SEP = '[-‐‑–—−－ー ]';
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'「」（）()、。]+/giu;
const EMAIL_RE = /[A-Za-z0-9._%+-]+[@＠][A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu;
const POSTAL_RE = new RegExp(`〒 ?${D}{3}${SEP}?${D}{4}|(?<![-0-9０-９－ー])${D}{3}[-－ー]${D}{4}(?![-0-9０-９－ー])`, 'gu');
const PHONE_RE = new RegExp(`(?<![0-9０-９])(?:[+＋] ?(?:81|８１)${SEP}?[(（]?0?[)）]?|0|０)${D}(?:${SEP}?[()（）]?${D}){7,11}(?![0-9０-９])`, 'gu');

const digitsOf = (s: string) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, '');

function isPhone(m: string): boolean {
  const d = digitsOf(m);
  if (/^[+＋]/.test(m)) return d.length >= 11 && d.length <= 13; // 81 + 9〜10 桁（先頭の 0 を書く表記も許す）
  return d.length >= 10 && d.length <= 11 && d.startsWith('0');
}

/** メール → [メール]・電話 → [電話]・URL → [URL]・郵便番号 → [郵便番号]（URL を先に消す: URL 内のメール風の文字列ごと消す） */
export function redactText(s: string): string {
  return s
    .replace(URL_RE, '[URL]')
    .replace(EMAIL_RE, '[メール]')
    .replace(POSTAL_RE, '[郵便番号]')
    .replace(PHONE_RE, (m) => (isPhone(m) ? '[電話]' : m));
}

