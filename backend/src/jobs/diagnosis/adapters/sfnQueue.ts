// JobQueue over Step Functions StartExecution (diagnosis flow). The state machine wraps the raw envelope itself (DiagWrap), so the input is the envelope JSON.
// Execution name = the deterministic jobId (payload.jobId): a second start with the same name and input is idempotent (ExecutionAlreadyExists = success).
import { StartExecutionCommand } from '@aws-sdk/client-sfn';
import type { SFNClient } from '@aws-sdk/client-sfn';
import type { JobQueue } from '../../ai/runtime.ts';

const NAME_RE = /^[A-Za-z0-9_-]{1,80}$/;
export function sfnQueue(client: Pick<SFNClient, 'send'>, stateMachineArn: string): JobQueue {
  return {
    async enqueue(env) {
      const name = (env.payload as { jobId?: unknown } | undefined)?.jobId;
      if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error('sfn enqueue: envelope has no valid jobId');
      try { await client.send(new StartExecutionCommand({ stateMachineArn, name, input: JSON.stringify(env) })); } catch (e) {
        if (e instanceof Error && e.name === 'ExecutionAlreadyExists') return; // double start of the same job
        throw e;
      }
    },
  };
}
