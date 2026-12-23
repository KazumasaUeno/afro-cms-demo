// Lambda entry: AI draft worker (Step Functions task: {step:'start'|'generate'|'finish'|'fail', envelope}). Handler: ai-draft-worker.handler.
// Env: dataPorts keys (wiring.ts) + AI_*_MODE / AI_*_PROJECT_ALLOWLIST / AI_*_RETENTION_DAYS (runtime.ts). NO provider is wired here: until an adapter is added
// (user decision: cost + external send) the generate step fails with FEATURE_OFF and the counts go back. No secret is read.
import { createLogger } from '../platform/redact.ts';
import type { MessageEnvelope } from '../../contracts/index.ts';
import { configureAiRuntime, runtimeConfigFromEnv } from '../jobs/ai/runtime.ts';
import { failStep, finishStep, generateStep, startStep } from '../jobs/ai/steps.ts';
import { dataPorts, sink } from './wiring.ts';

configureAiRuntime(runtimeConfigFromEnv(process.env));
const STEPS = { start: startStep, generate: generateStep, finish: finishStep, fail: failStep } as const;
export const handler = async (e: { step: keyof typeof STEPS; envelope: MessageEnvelope }) => {
  const f = STEPS[e.step];
  if (!f) throw new Error('unknown step');
  return f({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: e.envelope.requestId, fn: `ai.${e.step}` }) }, e.envelope);
};
