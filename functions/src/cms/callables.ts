/**
 * U-B: CMS の callable / Scheduler / Cloud Tasks ハンドラ（DATA §3.1・§6.1・§6.3。F-5・F-6・ST-05）。
 * - ユーザー向け callable（save / transition / finalize / deleteAsset / setPublishTarget / retry）は AWS を呼ばない。
 *   TX で publishJobs を積み、TX の後に配信タスクを積む（失敗は WARN のみ。cmsTick が拾う）
 * - serviceAccount を持つのは deliverCmsPublishTask・cmsTick・runCmsTickNow の 3 本だけ（publisher SA）。他は共通の既定 SA
 * - cmsEvents は create() だけ（書き換えの経路を作らない＝ST-01）
 */
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, getFirestore, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { cmsBucket } from './bucket';
import { logger } from 'firebase-functions';
import { HttpsError, type CallableRequest } from 'firebase-functions/https';
import { guardedOnCall, guardedOnSchedule, guardedOnTask } from '../common/freeze';
import { callableCors } from '../cors';
import { checkLayout, LAYOUT_MAX } from '../shared/cms/layout';
import { validateCmsSlug } from '../shared/cms/slug';
import { CmsError, clean, fail, fullServiceAccount, hasControl, ID_RE, isoOf, projectStageOf, REGION, stageOk, type CmsCaller, type CmsProject, type Rec } from './common';
import { DEFAULT_LAYOUT, deliverJob } from './deliver';
import { processImage, stagingPath, MAX_STAGING_BYTES } from './image';
import { validateAwsTarget } from './publish';
import { collectAssetIds, planSave } from './save';
import { nextAfterFailure, planRunNow, planScheduledArrival, planTick } from './tick';
import { planTransition } from './transition';

const PID_RE = /^[A-Za-z0-9_-]{1,128}$/;
// enforceAppCheck を false にしている理由: App Check の全体適用（ENFORCE_APP_CHECK。クライアントの reCAPTCHA 配線）は未導入のまま保留中。
// 先に callable だけ true にすると全画面が 401 になる。認証・メール検証・案件の担当・段階の検査は loadCaller / stageOk がサーバーで行う。全体適用の時にこの定数だけを直す
const CMS_DEFAULT_OPTS = { region: REGION, memory: '256MiB' as const, timeoutSeconds: 60, maxInstances: 2, cors: callableCors(process.env), enforceAppCheck: false, serviceAccount: fullServiceAccount('afro-cms-functions', process.env) };
const CMS_PUBLISHER_SERVICE_ACCOUNT = fullServiceAccount('afro-cms-publisher', process.env);
export const DELIVER_TASK = 'deliverCmsPublishTask';
const LEASE_MS = 10 * 60_000;
const REDELIVER_LIMIT = 100;
const pad = (n: number) => String(n).padStart(6, '0');

/** CmsError を HttpsError へ（メッセージは固定の reason だけ。入力の値を入れない） */
function wrap<T>(fn: () => Promise<T>): Promise<T> {
  return fn().catch((e: unknown) => {
    if (e instanceof CmsError) throw new HttpsError(e.code as ConstructorParameters<typeof HttpsError>[0], e.reason ?? e.code);
    throw e;
  });
}
const obj = (d: unknown): Rec => (d && typeof d === 'object' ? (d as Rec) : {});
const pidOf = (d: Rec): string => { if (typeof d.projectId !== 'string' || !PID_RE.test(d.projectId)) fail('invalid-argument', 'projectId'); return d.projectId; };
const idOf = (v: unknown, field: string): string => { if (typeof v !== 'string' || !ID_RE.test(v)) fail('invalid-argument', field); return v as string; };
function errCode(e: unknown): string { const c = (e as { code?: unknown } | null)?.code; return typeof c === 'string' && /^[\w./-]{1,64}$/.test(c) ? c : 'unknown'; }

/** 呼び出し者（Rules の roleOf と同じ条件）。client は自分の案件だけ・developer は memberUids の担当だけ */
export async function loadCaller(db: Firestore, auth: CallableRequest['auth'], pid: string, project: Rec | undefined): Promise<CmsCaller> {
  if (!auth || !auth.uid) fail('unauthenticated');
  const a = auth!;
  if (a.token?.email_verified !== true || typeof a.token.email !== 'string') fail('permission-denied');
  const acct = (await db.doc(`accounts/${a.uid}`).get()).data();
  if (!acct || acct.status !== 'active' || acct.email !== a.token.email) fail('permission-denied');
  if (!project) fail('not-found', 'project');
  const members = Array.isArray(project!.memberUids) ? (project!.memberUids as string[]) : [];
  const base = { uid: a.uid, name: String(acct!.name ?? acct!.displayName ?? ''), email: String(acct!.email) };
  if (acct!.role === 'admin') return { ...base, role: 'admin' };
  if (acct!.role === 'developer') return { ...base, role: 'developer', assigned: members.includes(a.uid) };
  if (acct!.role === 'client' && acct!.projectId === pid) return { ...base, role: 'client' };
  return fail('permission-denied');
}

/** excluded は publishTargets/{pid}.excludedPaths（正本。案件ドキュメントの値は使わない）。TX の中で読んだ値を渡す */
const toProject = (pid: string, p: Rec, excluded?: unknown): CmsProject => ({
  id: pid, stage: projectStageOf(p), archived: p.archived === true, operation: p.operation,
  excludedPaths: Array.isArray(excluded) ? excluded.filter((x): x is string => typeof x === 'string') : [],
});

