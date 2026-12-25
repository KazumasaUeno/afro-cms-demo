import type { Handler } from './common/pipeline.ts';
import { cmsHandlers } from './cms/handlers.ts';
import { cmsOpsHandlers } from './cms/ops.ts';
import { inviteHandlers } from './identity/handlers/invites.ts';
import { meHandlers } from './identity/handlers/me.ts';
import { passwordResetHandlers } from './identity/handlers/passwordReset.ts';
import { orgHandlers } from './identity/handlers/orgs.ts';
import { projectHandlers } from './identity/handlers/projects.ts';
import { projectReadHandlers } from './identity/handlers/projectReads.ts';
import { userHandlers } from './identity/handlers/users.ts';
import { projectWorkflowHandlers } from './project/index.ts';
import { draftHandlers } from '../jobs/ai/index.ts';
import { diagnosisHandlers } from '../jobs/diagnosis/index.ts';
import { studioHandlers } from '../jobs/studio/index.ts';
import { presentHandlers } from '../jobs/present/index.ts';

/** routeId -> handler. A route of the contract table without an entry here answers 404 (and logs an error): it is not deployed by this unit. */
export const HANDLERS: Readonly<Record<string, Handler>> = {
  'healthz.get': async () => ({ statusCode: 200, body: { ok: true } }),
  ...passwordResetHandlers, ...meHandlers, ...userHandlers, ...inviteHandlers, ...orgHandlers, ...projectHandlers, ...projectReadHandlers, ...projectWorkflowHandlers, ...cmsHandlers, ...cmsOpsHandlers, ...draftHandlers, ...diagnosisHandlers, ...studioHandlers, ...presentHandlers,
};
