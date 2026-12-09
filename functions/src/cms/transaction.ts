/**
 * エミュレータ suite（tests/unit/stg58CmsEmu.mjs）から呼ぶシナリオ。本番のエントリポイントからは読まれない（検証専用）。
 * 本番と同じ runSave / runTransition / runTick / applyPlan を使い、Storage だけ io で差し替える（エミュレータに Storage を要求しない）。
 * GCLOUD_PROJECT が demo- でなければ動かない（本番へ書かない）
 */
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { applyPlan, enqueueDelivery, readBundle, runSave, runTick, runTransition, type DeliverIo } from './callables';
import { fail, type Rec } from './common';
import { planTransition } from './transition';

const PID = 'p-emu';
const sink: DeliverIo = { put: async () => undefined, delete: async () => undefined };
const auth = (uid: string) => ({ uid, token: { email: `${uid}@example.invalid`, email_verified: true } }) as never;
const docOf = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const T0 = new Date('2026-12-10T03:00:00.000Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

function db(): Firestore {
  if (!process.env.GCLOUD_PROJECT?.startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) throw new Error('emulator suite requires a demo- project and FIRESTORE_EMULATOR_HOST');
  if (!getApps().length) initializeApp({ projectId: process.env.GCLOUD_PROJECT });
  return getFirestore();
}

async function seed(d: Firestore, run: string): Promise<string> {
  const pid = `${PID}-${run}`;
  await d.doc(`projects/${pid}`).set({ stage: 'operation', archived: false, memberUids: ['dev1'], operation: { reviewCount: 0 } });
  const acct = (uid: string, role: string, extra: Rec = {}) => d.doc(`accounts/${uid}`).set({ status: 'active', role, email: `${uid}@example.invalid`, name: uid, ...extra });
  await Promise.all([acct('client1', 'client', { projectId: pid }), acct('dev1', 'developer'), acct('admin1', 'admin')]);
  return pid;
}
const save = (d: Firestore, pid: string, o: Rec, now: Date, uid = 'client1') => runSave(d, auth(uid), { projectId: pid, title: 'About', slug: 'about', doc: docOf('x'), seoTitle: '', seoDescription: '', type: 'page', ...o }, now);
async function events(d: Firestore, pid: string): Promise<Rec[]> {
  return (await d.collection(`projects/${pid}/cmsEvents`).orderBy('at').get()).docs.map((x) => x.data());
}
const uniq = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function scenarioSaveManyPublishUnpublishDelete(o: { saves: number }): Promise<Rec> {
  const d = db(); const pid = await seed(d, uniq());
  const first = await save(d, pid, { requestId: 's-0', baseEditSeq: 0 }, at(0));
  let seq = first.editSeq as number;
  for (let i = 1; i < o.saves; i++) seq = (await save(d, pid, { pageId: first.pageId, requestId: `s-${i}`, baseEditSeq: seq, doc: docOf(`v${i}`) }, at(i))).editSeq;
  const versions = (await d.collection(`projects/${pid}/cmsPages/${first.pageId}/versions`).get()).size;
  const step = async (action: string, min: number, extra: Rec = {}) => {
    const cur = (await d.doc(`projects/${pid}/cmsPages/${first.pageId}`).get()).data() as Rec;
    return runTransition(d, auth('client1'), { projectId: pid, pageId: first.pageId, action, editSeq: cur.editSeq, ...extra }, at(o.saves + min));
  };
  await step('publish', 1); await step('unpublish', 2); await step('delete', 3);
  const ev = await events(d, pid);
  return { versions, events: ev.length, eventActions: ev.map((e) => e.action) };
}

export async function scenarioConcurrentSave(o: { parallel: number }): Promise<Rec> {
  const d = db(); const pid = await seed(d, uniq());
  const first = await save(d, pid, { requestId: 'c-0', baseEditSeq: 0 }, at(0));
  const rs = await Promise.allSettled(Array.from({ length: o.parallel }, (_, i) => save(d, pid, { pageId: first.pageId, requestId: `c-${i + 1}`, baseEditSeq: first.editSeq, doc: docOf(`t${i}`) }, at(1))));
  return { ok: rs.filter((r) => r.status === 'fulfilled').length, aborted: rs.filter((r) => r.status === 'rejected' && (r.reason as { code?: string }).code === 'aborted').length };
}

export async function scenarioDoublePublish(): Promise<Rec> {
  const d = db(); const pid = await seed(d, uniq());
  const first = await save(d, pid, { requestId: 'd-0', baseEditSeq: 0 }, at(0));
  // 同じ publish の計画を 2 回適用する（応答消失→再送で、同じ ID の event・job が 2 度目に届く状況）
  const pageId = first.pageId as string;
  const b = await d.runTransaction((tx) => readBundle(tx, d, pid, pageId));
  const caller = { uid: 'client1', role: 'client' as const, name: 'client1', email: 'client1@example.invalid' };
  const plan = planTransition({ caller, project: b.project, page: b.page as Rec, draft: b.draft, published: b.published, versions: b.versions as never, action: 'publish', args: { editSeq: (b.page as Rec).editSeq }, now: at(1) });
  const warns: string[] = [];
  for (let i = 0; i < 2; i++) if ((await d.runTransaction((tx) => applyPlan(tx, d, pid, plan, b))).duplicate) warns.push('cms.event.duplicate');
  const evs = await events(d, pid); const jobs = await d.collection(`projects/${pid}/publishJobs`).get();
  return { events: evs.filter((e) => e.action === 'publish').length, jobs: jobs.size, warns };
}

export async function scenarioArchivedAfterSchedule(): Promise<Rec> {
  const d = db(); const pid = await seed(d, uniq());
  const first = await save(d, pid, { requestId: 'a-0', baseEditSeq: 0 }, at(0));
  await runTransition(d, auth('client1'), { projectId: pid, pageId: first.pageId, action: 'schedule', editSeq: first.editSeq, scheduledAt: at(60).toISOString() }, at(1));
  await d.doc(`projects/${pid}`).update({ archived: true });
  await runTick(d, at(120), { projectId: pid, io: sink });
  const page = (await d.doc(`projects/${pid}/cmsPages/${first.pageId}`).get()).data() as Rec;
  const ev = await events(d, pid);
  return { status: page.status, lastAction: ev[ev.length - 1]?.action };
}

export async function scenarioEnqueueFails(): Promise<Rec> {
  const d = db(); const pid = await seed(d, uniq());
  const first = await save(d, pid, { requestId: 'e-0', baseEditSeq: 0 }, at(0));
  const r = await runTransition(d, auth('client1'), { projectId: pid, pageId: first.pageId, action: 'publish', editSeq: first.editSeq }, at(1));
  // enqueue の失敗は WARN だけ（throw しない）。job は queued のまま
  await enqueueDelivery(pid, r.job as Rec, async () => { throw Object.assign(new Error('down'), { code: 'unavailable' }); });
  const jobRef = d.doc(`projects/${pid}/publishJobs/${(r.job as Rec).id}`);
  const jobAfterCallable = ((await jobRef.get()).data() as Rec).state;
  await runTick(d, at(30), { projectId: pid, io: sink });
  return { jobAfterCallable, jobAfterTick: ((await jobRef.get()).data() as Rec).state };
}

export async function scenarioForgedActor(): Promise<Rec> {
  const d = db(); const pid = await seed(d, uniq());
  const first = await save(d, pid, { requestId: 'f-0', baseEditSeq: 0 }, at(0), 'dev1');
  try {
    await runTransition(d, auth('dev1'), { projectId: pid, pageId: first.pageId, action: 'publish', editSeq: first.editSeq, role: 'client', side: 'client', actorUid: 'client1', actorRole: 'client' }, at(1));
  } catch (e) { return { code: (e as { code?: string }).code }; }
  return fail('internal', 'forged actor was accepted');
}