export interface Bundle { projectDoc: Rec; project: CmsProject; page: Rec | null; draft: Rec; published: Rec | null; versions: Rec[] }

export async function readBundle(tx: Transaction, db: Firestore, pid: string, pageId: string): Promise<Bundle> {
  const base = `projects/${pid}/cmsPages/${pageId}`;
  const [pj, pg, dr, pb, vs, tg] = await Promise.all([
    tx.get(db.doc(`projects/${pid}`)), tx.get(db.doc(base)), tx.get(db.doc(`${base}/body/draft`)), tx.get(db.doc(`${base}/body/published`)), tx.get(db.collection(`${base}/versions`)),
    tx.get(db.doc(`publishTargets/${pid}`)),
  ]);
  if (!pj.exists) fail('not-found', 'project');
  const projectDoc = pj.data() as Rec;
  return { projectDoc, project: toProject(pid, projectDoc, (tg.data() as Rec | undefined)?.excludedPaths), page: pg.exists ? (pg.data() as Rec) : null, draft: (dr.data() ?? {}) as Rec, published: pb.exists ? (pb.data() as Rec) : null, versions: vs.docs.map((d) => d.data() as Rec) };
}

/** 計画（plan）を書く。読み取りは書き込みより前に済ませる。duplicate は同じ ID の 2 回目（WARN を出して書かない） */
export async function applyPlan(tx: Transaction, db: Firestore, pid: string, plan: Rec, bundle: Bundle): Promise<{ duplicate: boolean }> {
  const base = `projects/${pid}/cmsPages/${plan.page.pageId}`;
  const evDoc = plan.event ? db.doc(`projects/${pid}/cmsEvents/${plan.event.id}`) : null;
  const jobDoc = plan.job ? db.doc(`projects/${pid}/publishJobs/${plan.job.id}`) : null;
  const evSnap = evDoc ? await tx.get(evDoc) : null;
  const jobSnap = jobDoc ? await tx.get(jobDoc) : null;
  if (evSnap && evSnap.exists) {
    const old = evSnap.data() as Rec;
    if (old.action === plan.event.action && old.draftHash === plan.event.draftHash && old.actorUid === plan.event.actorUid) {
      logger.warn('cms.event.duplicate', { projectId: pid, id: plan.event.id, action: plan.event.action });
      return { duplicate: true };
    }
    fail('aborted', 'conflict');
  }
  if (jobSnap && jobSnap.exists) { logger.warn('cms.job.duplicate', { projectId: pid, id: plan.job.id }); fail('aborted', 'conflict'); }
  const { id: evId, ...evBody } = plan.event ?? {};
  void evId;
  if (plan.deletePage) {
    tx.delete(db.doc(base)); tx.delete(db.doc(`${base}/body/draft`)); tx.delete(db.doc(`${base}/body/published`));
    if (plan.deleteSlugKey) tx.delete(db.doc(`projects/${pid}/cmsSlugs/${plan.deleteSlugKey}`));
    for (const v of bundle.versions) tx.delete(db.doc(`${base}/versions/${pad(v.seq)}`));
  } else {
    tx.set(db.doc(base), clean(plan.page));
    if (plan.draft) tx.set(db.doc(`${base}/body/draft`), clean(plan.draft));
    if (plan.draftCopy) tx.set(db.doc(`${base}/body/draft`), clean(plan.draftCopy));
    if (plan.publishedCopy) tx.set(db.doc(`${base}/body/published`), clean(plan.publishedCopy));
    if (plan.deletePublished) tx.delete(db.doc(`${base}/body/published`));
    if (plan.version) tx.set(db.doc(`${base}/versions/${pad(plan.version.seq)}`), clean(plan.version));
    for (const s of plan.deleteVersionSeqs ?? []) tx.delete(db.doc(`${base}/versions/${pad(s)}`));
  }
  if (evDoc) tx.create(evDoc, clean(evBody));
  // 主の event と同じ操作で起きた付随の event（予約の取り消し等）。ID は決定的（世代つき）なので再送では主の event が先に重複を検出する
  for (const x of (plan.extraEvents ?? []) as Rec[]) { const { id: xid, ...xbody } = x; tx.create(db.doc(`projects/${pid}/cmsEvents/${xid}`), clean(xbody)); }
  if (jobDoc) tx.create(jobDoc, clean(plan.job));
  if (plan.reviewCountDelta) tx.update(db.doc(`projects/${pid}`), { 'operation.reviewCount': FieldValue.increment(plan.reviewCountDelta) });
  return { duplicate: false };
}

