// AWS studio AI (backend jobs/studio/{admin,start}.ts): ONE read `GET /studio-ai` carries status + targets + style + lock + pages (no variant HTML / images: no such route yet = backend gap, reported).
//  * writes: targets PUT (If-Match = the targets ver from that GET), runs POST (202 JobRef; progress is read from pages.status, polled <= 5 s while a page runs), page delete / purge (202, resumable: call again while result.done=false), style reset.
import { getApiClient } from '../auth/apiHolder';
import { pollJob } from '../api/jobs';
import { dataBus, projectTag } from './bus';

type Raw = Record<string, unknown>;
const base = (pid: string) => `/projects/${encodeURIComponent(pid)}/studio-ai`;
const emit = (pid: string) => dataBus.emit(projectTag(pid, 'studioAi'));
export const studioTag = (pid: string) => projectTag(pid, 'studioAi');
export const studioKey = (pid: string) => `${base(pid)}`;

export const readStudio = async (pid: string): Promise<Raw> => (await getApiClient().get<Raw>(base(pid))).body;

export async function awsSaveTargets(input: { projectId: string; changes: { pageKey: string; on: boolean | null }[] }): Promise<unknown> {
  const r = await getApiClient().send<Raw>('PUT', `${base(input.projectId)}/targets`, { body: { changes: input.changes }, ifMatch: 'auto', versionKey: base(input.projectId) });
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
  const r = await getApiClient().send<Raw>('POST', `${base(pid)}/style:reset`, { body: { expectVersion } });
  emit(pid);
  return r.body;
}
