// AWS diagnosis (backend jobs/diagnosis/routes.ts): list / reports list are plain lists (`id`, `at` already in the screen's shape), create = 202 JobRef (or 200 reused), share, createFollowUp.
import { getApiClient } from '../auth/apiHolder';
import { dataBus, projectTag } from './bus';

type Raw = Record<string, unknown>;
const pp = (pid: string) => `/projects/${encodeURIComponent(pid)}`;

/** Poll a list (and re-read at once on a bus tag: own writes). Returns the unsubscribe. */
export function subscribeApiList<T>(path: string, tag: string, map: (items: Raw[]) => T[], next: (v: T[]) => void, fail: (e: Error) => void, everyMs = 15_000): () => void {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async (): Promise<void> => {
    try {
      const items = await getApiClient().listAll<Raw>(path);
      if (!alive) return;
      next(map(items));
      timer = setTimeout(() => { void read(); }, everyMs);
    } catch (e) { if (alive) fail(e instanceof Error ? e : new Error(String(e))); }
  };
  void read();
  const off = dataBus.on((t) => { if (t === '*' || t === tag) { clearTimeout(timer); void read(); } });
  return () => { alive = false; clearTimeout(timer); off(); };
}

export async function awsRequestDiagnosis(projectId: string, requestId: string): Promise<{ state: 'queued' | 'running' | 'reused'; requestId: string }> {
  const r = await getApiClient().send<Raw>('POST', `${pp(projectId)}/diagnoses`, { body: { requestId }, key: requestId });
  dataBus.emit(projectTag(projectId, 'diagnoses'));
  if (r.job) return { state: 'queued', requestId };
  const st = String(r.body.state ?? 'reused');
  return { state: st === 'queued' || st === 'running' ? st : 'reused', requestId };
}
export async function awsShareDiagnosis(projectId: string, diagnosisId: string): Promise<{ state: 'shared' | 'already' }> {
  const r = await getApiClient().send<Raw>('POST', `${pp(projectId)}/diagnoses/${encodeURIComponent(diagnosisId)}:share`, { body: {} });
  dataBus.emit(projectTag(projectId, 'diagnoses')); dataBus.emit(projectTag(projectId, 'reports'));
  return { state: r.body.state === 'already' ? 'already' : 'shared' };
}
export async function awsCreateFollowUp(projectId: string, diagnosisId: string, findingIds: string[]): Promise<{ followUpId: string; state: 'created' | 'reused' }> {
  const r = await getApiClient().send<Raw>('POST', `${pp(projectId)}/diagnoses/${encodeURIComponent(diagnosisId)}:createFollowUp`, { body: { diagnosisId, findingIds } });
  return { followUpId: String(r.body.followUpId ?? ''), state: r.body.state === 'reused' ? 'reused' : 'created' };
}