// ───────── saveCmsPage ─────────
/** 新規作成の pageId。案件・呼び出し者・requestId から決める（同じ作成の再送は同じ ID＝重複 page を作らない。別の作成は別 ID＝削除後の再作成で衝突しない） */
export function newPageId(db: Firestore, pid: string, auth: CallableRequest['auth'], requestId: unknown): string {
  if (typeof requestId !== 'string' || !requestId) return db.collection(`projects/${pid}/cmsPages`).doc().id;
  return `pg${createHash('sha256').update(`${pid}
${auth?.uid ?? ''}
${requestId}`).digest('hex').slice(0, 24)}`;
}
export async function runSave(db: Firestore, auth: CallableRequest['auth'], d: Rec, now: Date): Promise<Rec> {
  const pid = pidOf(d);
  const requested = typeof d.pageId === 'string' && d.pageId ? idOf(d.pageId, 'pageId') : null;
  return db.runTransaction(async (tx) => {
    // 既存の page だけがクライアントの pageId を使える。作成の ID はサーバーが決める（削除→再作成で古い event・job の ID とぶつけない）
    let pageId = requested ?? newPageId(db, pid, auth, d.requestId);
    let b = await readBundle(tx, db, pid, pageId);
    if (!b.page) {
      const fresh = newPageId(db, pid, auth, d.requestId);
      if (fresh !== pageId) { pageId = fresh; b = await readBundle(tx, db, pid, pageId); }
    }
    const caller = await loadCaller(db, auth, pid, b.projectDoc);
    const slug = typeof d.slug === 'string' ? d.slug : '';
    const type = b.page ? b.page.type : d.type;
    const slugSnap = validateCmsSlug(slug, { excluded: [] }).ok ? await tx.get(db.doc(`projects/${pid}/cmsSlugs/${type}:${slug}`)) : null;
    const existingSlugs = new Set<string>(slugSnap && slugSnap.exists && (slugSnap.data() as Rec).pageId !== pageId ? [slug] : []);
    const ids = new Set([...collectAssetIds(d.doc), ...(typeof d.coverAssetId === 'string' ? [d.coverAssetId] : [])]);
    const assets = new Set<string>();
    for (const id of ids) { if (ID_RE.test(id) && (await tx.get(db.doc(`projects/${pid}/cmsAssets/${id}`))).exists) assets.add(id); }
    const plan = planSave({ caller, project: b.project, page: b.page, existingSlugs, assets, input: { ...d, pageId }, lastRequestId: b.page?.lastRequestId ?? null, versions: b.versions as { seq: number }[], publishedAssetIds: b.published ? collectAssetIds(b.published.doc) : [], now });
    if (plan.duplicate) { logger.warn(plan.warn, { projectId: pid, pageId }); return { pageId, editSeq: plan.page.editSeq, duplicate: true }; }
    const res = await applyPlan(tx, db, pid, plan, b);
    if (res.duplicate) return { pageId, editSeq: plan.page.editSeq, duplicate: true }; // 何も書いていない。slug の鍵も触らない
    const sk = plan.slugKeyChange as { from?: string; to: string } | undefined;
    if (sk && sk.from !== sk.to) {
      tx.create(db.doc(`projects/${pid}/cmsSlugs/${sk.to}`), { pageId });
      if (sk.from) tx.delete(db.doc(`projects/${pid}/cmsSlugs/${sk.from}`));
    }
    return { pageId, editSeq: plan.page.editSeq, duplicate: false };
  });
}

export const saveCmsPage = guardedOnCall('saveCmsPage', CMS_DEFAULT_OPTS, (req) => wrap(async () => {
  const r = await runSave(getFirestore(), req.auth, obj(req.data), new Date());
  logger.info('cms.save', { event: 'cms.save', projectId: obj(req.data).projectId, pageId: r.pageId, status: 'ok' });
  return r;
}));

// ───────── transitionCmsPage ─────────
export async function runTransition(db: Firestore, auth: CallableRequest['auth'], d: Rec, now: Date): Promise<{ result: Rec; job: Rec | null; pid: string }> {
  const pid = pidOf(d);
  const pageId = idOf(d.pageId, 'pageId');
  return db.runTransaction(async (tx) => {
    const b = await readBundle(tx, db, pid, pageId);
    if (!b.page) fail('not-found', 'page');
    const caller = await loadCaller(db, auth, pid, b.projectDoc);
    // restore が参照する画像の存在（読み取りは書き込みより前に済ませる）
    const assets = new Set<string>();
    if (d.action === 'restore') {
      const snap = (b.versions as { seq: number; snap?: Rec }[]).find((x) => x.seq === Number(d.versionSeq))?.snap;
      const ids = new Set([...collectAssetIds(snap?.doc), ...(typeof snap?.coverAssetId === 'string' ? [snap.coverAssetId] : [])]);
      for (const id of ids) { if (ID_RE.test(id) && (await tx.get(db.doc(`projects/${pid}/cmsAssets/${id}`))).exists) assets.add(id); }
    }
    // クライアントが role / side / actor を送ってきても使わない（caller はサーバーが解決した値）
    const plan = planTransition({
      caller, project: b.project, page: b.page!, draft: b.draft, published: b.published, versions: b.versions as { seq: number; snap?: Rec }[], action: String(d.action), assets,
      args: { editSeq: d.editSeq, draftHash: d.draftHash, scheduledAt: d.scheduledAt, comment: d.comment, note: d.note, versionSeq: d.versionSeq }, proxy: d.proxy === true, now,
    });
    const res = await applyPlan(tx, db, pid, plan, b);
    return { result: { pageId, status: plan.page.status, publishSeq: plan.page.publishSeq ?? 0, duplicate: res.duplicate }, job: res.duplicate ? null : plan.job, pid };
  });
}

export const transitionCmsPage = guardedOnCall('transitionCmsPage', CMS_DEFAULT_OPTS, (req) => wrap(async () => {
  const r = await runTransition(getFirestore(), req.auth, obj(req.data), new Date());
  if (r.job) await enqueueDelivery(r.pid, r.job);
  logger.info('cms.transition', { event: 'cms.transition', projectId: r.pid, pageId: r.result.pageId, action: obj(req.data).action, status: 'ok' });
  return r.result;
}));

