// P-02 migration target table: every Firestore collection-path template / Storage prefix template -> what happens to it.
// Union of studio-present-tables.md §8, database.md §0.5 (+ the studio/refine/pin collections it lacks, C-10) and PLAN_FIREBASE_PREP §9.5.
// Anything not listed here is UNMAPPED: the inventory reports it and the transform refuses to load it.

export type Disposition = 'migrate' | 'skip' | 'check-only' | 's3-only' | 'partial' | 'unmapped';
export interface TargetRow { template: string; disposition: Disposition; note: string }

const R = (template: string, disposition: Disposition, note = ''): TargetRow => ({ template, disposition, note });

export const FIRESTORE_TARGETS: readonly TargetRow[] = [
  R('accounts/{id}', 'migrate', 'USER# + OLDUID# + synthesized members'),
  R('invites/{id}', 'migrate', 'INVITE#{email}'),
  R('siteKeys/{id}', 'migrate', 'SITEKEY#{host}'),
  R('projects/{pid}', 'migrate', 'P#{pid}/META'),
  R('projects/{pid}/requirements/{id}', 'migrate', 'REQ'),
  R('projects/{pid}/approvals/{id}', 'migrate', 'APPROVAL# in cms-main + original in cms-audit (D-23)'),
  R('projects/{pid}/tasks/{id}', 'migrate'),
  R('projects/{pid}/messages/{id}', 'migrate'),
  R('projects/{pid}/schedule/{id}', 'migrate'),
  R('projects/{pid}/sitemap/{id}', 'migrate'),
  R('projects/{pid}/sitemapVersions/{id}', 'migrate'),
  R('projects/{pid}/design/{id}', 'partial', 'design/{sid} migrates; design/memo is UNMAPPED (code says "not migrated"; data-backend-architect to decide)'),
  R('projects/{pid}/designVersions/{id}', 'migrate'),
  R('projects/{pid}/designVersions/{id}/aiHtml/{id}', 's3-only', 'S3 only (SP §2.8)'),
  R('projects/{pid}/designVersions/{id}/aiImg/{id}', 's3-only', 'S3 only (SP §2.8)'),
  R('projects/{pid}/designVersions/{id}/revs/{id}', 'migrate', 'DSGNV#r{N}#REV#{id}'),
  R('projects/{pid}/designVersions/{id}/designPins/{id}', 'migrate', 'PIN#r{N}#{id}'),
  R('projects/{pid}/designPins/{id}', 'migrate', 'PIN#work#{id}'),
  R('projects/{pid}/designPinEvents/{id}', 'migrate'),
  R('projects/{pid}/designPinStats/{id}', 'migrate'),
  R('projects/{pid}/designPinMeta/{id}', 'migrate'),
  R('projects/{pid}/designPinRate/{id}', 'skip', 'temporary rate window (PLAN §9.5)'),
  R('projects/{pid}/designMemoEvents/{id}', 'unmapped', 'not in PLAN §9.5; code comment says "not migrated" -> data-backend-architect to decide'),
  R('projects/{pid}/aiDrafts/{id}', 'migrate', 'AIDRAFT# (Q-AWS-023: move all)'),
  R('projects/{pid}/quality/{id}', 'migrate'),
  R('projects/{pid}/diagnoses/{id}', 'migrate'),
  R('projects/{pid}/reports/{id}', 'skip', 'table dropped (index.html:770); source diagnosis exists'),
  R('projects/{pid}/followUps/{id}', 'migrate'),
  R('projects/{pid}/cmsPages/{id}', 'migrate'),
  R('projects/{pid}/cmsPages/{id}/body/{id}', 'migrate'),
  R('projects/{pid}/cmsPages/{id}/versions/{id}', 'migrate'),
  R('projects/{pid}/cmsAssets/{id}', 'migrate'),
  R('projects/{pid}/cmsEvents/{id}', 'migrate', 'CMSEVT# + original in cms-audit (D-23)'),
  R('projects/{pid}/cmsSlugs/{id}', 'migrate'),
  R('projects/{pid}/publishJobs/{id}', 'migrate'),
  R('publishTargets/{id}', 'migrate', 'P#{pid}/TARGET'),
  R('projects/{pid}/studioAi/{id}', 'migrate', 'targets|style|lock'),
  R('projects/{pid}/studioAiPages/{id}', 'migrate'),
  R('projects/{pid}/studioAiPages/{id}/studioAiVariants/{id}', 'migrate', 'html -> S3'),
  R('projects/{pid}/studioAiPages/{id}/studioAiParts/{id}', 'partial', 'brief migrates; any other id (e.g. ack-r{N}) is UNMAPPED'),
  R('projects/{pid}/studioAiPages/{id}/studioAiImages/{id}', 'migrate', 'data -> S3'),
  R('projects/{pid}/studioAiRuns/{id}', 'migrate', 'run + one item per variant'),
  R('projects/{pid}/studioAiRuns/{id}/studioAiReservations/{id}', 'migrate'),
  R('projects/{pid}/studioAiTargetLog/{id}', 'migrate', 'cms-audit'),
  R('projects/{pid}/designRefine/{id}', 'migrate', 'HEAD'),
  R('projects/{pid}/designRefine/{id}/pages/{id}', 'migrate'),
  R('projects/{pid}/designRefine/{id}/pages/{id}/revs/{id}', 'migrate'),
  R('projects/{pid}/designRefine/{id}/html/{id}', 's3-only', 'S3 only, content addressed'),
  R('projects/{pid}/designRefine/{id}/audit/{id}', 'migrate', 'cms-audit'),
  R('projects/{pid}/designRefine/{id}/req/{id}', 'migrate', 'ttl 30d is NOT added by the migration (new behavior)'),
  R('projects/{pid}/designRefine/{id}/ack/{id}', 'migrate'),
  R('projects/{pid}/designRefineMeta/{id}', 'migrate', 'REFINE#RATE'),
  R('aiUsage/{id}', 'migrate', 'USAGE#{ym}#ai'),
  R('aiDiagnosisUsage/{id}', 'migrate', 'USAGE#{ym}#diag'),
  R('presentUsage/{id}', 'migrate', 'USAGE#{ym}#present'),
  R('studioUsage/{id}', 'check-only', 'checked against the sum of byProject'),
  R('studioUsage/{id}/byProject/{id}', 'migrate', 'USAGE#{ym}#studio#P#{pid}'),
  R('presentRuns/{id}', 'migrate', 'T#{AFRO}#PRUN#{id}/META'),
  R('presentRuns/{id}/presentParts/{id}', 'migrate', 'before chunks -> one S3 object; photo-* -> S3'),
  R('presentRuns/{id}/presentVariants/{id}', 'migrate', 'html/afterHtml -> S3'),
  R('presentRuns/{id}/presentBlobs/{id}', 'migrate', 'chunks concatenated -> one S3 screenshot object'),
  R('presentRuns/{id}/presentReservations/{id}', 'migrate'),
  R('system/{id}', 'skip', 'cmsTick: scheduler state'),
  R('aiPurgeState/{id}', 'skip', 'scheduler state'),
];

