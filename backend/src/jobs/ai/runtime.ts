// U3d runtime: ports to everything external + the feature switches. NOTHING external is wired by default => every AI route answers 503 FEATURE_OFF (fail-closed).
// No SDK, no key, no network in this module. Providers (Anthropic / Google / OpenAI) are adapters of AiProvider, written when the user turns real AI on (cost + external send decision).
import { ApiError } from '../../platform/errors.ts';
import type { MessageEnvelope } from '../../../contracts/index.ts';
import { RETENTION_MAX_DAYS, RETENTION_MIN_DAYS } from './limits.ts';
import { isSafeSiteCollector } from './safeSite.ts';
import type { SafeSiteCollector } from './safeSite.ts';

export type AiMode = 'off' | 'internal' | 'on';
export type Feature = 'requirements' | 'sitemap' | 'designCopy' | 'diagnosis';
export type PurgeTarget = 'sitemap' | 'designCopy' | 'diagnosis';

export interface AiProviderRequest { feature: Feature; system: string; user: string; maxTokens: number; requestId: string }
export interface AiProviderResult { text: string; usage: { inputTokens: number; outputTokens: number }; model: string; costMicroUsd?: number }
/** Everything in `system` / `user` is ALREADY redacted (redact.ts) by the caller. The adapter must not log them. */
export interface AiProvider { readonly id: string; generate(req: AiProviderRequest): Promise<AiProviderResult> }
/** SQS / Step Functions start. The envelope carries the request id (REQUEST_ID_QUEUE_ATTRIBUTE) and the server-derived org. */
export interface JobQueue { enqueue(env: MessageEnvelope): Promise<void> }

export interface CollectedPage { path: string; title: string; description: string; headings: string[]; text: string }
export interface DiagCheck { id: string; ok: boolean | null; display: string }
export type CollectedSite = { ok: false; code: string } | { ok: true; pages: CollectedPage[]; checks: DiagCheck[]; targetUrls: string[] };
/** Site fetch + rule checks. The port itself is plain; what can be WIRED is only a collector built by `safeSiteCollector` (safeSite.ts: SSRF guard, security review M2). Unwired => 503. */
export interface SiteCollector { collect(siteUrl: string): Promise<CollectedSite> }
/** Needs a PDF library / headless browser (new dependency, NOT added). Unwired => the automatic diagnosis does not run (503). */
export interface PdfRenderer { render(input: { title: string; cycle: number; seq: number; checks: DiagCheck[]; basic: { passed: number; total: number }; ai?: Record<string, unknown> }): Promise<Uint8Array> }
/** S3 write (no S3 SDK approved). Returns the object key stored in the documents list item. */
export interface DocumentStore { putPdf(a: { orgId: string; projectId: string; name: string; bytes: Uint8Array }): Promise<{ objectKey: string }> }
/** Mail + signal to the AFRO assignees (link only, no content). A failure is recorded on the diagnosis (E-09), never thrown into the main flow. */
export interface Notifier {
  diagnosisCreated(a: { orgId: string; projectId: string; diagnosisId: string }): Promise<void>;
  diagnosisFailing(a: { orgId: string; projectId: string; failures: number }): Promise<void>;
}

export interface AiRuntime {
  modes: Partial<Record<Feature, AiMode>>;
  allowlist: Partial<Record<Feature, string[]>>;
  /** raw-output retention days per purge target (required when the feature is not off) */
  retentionDays: Partial<Record<PurgeTarget, number>>;
  provider?: AiProvider;
  draftQueue?: JobQueue;
  diagnosisFlow?: JobQueue;
  site?: SafeSiteCollector;
  pdf?: PdfRenderer;
  docs?: DocumentStore;
  notifier?: Notifier;
  /** prompt/config identity, part of configHash (a change allows a regenerate with the same answers) */
  configKey: { model: string; promptVersion: string };
}
const DEFAULT: () => AiRuntime = () => ({ modes: {}, allowlist: {}, retentionDays: {}, configKey: { model: 'unset', promptVersion: 'PRM-U3D-1' } });
let current: AiRuntime = DEFAULT();
export const aiRuntime = (): AiRuntime => current;
export function configureAiRuntime(r: Partial<AiRuntime>): void {
  if (r.site !== undefined && !isSafeSiteCollector(r.site)) throw new Error('AiRuntime.site must be built by safeSiteCollector() (SSRF guard)');
  current = { ...current, ...r };
}
export function resetAiRuntime(): void { current = DEFAULT(); }