// ───────── 画像 ─────────
export const finalizeCmsAsset = guardedOnCall('finalizeCmsAsset', { ...CMS_DEFAULT_OPTS, memory: '1GiB' as const, timeoutSeconds: 120 }, (req) => wrap(async () => {
  const db = getFirestore();
  const d = obj(req.data);
  const pid = pidOf(d);
  const uploadId = idOf(d.uploadId, 'uploadId');
  const project = (await db.doc(`projects/${pid}`).get()).data();
  const caller = await loadCaller(db, req.auth, pid, project);
  if (caller.role === 'developer' && !caller.assigned) fail('permission-denied');
  if (!stageOk(toProject(pid, project as Rec))) fail('failed-precondition', 'not-operation');
  // 制御文字・書式文字（RLO 等）を含む alt / page は受けない（cmsAssets に保存され画面へ出る）
  for (const f of ['alt', 'page'] as const) if (typeof d[f] === 'string' && hasControl(d[f] as string)) fail('invalid-argument', f);
  const path = stagingPath({ projectId: pid, uploadId, callerUid: caller.uid });
  const bucket = cmsBucket();
  const file = bucket.file(path);
  const [meta] = await file.getMetadata().catch(() => fail('not-found', 'upload'));
  const assetId = randomBytes(12).toString('hex');
  const out = `cms/${pid}/assets/${assetId}/main.webp`;
  let outSaved = false;
  try {
    if (Number((meta as Rec).size) > MAX_STAGING_BYTES) fail('resource-exhausted', 'too-large');
    const [bytes] = await file.download();
    const img = await processImage({ bytes, projectId: pid, uploadId, callerUid: caller.uid, pathUid: caller.uid, declaredMime: String((meta as Rec).contentType ?? '') });
    await bucket.file(out).save(img.bytes, { contentType: 'image/webp', resumable: false });
    outSaved = true;
    const alt = typeof d.alt === 'string' ? d.alt.slice(0, 200) : undefined;
    await db.doc(`projects/${pid}/cmsAssets/${assetId}`).create(clean({
      name: alt ?? '', mime: 'image/webp', size: img.bytes.length, width: img.width, height: img.height, path: out, variants: { main: out },
      contentHash: createHash('sha256').update(img.bytes).digest('hex'), page: typeof d.page === 'string' ? d.page.slice(0, 200) : undefined, createdAt: new Date().toISOString(), createdBy: caller.uid,
    }));
    await file.delete({ ignoreNotFound: true });
    logger.info('cms.asset.finalize', { event: 'cms.asset.finalize', projectId: pid, assetId, status: 'ok' });
    return { assetId, width: img.width, height: img.height };
  } catch (e) {
    // 失敗したアップロードを残さない（staging と、書いてしまった本体）。掃除の失敗も WARN で残す
    await file.delete({ ignoreNotFound: true }).catch((x: unknown) => logger.warn('cms.asset.cleanup-failed', { projectId: pid, target: 'staging', errorCode: errCode(x) }));
    if (outSaved) await bucket.file(out).delete({ ignoreNotFound: true }).catch((x: unknown) => logger.warn('cms.asset.cleanup-failed', { projectId: pid, target: 'main', errorCode: errCode(x) }));
    logger.warn('cms.asset.finalize-failed', { event: 'cms.asset.finalize', projectId: pid, status: 'failed', errorCode: errCode(e) });
    throw e;
  }
}));

export const deleteCmsAsset = guardedOnCall('deleteCmsAsset', CMS_DEFAULT_OPTS, (req) => wrap(async () => {
  const db = getFirestore();
  const d = obj(req.data);
  const pid = pidOf(d);
  const assetId = idOf(d.assetId, 'assetId');
  const project = (await db.doc(`projects/${pid}`).get()).data();
  const caller = await loadCaller(db, req.auth, pid, project);
  if (caller.role === 'developer' && !caller.assigned) fail('permission-denied');
  if (!stageOk(toProject(pid, project as Rec))) fail('failed-precondition', 'not-operation');
  const used = await db.collection(`projects/${pid}/cmsPages`).where('assetIds', 'array-contains', assetId).limit(1).get();
  if (!used.empty) fail('failed-precondition', 'in-use');
  await cmsBucket().deleteFiles({ prefix: `cms/${pid}/assets/${assetId}/` });
  await db.doc(`projects/${pid}/cmsAssets/${assetId}`).delete();
  logger.info('cms.asset.delete', { event: 'cms.asset.delete', projectId: pid, assetId, status: 'ok' });
  return { ok: true };
}));

