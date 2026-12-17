// 0.66.0 ライブ提案 PC＋スマホ（brief.device が both）の画面側。docs/design/PLAN_0.66.0_PRESENT_BOTH_DEVICES.md。
// 対象: presentLiveModel.ts（splitVariantDocs・切り替え・進み具合・PDF の入力）、pdf/presentPdfDoc.ts（スマホ案のページ）、mockPresentPort.ts（スマホ案）
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AFTER_DEVICE_LABEL, MOBILE_TEXT, afterDeviceFor, buildPdfInput, hearingReady, mobileAt, mobileViewState, pendingShots, progressRows,
  setChoices, showDeviceToggle, splitVariantDocs, stalledTarget, summarizeVariants,
} from '../../src/features/present/live/presentLiveModel.ts';
import { presentPdfLayout, presentPdfPageLabel, presentPdfSources } from '../../src/features/present/live/pdf/presentPdfDoc.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { PRESENT_QUESTIONS } from '../../src/shared/ai/presentContract.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAFUlEQVR4nGNQTX5NEmIY1TCqATsCAA39FlAtr6r7AAAAAElFTkSuQmCC'), (ch) => ch.charCodeAt(0));
const pcDoc = (index, status = 'ready', o = {}) => ({ index, status, attempt: 0, errorCode: null, leaseUntil: null, screenshot: { mime: 'image/png', bytes: 10, chunks: 1 }, afterHtml: null, checkStatus: 'ok', ...o });
const mDoc = (index, status = 'ready', o = {}) => ({ index, status, attempt: 0, errorCode: null, leaseUntil: null, screenshot: { mime: 'image/png', bytes: 10, chunks: 1 }, afterHtml: null, html: null, ...o });

test('splitVariantDocs: m{i} は PC 案に混ぜない・番号の順・知らない ID は捨てる', () => {
  const docs = ['m1', '2', '0', 'm0', 'x', '10', 'm3', '1'].map((id) => ({ id }));
  const { desktop, mobile } = splitVariantDocs(docs);
  assert.deepEqual(desktop.map((d) => d.id), ['0', '1', '2']);
  assert.deepEqual(mobile.map((d) => d.id), ['m0', 'm1']);
  assert.deepEqual(splitVariantDocs([]), { desktop: [], mobile: [] });
  // 本番の通信口はこの関数で分ける（デプロイ順: バックエンドより先に出す）
  assert.match(read('src/features/present/live/presentApi.ts'), /splitVariantDocs\(s\.docs\)/);
  assert.match(read('src/features/present/live/presentApi.ts'), /presentMobileBlobPath/);
});

test('PC / スマホの切り替え: both かスマホ案があるときだけ・既定は PC・出ていなければ PC に戻す', () => {
  assert.equal(showDeviceToggle({ device: 'both' }, []), true);
  assert.equal(showDeviceToggle({ device: 'pc' }, []), false);
  assert.equal(showDeviceToggle({ device: 'mobile' }, undefined), false);
  assert.equal(showDeviceToggle(null, [mDoc(0)]), true);
  assert.equal(afterDeviceFor('mobile', false), 'desktop');
  assert.equal(afterDeviceFor('mobile', true), 'mobile');
  assert.equal(afterDeviceFor('desktop', true), 'desktop');
  assert.deepEqual(AFTER_DEVICE_LABEL, { desktop: 'PC', mobile: 'スマホ' });
  assert.equal(mobileViewState(undefined), 'pending', 'まだ文書が無い＝作成中');
  assert.equal(mobileViewState({ status: 'queued' }), 'pending');
  assert.equal(mobileViewState({ status: 'generating' }), 'pending');
  assert.equal(mobileViewState({ status: 'ready' }), 'ready');
  assert.equal(mobileViewState({ status: 'failed' }), 'failed');
  assert.equal(MOBILE_TEXT.failed, 'スマホ版を作れませんでした');
  assert.equal(MOBILE_TEXT.pending, 'スマホ版を作成中…');
  assert.equal(mobileAt([mDoc(2)], 2)?.index, 2);
  assert.equal(mobileAt([mDoc(2)], null), undefined);
  // 画面: 切り替えは ToggleButtonGroup・スマホは 390px（AFTER_MOBILE_WIDTH）・失敗の作り直しは retry('variants')
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.match(steps, /<ToggleButtonGroup/);
  assert.match(steps, /device="mobile"/);
  assert.match(steps, /onRetry=\{retryMobile\}/);
});

