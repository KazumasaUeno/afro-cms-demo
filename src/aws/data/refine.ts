// AWS design refine (backend api/project/refine.ts, refineApproval.ts, reads.ts:132). Routes exist for import / submit (202, job already succeeded) / withdraw / approve / proxyApprove.
// amend-7: GET design/refine/status (policy status the screen needs), POST design/refine:revert, GET design/refine/pages/{pageKey}/revs (paged), GET design/refine/html/{sha} -> {url} (presigned, re-asked once on expiry; the screen's reader re-hashes the body).
import { getApiClient } from '../auth/apiHolder';
import { pollJob, jobError } from '../api/jobs';
import { AwsApiError } from '../api/errors';
import { readGrantedText, type FetchFn } from './presigned';
import { dataBus, projectTag, rereadOnConflict } from './bus';

type Raw = Record<string, unknown>;
const base = (pid: string) => `/projects/${encodeURIComponent(pid)}/design/refine`;
const KINDS = ['project', 'design', 'approvals'] as const;
const emit = (pid: string) => { for (const k of KINDS) dataBus.emit(projectTag(pid, k)); };
const tagsOf = (pid: string) => KINDS.map((k) => projectTag(pid, k));

/** The raw status body; the screen's refineStatusOf validates the shape (anything else = no section). */
export const awsRefineStatus = async (pid: string): Promise<unknown> => (await getApiClient().get<unknown>(`${base(pid)}/status`)).body;

export async function awsRefineRevert(input: Raw): Promise<Raw> {
  const { projectId, op: _op, ...body } = input; void _op;
  const r = await rereadOnConflict(tagsOf(String(projectId)), () => getApiClient().send<Raw>('POST', `${base(String(projectId))}:revert`, { body, key: String(body.requestId ?? '') || undefined }));
  emit(String(projectId));
  return r.body;
}
/** history of one page, ascending k (the server pages it; listAll follows the cursor). Rows -> {id, data} for the screen's refineRevsOf. */
export async function awsRefineRevDocs(pid: string, pageKey: string): Promise<{ id: string; data: unknown }[]> {
  const rows = await getApiClient().listAll<Raw>(`${base(pid)}/pages/${encodeURIComponent(pageKey)}/revs`);
  return rows.map((r) => ({ id: String(r.k), data: r }));
}
/** One html by sha (series copy first, else the root version's: the server decides). Shaped like the Firestore doc the reader checks (sha / bytes are RE-COMPUTED there, not trusted). */
export const awsRefineHtmlFetcher = (pid: string, f?: FetchFn) => async (sha: string): Promise<{ html: string; bytes: number; htmlSha256: string } | null> => {
  try {
    const html = await readGrantedText(async () => (await getApiClient().get<{ url: string }>(`${base(pid)}/html/${encodeURIComponent(sha)}`)).body, f);
    return { html, bytes: new TextEncoder().encode(html).length, htmlSha256: sha };
  } catch (e) {
    if (e instanceof AwsApiError && e.status === 404) return null;
    throw e;
  }
};

export async function awsRefineImport(input: Raw): Promise<Raw> {
  const { projectId, op: _op, ...body } = input; void _op;
  const r = await rereadOnConflict(tagsOf(String(projectId)), () => getApiClient().send<Raw>('POST', `${base(String(projectId))}:import`, { body, key: String(body.requestId ?? '') || undefined }));
  emit(String(projectId));
  return r.body;
}
export function awsRefineUnsupported(): never {
  const e = new AwsApiError('failed-precondition', '現在このバックエンドでは、この操作はできません', 400, 'UNSUPPORTED');
  e.reason = 'unsupported';
  throw e;
}
export async function awsRefineSubmit(input: Raw): Promise<Raw> {
  const { projectId, ...body } = input;
  const api = getApiClient();
  const r = await rereadOnConflict(tagsOf(String(projectId)), () => api.send<Raw>('POST', `${base(String(projectId))}:submit`, { body }));
  emit(String(projectId));
  if (!r.job) return r.body;
  const s = await pollJob(api, r.job, { intervalMs: 1000, timeoutMs: 120_000 });
  if (s.state !== 'succeeded') throw jobError(s);
  return (s.result ?? {}) as Raw;
}
export async function awsRefineTransition(input: Raw): Promise<Raw> {
  const { projectId, action, ...body } = input;
  const r = await rereadOnConflict(tagsOf(String(projectId)), () => getApiClient().send<Raw>('POST', `${base(String(projectId))}:${String(action)}`, { body }));
  emit(String(projectId));
  return r.body;
}
