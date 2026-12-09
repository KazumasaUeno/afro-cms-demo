/**
 * フォローアップの下書き（純関数。AC-I10・UK-1）。診断の所見から選んだものだけを projects/{pid}/followUps/{id} の**社内の下書き**にする。
 * 新しい案件は作らない（siteKey・案件 ID・URL を作らない。新案件の作成は siteKeys の一意性の調査＝UNKNOWN が済むまで保留）。
 * 偽申告（T-C2）: 空・配列でない・存在しない所見・多すぎる選択は拒否。重複は 1 件にまとめる
 */
export const FOLLOW_UP_MAX_FINDINGS = 20;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const s = (v: unknown, max: number): string => (typeof v === 'string' ? [...v].slice(0, max).join('') : '');

export function buildFollowUpDraft(x: { diagnosis: unknown; findingIds: unknown; byUid: string; now: Date }) {
  const d = isObj(x.diagnosis) ? x.diagnosis : {};
  if (!Array.isArray(x.findingIds) || x.findingIds.length === 0 || x.findingIds.length > FOLLOW_UP_MAX_FINDINGS) throw new Error('findingIds is invalid');
  const all = isObj(d.ai) && Array.isArray(d.ai.findings) ? (d.ai.findings as unknown[]).filter(isObj) : [];
  const byId = new Map(all.map((f) => [String(f.id), f]));
  const picked: Obj[] = [];
  const seen = new Set<string>();
  for (const id of x.findingIds) {
    if (typeof id !== 'string' || !byId.has(id)) throw new Error('finding not found');
    if (seen.has(id)) continue;
    seen.add(id);
    const f = byId.get(id) as Obj;
    picked.push({ id, title: s(f.title, 200), detail: s(f.detail, 1000), ...(typeof f.priority === 'string' ? { priority: s(f.priority, 20) } : {}) });
  }
  return {
    schemaVersion: 1 as const,
    status: 'draft' as const,
    diagnosisId: s(d.id, 20),
    cycle: typeof d.cycle === 'number' ? d.cycle : null,
    findings: picked,
    createdBy: x.byUid,
    createdAt: x.now.toISOString(),
  };
}
