/**
 * 診断が保存されたときの案件の要約（純関数。AC-I02・NC-D1）。operation.diagnosis {count+1, lastCycle: max, lastAt, lastId}。
 * 1 件目（count 0→1）で運用から改善へ進む（段階は count ≧ 1 から導く＝stage58。基本チェックだけの診断でも進む）。入力は書き換えない
 */
export interface OperationLike {
  diagnosis?: { count?: number; lastCycle?: number; lastAt?: unknown; lastId?: string } | null;
  [k: string]: unknown;
}

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export function applyDiagnosisSaved<T extends OperationLike>(
  operation: T,
  saved: { cycle: number; seq: number; id: string; at: unknown },
): { operation: T & { diagnosis: { count: number; lastCycle: number; lastAt: unknown; lastId: string } }; stage: 'improvement' } {
  const prev = operation.diagnosis ?? {};
  const diagnosis = {
    count: n(prev.count) + 1,
    // 古い回の診断で回を戻さない
    lastCycle: Math.max(n(prev.lastCycle), saved.cycle),
    lastAt: saved.at,
    lastId: saved.id,
  };
  return { operation: { ...operation, diagnosis }, stage: 'improvement' };
}
