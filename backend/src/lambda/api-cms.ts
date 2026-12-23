// Lambda entry: api-cms (HTTP API payload v2: pages / publish / assets / uploads / admin tick.run). Handler: api-cms.handler.
// Env: see cms-wiring.ts. No mailer (MAIL_FROM / SIGNUP_URL are not read).
import { handleHttp } from '../api/common/pipeline.ts';
import type { HttpEvent } from '../api/common/pipeline.ts';
import { cmsAppDeps } from './cms-wiring.ts';

let deps: ReturnType<typeof cmsAppDeps> | undefined;
export const handler = (ev: HttpEvent) => handleHttp((deps ??= cmsAppDeps('api-cms')), ev);
