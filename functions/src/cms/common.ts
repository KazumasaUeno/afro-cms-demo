import { stageOf } from '../shared/stage58/stage';

/** U-B 共通（純粋）。例外は HttpsError ではなく CmsError（code は HttpsError と同じ文字列）。callable 層で HttpsError へ写す */
export type Role = 'admin' | 'developer' | 'client';
export interface CmsCaller { uid: string; role: Role; name: string; email: string; assigned?: boolean }
export interface CmsProject { id?: string; stage?: string; archived?: boolean; operation?: { reviewCount?: number }; publishMode?: string; excludedPaths?: string[] }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Rec = Record<string, any>;

export class CmsError extends Error {
  readonly code: string;
  readonly reason?: string;
  constructor(code: string, reason?: string) { super(reason ?? code); this.code = code; this.reason = reason; }
}
export const fail = (code: string, reason?: string): never => { throw new CmsError(code, reason); };

export const REGION = 'asia-northeast1';
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const OPERATION_STAGES = ['operation', 'improvement'];
export const MAX_VERSIONS = 50;

/**
 * 案件の段階をサーバーで導く（保存しない値。クライアントの src/live/model.ts toProject と同じ条件。QA BLOCKER 2026-12-09）。
 * 実データの案件文書には stage / currentStage が無い（段階は要約から導く）ため、`p.stage` を読むと常に not-operation になる。
 * 要件・デザインが承認済みで build / quality / operation の要約があるときだけ stageOf（共有。operation / improvement を返す）。それ以外は ''（運用ではない）
 */
export function projectStageOf(p: Rec): string {
  const approved = (x: unknown): boolean => (x as { status?: unknown } | null | undefined)?.status === 'approved';
  const later = approved(p.requirements) && approved(p.design) && !!(p.build || p.quality || p.operation);
  return later ? stageOf({ design: p.design, build: p.build, quality: p.quality, operation: p.operation }).stage : '';
}

/** 運用・改善の段階で、archived でないか（OQ-03・ST-06） */
export const stageOk = (p: CmsProject): boolean => p.archived !== true && OPERATION_STAGES.includes(String(p.stage));
export const cpLen = (s: string): number => [...s].length;
export const hasControl = (s: string): boolean => /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s);
export const isoOf = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (v instanceof Date) return v.toISOString();
  const t = v as { toDate?: () => Date } | null;
  return t && typeof t.toDate === 'function' ? t.toDate().toISOString() : '';
};

/** undefined のキーを落とす（Firestore は undefined を拒否する） */
export function clean<T extends Rec>(o: T): T {
  const r: Rec = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) r[k] = v;
  return r as T;
}

/** 版の追加。上限 50 を超えたら最古を消す（消えるのは版だけ。cmsEvents は消さない＝ST-01） */
export function appendVersion(versions: { seq: number }[], entry: Rec): { version: Rec; deleteVersionSeqs: number[] } {
  const seqs = versions.map((v) => v.seq).sort((a, b) => a - b);
  const seq = (seqs.length ? seqs[seqs.length - 1] : 0) + 1;
  const over = seqs.length + 1 - MAX_VERSIONS;
  return { version: { seq, ...entry }, deleteVersionSeqs: over > 0 ? seqs.slice(0, over) : [] };
}

/** 完全形のサービスアカウント（firebase-tools 15.35 の 400 の再発防止。ai/index.ts と同じ規則） */
export function fullServiceAccount(name: string, env: NodeJS.ProcessEnv): string {
  let fromConfig = '';
  try { fromConfig = String((JSON.parse(env.FIREBASE_CONFIG ?? '{}') as { projectId?: unknown }).projectId ?? ''); } catch { fromConfig = ''; }
  const project = (env.GCLOUD_PROJECT || fromConfig).trim();
  return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) ? `${name}@${project}.iam.gserviceaccount.com` : `${name}@`;
}
