// U3e part 2: the studio route table (start / submit; the read + admin routes are added by admin.ts).
import type { Handler } from '../../api/common/pipeline.ts';
import { startRun } from './start.ts';
import { submitStudioHandlers } from './submit.ts';

export const studioHandlers: Record<string, Handler> = { 'projects.studioAi.runs.create': startRun, ...submitStudioHandlers };
