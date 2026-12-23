// Lambda entry: api-identity. Handler: api-identity.handler. Env: MAIN_TABLE AUDIT_TABLE FORM_ACCESS_TABLE COUNTER_TABLE BROKER_FUNCTION GLOBAL_ROLE_ARN MAIL_FROM SIGNUP_URL [AFRO_ORG_ID]
import { handleHttp } from '../api/common/pipeline.ts';
import type { HttpEvent } from '../api/common/pipeline.ts';
import { appDeps } from './wiring.ts';
import { configureAiRuntime, runtimeConfigFromEnv } from '../jobs/ai/runtime.ts';
import { wireDiagnosisFlow } from './diagnosis-flow.ts';

configureAiRuntime(runtimeConfigFromEnv(process.env));
wireDiagnosisFlow();

let deps: ReturnType<typeof appDeps> | undefined;
export const handler = (ev: HttpEvent) => handleHttp((deps ??= appDeps('api-identity')), ev);
