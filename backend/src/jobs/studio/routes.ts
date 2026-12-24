// U3e part 2: the studio route table (start / submit / read + admin routes).
import type { Handler } from '../../api/common/pipeline.ts';
import { startRun } from './start.ts';
import { submitStudioHandlers } from './submit.ts';
import { studioAdminHandlers } from './admin.ts';

export const studioHandlers: Record<string, Handler> = { 'projects.studioAi.runs.create': startRun, ...submitStudioHandlers, ...studioAdminHandlers };