// ───────── 公開先（admin だけ。UK-5・ST-12） ─────────
export const setPublishTarget = guardedOnCall('setPublishTarget', CMS_DEFAULT_OPTS, (req) => wrap(async () => {
  const db = getFirestore();
  const d = obj(req.data);
  const pid = pidOf(d);
  const project = (await db.doc(`projects/${pid}`).get()).data();
  const caller = await loadCaller(db, req.auth, pid, project);
  if (caller.role !== 'admin') fail('permission-denied');
  if (!stageOk(toProject(pid, project as Rec))) fail('failed-precondition', 'not-operation'); // 運用・改善の段階で archived でない案件だけ（ST-06）
  if ('audience' in d || (d.aws && typeof d.aws === 'object' && 'audience' in d.aws)) fail('invalid-argument', 'audience');
  if (d.mode !== 'dryrun' && d.mode !== 'aws') fail('invalid-argument', 'mode');
  if (typeof d.baseUrl !== 'string' || !/^https:\/\/[^\s/]+(\/\S*)?$/.test(d.baseUrl) || d.baseUrl.length > 300) fail('invalid-argument', 'baseUrl');
  let aws: Rec | undefined;
  if (d.mode === 'aws') { try { aws = validateAwsTarget(d.aws) as unknown as Rec; } catch { fail('invalid-argument', 'aws'); } }
  const excluded = Array.isArray(d.excludedPaths) ? (d.excludedPaths as unknown[]) : [];
  for (const x of excluded) if (typeof x !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(x)) fail('invalid-argument', 'excludedPaths');
  let layout: Rec | undefined;
  if (d.layoutHtml !== undefined) {
    if (typeof d.layoutHtml !== 'string' || Buffer.byteLength(d.layoutHtml, 'utf8') > LAYOUT_MAX) fail('invalid-argument', 'layoutHtml');
    const chk = checkLayout(d.layoutHtml);
    if (!chk.ok) fail('invalid-argument', `layout:${chk.reason}`);
    const hash = createHash('sha256').update(d.layoutHtml).digest('hex');
    const storagePath = `cms/${pid}/layout/${hash}.html`;
    await cmsBucket().file(storagePath).save(Buffer.from(d.layoutHtml, 'utf8'), { contentType: 'text/html; charset=utf-8', resumable: false });
    layout = { storagePath, hash, updatedAt: new Date().toISOString(), updatedBy: caller.uid };
  }
  const now = new Date();
  const targetRef = db.doc(`publishTargets/${pid}`);
  const verifyJob = await db.runTransaction(async (tx) => {
    const old = ((await tx.get(targetRef)).data() ?? {}) as Rec;
    // この関数は publisher SA で動かさない: aws は verifying で保存し、疎通確認の job を積む（deliverCmsPublishTask が試す）
    tx.set(targetRef, clean({ ...old, mode: d.mode === 'aws' ? 'verifying' : 'dryrun', aws: d.mode === 'aws' ? aws : undefined, baseUrl: d.baseUrl, excludedPaths: excluded, layout: layout ?? old.layout, updatedAt: now.toISOString(), updatedBy: caller.uid, lastError: undefined }));
    if (d.mode !== 'aws') return null;
    const job = { id: `verify-${now.getTime()}`, kind: 'verify', state: 'queued', attempts: 0, nextAttemptAt: now.toISOString(), mode: 'verifying', keys: [], createdAt: now.toISOString() };
    tx.create(db.doc(`projects/${pid}/publishJobs/${job.id}`), job);
    return job;
  });
  if (verifyJob) await enqueueDelivery(pid, verifyJob);
  logger.info('cms.target.set', { event: 'cms.target.set', projectId: pid, mode: d.mode, status: 'ok' });
  return { ok: true, mode: d.mode === 'aws' ? 'verifying' : 'dryrun' };
}));

export const retryPublish = guardedOnCall('retryPublish', CMS_DEFAULT_OPTS, (req) => wrap(async () => {
  const db = getFirestore();
  const d = obj(req.data);
  const pid = pidOf(d);
  const jobId = idOf(d.jobId, 'jobId');
  const project = (await db.doc(`projects/${pid}`).get()).data();
  const caller = await loadCaller(db, req.auth, pid, project);
  if (caller.role === 'client' || (caller.role === 'developer' && !caller.assigned)) fail('permission-denied');
  const job = await db.runTransaction(async (tx) => {
    const ref = db.doc(`projects/${pid}/publishJobs/${jobId}`);
    const j = (await tx.get(ref)).data() as Rec | undefined;
    if (!j) return fail('not-found', 'job');
    if (j.state !== 'failed') fail('failed-precondition', 'not-failed');
    const next: Rec = { ...j, state: 'queued', attempts: 0, retries: (j.retries ?? 0) + 1, nextAttemptAt: new Date().toISOString() };
    delete next.lastError; delete next.doneAt;
    tx.set(ref, next);
    return next;
  });
  await enqueueDelivery(pid, job);
  logger.info('cms.retry', { event: 'cms.retry', projectId: pid, jobId, status: 'ok' });
  return { ok: true };
}));

// ───────── 配信（publisher SA。deliverCmsPublishTask・cmsTick・runCmsTickNow の 3 本だけ＝ST-05） ─────────
/** 配信の入出力の差し替え（エミュレータの suite が Storage 無しで DryRun を通すため。本番の経路は io 無し）。read は画像本体（cms/{pid}/assets/{id}/main.webp）の読み出し */
export interface DeliverIo { put: (k: string, b: Buffer, o?: Rec) => Promise<unknown>; delete?: (k: string) => Promise<unknown>; read?: (path: string) => Promise<Buffer> }
/** 時刻は Date（固定。テスト用）か関数（呼ぶたびに今。本番）。長い tick の後ろの job が古い時刻で lease・次回時刻を作らないため、使う場所ごとに取り直す */
export type Clock = Date | (() => Date);
const clockOf = (c: Clock): (() => Date) => (typeof c === 'function' ? c : () => c);