test('進み具合: both はスマホ版の 3 行を AIチェックの後ろに足す（「できた案を見る」は PC 案だけ）。both でなければ今までの 5 行', () => {
  const run = { state: 'generating', stage: 'variants', brief: { device: 'both' }, errorCode: null };
  const vars = [pcDoc(0), pcDoc(1, 'generating'), pcDoc(2, 'failed', { errorCode: 'stitch-failed' })];
  const rows = progressRows(run, vars, [mDoc(0, 'queued'), mDoc(1, 'generating'), mDoc(2, 'failed', { errorCode: 'stitch-failed' })]);
  assert.deepEqual(rows.map((r) => r.key), ['brief', 'v0', 'v1', 'v2', 'check', 'm0', 'm1', 'm2']);
  assert.deepEqual(rows.slice(5).map((r) => [r.label, r.status, r.index, r.errorCode]), [
    ['スマホ版 案1', 'waiting', 0, null], ['スマホ版 案2', 'running', 1, null], ['スマホ版 案3', 'failed', 2, 'stitch-failed'],
  ]);
  // 文書がまだ無いスマホ案は待機中
  assert.deepEqual(progressRows(run, vars).slice(5).map((r) => r.status), ['waiting', 'waiting', 'waiting']);
  const pc = { ...run, brief: { device: 'pc' } };
  assert.deepEqual(progressRows(pc, vars, [mDoc(0)]), progressRows(pc, vars), 'both でなければスマホ案があっても足さない');
  assert.equal(progressRows(pc, vars).length, 5);
  // 「表示」の判定（summarizeVariants）は PC 案だけ
  assert.deepEqual(summarizeVariants(vars).ready, [0]);
});

test('止まった段: スマホ案の lease 切れも variants の「もう一度」', () => {
  const run = { state: 'ready', stage: 'variants', leaseUntil: null, insightsStatus: 'ok' };
  assert.equal(stalledTarget(run, [pcDoc(0)], 1_000_000), null);
  assert.equal(stalledTarget(run, [pcDoc(0)], 1_000_000, [mDoc(1, 'generating', { leaseUntil: 1_000 })]), 'variants');
  assert.equal(stalledTarget(run, [pcDoc(0)], 1_000_000, [mDoc(1, 'failed', { leaseUntil: 1_000 })]), null);
});

const pdfRun = { targetHost: 'example.com', createdAt: 1_700_000_000_000, brief: { directions: ['案1: 青', '緑', '赤'] } };
const after = { beforeHtml: null, beforeImages: null, device: 'desktop' };

test('PDF: スマホ案が無い run は今までと同じ入力・できたスマホ案だけ各案の PC の後ろ', () => {
  const vars = [pcDoc(0), pcDoc(1), pcDoc(2, 'failed')];
  const shots = { 0: PNG, 1: PNG };
  const base = buildPdfInput(pdfRun, vars, shots, after);
  assert.deepEqual(buildPdfInput(pdfRun, vars, shots, after, { docs: [], shots: {} }), base, 'スマホ案なし＝同じ入力');
  assert.deepEqual(buildPdfInput(pdfRun, vars, shots, after, { docs: [mDoc(0, 'generating'), mDoc(1, 'failed')], shots: {} }), base, 'まだ・失敗のスマホ案は入れない');
  assert.ok(base.variants.every((v) => !('mobile' in v)));
  assert.deepEqual(presentPdfSources(base).map((s) => [s.index, s.device]), [[0, undefined], [1, undefined]]);
  assert.ok(presentPdfSources(base).every((s) => !('device' in s)), 'PC 案のページの元は今までと同じ形');

  const withM = buildPdfInput(pdfRun, vars, shots, after, { docs: [mDoc(0), mDoc(2)], shots: { 0: PNG, 2: PNG } });
  assert.deepEqual(withM.variants.map((v) => v.mobile ? 'm' : '-'), ['m', '-', 'm']);
  assert.deepEqual(withM.variants[0].mobile, { afterHtml: null, screenshot: PNG });
  // 順: 案1 PC → 案1 スマホ → 案2 PC → 案3 スマホ（PC 案が失敗していてもできたスマホ案は入れる）
  assert.deepEqual(presentPdfSources(withM).map((s) => [s.index, s.device ?? 'pc']), [[0, 'pc'], [0, 'mobile'], [1, 'pc'], [2, 'mobile']]);
  assert.equal(presentPdfSources(withM)[1].description, '青', '説明は PC と同じ文');
  assert.equal(presentPdfLayout('mobile').orientation, 'portrait');
  assert.equal(presentPdfPageLabel(0, 1, 2, false, true), '案1（スマホ）　1 / 2');
  assert.equal(presentPdfPageLabel(0, 1, 2), '案1　1 / 2', 'PC のラベルは今までどおり');
});

