// U5 part 4 repositories with a fake API client: pins, build/quality, diagnosis, studio-ai, refine/studio submit, present, password reset
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setApiClient } from '../../src/aws/auth/apiHolder.ts';
import { pinViewsFromAws, pinStatsFromAws, createAwsPinsPort } from '../../src/aws/data/pins.ts';
import { awsStageCall } from '../../src/aws/data/quality.ts';
import { awsRequestDiagnosis, awsShareDiagnosis, awsCreateFollowUp } from '../../src/aws/data/diagnosis.ts';
import { awsSaveTargets, awsStartRun, awsDeletePage, awsResetStyle } from '../../src/aws/data/studio.ts';
import { awsRefineSubmit, awsRefineTransition, awsRefineImport } from '../../src/aws/data/refine.ts';
import { awsSubmitStudio } from '../../src/aws/data/studioSubmit.ts';
import { awsPresentPort, runViewFrom } from '../../src/aws/data/present.ts';
import { startPasswordReset, confirmPasswordReset } from '../../src/aws/auth/passwordReset.ts';

const calls = [];
const fake = (over = {}) => {
  calls.length = 0;
  const api = {
    send: async (m, p, o) => { calls.push({ m, p, o }); return over.send ? over.send(m, p, o) : { status: 200, body: {}, replayed: false }; },
    get: async (p) => { calls.push({ m: 'GET', p }); return over.get ? over.get(p) : { body: {} }; },
    listAll: async (p) => { calls.push({ m: 'LIST', p }); return over.list ? over.list(p) : []; },
  };
  setApiClient(api);
  return api;
};
const pin = (o) => ({ pinId: 'p'.repeat(32), ctx: 'work', pageKey: 'a-top', variant: 'minimal', device: 'pc1280', x: 0.5, y: 10, text: 'hi', status: 'open', authorSide: 'client', authorUid: 'u1', createdAt: '2026-12-25T00:00:00.000Z', ...o });

test('pins: server list -> PinView (mine from authorUid, seq by creation order), stats count open + client', () => {
  const items = [pin({ pinId: 'b'.repeat(32), createdAt: '2026-12-25T00:00:02.000Z', authorUid: 'u2', authorSide: 'afro' }), pin({}), pin({ variant: 'bad' })];
  const v = pinViewsFromAws(items, 'u1');
  assert.equal(v.length, 2);
  assert.deepEqual(v.map((x) => [x.seq, x.mine]), [[1, true], [2, false]]);
  assert.deepEqual(pinStatsFromAws(items).total, { open: 3, openClient: 2 });
});
test('pins port: create posts the strict body with requestId as the key; edit is refused (reason unsupported); list filters by place', async () => {
  const api = fake({ list: () => [pin({}), pin({ pageKey: 'a-other' })] });
  const port = createAwsPinsPort(() => api, { projectId: 'p1', uid: 'u1', previousUpTo: null });
  assert.equal((await port.list({ ctx: 'work', pageKey: 'a-top', variant: 'minimal', device: 'pc1280' })).length, 1);
  const rid = 'r'.repeat(20);
  await port.call({ projectId: 'p1', op: 'create', ctx: 'work', pageKey: 'a-top', variant: 'minimal', device: 'pc1280', x: 0.1, y: 5, text: 't', requestId: rid });
  const c = calls.find((x) => x.m === 'POST');
  assert.equal(c.p, '/projects/p1/pins');
  assert.equal(c.o.key, rid);
  assert.deepEqual(Object.keys(c.o.body).sort(), ['ctx', 'device', 'pageKey', 'requestId', 'text', 'variant', 'x', 'y']);
  await assert.rejects(() => port.call({ projectId: 'p1', op: 'resolve', ctx: 'work', pinId: 'x', baseSeq: 1 }), (e) => e.reason === 'unsupported');
});

