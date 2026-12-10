/**
 * お客様に見せる診断の写し（純関数。NC-D2・ST-17・R-1）。projects/{pid}/reports/{diagnosisId} へ「お客様に公開」を押したときだけ作る。
 * **allowlist の写し**: 費用・モデル・プロンプト版・実行者（uid・名前）・取得 URL・生出力を含めない。所見・提案の文字列は加工しない
 * （Markdown・HTML・リンクもそのまま文字として渡し、画面が文字ノードで描く）。基本チェックだけの診断（ai なし）も写せる
 */
import type { PlanCaller } from './plan';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? [...v].slice(0, max).join('') : '');
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 共有できるか（admin・担当の開発者だけ。お客様・担当外・無効は不可） */
export function canShareDiagnosis(caller: PlanCaller | null | undefined, project: { assigneeUid?: string } | null | undefined): boolean {
  if (!caller || caller.active !== true) return false;
  if (caller.role === 'admin') return true;
  return caller.role === 'developer' && typeof project?.assigneeUid === 'string' && project.assigneeUid === caller.uid;
}

function copyFinding(f: unknown): Obj | null {
  if (!isObj(f)) return null;
  const out: Obj = { id: str(f.id, 40), title: str(f.title, 200), detail: str(f.detail, 1000) };
  if (typeof f.priority === 'string') out.priority = str(f.priority, 20);
  if (typeof f.categoryId === 'string') out.categoryId = str(f.categoryId, 40);
  return out;
}

function copyProposal(p: unknown): Obj | null {
  if (!isObj(p)) return null;
  const out: Obj = { title: str(p.title, 200), detail: str(p.detail, 1000) };
  for (const k of ['id', 'categoryId', 'priority', 'effort'] as const) if (typeof p[k] === 'string') out[k] = str(p[k], 40);
  return out;
}

/** includeAi: 共有した時点の AI_DIAGNOSIS_MODE が 'on' のときだけ true（internal・off では ai を写さない。既定は写さない） */
export function buildReportCopy(diagnosis: unknown, opts: { sharedAt?: unknown; includeAi?: boolean }): Obj {
  if (!opts || opts.sharedAt === undefined || opts.sharedAt === null || opts.sharedAt === '') throw new Error('sharedAt is required (shared only)');
  const d = isObj(diagnosis) ? diagnosis : {};
  const copy: Obj = {
    schemaVersion: 1,
    id: str(d.id, 20),
    cycle: num(d.cycle),
    seq: num(d.seq),
    at: d.at,
    sharedAt: opts.sharedAt,
    checks: arr(d.checks, 40).filter(isObj).map((k) => ({ id: str(k.id, 20), ok: typeof k.ok === 'boolean' ? k.ok : null, display: str(k.display, 80) })),
  };
  if (isObj(d.basic)) copy.basic = { passed: num(d.basic.passed), total: num(d.basic.total) };
  if (typeof d.catalogVersion === 'string') copy.catalogVersion = str(d.catalogVersion, 40);
  if (opts.includeAi === true && isObj(d.ai)) {
    const a = d.ai;
    const ai: Obj = {
      score: num(a.score),
      categories: arr(a.categories, 20).filter(isObj).map((c) => ({ name: str(c.name, 40), ...(typeof c.label === 'string' ? { label: str(c.label, 40) } : {}), score: num(c.score) })),
      findings: arr(a.findings, 20).map(copyFinding).filter((x): x is Obj => x !== null),
      proposals: arr(a.proposals, 20).map(copyProposal).filter((x): x is Obj => x !== null),
    };
    if (typeof a.summary === 'string') ai.summary = str(a.summary, 1000);
    if (typeof a.catalogVersion === 'string') ai.catalogVersion = str(a.catalogVersion, 40);
    copy.ai = ai;
  }
  return copy;
}
