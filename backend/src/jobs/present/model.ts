// U3e part 2d: live proposal ("present") data model (studio-present-tables 2.10-2.12). Everything lives in the in-house AFRO org (ctx.deps.services.afroOrgId), never in a customer org (G-16).
//   T#{AFRO}#PRUN#{runId} / META            PRESENT_RUN   by, requestId, startedAt, state fetched|hearing|generating|ready|failed|deleting, stage, gen, flowSeq, errorCode, targetHost, outline, answers, brief, kind, newSite,
//                                                          designPick, freeDesign, photos[slot]{slot,kind,usage,mime,bytes,sha256,s3Key}, avatar, beforeS3Key/beforeBytes/beforeSha256 (HTML is NEVER in an item). GSI1 = T#{AFRO}#PRUNBY#{uid} / inverted startedAt
//   T#{AFRO}#PRUN#{runId} / V#{i} | V#m{i}  PRESENT_VAR   status queued|generating|checking|ready|failed, attempt, execToken, leaseUntil, errorCode, checkStatus pending|ok|failed, check, htmlS3Key/afterHtmlS3Key/screenshotS3Key (+ sha256 / bytes)
//   T#{AFRO}#PJOB#{jobId} / META            PRESENT_JOB   JobStatus of create / delete (by, runId, ttl 30 d): present.jobs.get reads it by key (no Scan, no run lookup)
//   T#{AFRO}#PRATE#{uid} / H#{jst hour}     PRESENT_RATE  starts counter (ttl 2 h)            T#{AFRO}#USAGE#{ym}-present / META  PRESENT_USAGE  runs / byDay (no cost fields: no ledger on AWS yet)
import { createHash } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import { ORG_ID_RE, tenantPk } from '../../platform/keys.ts';
import type { Key } from '../../platform/ports.ts';

/** Carried from afro-cms-demo functions/src/ai/shared/presentContract.ts @ origin/main: startsPerHour :23, lease :43-51, sizes :74-89, recent page :91-97, free design :1405-1428. No monthly / per-run cap since 0.66.1 (:15-21 Infinity). */
export const PRESENT_CAPS = { startsPerHour: 20, leaseMs: { brief: 180_000, variant: 1_680_000 } } as const;
export const PRESENT_SIZE = { beforeBytes: 4 * 1024 * 1024, variantHtmlBytes: 4 * 1024 * 1024, imageBytes: 4 * 1024 * 1024, photoBytes: 900 * 1024, photosMax: 5, textMax: 10_000, usageMax: 100, answerFreeText: 300 } as const;
export const PRESENT_PAGE = 20; // PRESENT_RECENT_PAGE: "期限なし保持" => the list is paged ("もっと見る"), never fetched whole
export const PRESENT_RUN_ID_RE = /^r[0-9a-f]{39}$/;
export const PRESENT_REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const PRESENT_AVATAR_ID_RE = /^[A-Za-z0-9]{10}$/; // siteAvatar.ts:36
export const PRESENT_INDEXES = [0, 1, 2] as const;
export type PresentIndex = (typeof PRESENT_INDEXES)[number];
export type PresentRunState = 'fetched' | 'hearing' | 'generating' | 'ready' | 'failed' | 'deleting';

/** Same formula as Firebase presentRunIdFor (request.ts:78): r + sha256(present:{uid}:{requestId}) hex[0:39]. */
export const presentRunIdFor = (uid: string, requestId: string): string => `r${createHash('sha256').update(`present:${uid}:${requestId}`).digest('hex').slice(0, 39)}`;
export const presentJobIdFor = (runId: string, route: string, requestId: string): string => `j${createHash('sha256').update(`present:${runId}:${route}:${requestId}`).digest('hex').slice(0, 30)}`;
const JST = 9 * 3_600_000;
export const jstHour = (now: number): string => new Date(now + JST).toISOString().slice(0, 13);
export const jstMonth = (now: number): string => new Date(now + JST).toISOString().slice(0, 7).replace('-', '');
export const jstDay = (now: number): string => new Date(now + JST).toISOString().slice(8, 10);
/** 13-digit inverted ms: ascending GSI1SK = newest first. */
export const invertedAt = (ms: number): string => String(9_999_999_999_999 - Math.trunc(ms)).padStart(13, '0');