interface Side { pageRef: FirebaseFirestore.DocumentReference | null; pg: Rec | undefined; tRef: FirebaseFirestore.DocumentReference; t: Rec | undefined }
/** job の完了に伴って書く先（page.deliveryState・verify の公開先）の読み取り。書き込みより前に呼ぶ */
async function readSide(tx: Transaction, db: Firestore, pid: string, job: Rec): Promise<Side> {
  const pageRef = job.pageId ? db.doc(`projects/${pid}/cmsPages/${job.pageId}`) : null;
  const pg = pageRef ? ((await tx.get(pageRef)).data() as Rec | undefined) : undefined;
  const tRef = db.doc(`publishTargets/${pid}`);
  const t = job.kind === 'verify' ? ((await tx.get(tRef)).data() as Rec | undefined) : undefined;
  return { pageRef, pg, tRef, t };
}
/** job の最終状態（next）を page と公開先へ反映する。cancelled / superseded で page を pending のまま残さない */
function writeSide(tx: Transaction, pid: string, job: Rec, next: Rec, result: Rec, side: Side, done: string): void {
  if (side.pageRef && side.pg && job.kind !== 'verify' && side.pg.publishSeq === job.publishSeq) {
    if (next.state === 'superseded') tx.update(side.pageRef, { deliveryState: FieldValue.delete() }); // 配信しなかった（段階・archived・公開先）。「配信待ち」を残さない
    else {
      const st = next.state === 'delivered' || next.state === 'dryrun' || next.state === 'failed' ? next.state : 'pending';
      tx.update(side.pageRef, { deliveryState: clean({ seq: job.publishSeq, state: st, at: done, code: next.lastError?.code }) });
    }
  }
  if (job.kind === 'verify' && side.t && side.t.mode === 'verifying' && `verify-${Date.parse(isoOf(side.t.updatedAt))}` === job.id) {
    if (result.state === 'delivered') tx.update(side.tRef, { mode: 'aws' });
    else {
      const code = result.state === 'dryrun' ? 'aws-disabled' : result.state === 'cancelled' ? `cancelled-${result.reason}` : 'aws-assume-failed';
      logger.warn('cms.target.verify-failed', { projectId: pid, jobId: job.id, code });
      tx.update(side.tRef, { mode: 'dryrun', lastError: { code } });
    }
  }
}

export async function runDeliver(db: Firestore, pid: string, jobId: string, clock: Clock, io?: DeliverIo): Promise<Rec> {
  const nowOf = clockOf(clock);
  const jobRef = db.doc(`projects/${pid}/publishJobs/${jobId}`);
  const leased: Rec | null = await db.runTransaction(async (tx): Promise<Rec | null> => {
    const t0 = nowOf();
    const j = (await tx.get(jobRef)).data() as Rec | undefined;
    if (!j) return null;
    const stale = j.state === 'running' && Date.parse(isoOf(j.leaseUntil)) < t0.getTime();
    if (j.state !== 'queued' && !stale) return null; // 完了済み・実行中。2 回届いても 200 で終える
    let attempts = j.attempts ?? 0;
    let lastError = j.lastError;
    if (stale) {
      // 前の実行が lease 切れ（クラッシュ・タイムアウト）。回復も 1 回の失敗として数える（クラッシュし続ける job を無限に回さない）
      const f = nextAfterFailure(j, t0, { code: 'lease-expired' });
      attempts = f.attempts; lastError = f.lastError;
      if (f.state === 'failed') {
        const side = await readSide(tx, db, pid, j);
        logger.error('cms.deliver.lease-exhausted', { event: 'cms.deliver.lease-exhausted', projectId: pid, jobId, attempts });
        const failed: Rec = { ...f }; delete failed.leaseUntil;
        tx.set(jobRef, clean(failed));
        writeSide(tx, pid, j, failed, { state: 'retry', lastError: f.lastError }, side, t0.toISOString());
        return null;
      }
      logger.warn('cms.deliver.lease-recovered', { event: 'cms.deliver.lease-recovered', projectId: pid, jobId, attempts });
    }
    const next: Rec = clean({ ...j, state: 'running', attempts, lastError, leaseUntil: new Date(t0.getTime() + LEASE_MS).toISOString() });
    tx.set(jobRef, next);
    return next;
  });
  if (!leased) { logger.info('cms.deliver.skip', { event: 'cms.deliver.skip', projectId: pid, jobId, status: 'not-queued' }); return { state: 'skipped' }; }
  const projectDoc = ((await db.doc(`projects/${pid}`).get()).data() ?? {}) as Rec;
  const targetSnap = (await db.doc(`publishTargets/${pid}`).get()).data() as Rec | undefined;
  const target = targetSnap ? { mode: targetSnap.mode === 'aws' || targetSnap.mode === 'verifying' ? targetSnap.mode : 'dryrun', aws: targetSnap.aws } : undefined;
  const bucket = io ? null : cmsBucket();
  const assetPath = (id: string) => `cms/${pid}/assets/${id}/main.webp`;
  const readAsset = bucket ? async (id: string) => (await bucket.file(assetPath(id)).download())[0] : io?.read ? (id: string) => io.read!(assetPath(id)) : undefined;
  let result: Rec;
  try {
    const layoutHtml = targetSnap?.layout?.storagePath ? (await bucket!.file(targetSnap.layout.storagePath).download())[0].toString('utf8') : DEFAULT_LAYOUT;
    const pageId = String(leased.pageId ?? '');
    const pageSnap = pageId ? (await db.doc(`projects/${pid}/cmsPages/${pageId}`).get()).data() : undefined;
    const pubSnap = pageId ? (await db.doc(`projects/${pid}/cmsPages/${pageId}/body/published`).get()).data() : undefined;
    result = await deliverJob({
      job: leased, project: toProject(pid, projectDoc, targetSnap?.excludedPaths), page: (pageSnap ?? { pageId, publishSeq: leased.publishSeq }) as Rec, published: pubSnap ?? null, target: target as never,
      env: process.env, now: nowOf(),
      deps: { storage: io ?? { put: (k, b, o) => bucket!.file(k).save(b, { contentType: String(o?.contentType ?? 'text/plain'), resumable: false }), delete: (k) => bucket!.file(k).delete({ ignoreNotFound: true }) }, getIdToken: idToken, layoutHtml, readAsset },
    });
  } catch (e) {
    logger.error('cms.deliver.error', { event: 'cms.deliver.error', projectId: pid, jobId, errorCode: errCode(e) });
    result = { state: 'retry', lastError: { code: 'deliver-error' }, keys: [] };
  }
  await db.runTransaction(async (tx) => {
    const cur = (await tx.get(jobRef)).data() as Rec | undefined;
    if (!cur) return;
    const side = await readSide(tx, db, pid, leased);
    const nowT = nowOf();
    const done = nowT.toISOString();
    let next: Rec;
    if (result.state === 'retry' && leased.kind !== 'verify') next = nextAfterFailure(cur, nowT, result.lastError);
    else if (result.state === 'retry') next = { ...cur, state: 'failed', lastError: result.lastError, doneAt: done };
    else if (result.state === 'cancelled') { logger.warn('cms.publish.cancelled', { projectId: pid, jobId, reason: result.reason }); next = { ...cur, state: 'superseded', lastError: { code: `cancelled-${result.reason}` }, doneAt: done }; }
    else if (result.state === 'superseded') { logger.warn(result.warn, { projectId: pid, jobId }); next = { ...cur, state: 'superseded', doneAt: done }; }
    else next = { ...cur, state: result.state, keys: result.keys ?? [], mode: result.state === 'delivered' ? 'aws' : 'dryrun', lastError: result.lastError, doneAt: done };
    delete next.leaseUntil;
    tx.set(jobRef, clean(next));
    writeSide(tx, pid, leased, next, result, side, done);
  });
  return result;
}

