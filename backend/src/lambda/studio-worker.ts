// Lambda entry: studio flow worker (Step Functions task: {step:'brief'|'generate'|'finish'|'fail', envelope}). Handler: studio-worker.handler.
// Env: dataPorts keys (wiring.ts) [IMAGE_FUNCTION_NAME] [RENDER_FUNCTION_NAME: set by infra only after the render function is isolated]. NO model generator is wired (port): brief throws FEATURE_OFF and the Catch runs `fail`.
import { LambdaClient } from '@aws-sdk/client-lambda';
import { createLogger } from '../platform/redact.ts';
import type { MessageEnvelope } from '../../contracts/index.ts';
import { lambdaRenderClient, lambdaStudioImages } from '../jobs/render/client.ts';
import type { StepDeps } from '../jobs/studio/steps.ts';
import { briefStep, configureStudioRuntime, failStep, finishStep, generateStep, parseStudioMode } from '../jobs/studio/index.ts';
import { dataPorts, sink } from './wiring.ts';
import { objectsFor } from './tenant-store.ts';

const lambda = new LambdaClient({});
configureStudioRuntime({
  mode: parseStudioMode(process.env.STUDIO_AI_MODE), objects: objectsFor,
  ...(process.env.IMAGE_FUNCTION_NAME ? { images: lambdaStudioImages(lambda, process.env.IMAGE_FUNCTION_NAME) } : {}),
  ...(process.env.RENDER_FUNCTION_NAME ? { render: lambdaRenderClient(lambda, process.env.RENDER_FUNCTION_NAME) } : {}),
});
const STEPS = { brief: briefStep, generate: generateStep, finish: finishStep, fail: failStep } as const;
export const handler = async (e: { step: keyof typeof STEPS; envelope: MessageEnvelope; error?: unknown }) => {
  if (typeof e.step !== 'string' || !Object.hasOwn(STEPS, e.step)) throw new Error('unknown step'); // own keys only: '__proto__' / 'constructor' never resolve
  const f = STEPS[e.step] as (d: StepDeps, env: MessageEnvelope, error?: unknown) => Promise<unknown>;
  return f({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: e.envelope.requestId, fn: `studio.${e.step}` }) }, e.envelope, e.error);
};
