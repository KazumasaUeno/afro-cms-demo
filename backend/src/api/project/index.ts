// U3b: production-workflow handlers (stage transitions). Registered in api/handlers.ts (one line).
import type { Handler } from '../common/pipeline.ts';
import { buildTransitions, designHandlers, requirementsHandlers, scheduleHandlers, sitemapHandlers } from './stages.ts';

export const projectWorkflowHandlers: Record<string, Handler> = { ...requirementsHandlers, ...scheduleHandlers, ...sitemapHandlers, ...designHandlers, ...buildTransitions };