export const deliverCmsPublishTask = guardedOnTask('deliverCmsPublishTask', {
  region: REGION, serviceAccount: CMS_PUBLISHER_SERVICE_ACCOUNT, memory: '512MiB', timeoutSeconds: 540, maxInstances: 5,
  retryConfig: { maxAttempts: 1 }, rateLimits: { maxConcurrentDispatches: 5 },
}, async (req) => {
  const d = obj(req.data);
  await runDeliver(getFirestore(), pidOf(d), idOf(d.jobId, 'jobId'), () => new Date());
});

/** 予約の到来・再送・lease 回復（cmsTick と runCmsTickNow が共有）。100 件・50 件で区切り、取りこぼしは次回で拾う */
export async function runTick(db: Firestore, now: Date, o: { projectId?: string; redeliverAll?: boolean; io?: DeliverIo; clock?: () => Date } = {}): Promise<Rec> {
  const iso = now.toISOString();
  const withPid = (docs: FirebaseFirestore.QueryDocumentSnapshot[]): Rec[] => docs.map((s) => ({ ...(s.data() as Rec), pid: s.ref.parent.parent?.id as string }));
  const [ps, js, ls] = await Promise.all([
    db.collectionGroup('cmsPages').where('status', '==', 'scheduled').where('scheduledAt', '<=', iso).orderBy('scheduledAt').limit(100).get(),
    db.collectionGroup('publishJobs').where('state', '==', 'queued').where('nextAttemptAt', '<=', iso).orderBy('nextAttemptAt').limit(50).get(),
    db.collectionGroup('publishJobs').where('state', '==', 'running').where('leaseUntil', '<', iso).limit(50).get(),
  ]);
  const pages = withPid(ps.docs).filter((p) => !o.projectId || p.pid === o.projectId);
  const jobs = withPid(js.docs).concat(withPid(ls.docs)).filter((j) => !o.projectId || j.pid === o.projectId);
  const plan = planTick({ now, pages, jobs, projects: {} });
  if (plan.overdueScheduled30m > 0) logger.warn('cms.tick.overdue', { count: plan.overdueScheduled30m });
  let published = 0; let cancelled = 0; let delivered = 0;
  const toDeliver: { pid: string; id: string }[] = plan.deliveries.concat(plan.recovered).map((j) => ({ pid: j.pid, id: j.id }));
  for (const a of plan.arrivals) {
    try {
      const out = await db.runTransaction(async (tx) => {
        const b = await readBundle(tx, db, a.pid, a.pageId);
        if (!b.page || b.page.status !== 'scheduled' || Date.parse(isoOf(b.page.scheduledAt)) > now.getTime()) return null;
        const tg = (await tx.get(db.doc(`publishTargets/${a.pid}`))).data() as Rec | undefined;
        const p = planScheduledArrival({ project: { ...b.project, publishMode: tg?.mode }, page: b.page, draft: b.draft, now });
        await applyPlan(tx, db, a.pid, p, b);
        return p;
      });
      if (out?.event.action === 'scheduledPublish') { published++; toDeliver.push({ pid: a.pid, id: out.job.id }); }
      else if (out) { cancelled++; logger.warn('cms.schedule.cancelled', { projectId: a.pid, pageId: a.pageId, reason: out.event.reason }); }
    } catch (e) { logger.error('cms.tick.arrival-failed', { projectId: a.pid, pageId: a.pageId, errorCode: errCode(e) }); }
  }
  if (o.redeliverAll) {
    // 案件を指定したときはその案件の下だけを引く（全案件から 100 件取って後で絞ると、対象が 0 件になりうる）。全案件の引き方は collectionGroup（fieldOverride が要る）
    const q = o.projectId ? db.collection(`projects/${o.projectId}/cmsPages`) : db.collectionGroup('cmsPages');
    const all = await q.where('hasPublished', '==', true).limit(REDELIVER_LIMIT + 1).get();
    const rows = withPid(all.docs);
    if (rows.length > REDELIVER_LIMIT) logger.warn('cms.tick.redeliver-truncated', { event: 'cms.tick.redeliver-truncated', limit: REDELIVER_LIMIT, projectId: o.projectId ?? null });
    for (const s of rows.slice(0, REDELIVER_LIMIT)) {
      const jid = `${s.pageId}-p${s.publishSeq}-all${now.getTime()}`;
      try {
        await db.doc(`projects/${s.pid}/publishJobs/${jid}`).create({ id: jid, kind: 'publish', pageId: s.pageId, publishSeq: s.publishSeq, state: 'queued', attempts: 0, nextAttemptAt: iso, mode: 'dryrun', keys: [], createdAt: iso });
        toDeliver.push({ pid: s.pid, id: jid });
      } catch (e) { logger.error('cms.tick.redeliver-failed', { projectId: s.pid, pageId: s.pageId, errorCode: errCode(e) }); }
    }
  }
  const clock = o.clock ?? (() => new Date());
  for (const j of toDeliver) {
    try { await runDeliver(db, j.pid, j.id, clock, o.io); delivered++; } catch (e) { logger.error('cms.tick.deliver-failed', { projectId: j.pid, jobId: j.id, errorCode: errCode(e) }); }
  }
  const summary = { arrivals: plan.arrivals.length, published, cancelled, delivered, recovered: plan.recovered.length };
  logger.info('cms.tick', { event: 'cms.tick', status: 'ok', ...summary });
  return summary;
}