export const STORAGE_TARGETS: readonly TargetRow[] = [
  R('cms-uploads/{pid}/{uid}/{file}', 'migrate', 'uid segment -> new user id'),
  R('cms/{pid}/assets/{id}/{file}', 'migrate'),
  R('cms-dryrun/{pid}/...', 'migrate'),
  R('cms/{pid}/layout/...', 'migrate'),
];

/** Collection-path template of a Firestore document path. Document-id segments become {id} ({pid} directly under projects). */
export function templateOf(path: string): string {
  const seg = path.split('/');
  return seg.map((s, i) => (i % 2 === 0 ? s : i === 1 && seg[0] === 'projects' ? '{pid}' : '{id}')).join('/');
}

/** Template of a collection path (even number of segments removed): for phantom parents and listCollections output. */
export const collectionTemplateOf = (collectionPath: string): string => templateOf(`${collectionPath}/x`).replace(/\/\{id\}$/, '');

const FS_BY_TEMPLATE = new Map(FIRESTORE_TARGETS.map((r) => [r.template, r]));
export function classifyFirestore(template: string): TargetRow {
  return FS_BY_TEMPLATE.get(template) ?? R(template, 'unmapped', 'not in the target table');
}

/** Storage object name -> prefix template (names never leave the PC: only the template is reported). */
export function storageTemplateOf(name: string): string {
  const s = name.split('/');
  if (s[0] === 'cms-uploads' && s.length >= 4) return 'cms-uploads/{pid}/{uid}/{file}';
  if (s[0] === 'cms' && s[2] === 'assets' && s.length >= 5) return 'cms/{pid}/assets/{id}/{file}';
  if (s[0] === 'cms' && s[2] === 'layout') return 'cms/{pid}/layout/...';
  if (s[0] === 'cms-dryrun') return 'cms-dryrun/{pid}/...';
  if (s[0] === 'cms' || s[0] === 'cms-uploads') return `${s[0]}/...`;
  return 'other/...'; // never echo an unknown object name
}
export function classifyStorage(template: string): TargetRow {
  return STORAGE_TARGETS.find((r) => r.template === template) ?? R(template, 'unmapped', 'not in the target table');
}
