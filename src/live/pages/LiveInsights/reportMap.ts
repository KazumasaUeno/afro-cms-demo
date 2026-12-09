import type { DiagnosisReport as DemoReport } from '@/types';
import type { DiagnosisReport as LiveReport } from '../../diagnosis';

/**
 * live の診断の写し → phase-0 の View が受け取る形（W2-I）。値は文字として渡すだけ（HTML にしない。ST-17）。
 * スコアが無い（AI 診断なし）ときは基本診断の合格率。どちらも無ければ 0（見本の数値は入れない）
 */
const PRIORITY = ['high', 'medium', 'low'] as const;
export const prio = (p?: string): (typeof PRIORITY)[number] => (PRIORITY.find((x) => x === p) ?? 'low');

export function basicScore(r: LiveReport): number {
  const b = r.basic;
  if (b && b.total && b.passed != null) return Math.round((b.passed / b.total) * 100);
  return 0;
}

export function toDemoReport(r: LiveReport): DemoReport {
  const ai = r.ai;
  return {
    id: r.id,
    at: r.sharedAt ?? r.at ?? '',
    cycle: r.cycle ?? r.seq ?? 0,
    score: ai?.score ?? basicScore(r),
    categories: (ai?.categories ?? []).filter((c) => c.score != null).map((c) => ({ name: c.label ?? c.name, score: c.score as number })),
    findings: (ai?.findings ?? []).map((f) => ({ title: f.title, detail: f.detail, priority: prio(f.priority) })),
    isDemo: true,
  };
}