export const cmsTick = guardedOnSchedule('cmsTick', {
  schedule: '*/15 * * * *', timeZone: 'Asia/Tokyo', region: REGION, retryCount: 0, memory: '512MiB', timeoutSeconds: 540, maxInstances: 1, serviceAccount: CMS_PUBLISHER_SERVICE_ACCOUNT,
}, async () => {
  await runTick(getFirestore(), new Date());
});

export const runCmsTickNow = guardedOnCall('runCmsTickNow', { ...CMS_DEFAULT_OPTS, memory: '512MiB' as const, timeoutSeconds: 540, serviceAccount: CMS_PUBLISHER_SERVICE_ACCOUNT }, (req) => wrap(async () => {
  const db = getFirestore();
  const d = obj(req.data);
  const projectId = d.projectId === undefined ? undefined : pidOf(d);
  const now = new Date();
  const sysRef = db.doc('system/cmsTick');
  await db.runTransaction(async (tx) => {
    const sys = ((await tx.get(sysRef)).data() ?? {}) as Rec;
    const acct = req.auth ? (await tx.get(db.doc(`accounts/${req.auth.uid}`))).data() : undefined;
    if (!req.auth || req.auth.token?.email_verified !== true || !acct || acct.status !== 'active' || acct.email !== req.auth.token.email) fail('permission-denied');
    const caller: CmsCaller = { uid: req.auth!.uid, role: acct!.role === 'admin' ? 'admin' : 'client', name: '', email: String(acct!.email) };
    const r = planRunNow({ caller, now, system: sys, redeliverAll: d.redeliverAll === true, projectId });
    tx.set(sysRef, { ...sys, ...r.system }, { merge: true });
  });
  return runTick(db, now, { projectId, redeliverAll: d.redeliverAll === true });
}));

// ───────── 配信タスクの投入（TX の後。失敗は WARN のみ＝cmsTick が拾う） ─────────
export const taskIdOf = (job: Rec): string => `${job.id}-a${job.attempts ?? 0}${job.retries ? `-r${job.retries}` : ''}`;
const isAlreadyExists = (e: unknown): boolean => /already-exists/.test(errCode(e));
export type TaskEnqueuer = (data: Rec, id: string) => Promise<void>;
export async function enqueueDelivery(pid: string, job: Rec, via?: TaskEnqueuer): Promise<void> {
  const fields = { event: 'cms.enqueue', projectId: pid, jobId: job.id };
  try {
    await (via ?? defaultTaskEnqueuer)({ projectId: pid, jobId: job.id }, taskIdOf(job));
  } catch (e) {
    if (isAlreadyExists(e)) logger.warn('cms.enqueue.duplicate', fields); else logger.warn('cms.enqueue.failed', fields, errCode(e));
  }
}
async function defaultTaskEnqueuer(data: Rec, id: string): Promise<void> {
  await getFunctions().taskQueue(`locations/${REGION}/functions/${DELIVER_TASK}`).enqueue(data, { id, dispatchDeadlineSeconds: 1800 });
}

/** AWS 用の ID トークン（audience は pid から組み立てた値）。実行 SA のメタデータサーバーから取る（長期鍵なし。F-10） */
async function idToken(audience: string): Promise<string> {
  const r = await fetch(`http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}&format=full`, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new CmsError('unavailable', 'id-token');
  return r.text();
}
