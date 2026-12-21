// Approval chain check (runbook §8 CH-1..CH-3). Works on typed originals: source docs (before) and cms-audit `orig` (after).
import { sha256Hex, stableOfTyped, type Typed } from './typed.ts';

export interface ChainRec { id: string; d: Record<string, Typed> }
export interface ChainSummary { project: string; records: number; withChain: number; lastSeq: number; lastHash: string | null; breaks: number }

/** prevHash = sha256(stable({id, ...data})) of the previous record; prevId; chainSeq = prev + 1 (functions/src/build/common.ts:81-85) */
export function checkChain(project: string, recs: ChainRec[]): ChainSummary {
  const chained = recs.filter((r) => typeof r.d.chainSeq === 'number').sort((a, b) => (a.d.chainSeq as number) - (b.d.chainSeq as number));
  let breaks = 0;
  for (let i = 0; i < chained.length; i++) {
    const cur = chained[i];
    if (i === 0) { if (cur.d.prevHash !== null && cur.d.prevHash !== undefined && cur.d.chainSeq === 1) breaks++; continue; }
    const prev = chained[i - 1];
    const expect = sha256Hex(stableOfTyped({ id: prev.id, ...prev.d } as Typed));
    if (cur.d.chainSeq !== (prev.d.chainSeq as number) + 1 || cur.d.prevId !== prev.id || cur.d.prevHash !== expect) breaks++;
  }
  const last = chained[chained.length - 1];
  return { project, records: recs.length, withChain: chained.length, lastSeq: last ? (last.d.chainSeq as number) : 0, lastHash: last ? sha256Hex(stableOfTyped({ id: last.id, ...last.d } as Typed)) : null, breaks };
}

export function chainsOfSource(docs: Array<{ path: string; d: Record<string, Typed> }>): ChainSummary[] {
  const by = new Map<string, ChainRec[]>();
  for (const x of docs) { const s = x.path.split('/'); if (s[0] === 'projects' && s[2] === 'approvals' && s.length === 4) (by.get(s[1]) ?? by.set(s[1], []).get(s[1])!).push({ id: s[3], d: x.d }); }
  return [...by.entries()].sort().map(([p, r]) => checkChain(p, r));
}
/** the same check on the migrated originals (cms-audit items with src = approvals) */
export function chainsOfAudit(auditItems: Array<Record<string, any>>): ChainSummary[] {
  const by = new Map<string, ChainRec[]>();
  for (const it of auditItems) if (it.src === 'approvals') { const p = String(it.PK).split('#P#')[1]; (by.get(p) ?? by.set(p, []).get(p)!).push({ id: it.doc_id, d: parseTyped(it.orig) as Record<string, Typed> }); }
  return [...by.entries()].sort().map(([p, r]) => checkChain(p, r));
}
const parseTyped = (s: string) => JSON.parse(s) as Typed;

/** CH-3: per project record count, last chainSeq, last hash must match */
export function compareChains(before: ChainSummary[], after: ChainSummary[]): string[] {
  const out: string[] = [];
  const key = (c: ChainSummary) => `${c.records}|${c.withChain}|${c.lastSeq}|${c.lastHash}`;
  const a = new Map(after.map((c) => [c.project, c]));
  for (const b of before) { const x = a.get(b.project); if (!x) out.push(`CHAIN_MISSING:${b.project.length}`); else if (key(x) !== key(b)) out.push('CHAIN_MISMATCH'); if (b.breaks) out.push('CHAIN_BREAK_SOURCE'); if (x?.breaks) out.push('CHAIN_BREAK_TARGET'); }
  if (after.length !== before.length) out.push('CHAIN_PROJECT_COUNT');
  return out;
}