export const featureOff = (): ApiError => new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });

export const parseMode = (raw: unknown): AiMode => { const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''; return v === 'internal' || v === 'on' ? v : 'off'; };
export const parseAllowlist = (raw: unknown): string[] => (typeof raw !== 'string' ? [] : [...new Set(raw.split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9_-]{1,128}$/.test(s)))]);
export function parseRetentionDays(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d{1,4}$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return n >= RETENTION_MIN_DAYS && n <= RETENTION_MAX_DAYS ? n : null;
}
/** Switches from environment variables (keys listed in the report for infra). Unset / unknown => off. */
export function runtimeConfigFromEnv(env: Record<string, string | undefined>): Pick<AiRuntime, 'modes' | 'allowlist' | 'retentionDays'> {
  const ret = (k: string): number | undefined => parseRetentionDays(env[k]) ?? undefined;
  const pick = <T,>(o: Record<string, T | undefined>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Record<string, T>;
  return {
    modes: { requirements: parseMode(env.AI_REQUIREMENTS_MODE), sitemap: parseMode(env.AI_SITEMAP_MODE), designCopy: parseMode(env.AI_DESIGN_MODE), diagnosis: parseMode(env.AI_DIAGNOSIS_MODE) },
    allowlist: { requirements: parseAllowlist(env.AI_REQUIREMENTS_PROJECT_ALLOWLIST), sitemap: parseAllowlist(env.AI_SITEMAP_PROJECT_ALLOWLIST), designCopy: parseAllowlist(env.AI_DESIGN_PROJECT_ALLOWLIST) },
    retentionDays: pick<number>({ sitemap: ret('AI_SITEMAP_RETENTION_DAYS'), designCopy: ret('AI_DESIGN_RETENTION_DAYS'), diagnosis: ret('AI_DIAGNOSIS_RETENTION_DAYS') }),
  };
}

export const modeOf = (f: Feature): AiMode => current.modes[f] ?? 'off';
/** 'on' = anyone allowed by the route; 'internal' = admin on an allow-listed project only (internal test projects). */
export function generationAllowed(f: Feature, role: string, projectId: string): boolean {
  const m = modeOf(f);
  if (m === 'on') return true;
  if (m === 'internal') return role === 'admin' && (current.allowlist[f] ?? []).includes(projectId);
  return false;
}
/** Saving edits: 'internal' needs the allow-list only (the role check is the route's). */
export function editAllowed(f: Feature, projectId: string): boolean {
  const m = modeOf(f);
  return m === 'on' || (m === 'internal' && (current.allowlist[f] ?? []).includes(projectId));
}
/** Feature -> purge target (requirements drafts are NOT purged). */
export const purgeTargetOf = (f: Feature): PurgeTarget | null => (f === 'requirements' ? null : f);
/** Retention days for a feature, or throws FEATURE_OFF when the feature needs one and none is configured (fail-closed; legacy deploy guard). */
export function retentionFor(f: Feature): number | null {
  const t = purgeTargetOf(f);
  if (!t) return null;
  const d = current.retentionDays[t];
  if (d === undefined) throw featureOff();
  return d;
}
/** Everything a generate call needs, checked BEFORE any quota is reserved. */
export function assertDraftRunnable(f: Feature, role: string, projectId: string): void {
  if (!generationAllowed(f, role, projectId)) throw featureOff();
  if (!current.provider || !current.draftQueue) throw featureOff();
  retentionFor(f);
}