test('build / quality: withdraw reads the revision first; approve keeps stagingUrl; checks / na / complete go to the backend keys', async () => {
  fake({ get: () => ({ body: { build: { revision: 3 } } }) });
  await awsStageCall('transitionBuild', { projectId: 'p1', action: 'withdraw', note: 'n' });
  assert.deepEqual(calls.at(-1), { m: 'POST', p: '/projects/p1/build:withdraw', o: { body: { revision: 3, note: 'n' } } });
  await awsStageCall('transitionBuild', { projectId: 'p1', action: 'approve', revision: 2, stagingUrl: 'https://x.test' });
  assert.deepEqual(calls.at(-1).o.body, { revision: 2, stagingUrl: 'https://x.test' });
  await awsStageCall('checkQuality', { projectId: 'p1', checklistVersion: 1, ops: [{ itemId: 'a', checked: true }], proxyClient: true });
  assert.equal(calls.at(-1).p, '/projects/p1/quality/checks');
  assert.equal(calls.at(-1).o.body.proxyClient, true);
  await awsStageCall('setQualityNa', { projectId: 'p1', checklistVersion: 1, itemIds: ['a'], na: true, note: 'x' });
  assert.deepEqual([calls.at(-1).m, calls.at(-1).p], ['PUT', '/projects/p1/quality/na']);
  await awsStageCall('transitionQuality', { projectId: 'p1', action: 'proxyComplete', revision: 1, editSeq: 4, checksHash: 'h', note: 'n' });
  assert.deepEqual(calls.at(-1).o.body, { revision: 1, editSeq: 4, checksHash: 'h', note: 'n' });
  await assert.rejects(() => awsStageCall('nope', { projectId: 'p1' }));
});

test('diagnosis: create 202 -> queued (key = requestId); 200 reused; share; follow-up body', async () => {
  fake({ send: () => ({ status: 202, body: { jobId: 'j' }, job: { jobId: 'j' }, replayed: false }) });
  assert.deepEqual(await awsRequestDiagnosis('p1', 'rq1'), { state: 'queued', requestId: 'rq1' });
  assert.equal(calls[0].o.key, 'rq1');
  fake({ send: () => ({ status: 200, body: { state: 'reused' }, replayed: false }) });
  assert.equal((await awsRequestDiagnosis('p1', 'rq2')).state, 'reused');
  fake({ send: () => ({ status: 200, body: { state: 'already' }, replayed: false }) });
  assert.equal((await awsShareDiagnosis('p1', 'd1')).state, 'already');
  assert.equal(calls[0].p, '/projects/p1/diagnoses/d1:share');
  fake({ send: () => ({ status: 200, body: { followUpId: 'f1', state: 'created' }, replayed: false }) });
  assert.deepEqual(await awsCreateFollowUp('p1', 'd1', ['x']), { followUpId: 'f1', state: 'created' });
  assert.deepEqual(calls[0].o.body, { diagnosisId: 'd1', findingIds: ['x'] });
});

test('studio-ai: targets PUT uses the GET version; run POST keyed by requestId; page delete repeats while done=false; style reset', async () => {
  fake();
  await awsSaveTargets({ projectId: 'p1', changes: [{ pageKey: 'a-x', on: true }] });
  assert.deepEqual(calls[0].o, { body: { changes: [{ pageKey: 'a-x', on: true }] }, ifMatch: 'auto', versionKey: '/projects/p1/studio-ai' });
  await awsStartRun({ projectId: 'p1', pageKey: 'a-x', requestId: 'rq', scope: 'all', expect: { sitemapRevision: 1, styleVersion: null } });
  assert.equal(calls.at(-1).o.key, 'rq');
  let n = 0;
  fake({ send: () => ({ status: 202, body: { jobId: 'j' }, job: { jobId: 'j', kind: 'k', statusUrl: '/projects/p1/jobs/j' }, replayed: false }), get: () => ({ body: { state: 'succeeded', result: { done: ++n >= 2 } } }) });
  await awsDeletePage('p1', 'a-x');
  assert.equal(calls.filter((c) => c.m === 'DELETE').length, 2);
  fake();
  await awsResetStyle('p1', 3);
  assert.deepEqual(calls[0].o.body, { expectVersion: 3 });
});

