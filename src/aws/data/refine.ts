// AWS design refine (backend api/project/refine.ts, refineApproval.ts, reads.ts:132). Routes exist for import / submit (202, job already succeeded) / withdraw / approve / proxyApprove.
// GAPS (reported to backend): GET design/refine returns {refine, work} - not the policy status (mode / usable / reason / revisionsLeft) the screen needs => the screen's section stays hidden (status null);
// there is no revert route and no HTML / revision-history read route (export gives a signed URL only).
import { getApiClient } from '../auth/apiHolder';
import { pollJob, jobError } from '../api/jobs';
import { AwsApiError } from '../api/errors';
import { dataBus, projectTag } from './bus';

type Raw = Record<string, unknown>;
const base = (pid: string) => `/projects/${encodeURIComponent(pid)}/design/refine`;
const emit = (pid: string) => { for (const k of ['project', 'design', 'approvals']) dataBus.emit(projectTag(pid, k)); };

export const awsRefineStatus = async (): Promise<null> => null;

export async function awsRefineImport(input: Raw): Promise<Raw> {
  const { projectId, op: _op, ...body } = input; void _op;
  const r = await getApiClient().send<Raw>('POST', `${base(String(projectId))}:import`, { body, key: String(body.requestId ?? '') || undefined });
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
  const r = await api.send<Raw>('POST', `${base(String(projectId))}:submit`, { body });
  emit(String(projectId));
  if (!r.job) return r.body;
  const s = await pollJob(api, r.job, { intervalMs: 1000, timeoutMs: 120_000 });
  if (s.state !== 'succeeded') throw jobError(s);
  return (s.result ?? {}) as Raw;
}
export async function awsRefineTransition(input: Raw): Promise<Raw> {
  const { projectId, action, ...body } = input;
  const r = await getApiClient().send<Raw>('POST', `${base(String(projectId))}:${String(action)}`, { body });
  emit(String(projectId));
  return r.body;
}
