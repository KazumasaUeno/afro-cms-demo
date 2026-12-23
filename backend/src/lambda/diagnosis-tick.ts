// Lambda entry: diagnosis-tick (EventBridge Scheduler, daily). Handler: diagnosis-tick.handler. Global (ORG#LIST) + tenant credentials. Does nothing (unwired:true, warn) until the
// site collector, queue, PDF renderer and document store are wired.
import { createLogger } from '../platform/redact.ts';
import { configureAiRuntime, runtimeConfigFromEnv } from '../jobs/ai/runtime.ts';
import { runDiagnosisTick } from '../jobs/diagnosis/index.ts';
import { dataPorts, sink } from './wiring.ts';
import { wireDiagnosisFlow } from './diagnosis-flow.ts';

configureAiRuntime(runtimeConfigFromEnv(process.env));
wireDiagnosisFlow();
export const handler = () => runDiagnosisTick({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: 'diagnosis-tick', fn: 'diagnosis-tick' }) });
