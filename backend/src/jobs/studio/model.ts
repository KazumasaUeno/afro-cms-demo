// U3e part 2: studio AI data model (studio-present-tables 2.1-2.8). All items live under PK T#{org}#P#{pid}; SK families:
//   STUDIO#PG#{pageKey}                              STUDIO_PAGE      status / runSeq / lastRunId / basis / variants.{v}.{cur,prev,curGen,curSha,prevGen,last,errorCode,checkStatus}
//   STUDIO#PC#{k}#V#{variant}#{a|b}                  STUDIO_VARIANT   one slot per variant (two alternate, the previous generation stays); htmlS3Key (HTML is NEVER in the item)
//   STUDIO#PC#{k}#BRIEF                              STUDIO_BRIEF     admin-only text (<=12k chars) + image catalogue
//   STUDIO#PC#{k}#IMG#{sha}                          STUDIO_IMAGE     catalogue of re-encoded work images (bytes in S3)
//   STUDIO#PC#{k}#RUN#{runId}                        STUDIO_RUN       state queued|running|done|failed
//   STUDIO#PC#{k}#RUN#{runId}#V#{variant}            STUDIO_RUN_VAR   status queued|running|done|failed, attempt, execToken, leaseUntil (each variant stage owns ITS item: no shared write)
//   STUDIO#META#LOCK                                 STUDIO_LOCK      activeRunId / activePageKey / lockUntil (one run per project)
import { createHash } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import { ORG_ID_RE, PROJECT_ID_RE, TenantKeys } from '../../platform/keys.ts';
import type { Key } from '../../platform/ports.ts';

export const STUDIO_VARIANTS = ['minimal', 'creative', 'premium'] as const;
export type StudioVariant = (typeof STUDIO_VARIANTS)[number];
export const STUDIO_PAGE_KEY_RE = /^a-[a-z0-9-]{1,40}$/;
export const STUDIO_REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const STUDIO_RUN_ID_RE = /^[A-Za-z0-9_-]{22}$/;
/** Caps carried from functions/src/ai/shared/studioAiContract.ts (20 / 1 h per admin; lock 30 min). */
export const STUDIO_CAPS = { startsPerHour: 10, lockMs: 30 * 60_000, leaseMs: 15 * 60_000, maxAttempts: 2 } as const;

const K = (o: string, p: string, ...sk: string[]): Key => TenantKeys.projectItem(o, p, ...sk);
export const studioKeys = {
  page: (o: string, p: string, k: string): Key => K(o, p, 'STUDIO', 'PG', k),
  slot: (o: string, p: string, k: string, v: string, slot: 'a' | 'b'): Key => K(o, p, 'STUDIO', 'PC', k, 'V', v, slot),
  brief: (o: string, p: string, k: string): Key => K(o, p, 'STUDIO', 'PC', k, 'BRIEF'),
  image: (o: string, p: string, k: string, sha: string): Key => K(o, p, 'STUDIO', 'PC', k, 'IMG', sha),
  run: (o: string, p: string, k: string, runId: string): Key => K(o, p, 'STUDIO', 'PC', k, 'RUN', runId),
  runVar: (o: string, p: string, k: string, runId: string, v: string): Key => K(o, p, 'STUDIO', 'PC', k, 'RUN', runId, 'V', v),
  lock: (o: string, p: string): Key => K(o, p, 'STUDIO', 'META', 'LOCK'),
  /** project-wide rate counter for starts (per admin and hour): a project item (tenant credential cannot write RATE#{uid}, which is global; see report) */
  rate: (o: string, p: string, uid: string, hour: string): Key => K(o, p, 'STUDIO', 'RATE', uid, hour),
};
/** Same formula as Firebase studioRunIdFor: base64url(sha256(pid|pageKey|requestId)).slice(0,22). */
export const studioRunIdFor = (pid: string, pageKey: string, requestId: string): string => createHash('sha256').update(`${pid}|${pageKey}|${requestId}`).digest('base64url').slice(0, 22);
export const hourKey = (now: number): string => new Date(now).toISOString().slice(0, 13);

const seg = (v: string, re: RegExp, what: string): string => { if (!re.test(v)) throw new Error(`invalid ${what}`); return v; };
const org = (o: string): string => seg(o, ORG_ID_RE, 'org');
const pid = (p: string): string => seg(p, PROJECT_ID_RE, 'p');
const sha64 = (s: string): string => seg(s, /^[0-9a-f]{64}$/, 'sha');
/** S3 keys (partition p/{pid}/studio/). The html key carries the CONTENT sha (the SP table's `{variant}-g{gen}.html` plus the sha): two racing executions of one stage can never overwrite a committed page. */
export const STUDIO_OBJ = {
  html: (o: string, p: string, k: string, v: string, gen: number, sha: string): string => `t/${org(o)}/p/${pid(p)}/studio/pages/${seg(k, STUDIO_PAGE_KEY_RE, 'page')}/html/${seg(v, /^[a-z]{1,20}$/, 'variant')}-g${Math.trunc(gen)}-${sha64(sha)}.html`,
  img: (o: string, p: string, k: string, sha: string, ext: 'webp' | 'jpg' | 'png'): string => `t/${org(o)}/p/${pid(p)}/studio/pages/${seg(k, STUDIO_PAGE_KEY_RE, 'page')}/img/${sha64(sha)}.${ext}`,
  /** the generator's raw image waits here for the image function (class=work: the lifecycle expires it) */
  work: (o: string, p: string, id: string): string => `t/${org(o)}/p/${pid(p)}/studio/work/${seg(id, /^[A-Za-z0-9_-]{1,100}$/, 'id')}`,
  pagePrefix: (o: string, p: string, k: string): string => `t/${org(o)}/p/${pid(p)}/studio/pages/${seg(k, STUDIO_PAGE_KEY_RE, 'page')}/`,
};
export const studioError = (reason: string): ApiError => new ApiError('CONFLICT', { details: { reason } });
