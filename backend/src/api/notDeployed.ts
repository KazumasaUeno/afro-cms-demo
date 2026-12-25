// Contract routes that have no handler yet (answer 404). Shared by backend/test/handlers-coverage.test.ts and infra/test/routing-coverage.test.ts. Shrink only.
/** routeId -> owner unit. Shrink only. */
export const NOT_YET: Record<string, string> = {
  'admin.usage.get': 'U3e/ops (usage dashboard; no frontend part 2 need)',
  'projects.documents.list': 'post-cutover (rollout) - U3c cms documents',
  'projects.forms.list': 'post-cutover (rollout) - U3c forms',
  'projects.forms.submissions.list': 'post-cutover (rollout) - U3c forms',
  'projects.forms.submissions.export': 'post-cutover (rollout) - U3c forms',
  'public.forms.submissions.create': 'post-cutover (rollout) - U3c forms intake Lambda',
  'projects.domains.list': 'post-cutover (rollout) - U3c domains',
  'projects.domains.create': 'post-cutover (rollout) - U3c domains',
  'orgs.settings.get': 'post-cutover (rollout) - U2 org settings',
  'orgs.settings.put': 'post-cutover (rollout) - U2 org settings',
};

