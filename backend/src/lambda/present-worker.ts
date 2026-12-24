// Lambda entry: present (live proposal) flow worker (Step Functions task: {step: 'start'|'brief'|'image2html'|'after'|'check'|'finalize'|'fail', envelope, error?}). Handler: present-worker.handler.
// Env: dataPorts keys (wiring.ts) [PRESENT_AI_MODE off|mock|on] [IMAGE_FUNCTION_NAME] [RENDER_FUNCTION_NAME: set by infra only after the render function is isolated]. NO model generator is wired (port): brief throws FEATURE_OFF and the Catch runs `fail`.
import { LambdaClient } from '@aws-sdk/client-lambda';
import { createLogger } from '../platform/redact.ts';
import type { MessageEnvelope } from '../../contracts/index.ts';
import { lambdaRenderClient, lambdaStudioImages } from '../jobs/render/client.ts';
import { afterStep, briefStep, checkStep, configurePresentRuntime, failStep, finalizeStep, image2htmlStep, parsePresentMode, startStep } from '../jobs/present/index.ts';
import { dataPorts, sink } from './wiring.ts';
import { objectsFor } from './tenant-store.ts';

const lambda = new LambdaClient({});
configurePresentRuntime({
  mode: parsePresentMode(process.env.PRESENT_AI_MODE), objects: objectsFor,
  ...(process.env.IMAGE_FUNCTION_NAME ? { images: lambdaStudioImages(lambda, process.env.IMAGE_FUNCTION_NAME) } : {}),
  ...(process.env.RENDER_FUNCTION_NAME ? { render: lambdaRenderClient(lambda, process.env.RENDER_FUNCTION_NAME) } : {}),
});
const STEPS = { start: startStep, brief: briefStep, image2html: image2htmlStep, after: afterStep, check: checkStep, finalize: finalizeStep, fail: failStep } as const;
export const handler = async (e: { step: keyof typeof STEPS; envelope: MessageEnvelope; error?: unknown }) => {
  if (typeof e.step !== 'string' || !Object.hasOwn(STEPS, e.step)) throw new Error('unknown step'); // own keys only
  const f = STEPS[e.step];
  return f({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: e.envelope.requestId, fn: `present.${e.step}` }) }, e.envelope, e.error);
};
