// stage-7 CMS サーバーのエミュレータ用シナリオ（*.test.mjs ではないので単体では動かない。tests/functions/stg58-cms-emu.test.mjs から使う）。
// 以前は functions/src/cms/transaction.ts にあり本番ビルド（functions/lib）へ混ざっていた。ここへ移した（tests/ は functions のビルドに入らない）。
// 本番と同じ runSave / runTransition / runTick / applyPlan を functions/lib から読み、Storage だけ io で差し替える。demo- 以外・エミュレータ未起動なら throw
import { createRequire } from 'node:module';
import { assertDemoProject, emulatorHostFromEnv } from '../rules/guard.mjs';

export const PROJECT = assertDemoProject(process.env.GCLOUD_PROJECT);
emulatorHostFromEnv('FIRESTORE_EMULATOR_HOST');
const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp, getApps } = freq('firebase-admin/app');
const { getFirestore } = freq('firebase-admin/firestore');
const { applyPlan, enqueueDelivery, readBundle, runSave, runTick, runTransition } = freq('./lib/cms/callables.js');
const { planTransition } = freq('./lib/cms/transition.js');

if (getApps().length === 0) initializeApp({ projectId: PROJECT });
export const db = getFirestore();

const PID = 'p-emu';
const sink = { put: async () => undefined, delete: async () => undefined };
const auth = (uid) => ({ uid, token: { email: `${uid}@example.invalid`, email_verified: true } });
const docOf = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const T0 = new Date('2026-12-10T03:00:00.000Z');
const at = (min) => new Date(T0.getTime() + min * 60_000);
const uniq = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function seed(run) {
  const pid = `${PID}-${run}`;
  await db.doc(`projects/${pid}`).set({ archived: false, memberUids: ['dev1'], requirements: { status: 'approved' }, design: { status: 'approved' }, build: { status: 'approved' }, quality: { status: 'completed', done: 3, total: 3 }, operation: { reviewCount: 0 } } /* 実データと同じ: stage フィールドは無い（段階は要約から導く） */);
  const acct = (uid, role, extra = {}) => db.doc(`accounts/${uid}`).set({ status: 'active', role, email: `${uid}@example.invalid`, name: uid, ...extra });
  await Promise.all([acct('client1', 'client', { projectId: pid }), acct('dev1', 'developer'), acct('admin1', 'admin')]);
  return pid;
}
const save = (pid, o, now, uid = 'client1') => runSave(db, auth(uid), { projectId: pid, title: 'About', slug: 'about', doc: docOf('x'), seoTitle: '', seoDescription: '', type: 'page', ...o }, now);
/** cmsEvents を at 順に（id つき）。at が同じ event は id で並べる */
async function events(pid) {
  const s = await db.collection(`projects/${pid}/cmsEvents`).get();
  return s.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.id.localeCompare(b.id));
}

export async function scenarioSaveManyPublishUnpublishDelete({ saves }) {
  const pid = await seed(uniq());
  const first = await save(pid, { requestId: 's-0', baseEditSeq: 0 }, at(0));
  const pageId = first.pageId;
  let seq = first.editSeq;
  for (let i = 1; i < saves; i++) seq = (await save(pid, { pageId, requestId: `s-${i}`, baseEditSeq: seq, doc: docOf(`v${i}`) }, at(i))).editSeq;
  const versions = (await db.collection(`projects/${pid}/cmsPages/${pageId}/versions`).get()).size;
  const step = async (action, min) => {
    const cur = (await db.doc(`projects/${pid}/cmsPages/${pageId}`).get()).data();
    return runTransition(db, auth('client1'), { projectId: pid, pageId, action, editSeq: cur.editSeq }, at(saves + min));
  };
  await step('publish', 1); await step('unpublish', 2); await step('delete', 3);
  const ev = await events(pid);
  const jobs = (await db.collection(`projects/${pid}/publishJobs`).get()).docs.map((x) => x.id).sort();
  const pageAfter = (await db.doc(`projects/${pid}/cmsPages/${pageId}`).get()).exists;
  const versionsAfter = (await db.collection(`projects/${pid}/cmsPages/${pageId}/versions`).get()).size;
  return { pageId, versions, eventIds: ev.map((e) => e.id), eventActions: ev.map((e) => e.action), jobs, pageAfter, versionsAfter };
}

export async function scenarioConcurrentSave({ parallel }) {
  const pid = await seed(uniq());
  const first = await save(pid, { requestId: 'c-0', baseEditSeq: 0 }, at(0));
  const rs = await Promise.allSettled(Array.from({ length: parallel }, (_, i) => save(pid, { pageId: first.pageId, requestId: `c-${i + 1}`, baseEditSeq: first.editSeq, doc: docOf(`t${i}`) }, at(1))));
  return { ok: rs.filter((r) => r.status === 'fulfilled').length, aborted: rs.filter((r) => r.status === 'rejected' && r.reason?.code === 'aborted').length };
}

