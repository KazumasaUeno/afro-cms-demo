// Coverage map: every one of the 52 Firebase functions (freezeInventory.ts) -> where it lives on AWS (review #1; plan section 8).
// Machine-readable (U8: "every freezeTable key is mapped" + "route targets exist and have the right write flag" are tests).
import { FREEZE_FUNCTIONS } from './freezeInventory.ts';
export { FREEZE_FUNCTIONS, FREEZE_SOURCE } from './freezeInventory.ts';
export type { FreezeClass } from './freezeInventory.ts';

export type Target =
  | { kind: 'route'; ids: readonly string[] } // HTTP API route(s) in routes.ts
  | { kind: 'trigger'; name: string; note: string } // event trigger (Cognito / DynamoDB Streams): NOT an API path
  | { kind: 'schedule'; name: string } // EventBridge Scheduler
  | { kind: 'job'; name: string; via: 'sqs' | 'stepFunctions' }; // worker for a 202 job (message = MessageEnvelope)

const route = (...ids: string[]): Target => ({ kind: 'route', ids });
const job = (name: string, via: 'sqs' | 'stepFunctions' = 'sqs'): Target => ({ kind: 'job', name, via });

export const COVERAGE: Readonly<Record<keyof typeof FREEZE_FUNCTIONS, Target>> = {
  // --- invites
  provisionInvitee: { kind: 'trigger', name: 'cognito.claimInvite', note: 'authz-mapping: Cognito trigger (claimInvite); no API path' },
  onInviteRevoked: { kind: 'trigger', name: 'streams.inviteRevoked', note: 'DynamoDB Streams on INVITE# status change -> remove the Cognito user' },
  // --- ai drafts (the three request* callables are one route, body.kind)
  requestRequirementsDraft: route('projects.aiDrafts.generate'),
  saveAiDraftEdits: route('projects.aiDrafts.put'),
  generateRequirementsDraftTask: job('aiDraft.requirements'),
  requestSitemapDraft: route('projects.aiDrafts.generate'),
  generateSitemapDraftTask: job('aiDraft.sitemap'),
  requestDesignCopy: route('projects.aiDrafts.generate'),
  generateDesignCopyTask: job('aiDraft.designCopy'),
  purgeAiDraftOutputs: { kind: 'schedule', name: 'purgeAiDraftOutputs' },
  // --- build / quality
  transitionBuild: route('projects.build.declare', 'projects.build.updateUrl', 'projects.build.submit', 'projects.build.withdraw', 'projects.build.reopen', 'projects.build.approve', 'projects.build.proxyApprove'),
  checkQuality: route('projects.quality.checks.create'),
  setQualityNa: route('projects.quality.na.put'),
  transitionQuality: route('projects.quality.submit', 'projects.quality.withdraw', 'projects.quality.complete', 'projects.quality.proxyComplete'),
  // --- cms
  saveCmsPage: route('projects.cms.pages.put'),
  transitionCmsPage: route('projects.cms.pages.transition'),
  finalizeCmsAsset: route('projects.cms.assets.finalize'),
  deleteCmsAsset: route('projects.cms.assets.delete'),
  setPublishTarget: route('projects.publishTarget.put'),
  retryPublish: route('projects.publishJobs.retry'),
  runCmsTickNow: route('admin.cms.tick.run'),
  deliverCmsPublishTask: job('cms.publishDelivery'),
  cmsTick: { kind: 'schedule', name: 'cmsTick' },
  // --- design
  saveDesignAnswers: route('projects.design.answers.put'),
  saveDesignMemo: route('projects.design.memo.put'),
  designPin: route('projects.pins.create'),
  submitDesign: route('projects.design.submit'),
  submitStudioDesign: route('projects.design.submitStudio'),
  transitionDesign: route('projects.design.withdraw', 'projects.design.reopen', 'projects.design.approve', 'projects.design.proxyApprove'),
  designRefine: route('projects.design.refine.export', 'projects.design.refine.import', 'projects.design.refine.revert'),
  submitDesignRefine: route('projects.design.refine.submit'),
  transitionDesignRefine: route('projects.design.refine.withdraw', 'projects.design.refine.approve', 'projects.design.refine.proxyApprove'),
  // --- sitemap
  saveSitemapEdits: route('projects.sitemap.put'),
  submitSitemap: route('projects.sitemap.submit'),
  // --- diagnosis
  requestDiagnosis: route('projects.diagnoses.create'),
  shareDiagnosis: route('projects.diagnoses.share'),
  createFollowUpProject: route('projects.diagnoses.createFollowUp'),
  diagnoseSiteTask: job('diagnosis.site'),
  // --- present
  startPresentRun: route('present.runs.create'),
  submitPresentHearing: route('present.runs.submitHearing'),
  retryPresentStage: route('present.runs.retryStage'),
  deletePresentRun: route('present.runs.delete'),
  setPresentAvatar: route('present.runs.avatar.put'),
  setPresentPhoto: route('present.runs.photo.put'),
  presentRunTask: job('present.run', 'stepFunctions'),
  // --- studioAi
  getStudioAiStatus: route('projects.studioAi.get'),
  saveStudioAiTargets: route('projects.studioAi.targets.put'),
  startStudioAiRun: route('projects.studioAi.runs.create'),
  deleteStudioAiPage: route('projects.studioAi.pages.delete'),
  resetStudioAiStyle: route('projects.studioAi.style.reset'),
  purgeStudioAiProject: route('projects.studioAi.purge'),
  studioAiTask: job('studioAi.run'),
};

