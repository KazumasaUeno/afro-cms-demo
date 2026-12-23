// The signal is content-free: {kind, projectId, ver?}. Nothing else can be encoded (REQ-AWS-601). The screen re-reads through the API (which authorizes).
import { SIGNAL_KINDS } from './registry.ts';
import type { SignalKind } from './registry.ts';

export interface Signal { kind: SignalKind; projectId: string; /** Item version, or the NEW generation for kind 'perm'. */ ver?: number }

/** Only these three keys can ever leave the server. */
export function encodeSignal(s: Signal): string {
  if (!(SIGNAL_KINDS as readonly string[]).includes(s.kind)) throw new Error('unknown signal kind');
  if (!/^[a-z0-9]{1,50}$/.test(s.projectId)) throw new Error('bad projectId');
  if (s.ver !== undefined && !(Number.isSafeInteger(s.ver) && s.ver >= 0)) throw new Error('bad ver');
  return JSON.stringify({ kind: s.kind, projectId: s.projectId, ...(s.ver !== undefined ? { ver: s.ver } : {}) });
}
