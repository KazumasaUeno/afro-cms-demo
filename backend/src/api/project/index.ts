// U3b: production-workflow handlers. Registered in api/handlers.ts (one line).
import type { Handler } from '../common/pipeline.ts';
import { buildHandlers } from './build.ts';
import { designSubmitHandlers } from './designSubmit.ts';
import { contentHandlers, designContentHandlers, scheduleContentHandlers, sitemapContentHandlers } from './content.ts';
import { qualityEditHandlers, qualityGet, qualityTransitions } from './quality.ts';
import { readHandlers } from './reads.ts';
import { refineHandlers } from './refine.ts';
import { refineApprovalHandlers } from './refineApproval.ts';
import { socialHandlers } from './social.ts';
import { buildTransitions, designHandlers, requirementsHandlers, scheduleHandlers, sitemapHandlers } from './stages.ts';

export const projectWorkflowHandlers: Record<string, Handler> = {
  ...requirementsHandlers, ...scheduleHandlers, ...sitemapHandlers, ...designHandlers, ...designSubmitHandlers, ...buildTransitions,
  ...buildHandlers, ...qualityEditHandlers, ...qualityTransitions, 'projects.quality.get': qualityGet,
  ...contentHandlers, ...scheduleContentHandlers, ...sitemapContentHandlers, ...designContentHandlers, ...readHandlers, ...socialHandlers, ...refineHandlers, ...refineApprovalHandlers,
};