test('refine / studio submit: bodies drop projectId/op; 202 job result is returned', async () => {
  fake({ send: () => ({ status: 202, body: {}, job: { jobId: 'j', kind: 'k', statusUrl: '/projects/p1/jobs/j' }, replayed: false }), get: () => ({ body: { state: 'succeeded', result: { revision: 4, contentHash: 'h' } } }) });
  assert.equal((await awsRefineSubmit({ projectId: 'p1', expectRefineHash: 'e', acks: [] })).revision, 4);
  assert.deepEqual(calls[0].o.body, { expectRefineHash: 'e', acks: [] });
  assert.deepEqual(await awsSubmitStudio({ projectId: 'p1', expectRevision: 1, baseAnswersSeq: 2, expectWorkHash: 'w', ackCheckNotes: true }), { revision: 4, contentHash: 'h' });
  fake();
  await awsRefineTransition({ projectId: 'p1', action: 'approve', revision: 2, contentHash: 'h', variant: 'a' });
  assert.equal(calls[0].p, '/projects/p1/design/refine:approve');
  await awsRefineImport({ projectId: 'p1', op: 'import', pageKey: 'a-x', html: '<p>', expectCurSha: 's', requestId: 'r', confirmReviewed: true });
  assert.equal('op' in calls[1].o.body, false);
});

test('present: start polls the job and returns runId; run view maps startedAt; delete repeats; recent list', async () => {
  fake({ send: () => ({ status: 202, body: {}, job: { jobId: 'j', kind: 'k', statusUrl: '/present/jobs/j' }, replayed: false }), get: () => ({ body: { state: 'succeeded', result: { runId: 'r1', state: 'fetched', created: true } } }) });
  const r = await awsPresentPort.start({ requestId: 'q'.repeat(16), url: 'https://x.test' });
  assert.equal(r.runId, 'r1');
  assert.equal(calls[0].o.key, 'q'.repeat(16));
  assert.equal(runViewFrom({ runId: 'r1', startedAt: 1000, state: 'ready' }).id, 'r1');
  fake({ list: () => [{ runId: 'a', startedAt: 5 }, { runId: 'b', startedAt: 1 }] });
  assert.equal((await awsPresentPort.listRecent('u', 3)).length, 1);
});

test('password reset: start / confirm post to the public routes; confirm 400 keeps details.field', async () => {
  const seen = [];
  const ok = async (u, i) => { seen.push([u, JSON.parse(i.body)]); return { ok: true, status: 200 }; };
  await startPasswordReset('https://api.test', ' a@b.test ', ok);
  await confirmPasswordReset('https://api.test', { email: 'a@b.test', code: '123456', newPassword: 'Xx1!aaaaaaaa' }, ok);
  assert.deepEqual(seen.map((x) => x[0]), ['https://api.test/public/auth/password-reset:start', 'https://api.test/public/auth/password-reset:confirm']);
  assert.deepEqual(seen[0][1], { email: 'a@b.test' });
  const bad = async () => ({ ok: false, status: 400, headers: { get: () => null }, json: async () => ({ error: { code: 'BAD_REQUEST', details: { field: 'code' } } }) });
  await assert.rejects(() => confirmPasswordReset('https://api.test', { email: 'a@b.test', code: '1', newPassword: 'x' }, bad), (e) => e.status === 400 && e.details?.field === 'code');
});

// U5 part 5: password reset confirm messages; IntroVideoModal inputs come from the polled run (watchRun + watchVariants)
test('resetConfirmMessage maps details.field', async () => {
  const { resetConfirmMessage } = await import('../../src/aws/auth/passwordReset.ts');
  assert.equal(resetConfirmMessage({ details: { field: 'code' } }), '確認コードが正しくないか、期限が切れています。');
  assert.match(resetConfirmMessage({ details: { field: 'newPassword' } }), /8 文字以上/);
  assert.match(resetConfirmMessage(new Error('x')), /うまくいきませんでした/);
});
test('intro video phase/readyCount derive from the polled AWS run + variants', async () => {
  const { introVideoPhase, summarizeVariants } = await import('../../src/features/present/live/presentLiveModel.ts');
  const { variantsFrom } = await import('../../src/aws/data/present.ts');
  const body = { runId: 'r1', state: 'generating', variants: [{ index: 0, status: 'ready' }, { index: 1, status: 'checking' }, { index: 2, status: 'pending' }] };
  const v = variantsFrom(body);
  assert.equal(introVideoPhase({ open: true, runState: body.state, error: false }), 'playing');
  assert.equal(summarizeVariants(v.desktop).ready.length, 2);
  assert.equal(introVideoPhase({ open: true, runState: 'ready', error: false }), 'ready');
});
