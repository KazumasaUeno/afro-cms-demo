/**
 * 診断の AI の構造化出力（output_config.format: json_schema）と受け側の形の検査（docs/design/LIVE_DIAGNOSIS_AI.md §5.2・§6.1 G-1）。
 * - 点数・カテゴリ点・総合・版・モデル・promptVersion の欄は**持たない**（サーバーが付ける。AC-I07）
 * - 長さ・件数は Schema に頼らない（サーバーの diagnosisPostprocess が切る。schema.ts と同じ考え方）
 * - 受け側の検査（validateDiagnosisOutput）: 必須・型・列挙が違えば null（全体の失敗。再要求しない）。
 *   items の id・evidence の pageKey は文字列であればよい（未知の id は G-2、送っていない pageKey は G-5 が扱う）。余分な欄は読まない
 */
import { DIAG_AI_ITEM_IDS, DIAG_CATEGORIES, type DiagCategoryId } from './diagnosisCatalog';

export const DIAG_VERDICTS = ['good', 'partial', 'poor', 'unknown'] as const;
export const DIAG_PRIORITIES = ['high', 'medium', 'low'] as const;
export const DIAG_EFFORTS = ['S', 'M', 'L'] as const;
export const DIAG_PAGE_KEYS = ['p0', 'p1', 'p2', 'p3', 'p4'] as const;
export type DiagVerdict = (typeof DIAG_VERDICTS)[number];
export type DiagPriority = (typeof DIAG_PRIORITIES)[number];
export type DiagEffort = (typeof DIAG_EFFORTS)[number];

/**
 * 字数・件数・送る量の上限（[TARGET] 根拠なし。評価 §10 の p99 で見直す）。
 * maxTokens は設計 §5.1 の 6,000（limits.ts の AI_MAX_TOKENS へ移すのは U-C。値はここと同じにする）
 */
export const DIAGNOSIS_AI_LIMITS = {
  summary: 300,
  note: 120,
  title: 60,
  detail: 300,
  quote: 120,
  /** 引用として認める最小の字数（空白を除く）。1〜2 字の引用はどの本文にも一致するため根拠にならない */
  quoteMin: 4,
  evidencePerItem: 2,
  findings: 6,
  proposals: 8,
  /** G-2: 欠け＋未知の id がこの件数以上なら全体を失敗 */
  itemsBrokenMax: 3,
  /** G-6: 引用つき判定のうち照合に失敗した割合がこれを超えたら全体を失敗 */
  evidenceFailRateMax: 0.3,
  /** 送る本文（トップ・下層・合計）とページ数（トップ＋最大 4） */
  topTextChars: 6_000,
  subTextChars: 3_000,
  totalTextChars: 15_000,
  pages: 5,
  titleChars: 200,
  descriptionChars: 300,
  headings: 30,
  headingChars: 200,
  nav: 50,
  navChars: 100,
  pathChars: 200,
  /** I06: トップ本文がこの字数未満なら AI を呼ばない */
  minTopTextChars: 200,
  maxTokens: 6_000,
} as const;

const str = { type: 'string' } as const;
const strArr = { type: 'array', items: str } as const;

export const DIAGNOSIS_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'items', 'findings', 'proposals'],
  properties: {
    summary: str,
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'verdict', 'evidence', 'note'],
        properties: {
          id: { type: 'string', enum: [...DIAG_AI_ITEM_IDS] },
          verdict: { type: 'string', enum: [...DIAG_VERDICTS] },
          evidence: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['pageKey', 'quote'],
              properties: { pageKey: { type: 'string', enum: [...DIAG_PAGE_KEYS] }, quote: str },
            },
          },
          note: str,
        },
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['categoryId', 'title', 'detail', 'basedOn'],
        properties: { categoryId: { type: 'string', enum: [...DIAG_CATEGORIES] }, title: str, detail: str, basedOn: strArr },
      },
    },
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['categoryId', 'title', 'detail', 'priority', 'effort', 'basedOn'],
        properties: {
          categoryId: { type: 'string', enum: [...DIAG_CATEGORIES] },
          title: str,
          detail: str,
          priority: { type: 'string', enum: [...DIAG_PRIORITIES] },
          effort: { type: 'string', enum: [...DIAG_EFFORTS] },
          basedOn: strArr,
        },
      },
    },
  },
};

export interface RawEvidence { pageKey: string; quote: string }
export interface RawDiagItem { id: string; verdict: DiagVerdict; evidence: RawEvidence[]; note: string }
export interface RawFinding { categoryId: DiagCategoryId; title: string; detail: string; basedOn: string[] }
export interface RawProposal { categoryId: DiagCategoryId; title: string; detail: string; priority: DiagPriority; effort: DiagEffort; basedOn: string[] }
export interface RawDiagnosisOutput { summary: string; items: RawDiagItem[]; findings: RawFinding[]; proposals: RawProposal[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
const inList = <T extends string>(list: readonly T[], v: unknown): v is T => isStr(v) && (list as readonly string[]).includes(v);

function evidenceOf(v: unknown): RawEvidence[] | null {
  if (!Array.isArray(v)) return null;
  const out: RawEvidence[] = [];
  for (const e of v) {
    if (!isObj(e) || !isStr(e.pageKey) || !isStr(e.quote)) return null;
    out.push({ pageKey: e.pageKey, quote: e.quote });
  }
  return out;
}

/** 形の検査（G-1）。合えば必要な欄だけを写した値、違えば null */
export function validateDiagnosisOutput(v: unknown): RawDiagnosisOutput | null {
  if (!isObj(v) || !isStr(v.summary) || !Array.isArray(v.items) || !Array.isArray(v.findings) || !Array.isArray(v.proposals)) return null;
  const items: RawDiagItem[] = [];
  for (const it of v.items) {
    if (!isObj(it) || !isStr(it.id) || !inList(DIAG_VERDICTS, it.verdict) || !isStr(it.note)) return null;
    const evidence = evidenceOf(it.evidence);
    if (!evidence) return null;
    items.push({ id: it.id, verdict: it.verdict, evidence, note: it.note });
  }
  const findings: RawFinding[] = [];
  for (const f of v.findings) {
    if (!isObj(f) || !inList(DIAG_CATEGORIES, f.categoryId) || !isStr(f.title) || !isStr(f.detail) || !isStrArr(f.basedOn)) return null;
    findings.push({ categoryId: f.categoryId, title: f.title, detail: f.detail, basedOn: [...f.basedOn] });
  }
  const proposals: RawProposal[] = [];
  for (const p of v.proposals) {
    if (!isObj(p) || !inList(DIAG_CATEGORIES, p.categoryId) || !isStr(p.title) || !isStr(p.detail)
      || !inList(DIAG_PRIORITIES, p.priority) || !inList(DIAG_EFFORTS, p.effort) || !isStrArr(p.basedOn)) return null;
    proposals.push({ categoryId: p.categoryId, title: p.title, detail: p.detail, priority: p.priority, effort: p.effort, basedOn: [...p.basedOn] });
  }
  return { summary: v.summary, items, findings, proposals };
}
