// U3b: production-workflow handlers. Registered in api/handlers.ts (one line).
import type { Handler } from '../common/pipeline.ts';
import { buildHandlers } from './build.ts';
import { qualityEditHandlers, qualityGet, qualityTransitions } from './quality.ts';
import { buildTransitions, designHandlers, requirementsHandlers, scheduleHandlers, sitemapHandlers } from './stages.ts';

export const projectWorkflowHandlers: Record<string, Handler> = {
  ...requirementsHandlers, ...scheduleHandlers, ...sitemapHandlers, ...designHandlers, ...buildTransitions,
  ...buildHandlers, ...qualityEditHandlers, ...qualityTransitions, 'projects.quality.get': qualityGet,
};
