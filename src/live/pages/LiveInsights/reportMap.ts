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
  const total = num(b?.total);
  const passed = num(b?.passed);
  if (total && passed != null) return Math.round((passed / total) * 100);
  return 0;
}

/** Firestore の値は実行時に型が保証されない（AI の出力を含む）。有限の数だけを数として通す */
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export function toDemoReport(r: LiveReport): DemoReport {
  const ai = r.ai;
  return {
    id: r.id,
    at: r.sharedAt ?? r.at ?? '',
    cycle: num(r.cycle) ?? num(r.seq) ?? 0,
    score: num(ai?.score) ?? basicScore(r),
    categories: (Array.isArray(ai?.categories) ? ai.categories : []).flatMap((c) => {
      const score = num(c?.score);
      return score == null ? [] : [{ name: text(c.label) || text(c.name), score }];
    }),
    findings: (Array.isArray(ai?.findings) ? ai.findings : []).map((f) => ({ title: text(f?.title), detail: text(f?.detail), priority: prio(f?.priority) })),
    isDemo: false,
    ...(ai ? {} : { basicOnly: true }),
  };
}
