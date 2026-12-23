// Lambda entry: diagnosis worker (Step Functions task: {step:'start'|'run'|'pdf'|'fail', envelope}). Handler: diagnosis-worker.handler. 'pdf' runs only for the automatic flow.
// Env: dataPorts keys (wiring.ts) + AI_*_RETENTION_DAYS (runtime.ts). NO site collector / PDF renderer / document store is wired here (ports; SSRF-safe fetch and a PDF library are separate decisions): until then
// start fails with FEATURE_OFF and the per-cycle count goes back. Tenant + global credentials via wiring.ts; the worker itself reads/writes tenant items only.
import { createLogger } from '../platform/redact.ts';
import type { MessageEnvelope } from '../../contracts/index.ts';
import { configureAiRuntime, runtimeConfigFromEnv } from '../jobs/ai/runtime.ts';
import { failStep, pdfStep, runStep, startStep } from '../jobs/diagnosis/index.ts';
import { dataPorts, sink } from './wiring.ts';

configureAiRuntime(runtimeConfigFromEnv(process.env));
const STEPS = { start: startStep, run: runStep, pdf: pdfStep, fail: failStep } as const;
export const handler = async (e: { step: keyof typeof STEPS; envelope: MessageEnvelope }) => {
  const f = STEPS[e.step];
  if (!f) throw new Error('unknown step');
  return f({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: e.envelope.requestId, fn: `diagnosis.${e.step}` }) }, e.envelope);
};