export async function scenarioDoublePublish() {
  const pid = await seed(uniq());
  const first = await save(pid, { requestId: 'd-0', baseEditSeq: 0 }, at(0));
  // 同じ publish の計画を 2 回適用する（応答消失→再送で、同じ ID の event・job が 2 度目に届く状況）
  const pageId = first.pageId;
  const b = await db.runTransaction((tx) => readBundle(tx, db, pid, pageId));
  const caller = { uid: 'client1', role: 'client', name: 'client1', email: 'client1@example.invalid' };
  const plan = planTransition({ caller, project: b.project, page: b.page, draft: b.draft, published: b.published, versions: b.versions, action: 'publish', args: { editSeq: b.page.editSeq }, now: at(1) });
  const dups = [];
  for (let i = 0; i < 2; i++) dups.push((await db.runTransaction((tx) => applyPlan(tx, db, pid, plan, b))).duplicate);
  const evs = await events(pid); const jobs = await db.collection(`projects/${pid}/publishJobs`).get();
  return { events: evs.filter((e) => e.action === 'publish').length, jobs: jobs.size, dups };
}

export async function scenarioArchivedAfterSchedule() {
  const pid = await seed(uniq());
  const first = await save(pid, { requestId: 'a-0', baseEditSeq: 0 }, at(0));
  await runTransition(db, auth('client1'), { projectId: pid, pageId: first.pageId, action: 'schedule', editSeq: first.editSeq, scheduledAt: at(60).toISOString() }, at(1));
  await db.doc(`projects/${pid}`).update({ archived: true });
  await runTick(db, at(120), { projectId: pid, io: sink, clock: () => at(120) });
  const page = (await db.doc(`projects/${pid}/cmsPages/${first.pageId}`).get()).data();
  const ev = await events(pid);
  return { status: page.status, lastAction: ev[ev.length - 1]?.action, actions: ev.map((e) => e.action) };
}

export async function scenarioEnqueueFails() {
  const pid = await seed(uniq());
  const first = await save(pid, { requestId: 'e-0', baseEditSeq: 0 }, at(0));
  const r = await runTransition(db, auth('client1'), { projectId: pid, pageId: first.pageId, action: 'publish', editSeq: first.editSeq }, at(1));
  // enqueue の失敗は WARN だけ（throw しない）。job は queued のまま
  await enqueueDelivery(pid, r.job, async () => { throw Object.assign(new Error('down'), { code: 'unavailable' }); });
  const jobRef = db.doc(`projects/${pid}/publishJobs/${r.job.id}`);
  const jobAfterCallable = (await jobRef.get()).data().state;
  await runTick(db, at(30), { projectId: pid, io: sink, clock: () => at(30) });
  return { jobAfterCallable, jobAfterTick: (await jobRef.get()).data().state };
}

export async function scenarioForgedActor() {
  const pid = await seed(uniq());
  const first = await save(pid, { requestId: 'f-0', baseEditSeq: 0 }, at(0), 'dev1');
  try {
    await runTransition(db, auth('dev1'), { projectId: pid, pageId: first.pageId, action: 'publish', editSeq: first.editSeq, role: 'client', side: 'client', actorUid: 'client1', actorRole: 'client' }, at(1));
  } catch (e) { return { code: e.code, events: (await events(pid)).length }; }
  throw new Error('forged actor was accepted');
}

/** 削除→同じ slug で再作成→操作→削除。pageId は毎回違い、event が衝突しない（実 Firestore で確かめる） */
export async function scenarioDeleteRecreate() {
  const pid = await seed(uniq());
  const a = await save(pid, { requestId: 'x-1', baseEditSeq: 0 }, at(0));
  await runTransition(db, auth('client1'), { projectId: pid, pageId: a.pageId, action: 'delete', editSeq: a.editSeq }, at(1));
  const b = await save(pid, { requestId: 'x-2', baseEditSeq: 0 }, at(2));
  await runTransition(db, auth('client1'), { projectId: pid, pageId: b.pageId, action: 'delete', editSeq: b.editSeq }, at(3));
  const ev = await events(pid);
  return { same: a.pageId === b.pageId, deletes: ev.filter((e) => e.action === 'delete').map((e) => e.pageId).sort(), pages: [a.pageId, b.pageId].sort() };
}

/** 品質チェック中（quality が completed でない・operation が無い）の案件では、保存も状態の変更も not-operation で拒否される。何も書かない（実 Firestore） */
export async function scenarioNotOperationStage(qualityStatus) {
  const pid = `${PID}-${uniq()}`;
  await db.doc(`projects/${pid}`).set({ archived: false, memberUids: ['dev1'], requirements: { status: 'approved' }, design: { status: 'approved' }, build: { status: 'approved' }, quality: { status: qualityStatus, done: 1, total: 3 } });
  await db.doc('accounts/client1').set({ status: 'active', role: 'client', email: 'client1@example.invalid', name: 'client1', projectId: pid });
  const code = async (fn) => { try { await fn(); return 'accepted'; } catch (e) { return `${e.code}:${e.reason}`; } };
  const saved = await code(() => save(pid, { requestId: 'n-0', baseEditSeq: 0 }, at(0)));
  // 状態の変更は既にあるページで確かめる（無いページは段階より先に not-found になる）。運用前に作られたページは無いので直接置く
  await db.doc(`projects/${pid}/cmsPages/seeded`).set({ status: 'review', editSeq: 1, eventSeq: 0, title: 'About', slug: 'about', type: 'page' });
  const moved = await code(() => runTransition(db, auth('client1'), { projectId: pid, pageId: 'seeded', action: 'publish', editSeq: 1 }, at(1)));
  const after = (await db.doc(`projects/${pid}/cmsPages/seeded`).get()).data();
  return { saved, moved, pages: (await db.collection(`projects/${pid}/cmsPages`).get()).size - 1, events: (await events(pid)).length, unchanged: after?.status === 'review' && after?.editSeq === 1 };
}
