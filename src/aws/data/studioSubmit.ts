// AWS studio-AI design review request: POST design:submitStudio {expectRevision, baseAnswersSeq, expectWorkHash, ackCheckNotes} (backend jobs/studio/submit.ts:48) -> 202 JobRef (job already succeeded, result {revision, contentHash}).
import { getApiClient } from '../auth/apiHolder';
import { jobError, pollJob } from '../api/jobs';
import { dataBus, projectTag } from './bus';

export async function awsSubmitStudio(input: { projectId: string; expectRevision: number; baseAnswersSeq: number; expectWorkHash: string; ackCheckNotes: boolean }): Promise<{ revision: number; contentHash: string }> {
  const { projectId, ...body } = input;
  const api = getApiClient();
  const r = await api.send<Record<string, unknown>>('POST', `/projects/${encodeURIComponent(projectId)}/design:submitStudio`, { body });
  for (const k of ['project', 'design', 'approvals']) dataBus.emit(projectTag(projectId, k));
  let res: Record<string, unknown> = r.body;
  if (r.job) {
    const s = await pollJob(api, r.job, { intervalMs: 1000, timeoutMs: 300_000 });
    if (s.state !== 'succeeded') throw jobError(s);
    res = (s.result ?? {}) as Record<string, unknown>;
  }
  return { revision: Number(res.revision), contentHash: String(res.contentHash) };
}
