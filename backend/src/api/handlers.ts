import type { Handler } from './common/pipeline.ts';
import { inviteHandlers } from './identity/handlers/invites.ts';
import { orgHandlers } from './identity/handlers/orgs.ts';
import { projectHandlers } from './identity/handlers/projects.ts';
import { userHandlers } from './identity/handlers/users.ts';
import { projectWorkflowHandlers } from './project/index.ts';
import { draftHandlers } from '../jobs/ai/index.ts';

/** routeId -> handler. A route of the contract table without an entry here answers 404 (and logs an error): it is not deployed by this unit. */
export const HANDLERS: Readonly<Record<string, Handler>> = {
  'healthz.get': async () => ({ statusCode: 200, body: { ok: true } }),
  ...userHandlers, ...inviteHandlers, ...orgHandlers, ...projectHandlers, ...projectWorkflowHandlers, ...draftHandlers,
};
