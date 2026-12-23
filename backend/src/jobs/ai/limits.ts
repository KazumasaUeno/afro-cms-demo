// U3d: AI draft limits (values are the SAME as functions/src/ai/limits.ts; REQ-AWS-609 / AC-AWS-609: the list of values must match before/after migration).
// A change here needs the user's confirmation (cost). One place only.
export type QuotaScope = 'requirements' | 'sitemap' | 'designCopy' | 'diagnosis';
export const AI_QUOTA = { projectPerDay: 5, projectPerMonth: 20, userPerDay: 10, globalPerMonth: 200 } as const;
/** Sitemap / design copy have their OWN project + user counters (same values); the monthly global counter is shared (AI_QUOTA.globalPerMonth). */
export const AI_QUOTA_SITEMAP = { projectPerDay: 5, projectPerMonth: 20, userPerDay: 10 } as const;
export const AI_QUOTA_DESIGN = { projectPerDay: 5, projectPerMonth: 20, userPerDay: 10 } as const;
/** Diagnosis: 3 per project per 4-month cycle, 50 per month overall (own counter), user per day 10 (shared key family). */
export const AI_QUOTA_DIAGNOSIS = { perCycle: 3, globalPerMonth: 50, userPerDay: 10 } as const;
export const AI_DIAGNOSIS_MONTHLY_COST_MICRO_USD = 8_000_000;
/** lease: now + 630 s at request; the worker extends it by 570 s when it starts. */
export const AI_LEASE = { requestSeconds: 630, workerSeconds: 540 + 30 } as const;
export const AI_MAX_TOKENS = { requirements: 12_000, sitemap: 8_000, designCopy: 6_000, diagnosis: 8_000 } as const;
/** Raw-output retention (days) bounds (functions/src/ai/purge.ts RETENTION_MIN/MAX_DAYS). */
export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 400;
/** JobStatus items live this long (TTL) after the last update. */
export const JOB_TTL_DAYS = 30;
export const AI_DRAFT_LIMITS = { summary: 400, points: 6, pointId: 40, pointTitle: 80, pointDetail: 600, pointImpact: 200, evidence: 5, draftField: 800, openQuestions: 5, openQuestion: 200 } as const;
export const MAX_EDITED_BYTES = 60_000;
