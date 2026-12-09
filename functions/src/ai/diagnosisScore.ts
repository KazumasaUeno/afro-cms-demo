/**
 * 診断の点数（docs/design/LIVE_DIAGNOSIS_AI.md §4。AC-I07: 点数はサーバーが計算する。AI は数字を出さない）。純粋関数。
 * - 項目の点: rule 合格 1・不合格 0 ／ ai good 1・partial 0.5・poor 0 ／ unknown・unverified（照合に失敗）は分母から外す
 * - カテゴリ点: round(100 × Σ(重み×点) / Σ(重み))。評価できた項目が 2 未満なら null（未評価）[TARGET]
 * - 総合: 点のあるカテゴリの単純平均（整数）。点のあるカテゴリが 5 未満なら null [TARGET]
 * - 回をまたぐ差: 項目表の版が同じ回どうしだけ
 */
import { DIAG_CATALOG_VERSION, DIAG_CATEGORIES, DIAG_ITEMS, type DiagCategoryId, type DiagRuleResult } from './diagnosisCatalog';

export type DiagOutcome = 'pass' | 'fail' | 'good' | 'partial' | 'poor' | 'unknown' | 'unverified';

export interface ScoredItem {
  id: string;
  categoryId: DiagCategoryId | string;
  weight: number;
  outcome: DiagOutcome;
}

export const DIAG_SCORE_RULES = { minItemsPerCategory: 2, minCategoriesForTotal: 5 } as const;

const POINTS: Record<DiagOutcome, number | null> = { pass: 1, good: 1, partial: 0.5, fail: 0, poor: 0, unknown: null, unverified: null };

export interface DiagnosisScore {
  catalogVersion: string;
  /** カテゴリ点（0〜100）。未評価は null */
  categories: Record<DiagCategoryId, number | null>;
  /** 総合。出せない回は null */
  total: number | null;
  /** 評価できた項目の数 */
  evaluated: number;
  /** 全項目の数 */
  totalItems: number;
}

export function scoreDiagnosis(items: readonly ScoredItem[], catalogVersion: string = DIAG_CATALOG_VERSION): DiagnosisScore {
  const sum = new Map<string, { w: number; p: number; n: number }>();
  let evaluated = 0;
  for (const it of items) {
    const pt = POINTS[it.outcome];
    if (pt === null || pt === undefined) continue;
    const w = Number.isFinite(it.weight) && it.weight > 0 ? it.weight : 0;
    if (w === 0) continue;
    evaluated += 1;
    const s = sum.get(it.categoryId) ?? { w: 0, p: 0, n: 0 };
    s.w += w;
    s.p += w * pt;
    s.n += 1;
    sum.set(it.categoryId, s);
  }
  const categories = {} as Record<DiagCategoryId, number | null>;
  for (const c of DIAG_CATEGORIES) {
    const s = sum.get(c);
    categories[c] = s && s.n >= DIAG_SCORE_RULES.minItemsPerCategory ? Math.round((100 * s.p) / s.w) : null;
  }
  const scored = DIAG_CATEGORIES.map((c) => categories[c]).filter((v): v is number => v !== null);
  const total = scored.length >= DIAG_SCORE_RULES.minCategoriesForTotal ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null;
  return { catalogVersion, categories, total, evaluated, totalItems: items.length };
}

/** 版が同じ回どうしの総合の差（next − prev）。版違い・どちらかの総合が無ければ null */
export function diffScore(prev: { catalogVersion: string; total: number | null }, next: { catalogVersion: string; total: number | null }): number | null {
  if (!prev || !next || prev.catalogVersion !== next.catalogVersion) return null;
  if (typeof prev.total !== 'number' || typeof next.total !== 'number') return null;
  return next.total - prev.total;
}

/**
 * 項目表 v1 の全 32 項目を、ルールの結果と AI の判定（後処理の後）から点数の入力にする。
 * aiItems を渡さない（AI が off・基本チェックだけの診断 NC-D1）ときは AI 項目を unknown にする（分母から外れる）
 */
export function outcomesOf(ruleResults: readonly DiagRuleResult[], aiItems?: readonly { id: string; verdict: string }[]): ScoredItem[] {
  const rules = new Map(ruleResults.map((r) => [r.id, r]));
  const ais = new Map((aiItems ?? []).map((a) => [a.id, a.verdict]));
  return DIAG_ITEMS.map((i) => {
    let outcome: DiagOutcome = 'unknown';
    if (i.kind === 'rule') {
      const r = rules.get(i.id);
      outcome = !r || r.ok === null ? 'unknown' : r.ok ? 'pass' : 'fail';
    } else {
      const v = ais.get(i.id);
      outcome = v === 'good' || v === 'partial' || v === 'poor' ? v : 'unknown';
    }
    return { id: i.id, categoryId: i.categoryId, weight: i.weight, outcome };
  });
}
