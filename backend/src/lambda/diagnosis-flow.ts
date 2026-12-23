// Wires AiRuntime.diagnosisFlow when DIAGNOSIS_FLOW_ARN is set (infra grants states:StartExecution to diagnosis-tick and api-identity). Unset => stays unwired (routes answer 503 FEATURE_OFF).
import { SFNClient } from '@aws-sdk/client-sfn';
import { configureAiRuntime } from '../jobs/ai/runtime.ts';
import { sfnQueue } from '../jobs/diagnosis/adapters/sfnQueue.ts';

export function wireDiagnosisFlow(env: Record<string, string | undefined> = process.env): boolean {
  const arn = env.DIAGNOSIS_FLOW_ARN;
  if (!arn) return false;
  configureAiRuntime({ diagnosisFlow: sfnQueue(new SFNClient({}), arn) });
  return true;
}
