// Draft inputs (what may be sent), prompts and output validation per kind. PROVISIONAL prompt text (PRM-U3D-1): the legacy PRM-REQ/SMAP/DSGN prompts and their
// evaluation (pricing, effort) are a decision for the user when real AI is turned on (report). Everything that reaches a provider passes redact.ts first.
import { ApiError } from '../../platform/errors.ts';
import type { AttrValue, Item } from '../../platform/ports.ts';
import { stable, sha256 } from '../../api/project/common.ts';
import { AI_DRAFT_LIMITS, AI_MAX_TOKENS, MAX_EDITED_BYTES } from './limits.ts';
import type { Feature } from './runtime.ts';
import { buildSentAnswers, competitorHostsOf, missingRequired, redactText } from './redact.ts';

export type DraftKind = 'requirements' | 'sitemap' | 'designCopy';
export const DRAFT_KINDS: readonly DraftKind[] = ['requirements', 'sitemap', 'designCopy'];
export const isDraftKind = (v: unknown): v is DraftKind => typeof v === 'string' && (DRAFT_KINDS as readonly string[]).includes(v);
export const featureOfKind = (k: DraftKind): Feature => k;
export const maxTokensOf = (k: DraftKind): number => AI_MAX_TOKENS[k];

export interface DraftSources { meta: Item; requirements: Item | null; sitemap: Item | null; designAnswers: Item | null }
export interface DraftInput { payload: Record<string, AttrValue>; hash: string }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const stageStatus = (meta: Item, stage: string): string | undefined => (isObj(meta[stage]) ? (meta[stage] as { status?: string }).status : undefined);
const pre = (reason: string): ApiError => new ApiError('CONFLICT', { details: { reason } });
const short = (v: unknown, n: number): string => redactText(typeof v === 'string' ? v : '').slice(0, n);

/** Preconditions + the redacted payload. Throws 409 with a machine reason. Nothing here is client-supplied: every value comes from stored items (X03). */
export function buildInput(kind: DraftKind, s: DraftSources): DraftInput {
  const answers = isObj(s.requirements?.answers) ? (s.requirements?.answers as Record<string, unknown>) : {};
  let payload: Record<string, AttrValue>;
  if (kind === 'requirements') {
    if (stageStatus(s.meta, 'requirements') !== 'draft') throw pre('not-draft');
    if (missingRequired(answers).length > 0) throw pre('answers-missing');
    payload = { answers: buildSentAnswers(answers) as AttrValue, competitors: competitorHostsOf(answers) };
  } else {
    if (stageStatus(s.meta, 'requirements') !== 'approved') throw pre('requirements-not-approved');
    const st = stageStatus(s.meta, kind === 'sitemap' ? 'sitemap' : 'design');
    if (st !== undefined && st !== 'draft') throw pre('not-draft');
    const base = { siteName: short(s.meta.siteName, 60), industry: short(s.meta.industry, 60), answers: buildSentAnswers(answers) as AttrValue };
    if (kind === 'sitemap') payload = base;
    else {
      const pages = Array.isArray(s.sitemap?.pages) ? (s.sitemap?.pages as unknown[]).filter(isObj).slice(0, 30).map((n) => ({ id: short(n.id, 44), label: short(n.label ?? n.title, 24) })) : [];
      const da = isObj(s.designAnswers?.answers) ? (s.designAnswers?.answers as Record<string, unknown>) : {};
      payload = { ...base, pages, designAnswers: Object.fromEntries(Object.entries(da).slice(0, 12).map(([k, v]) => [k.slice(0, 64), short(v, 600)])) };
    }
  }
  return { payload, hash: sha256(stable({ v: 1, kind, payload })) };
}

const SYS: Record<DraftKind, string> = {
  requirements: 'You draft a Japanese website requirements proposal from hearing answers. Reply with ONE JSON object only: {"summary":string,"points":[{"id","area","priority","title","detail","impact","evidence":[]}],"draft":{"goal","target","contents","features","nonFunctional","operation","schedule","openQuestions":[]}}. Do not invent numbers.',
  sitemap: 'You propose a Japanese website sitemap. Reply with ONE JSON object only: {"summary":string,"pages":[{"id":"a-<slug>","label":string,"reason":string}],"openQuestions":[string]}. At most 30 pages.',
  designCopy: 'You write short Japanese website copy per page. Reply with ONE JSON object only: {"pages":[{"id":string,"headline":string,"sub":string,"cta":string}]}. Keep every field short.',
};
export function buildPrompt(kind: DraftKind, input: DraftInput): { system: string; user: string } {
  return { system: SYS[kind], user: redactText(`INPUT\n${stable(input.payload)}`) }; // second pass: nothing assembled above can bypass redaction
}

