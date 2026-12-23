// Minimal SigV4 (POST, JSON body, no query) with node:crypto only. Why not the SDK signer: @smithy/signature-v4 is not a declared dependency of this package
// (only a transitive one); a hand-rolled signer of this size is pinned against it in test/realtime.test.ts (identical output for the same input).
import { createHash, createHmac } from 'node:crypto';

export interface AwsCreds { accessKeyId: string; secretAccessKey: string; sessionToken?: string }
const sha256hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const hmac = (k: Buffer | string, d: string): Buffer => createHmac('sha256', k).update(d, 'utf8').digest();

/** Returns the headers to send (lowercase names). `now` is injected for tests. */
export function signPost(a: { host: string; path: string; body: string; region: string; service: string; creds: AwsCreds; now: Date }): Record<string, string> {
  const amzDate = a.now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); // YYYYMMDDTHHMMSSZ
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = { 'content-type': 'application/json', host: a.host, 'x-amz-date': amzDate };
  if (a.creds.sessionToken) headers['x-amz-security-token'] = a.creds.sessionToken;
  const names = Object.keys(headers).sort();
  const canonical = ['POST', a.path, '', ...names.map((n) => `${n}:${(headers[n] as string).trim()}`), '', names.join(';'), sha256hex(a.body)].join('\n');
  const scope = `${day}/${a.region}/${a.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${a.creds.secretAccessKey}`, day), a.region), a.service), 'aws4_request');
  const sig = createHmac('sha256', key).update(toSign, 'utf8').digest('hex');
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${a.creds.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}` };
}