const vsk = (i: number, mobile: boolean): string => (mobile ? `V#m${i}` : `V#${i}`);
export const presentKeys = {
  run: (afro: string, runId: string): Key => ({ PK: tenantPk(afro, 'PRUN', runId), SK: 'META' }),
  variant: (afro: string, runId: string, i: number, mobile: boolean): Key => ({ PK: tenantPk(afro, 'PRUN', runId), SK: vsk(i, mobile) }),
  pk: (afro: string, runId: string): string => tenantPk(afro, 'PRUN', runId),
  job: (afro: string, jobId: string): Key => ({ PK: tenantPk(afro, 'PJOB', jobId), SK: 'META' }),
  rate: (afro: string, uid: string, hour: string): Key => ({ PK: tenantPk(afro, 'PRATE', uid), SK: `H#${hour}` }),
  usage: (afro: string, ym: string): Key => ({ PK: tenantPk(afro, 'USAGE', `${ym}-present`), SK: 'META' }),
  byUserPk: (afro: string, uid: string): string => tenantPk(afro, 'PRUNBY', uid),
};
const seg = (v: string, re: RegExp, what: string): string => { if (!re.test(v)) throw new Error(`invalid ${what}`); return v; };
/** S3 keys: t/{AFRO}/present/{runId}/... (flat names: the image function's dstKey shape is `{runId}/{name}`, sources under `work/`). Per-attempt keys: a failed Tx never breaks a committed body. */
export const PRESENT_OBJ = {
  prefix: (o: string, runId: string): string => `t/${seg(o, ORG_ID_RE, 'org')}/present/${seg(runId, PRESENT_RUN_ID_RE, 'run')}/`,
  before: (o: string, runId: string): string => `${PRESENT_OBJ.prefix(o, runId)}before.html`,
  photo: (o: string, runId: string, slot: number, sha: string, ext: string): string => `${PRESENT_OBJ.prefix(o, runId)}photo-${Math.trunc(slot)}-${seg(sha.slice(0, 16), /^[0-9a-f]{16}$/, 'sha')}.${seg(ext, /^(png|jpg|webp)$/, 'ext')}`,
  html: (o: string, runId: string, i: number, mobile: boolean, attempt: number): string => `${PRESENT_OBJ.prefix(o, runId)}v${mobile ? 'm' : ''}${Math.trunc(i)}-a${Math.trunc(attempt)}.html`,
  afterHtml: (o: string, runId: string, i: number, mobile: boolean, attempt: number): string => `${PRESENT_OBJ.prefix(o, runId)}v${mobile ? 'm' : ''}${Math.trunc(i)}-a${Math.trunc(attempt)}.after.html`,
  shot: (o: string, runId: string, i: number, mobile: boolean, attempt: number, ext: 'png' | 'jpg' | 'webp'): string => `${PRESENT_OBJ.prefix(o, runId)}v${mobile ? 'm' : ''}${Math.trunc(i)}-a${Math.trunc(attempt)}.shot.${ext}`,
  /** class=work: a screenshot waiting for image.shrink (the lifecycle expires the work/ prefix after 7 days) */
  work: (o: string, runId: string, name: string): string => `${PRESENT_OBJ.prefix(o, runId)}work/${seg(name, /^[A-Za-z0-9._-]{1,100}$/, 'work')}`,
};
export const presentError = (reason: string, code: 'CONFLICT' | 'NOT_FOUND' | 'VALIDATION_FAILED' | 'RATE_LIMITED' | 'UNAVAILABLE' = 'CONFLICT'): ApiError => new ApiError(code, { details: { reason } });
