// AWS studio AI (backend jobs/studio/{admin,start}.ts): ONE read `GET /studio-ai` carries status + targets + style + lock + pages; variant HTML / work images come from the amend-6 presigned routes (bottom).
//  * writes: targets PUT (If-Match = the targets ver from that GET), runs POST (202 JobRef; progress is read from pages.status, polled <= 5 s while a page runs), page delete / purge (202, resumable: call again while result.done=false), style reset.
import { getApiClient } from '../auth/apiHolder';
import { pollJob } from '../api/jobs';
import { AwsApiError } from '../api/errors';
import { readGrantedText, readGrantedBytes, type FetchFn, type UrlGrant } from './presigned';
import { dataBus, projectTag, rereadOnConflict } from './bus';

type Raw = Record<string, unknown>;
const base = (pid: string) => `/projects/${encodeURIComponent(pid)}/studio-ai`;
const emit = (pid: string) => dataBus.emit(projectTag(pid, 'studioAi'));
export const studioTag = (pid: string) => projectTag(pid, 'studioAi');
export const studioKey = (pid: string) => `${base(pid)}`;

export const readStudio = async (pid: string): Promise<Raw> => (await getApiClient().get<Raw>(base(pid))).body;

export async function awsSaveTargets(input: { projectId: string; changes: { pageKey: string; on: boolean | null }[] }): Promise<unknown> {
  const r = await rereadOnConflict([studioTag(input.projectId)], () => getApiClient().send<Raw>('PUT', `${base(input.projectId)}/targets`, { body: { changes: input.changes }, ifMatch: 'auto', versionKey: base(input.projectId) }));
  emit(input.projectId);
  return r.body;
}
export async function awsStartRun(input: Raw): Promise<{ runId?: string; reused?: boolean }> {
  const pid = String(input.projectId);
  const r = await getApiClient().send<Raw>('POST', `${base(pid)}/runs`, { key: String(input.requestId), body: { pageKey: input.pageKey, requestId: input.requestId, scope: input.scope, expect: input.expect } });
  emit(pid);
  return { reused: r.status === 200 };
}
/** page delete / purge: the sweep is bounded per call; call again (a NEW key) while the job says done=false. */
async function sweep(pid: string, send: () => ReturnType<ReturnType<typeof getApiClient>['send']>): Promise<unknown> {
  try {
    for (let i = 0; i < 40; i++) {
      const r = await send();
      if (!r.job) return r.body;
      const s = await pollJob(getApiClient(), r.job, { intervalMs: 2000 });
      if (s.state !== 'succeeded') throw new Error(s.error?.message ?? 'failed');
      if (s.result?.done !== false) return s.result;
    }
    return undefined;
  } finally { emit(pid); }
}
export const awsDeletePage = (pid: string, pageKey: string) => sweep(pid, () => getApiClient().send('DELETE', `${base(pid)}/pages/${encodeURIComponent(pageKey)}`));
export const awsPurge = (pid: string, confirm: string) => sweep(pid, () => getApiClient().send('POST', `${base(pid)}:purge`, { body: { confirm } }));
export async function awsResetStyle(pid: string, expectVersion: number): Promise<unknown> {
  const r = await rereadOnConflict([studioTag(pid)], () => getApiClient().send<Raw>('POST', `${base(pid)}/style:reset`, { body: { expectVersion } }));
  emit(pid);
  return r.body;
}

// ---- amend-6 reads (staff only): GET variants/{variant} -> {url, expiresInSec, slot, gen, sha, bytes, checkStatus, checkCodes, images}; GET images/{sha} -> {url, mime, w, h, bytes, role}. The HTML / image bytes come from the presigned url.
const pageBase = (pid: string, pageKey: string) => `${base(pid)}/pages/${encodeURIComponent(pageKey)}`;
type Ask = () => Promise<UrlGrant & Raw>;
const asker = (path: string): Ask => async () => (await getApiClient().get<UrlGrant & Raw>(path)).body;

/** The current slot of a page variant, as the screen's StudioAiVariantDoc source (html fetched from the url; re-asked once when it expired). null = no such variant yet (404). */
export async function awsReadVariant(pid: string, pageKey: string, variant: string, f?: FetchFn): Promise<Raw | null> {
  const path = `${pageBase(pid, pageKey)}/variants/${encodeURIComponent(variant)}`;
  let meta: (UrlGrant & Raw) | null = null;
  try {
    const html = await readGrantedText(async () => { meta = await asker(path)(); return meta; }, f);
    const m = meta as unknown as Raw;
    return { variant, slot: m.slot, html, bytes: typeof m.bytes === 'number' ? m.bytes : new TextEncoder().encode(html).length, htmlSha256: typeof m.sha === 'string' ? m.sha : '', checkStatus: m.checkStatus ?? null, checkCodes: Array.isArray(m.checkCodes) ? m.checkCodes : [], images: Array.isArray(m.images) ? m.images : [] };
  } catch (e) {
    if (e instanceof AwsApiError && e.status === 404) return null;
    throw e;
  }
}
/** variants for the selected page: `${variant}-${slot}` -> doc (the shape useStudioAiSection hands the screen). The sha / size are re-checked by the screen (studioAiVariants parse + workHash), not trusted here. */
export async function awsReadPageVariants(pid: string, pageKey: string, variants: readonly string[], f?: FetchFn): Promise<Record<string, Raw>> {
  const out: Record<string, Raw> = {};
  await Promise.all(variants.map(async (v) => {
    const d = await awsReadVariant(pid, pageKey, v, f).catch(() => null);
    if (d && (d.slot === 'a' || d.slot === 'b')) out[`${v}-${String(d.slot)}`] = d;
  }));
  return out;
}
/** One work image as the Firestore-shaped doc verifyStudioImage checks (sha256(data) === sha, mime sniff, size). `source` is not served: 'site' is the neutral value. */
export async function awsReadWorkImage(pid: string, pageKey: string, sha: string, f?: FetchFn): Promise<Raw | null> {
  const path = `${pageBase(pid, pageKey)}/images/${encodeURIComponent(sha)}`;
  let meta: Raw = {};
  try {
    const data = await readGrantedBytes(async () => { const g = await asker(path)(); meta = g; return g; }, f);
    return { schemaVersion: 1, mime: meta.mime, w: meta.w, h: meta.h, bytes: data.length, role: meta.role ?? 'photo', source: 'site', createdAt: 0, data };
  } catch (e) {
    if (e instanceof AwsApiError && e.status === 404) return null;
    throw e;
  }
}