test('PDF の待ち: できたスマホ案の画像も待つ（渡さなければ PC 案だけ）', () => {
  const vars = [pcDoc(0)];
  assert.deepEqual(pendingShots(vars, {}), [0]);
  assert.deepEqual(pendingShots(vars, { 0: PNG }), []);
  assert.deepEqual(pendingShots(vars, { 0: PNG }, { docs: [mDoc(1), mDoc(2, 'generating')], shots: {} }), [1]);
  assert.deepEqual(pendingShots(vars, { 0: PNG }, { docs: [mDoc(1)], shots: { 1: null } }), []);
});

test('見本の通信口: both はスマホ案も作る（run の ready は待たない）・失敗したスマホ案だけ作り直す（run は ready のまま）', async () => {
  const q = [];
  const step = () => q.shift()();
  const port = createMockPresentPort({ schedule: (fn) => q.push(fn), now: () => 1_000, failMobileOnce: [2] });
  const a = await port.start({ requestId: 'req000010', url: 'https://example.com' });
  let run = null;
  let vars = [];
  let mobs = [];
  port.watchRun(a.runId, (r) => { run = r; });
  port.watchVariants(a.runId, (v, m) => { vars = v; mobs = m; });
  while (q.length) step();
  let all = {};
  // 12-17: 見本の brief も重視する画面の回答どおり（以前は both 固定）→ このテストは「両方」を選ぶ
  for (const qq of PRESENT_QUESTIONS) if (qq.required) all = setChoices(all, qq, [qq.id === 'd5-device' ? '両方' : qq.options[0].label]);
  await port.submitHearing({ runId: a.runId, answers: hearingReady(all) });
  while (q.length && run.state !== 'ready') step();
  assert.equal(run.state, 'ready');
  assert.equal(run.brief.device, 'both');
  assert.deepEqual(summarizeVariants(vars).ready, [0, 1, 2]);
  assert.ok(mobs.length === 3 && mobs.every((m) => m.status !== 'ready'), 'PC 案が揃った時点でスマホ案はまだ作成中');
  while (q.length) step();
  assert.deepEqual(mobs.map((m) => [m.index, m.status]), [[0, 'ready'], [1, 'ready'], [2, 'failed']]);
  assert.ok(vars.every((v) => typeof v.index === 'number' && v.checkStatus !== undefined), 'PC 案の配列にスマホ案は入らない');
  assert.ok(await port.loadScreenshot(a.runId, 0, 1, 'mobile'));
  const r = await port.retry({ runId: a.runId, target: 'variants' });
  assert.deepEqual([r.variants, r.mobiles], [[], [2]]);
  assert.equal(run.state, 'ready', 'スマホ案だけの作り直しは run を generating に戻さない');
  while (q.length) step();
  assert.equal(mobs[2].status, 'ready');
  assert.equal(mobs[2].attempt, 1);
  await assert.rejects(port.retry({ runId: a.runId, target: 'variants' }));
});