/**
 * Work that exists only on AWS (no Firebase function). Declared here so U8 can check it has an owner.
 * projectReservationSweep: deletes PROJ#{p} maps in state 'reserved' older than 1 h whose T#{org}#P#{p} project META does not exist
 * (orphans of a failed orgs.projects.create step 2; routes.ts PROJECT_CREATE_STEPS). Global credential; logs every deletion (warn).
 */
export const EXTRA_COVERAGE: readonly { name: string; kind: 'schedule' | 'trigger'; note: string; owner?: string }[] = [
  { name: 'projectReservationSweep', kind: 'schedule', note: 'orphan PROJ# reservations older than 1 h AND the SITEKEY# naming that p (PROJECT_CREATE_STEPS)', owner: 'U3a' },
  // Login lock design B (REQ-AWS-205, D-35/D-36). Cognito trigger registrations are infra (U1); the code is U3a (backend/src/api/identity/auth/**).
  { name: 'cognito.defineAuthChallenge', kind: 'trigger', note: 'CUSTOM_AUTH: password challenge, then TOTP challenge when MFA is pending; fails after a wrong answer', owner: 'U3a' },
  { name: 'cognito.createAuthChallenge', kind: 'trigger', note: 'challenge kind (password | totp); no secret in the public parameters', owner: 'U3a' },
  { name: 'cognito.verifyAuthChallenge', kind: 'trigger', note: 'verifies via AdminInitiateAuth/AdminRespondToAuthChallenge; failure counter (conditional write), 15 min lock, admin unlock on the 3rd lock in 24 h, 800 ms failure floor', owner: 'U3a' },
  { name: 'cognito.preTokenGenerationV2', kind: 'trigger', note: 'adds mfa_enrolled; scope suppression decision (U1 review #2)', owner: 'U3a' },
  { name: 'cognito.postConfirmation', kind: 'trigger', note: 'hosts claimInvite (copies role/org/projects/flags from the invite; never from input)', owner: 'U3a' },
];
/** Routes that exist only on AWS and answer no Firebase function (amend-3). Each must exist in routes.ts (coverage test). */
export const EXTRA_ROUTE_COVERAGE: readonly { routeId: string; note: string; owner: string }[] = [
  { routeId: 'public.auth.passwordReset.start', note: 'amend-5: Firebase sendPasswordResetEmail parity (e-mail code via SES; no enumeration)', owner: 'U5' },
  { routeId: 'public.auth.passwordReset.confirm', note: 'amend-5: sets the new password with the e-mailed single-use code', owner: 'U5' },
  { routeId: 'projects.pins.update', note: 'amend-6: Firebase designPin op edit', owner: 'U5' },
  { routeId: 'projects.pins.resolve', note: 'amend-6: Firebase designPin op resolve', owner: 'U5' },
  { routeId: 'projects.pins.reopen', note: 'amend-6: Firebase designPin op reopen', owner: 'U5' },
  { routeId: 'projects.pins.delete', note: 'amend-6: Firebase designPin op delete', owner: 'U5' },
  { routeId: 'projects.design.refine.status.get', note: 'amend-7: Firebase designRefine op status', owner: 'U5' },
  { routeId: 'projects.design.refine.pages.revs.list', note: 'amend-7: replaces the Firestore read of designRefine/r{N}/pages/{k}/revs', owner: 'U5' },
  { routeId: 'projects.design.refine.html.get', note: 'amend-7: replaces the Firestore read of designRefine/r{N}/html/{sha} (HTML via presigned GET)', owner: 'U5' },
  { routeId: 'projects.studioAi.pages.variants.get', note: 'amend-6: replaces the Firestore read of studioAiVariants (HTML via presigned GET)', owner: 'U5' },
  { routeId: 'projects.studioAi.pages.images.get', note: 'amend-6: replaces the Firestore read of studioAiImages', owner: 'U5' },
  { routeId: 'present.usage.get', note: 'amend-6: replaces the Firestore read of presentUsage', owner: 'U5' },
  { routeId: 'present.runs.photos.get', note: 'amend-6: replaces the Firestore read of presentParts photo-{slot}', owner: 'U5' },
  { routeId: 'projects.realtime.get', note: 'U4: current permission generation {gen} for the realtime channel name (replaces nothing in Firebase)', owner: 'U4' },
];
export const RESERVATION_MAX_AGE_SECONDS = 60 * 60;
