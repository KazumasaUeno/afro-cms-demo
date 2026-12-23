// U3d diagnosis. createFollowUp is deliberately NOT registered: the frozen contract (routes.ts) says "new project, steps as orgs.projects.create" but Firebase
// createFollowUpProject (functions/src/diagnosis/share.ts:61-82, followUp.ts:1-6, UK-1) creates NO project and no siteKey - only an internal draft under the same project.
// A request for it answers 404 (a route without a handler) until the lead decides (report DECISION CANDIDATE).
import { diagnosisRouteHandlers } from './routes.ts';
export const diagnosisHandlers = diagnosisRouteHandlers;
export { startStep, runStep, pdfStep, failStep } from './steps.ts';
export { runDiagnosisTick } from './tick.ts';