// ---- output ----
export class OutputError extends Error { field: string; constructor(field: string) { super('invalid output'); this.field = field; } }
export function parseModelJson(text: string): Record<string, unknown> {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let v: unknown;
  try { v = JSON.parse(t); } catch { throw new OutputError('json'); }
  if (!isObj(v) || Buffer.byteLength(t) > MAX_EDITED_BYTES * 2) throw new OutputError('shape');
  return v;
}
const cp = (s: string): number => [...s].length;
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u0008\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
function str(v: unknown, min: number, max: number, field: string): string {
  if (typeof v !== 'string' || CTRL.test(v) || cp(v) < min || cp(v) > max) throw new OutputError(field);
  return v;
}
function exact(o: Record<string, unknown>, keys: readonly string[], field: string): void {
  const got = Object.keys(o);
  if (got.length !== keys.length || !keys.every((k) => Object.prototype.hasOwnProperty.call(o, k))) throw new OutputError(field);
}
const AREAS = ['ファーストビュー', 'ナビゲーション', 'スマホ表示', '表示速度', '問い合わせ導線', '写真・ビジュアル', 'SEO', '更新のしやすさ', 'その他'];
const PRIOS = ['high', 'medium', 'low'];
const DRAFT_TEXT = ['goal', 'target', 'contents', 'features', 'nonFunctional', 'operation', 'schedule'] as const;
const L = AI_DRAFT_LIMITS;
/** Requirements proposal: the same checked shape as the legacy `validateEditable` (exact keys, bounded strings, closed enums). Used for generated output AND edits. */
export function validateRequirements(v: unknown): Record<string, AttrValue> {
  if (!isObj(v)) throw new OutputError('edited');
  exact(v, ['summary', 'points', 'draft'], 'edited');
  const summary = str(v.summary, 0, L.summary, 'summary');
  if (!Array.isArray(v.points) || v.points.length > L.points) throw new OutputError('points');
  const points = v.points.map((p, i) => {
    const f = `points[${i}]`;
    if (!isObj(p)) throw new OutputError(f);
    exact(p, ['id', 'area', 'priority', 'title', 'detail', 'impact', 'evidence'], f);
    if (typeof p.area !== 'string' || !AREAS.includes(p.area)) throw new OutputError(`${f}.area`);
    if (typeof p.priority !== 'string' || !PRIOS.includes(p.priority)) throw new OutputError(`${f}.priority`);
    if (!Array.isArray(p.evidence) || p.evidence.length > L.evidence || !p.evidence.every((k) => typeof k === 'string' && /^[a-z0-9-]{1,40}$/.test(k))) throw new OutputError(`${f}.evidence`);
    return { id: str(p.id, 1, L.pointId, `${f}.id`), area: p.area, priority: p.priority, title: str(p.title, 1, L.pointTitle, `${f}.title`), detail: str(p.detail, 0, L.pointDetail, `${f}.detail`), impact: str(p.impact, 0, L.pointImpact, `${f}.impact`), evidence: [...p.evidence] as string[] };
  });
  const d = v.draft;
  if (!isObj(d)) throw new OutputError('draft');
  exact(d, [...DRAFT_TEXT, 'openQuestions'], 'draft');
  if (!Array.isArray(d.openQuestions) || d.openQuestions.length > L.openQuestions) throw new OutputError('draft.openQuestions');
  const draft: Record<string, AttrValue> = {};
  for (const k of DRAFT_TEXT) draft[k] = str(d[k], 0, L.draftField, `draft.${k}`);
  draft.openQuestions = d.openQuestions.map((q, i) => str(q, 0, L.openQuestion, `draft.openQuestions[${i}]`));
  return { summary, points: points as unknown as AttrValue, draft };
}
const NODE_ID = /^[ab]-[a-z0-9-]{1,40}$/;
export function validateSitemap(v: unknown): Record<string, AttrValue> {
  if (!isObj(v) || !Array.isArray(v.pages) || v.pages.length < 1 || v.pages.length > 30) throw new OutputError('pages');
  const ids = new Set<string>();
  const pages = v.pages.map((p, i) => {
    if (!isObj(p) || typeof p.id !== 'string' || !NODE_ID.test(p.id) || ids.has(p.id)) throw new OutputError(`pages[${i}]`);
    ids.add(p.id);
    return { id: p.id, label: str(p.label, 1, 24, `pages[${i}].label`), reason: str(p.reason ?? '', 0, 140, `pages[${i}].reason`) };
  });
  const oq = v.openQuestions ?? [];
  if (!Array.isArray(oq) || oq.length > 5) throw new OutputError('openQuestions');
  return { summary: str(v.summary ?? '', 0, 300, 'summary'), pages: pages as unknown as AttrValue, openQuestions: oq.map((q, i) => str(q, 0, 200, `openQuestions[${i}]`)) };
}
/** Design copy: pages of short strings. Field-level parity with DESIGN_AI_LIMITS is ported with the legacy prompt (gap, report). */
export function validateDesignCopy(v: unknown): Record<string, AttrValue> {
  if (!isObj(v) || !Array.isArray(v.pages) || v.pages.length < 1 || v.pages.length > 30) throw new OutputError('pages');
  const pages = v.pages.map((p, i) => {
    if (!isObj(p) || typeof p.id !== 'string' || p.id.length > 44) throw new OutputError(`pages[${i}]`);
    const o: Record<string, AttrValue> = { id: p.id };
    for (const [k, x] of Object.entries(p)) { if (k !== 'id') { if (!/^[a-zA-Z]{1,24}$/.test(k)) throw new OutputError(`pages[${i}]`); o[k] = str(x, 0, 120, `pages[${i}].${k}`); } }
    return o;
  });
  return { pages: pages as unknown as AttrValue };
}
export const validateOutput = (kind: DraftKind, v: unknown): Record<string, AttrValue> =>
  kind === 'requirements' ? validateRequirements(v) : kind === 'sitemap' ? validateSitemap(v) : validateDesignCopy(v);
/** Edits: requirements = the exact shape; others = same validator as the output (the editable fields are the generated fields). Size bound for all. */
export function validateEdited(kind: DraftKind, v: unknown): Record<string, AttrValue> {
  const out = validateOutput(kind, v);
  if (Buffer.byteLength(JSON.stringify(out)) > MAX_EDITED_BYTES) throw new OutputError('edited');
  return out;
}
