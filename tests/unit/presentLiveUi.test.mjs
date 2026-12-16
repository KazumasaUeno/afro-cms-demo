// ライブ提案の画面（PRESENT_LIVE_PLAN §8 U6。src/features/present/live/）の判定・iframe・見本の通信口・配線の静的検査。
// 実際の iframe の中で fetch が CSP に止められることはブラウザでしか確かめられない（このテストは CSP の文字列・sandbox の属性・meta の位置まで）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  initialLiveState, liveReducer, stepForRunState, canCall, canGenerate, presentErrorFrom, retryTargetFor, checkUrlInput, newRequestId,
  setChoices, setFreeText, choiceLabels, hearingReady, missingRequired, questionsOf, progressRows, summarizeVariants, recentRuns,
  FRAME_CSP, FRAME_SANDBOX, frameSrcDoc, frameAttrs, imageBlob, buildPdfInput, LIVE_TEXT,
  stalledTarget, retryFailuresFrom, STALL_GRACE_MS, STALL_TICK_MS, improvementPoints, improvementTitle,
} from '../../src/features/present/live/presentLiveModel.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { PRESENT_AFTER_CSP, PRESENT_QUESTIONS, isPresentId, presentErrorMessage } from '../../src/shared/ai/presentContract.ts';
import { importTsxSource } from './tsxBundle.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const R = (o = {}) => ({ ...initialLiveState, ...o });

test('reducer: Intro → URL → (started) Hearing → run generating → Generating → ready → BeforeAfter（0.60.0: 3 案の一覧の段なし）', () => {
  let s = liveReducer(initialLiveState, { type: 'begin' });
  assert.equal(s.step, 'url');
  s = liveReducer(s, { type: 'request' });
  assert.equal(s.busy, true);
  assert.equal(liveReducer(s, { type: 'request' }), s, '押している間の二重押しは無視');
  s = liveReducer(s, { type: 'started', runId: 'run00001' });
  assert.deepEqual([s.step, s.runId, s.busy], ['hearing', 'run00001', false]);
  s = liveReducer(s, { type: 'run', run: { state: 'hearing' } });
  assert.equal(s.step, 'hearing');
  s = liveReducer(s, { type: 'run', run: { state: 'generating' } });
  assert.equal(s.step, 'generating');
  s = liveReducer(s, { type: 'run', run: { state: 'ready' } });
  assert.equal(s.step, 'beforeAfter');
});

test('reducer: サーバの状態で、画面で進めた段（ビフォーアフター）や戻った段を巻き戻さない', () => {
  for (const step of ['beforeAfter']) {
    const s = R({ step, runId: 'run00001' });
    assert.equal(liveReducer(s, { type: 'run', run: { state: 'generating' } }).step, step);
    assert.equal(liveReducer(s, { type: 'run', run: { state: 'ready' } }).step, step);
  }
});

test('reducer: run が消えた・削除中なら最初へ戻して文言を出す。おわりにでは何もしない', () => {
  const s = R({ step: 'beforeAfter', runId: 'run00001' });
  assert.deepEqual([liveReducer(s, { type: 'run', run: null }).step, liveReducer(s, { type: 'run', run: null }).error], ['intro', 'not-found']);
  assert.equal(liveReducer(s, { type: 'run', run: { state: 'deleting' } }).error, 'deleting');
  const closing = R({ step: 'closing', runId: 'run00001' });
  assert.equal(liveReducer(closing, { type: 'run', run: null }), closing);
  assert.equal(liveReducer(s, { type: 'deleted' }).step, 'closing');
  assert.equal(liveReducer(s, { type: 'deleted' }).runId, null);
});

test('reducer: 上限のエラーは capped を残し（AC15）、URL のエラーは URL の段に留まる（AC13）', () => {
  let s = liveReducer(R({ step: 'hearing', runId: 'run00001', busy: true }), { type: 'failed', code: 'cap-month', cost: { runJpy: 120, monthJpy: 10000 } });
  assert.deepEqual([s.capped, s.busy, s.error, s.errorCost.monthJpy], [true, false, 'cap-month', 10000]);
  s = liveReducer(s, { type: 'clearError' });
  assert.equal(s.capped, true, '閉じても上限の状態は残る');
  const u = liveReducer(R({ step: 'url', busy: true }), { type: 'failed', code: 'url-unreachable' });
  assert.deepEqual([u.step, u.error, u.runId], ['url', 'url-unreachable', null]);
});

test('reopen（最近のライブ提案。AC9）: run の状態から段を決める', () => {
  assert.equal(stepForRunState('fetched'), 'hearing');
  assert.equal(stepForRunState('hearing'), 'hearing');
  assert.equal(stepForRunState('generating'), 'generating');
  assert.equal(stepForRunState('failed'), 'generating');
  assert.equal(stepForRunState('ready'), 'beforeAfter');
  const s = liveReducer(R({ capped: true }), { type: 'reopen', runId: 'run00002', state: 'ready' });
  assert.deepEqual([s.step, s.runId], ['beforeAfter', 'run00002']);
});

test('offline disables（AC17）: オフライン・応答待ちは callable を押せない。上限は生成だけ止める（AC15）', () => {
  assert.equal(canCall(true, false), true);
  assert.equal(canCall(false, false), false);
  assert.equal(canCall(true, true), false);
  assert.equal(canGenerate(true, false, false), true);
  assert.equal(canGenerate(false, false, false), false);
  assert.equal(canGenerate(true, false, true), false);
  assert.equal(canCall(true, false), true, '上限でも削除・PDF 側の callable は押せる');
  assert.equal(presentErrorMessage('offline'), '通信が切れました。再接続すると続きから表示します');
});

test('code→message: details.code が正、無ければ Firebase の code。例外の message は使わない', () => {
  assert.deepEqual(presentErrorFrom({ code: 'functions/resource-exhausted', message: 'secret detail', details: { code: 'cap-run', cost: { runJpy: 990, monthJpy: 3000 } } }), { code: 'cap-run', cost: { runJpy: 990, monthJpy: 3000 } });
  assert.deepEqual(presentErrorFrom({ code: 'functions/failed-precondition', details: { code: 'feature-disabled' } }), { code: 'feature-disabled', cost: null });
  assert.equal(presentErrorFrom({ code: 'functions/permission-denied' }).code, 'permission-denied');
  assert.equal(presentErrorFrom({ code: 'functions/unavailable' }).code, 'unavailable');
  assert.equal(presentErrorFrom({ code: 'functions/deadline-exceeded' }).code, 'ai-timeout');
  assert.equal(presentErrorFrom({ code: 'functions/internal', message: 'Stitch 401 key=xxx' }).code, 'internal');
  assert.equal(presentErrorFrom(new Error('boom')).code, 'internal');
  assert.equal(presentErrorFrom(null).code, 'internal');
  assert.equal(presentErrorFrom({ details: { code: 'nope' } }).code, 'internal');
  assert.equal(presentErrorMessage(presentErrorFrom({ details: { code: 'cap-run' } }).code), '今回のAI利用上限に達しました');
});

test('mode-off fallback（AC19）: feature-disabled は文言を出し、/present の静的スライドはそのまま（ライブは別ルート）', () => {
  const s = liveReducer(R({ step: 'url', busy: true }), { type: 'failed', ...presentErrorFrom({ details: { code: 'feature-disabled' } }) });
  assert.deepEqual([s.step, s.error, s.runId], ['url', 'feature-disabled', null]);
  assert.equal(presentErrorMessage(s.error), 'ライブ提案は現在使えません');
  const app = read('src/live/LiveApp.tsx');
  assert.match(app, /path: 'present', element: <RoleRoute roles=\{admin\}><PresentPage \/><\/RoleRoute>/);
  assert.match(app, /path: 'present\/live', element: <RoleRoute roles=\{admin\}><LivePresentPage \/><\/RoleRoute>/, 'ライブ提案は管理者だけ（AC16）');
  const page = read('src/features/present/PresentPage.tsx');
  assert.match(page, /\{live && <Button[^]*?onClick=\{openLivePresent\}/, '入口は live のときだけ');
  assert.match(page, /export function SlideFrame\(/);
  assert.match(page, /\nfunction DesignSlide\(/, 'DesignSlide は触らない（designDemoSame のハッシュ）');
});

test('retry の対象（AC14・AC20）', () => {
  assert.equal(retryTargetFor({ state: 'failed', stage: 'brief' }), 'brief');
  assert.equal(retryTargetFor({ state: 'failed', stage: 'variants' }), 'variants');
  assert.equal(retryTargetFor({ state: 'failed', stage: 'analyze' }), 'analyze');
  assert.equal(retryTargetFor({ state: 'failed', stage: 'fetch' }), null);
  assert.equal(retryTargetFor({ state: 'ready', stage: 'variants' }), null);
});

test('止まった段（lease 切れ。AC20）: 余裕を過ぎたら「もう一度」の対象', () => {
  const now = 1_000_000_000;
  const past = now - STALL_GRACE_MS - 1;
  const near = now - STALL_GRACE_MS + 1;
  const run = (o) => ({ state: 'generating', stage: 'brief', leaseUntil: null, insightsStatus: 'ok', ...o });
  assert.equal(stalledTarget(run({ leaseUntil: past }), [], now), 'brief');
  assert.equal(stalledTarget(run({ leaseUntil: near }), [], now), null, '時計のずれの余裕の内側は出さない');
  assert.equal(stalledTarget(run({ leaseUntil: now + 60_000 }), [], now), null);
  assert.equal(stalledTarget(run({ leaseUntil: null }), [], now), null, 'lease が無い（見本の通信口）は止まった扱いにしない');
  assert.equal(stalledTarget(run({ state: 'failed', leaseUntil: past }), [], now), null, 'failed は retryTargetFor の担当');
  const vr = run({ stage: 'variants', leaseUntil: null });
  for (const status of ['queued', 'generating', 'checking']) {
    assert.equal(stalledTarget(vr, [{ status: 'ready', leaseUntil: null }, { status, leaseUntil: past }], now), 'variants', status);
  }
  assert.equal(stalledTarget(vr, [{ status: 'generating', leaseUntil: near }], now), null);
  assert.equal(stalledTarget(vr, [{ status: 'failed', leaseUntil: past }, { status: 'ready', leaseUntil: past }], now), null, '終わった案の古い lease は見ない');
  assert.equal(stalledTarget(run({ state: 'hearing', stage: 'analyze', insightsStatus: 'pending', analyzeLeaseUntil: past }), [], now), 'analyze');
  assert.equal(stalledTarget(run({ state: 'hearing', stage: 'analyze', insightsStatus: 'pending' }), [], now), null, 'analyzeLeaseUntil が無ければ出さない');
  assert.equal(stalledTarget(run({ state: 'deleting', leaseUntil: past }), [], now), null);
  assert.equal(stalledTarget(null, [], now), null);
  assert.ok(STALL_TICK_MS <= 10_000);
});

test('止まった段の配線: 時計で見直し、retry は bad-state を黙る・案ごとの失敗を契約の文言で出す', () => {
  const src = read('src/features/present/live/LivePresentPage.tsx');
  assert.match(src, /setInterval\(\(\) => setClock\(Date\.now\(\)\), STALL_TICK_MS\)/);
  assert.match(src, /stalledTarget\(run, variants, clock, mobiles\)/);
  assert.match(src, /stalledRetry && presentErrorFrom\(e\)\.code === 'bad-state'/);
  assert.match(src, /retry\(stalled, true\)/);
  assert.deepEqual(retryFailuresFrom({ runId: 'r', gen: 1, variants: [0] }), []);
  assert.deepEqual(retryFailuresFrom({ runId: 'r', gen: 1, variants: [0], failed: [{ index: 2, code: 'unavailable' }, { index: 5, code: 'unavailable' }, { index: 1, code: 'boom' }] }), [{ index: 2, code: 'unavailable' }]);
  assert.deepEqual(retryFailuresFrom({ results: [{ index: 1, ok: false, errorCode: 'stitch-failed' }] }), [{ index: 1, code: 'stitch-failed' }]);
  assert.deepEqual(retryFailuresFrom(null), []);
});

test('LiveShell: /present 配下（/present/live）は枠なしの全画面', () => {
  const shell = read('src/live/LiveShell.tsx');
  assert.match(shell, /if \(pathname === '\/present' \|\| pathname\.startsWith\('\/present\/'\)\)/);
});

test('URL の事前検査と requestId', () => {
  assert.deepEqual(checkUrlInput('  https://example.com/recruit '), { ok: true, url: 'https://example.com/recruit' });
  assert.equal(checkUrlInput('http://example.com').ok, true);
  for (const bad of ['', 'example.com', 'ftp://example.com', 'javascript:alert(1)', 'file:///etc/passwd', `https://a.com/${'x'.repeat(2100)}`]) {
    assert.equal(checkUrlInput(bad).ok, false, bad);
  }
  const id = newRequestId((n) => new Uint8Array(n).map((_, i) => i * 37));
  assert.equal(isPresentId(id), true);
  assert.notEqual(newRequestId((n) => new Uint8Array(n).fill(1)), id);
});

test('ヒアリング: 要件 5・デザイン 5、チップは label→id、選びすぎは変えない、全必須で送れる', () => {
  assert.equal(questionsOf('requirements').length, 5);
  assert.equal(questionsOf('design').length, 5);
  const d1 = PRESENT_QUESTIONS.find((q) => q.id === 'd1-impression');
  let a = setChoices({}, d1, ['信頼', '明るい']);
  assert.deepEqual(a['d1-impression'].choices, ['trust', 'bright']);
  assert.equal(setChoices(a, d1, ['信頼', '明るい', '上品', '親しみ']), a, '3 つまで');
  assert.deepEqual(choiceLabels(a, d1), ['信頼', '明るい']);
  a = setFreeText(a, d1, '  補足  ');
  assert.equal(a['d1-impression'].text, '  補足  ');
  assert.equal(hearingReady(a), null);
  let all = {};
  for (const q of PRESENT_QUESTIONS) if (q.required) all = setChoices(all, q, [q.options[0].label]);
  assert.equal(missingRequired(all), 0);
  const ok = hearingReady(setFreeText(all, PRESENT_QUESTIONS.find((q) => q.id === 'r4-keep'), ' 募集要項 '));
  assert.equal(ok['r4-keep'].text, '募集要項');
  assert.equal(missingRequired({}), PRESENT_QUESTIONS.filter((q) => q.required).length);
});

const V = (index, o = {}) => ({ by: 'u', expireAt: 1, index, status: 'queued', attempt: 0, errorCode: null, execToken: null, leaseUntil: null, html: null, checkStatus: 'pending', check: null, screenshot: null, ...o });

test('進み具合（AC3）: 要件整理 / 案1〜3 / AIチェック、案ごとに失敗と作り直し', () => {
  const run = { state: 'generating', stage: 'variants', brief: { directions: ['a', 'b', 'c'] }, errorCode: null };
  const rows = progressRows(run, [V(0, { status: 'ready', checkStatus: 'ok' }), V(1, { status: 'generating' }), V(2, { status: 'failed', errorCode: 'stitch-failed' })]);
  assert.deepEqual(rows.map((r) => [r.label, r.status]), [['要件整理', 'done'], ['案1', 'done'], ['案2', 'running'], ['案3', 'failed'], ['AIチェック', 'done']]);
  assert.equal(rows[3].errorCode, 'stitch-failed');
  const briefFail = progressRows({ state: 'failed', stage: 'brief', brief: null, errorCode: 'brief-failed' }, []);
  assert.deepEqual([briefFail[0].status, briefFail[0].errorCode, briefFail[4].status], ['failed', 'brief-failed', 'waiting']);
  assert.equal(progressRows(run, [V(0, { status: 'checking' })])[4].status, 'running');
});

test('部分成功（AC14）: 1 つ以上できて残りが失敗なら「残りを作り直す」、全部失敗は allFailed', () => {
  const p = summarizeVariants([V(0, { status: 'ready' }), V(1, { status: 'failed' }), V(2, { status: 'failed' })]);
  assert.deepEqual([p.ready, p.failed, p.partial, p.allFailed], [[0], [1, 2], true, false]);
  assert.equal(summarizeVariants([V(0, { status: 'ready' }), V(1, { status: 'generating' }), V(2, { status: 'failed' })]).partial, false, 'まだ作成中なら出さない');
  assert.equal(summarizeVariants([V(0, { status: 'failed' }), V(1, { status: 'failed' }), V(2, { status: 'failed' })]).allFailed, true);
});

test('最近のライブ提案（AC9）', () => {
  const runs = [
    { id: 'a', createdAt: 1, expireAt: 50, state: 'ready' }, { id: 'b', createdAt: 5, expireAt: 200, state: 'ready' },
    { id: 'c', createdAt: 9, expireAt: 200, state: 'deleting' }, ...[10, 11, 12, 13, 14].map((t) => ({ id: `r${t}`, createdAt: t, expireAt: 200, state: 'hearing' })),
  ];
  // 0.68.0: 期限なしで全部残す＝件数で切らない（読み込みの 1 ページは presentApi の PRESENT_RECENT_PAGE）
  assert.deepEqual(recentRuns(runs, 100).map((r) => r.id), ['r14', 'r13', 'r12', 'r11', 'r10', 'b']);
  assert.deepEqual(recentRuns(runs.slice(0, 3), 100).map((r) => r.id), ['b'], '期限切れと削除中は出さない');
});

test('iframe sandbox attrs（§7・§15・0.58.0）: iframe は Before と After（今のサイトの画像）だけ。sandbox は空（スクリプト・same-origin・forms・popups なし）', () => {
  assert.deepEqual(Object.keys(FRAME_SANDBOX), ['before', 'after'], 'Stitch の生 HTML の iframe は無い');
  assert.equal(FRAME_SANDBOX.before, '');
  assert.equal(FRAME_SANDBOX.after, '', '0.58.0: After も sandbox=""');
  assert.equal(FRAME_CSP.after, PRESENT_AFTER_CSP, 'After の CSP は契約の PRESENT_AFTER_CSP');
  assert.equal(frameAttrs('after', '<p>x</p>', 't').sandbox, '');
  const a = frameAttrs('before', '<p>x</p>', 't');
  assert.equal(a.sandbox, '');
  assert.equal(a.referrerPolicy, 'no-referrer');
  const csp = FRAME_CSP.before;
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'none'/, 'fetch / XHR / WebSocket は CSP で止める');
  assert.match(csp, /form-action 'none'/);
  assert.doesNotMatch(csp, /script-src/);
  assert.match(csp, /img-src data:(;|$)/, 'live の親 CSP（img-src data: blob:）と同じく画像は data: だけ');
  assert.doesNotMatch(csp, /https:/, '外部ホストを許さない（live の親 CSP の実効値に合わせる）');
});

test('CSP meta は DOCTYPE の直後（quirks にしない）・それ以外は先頭（どのスクリプトより前）', () => {
  const d = frameSrcDoc('<!DOCTYPE html><html><head><script>fetch("/x")</script></head></html>', 'before');
  assert.match(d, /^<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src/);
  assert.ok(d.indexOf('Content-Security-Policy') < d.indexOf('<script>'));
  const n = frameSrcDoc('<html><body><img src=x onerror=1></body></html>', 'before');
  assert.ok(n.startsWith('<meta http-equiv="Content-Security-Policy"'));
});

test('LiveFrame（Before）を描くと sandbox="" と srcdoc の CSP が付く・src で外部を開かない', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { LiveFrame } = await importTsxSource('export { LiveFrame } from "@/features/present/live/LiveFrame";');
  const html = renderToStaticMarkup(createElement(LiveFrame, { html: '<!DOCTYPE html><p>今</p>', title: '現在のページ' }));
  const iframes = html.match(/<iframe[^>]*>/g) ?? [];
  assert.equal(iframes.length, 1);
  assert.match(iframes[0], /sandbox=""/);
  assert.doesNotMatch(iframes[0], /allow-/);
  assert.match(iframes[0], /srcDoc="&lt;!DOCTYPE html&gt;&lt;meta http-equiv=&quot;Content-Security-Policy&quot;/i);
  assert.doesNotMatch(iframes[0], /\ssrc="/, 'src で外部を開かない');
});

test('デザイン案の生 HTML は出さない（§15 決定 C）: iframe は Before と 0.58.0 の After（afterSrcDoc を通したもの）だけ。スクリーンショットは blob: URL で出して revoke する', () => {
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.doesNotMatch(steps, /kind="stitch"|v\?\.html|openV\?\.html/, 'デザイン案の html（Claude チェック用）を iframe で出さない');
  assert.equal((steps.match(/<LiveFrame\b/g) ?? []).length, 2, 'LiveFrame は Before と After の 2 か所');
  assert.match(steps, /const html = view\?\.html \?\? shotHtml;[\s\S]*<LiveFrame kind="after" html=\{html\}/, 'After は afterSrcDoc の結果（view.html）か、アバター用にスクリーンショットを包んだ HTML（0.68.2）だけ');
  assert.match(steps, /useMemo\(\(\) => shownAfterView\(afterSrcDoc\(afterHtml, beforeHtml, parts\?\.beforeImages, photos\)\)/, '表示する案だけ組み立てる');
  assert.doesNotMatch(read('src/features/present/live/LiveFrame.tsx'), /allow-scripts|'stitch'/);
  const page = read('src/features/present/live/LivePresentPage.tsx');
  assert.match(page, /URL\.createObjectURL\(blob\)/);
  assert.match(page, /URL\.revokeObjectURL\(u\)/, '作り直し・画面を離れるときに revoke');
  assert.match(page, /imageBlob\(b\)/, '先頭のバイトを確かめてから Blob にする');
  assert.doesNotMatch(page, /imageDataUrl/);
});

test('スクリーンショット（§7・§15）: PNG/JPEG/WebP だけ Blob（型は先頭のバイトから）、SVG・空・null は null', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
  assert.equal(imageBlob(png).type, 'image/png');
  assert.equal(imageBlob(png).size, png.length);
  assert.equal(imageBlob(new Uint8Array([0xff, 0xd8, 0xff, 0])).type, 'image/jpeg');
  assert.equal(imageBlob(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])).type, 'image/webp');
  assert.equal(imageBlob(new TextEncoder().encode('<svg onload=alert(1)>')), null);
  assert.equal(imageBlob(new TextEncoder().encode('GIF89a......')), null);
  assert.equal(imageBlob(null), null);
  assert.equal(imageBlob(new Uint8Array()), null);
});

test('画像だけの表示（§15）: できた案はスクリーンショットの img、画像の無い案は文言（HTML があっても iframe にしない）', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep } = await importTsxSource('export { BeforeAfterStep } from "@/features/present/live/LiveSteps";');
  const base = { by: 'u', expireAt: 9, attempt: 0, errorCode: null, execToken: null, leaseUntil: null, checkStatus: 'ok', check: { reflects: 'ok', concerns: [], unknownFacts: [] } };
  const variants = [
    { ...base, index: 0, status: 'ready', html: '<p>A</p>', screenshot: { mime: 'image/png', bytes: 10, chunks: 1 } },
    { ...base, index: 1, status: 'ready', html: '<p>B</p>', screenshot: null },
    { ...base, index: 2, status: 'failed', html: null, screenshot: null, errorCode: 'stitch-failed' },
  ];
  const shots = { 0: 'blob:http://localhost/abc', 1: null };
  const noop = () => undefined;
  const run = { targetHost: 'ex.example', outline: { title: 'T', headings: [], nav: [], body: '' } };
  // 0.60.0: 3 案の一覧（DesignsStep）はなくした。画像の無い案は Before/After の After 欄で文言
  const d = renderToStaticMarkup(createElement(BeforeAfterStep, { run, beforeHtml: null, variants, shots, chosen: 1, ready: [0, 1], onChoose: noop }));
  assert.doesNotMatch(d, /<iframe/i);
  assert.match(d, new RegExp(LIVE_TEXT.noShot));
  assert.match(d, /案3 失敗/);
  const ba = renderToStaticMarkup(createElement(BeforeAfterStep, {
    run, beforeHtml: null, variants, shots, chosen: 0, ready: [0, 1], onChoose: noop, onBack: noop,
  }));
  assert.doesNotMatch(ba, /<iframe/i, 'Before の HTML が無ければ outline カード・After は画像');
  assert.match(ba, /<img[^>]*src="blob:http:\/\/localhost\/abc"/);
  const ba2 = renderToStaticMarkup(createElement(BeforeAfterStep, {
    run, beforeHtml: '<p>今</p>', variants, shots, chosen: 0, ready: [0, 1], onChoose: noop, onBack: noop,
  }));
  assert.equal((ba2.match(/<iframe/g) ?? []).length, 1, 'iframe は Before の 1 つだけ');
});

test('PDF の入口（U7 exportPresentPdf）: 画面は ./pdf だけを読み、失敗の文言は契約のもの（入力の中身は presentPdf.test.mjs）', () => {
  assert.equal(typeof buildPdfInput, 'function');
  const page = read('src/features/present/live/LivePresentPage.tsx');
  assert.match(page, /import \{ exportPresentPdf, PRESENT_PDF_ERROR_MESSAGE \} from '\.\/pdf'/);
  assert.match(page, /errorMessage: PRESENT_PDF_ERROR_MESSAGE/);
});

test('おわりに（AC7）は 4 か月ごとの改善、削除の確認文言', () => {
  assert.match(LIVE_TEXT.closingTitle, /4か月ごとに/);
  assert.equal(LIVE_TEXT.deleteConfirm, '提案データを削除して終了しますか');
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.match(steps, /useEffect\(\(\) => \{ if \(pdfDone\) setConfirmOpen\(true\); \}, \[pdfDone\]\)/, 'PDF 成功後に削除の確認を開く');
  assert.match(steps, /保存せず削除/, 'PDF 前でも明示すれば削除できる（AC18）');
});

test('通信口は 1 か所（presentApi.ts）: callable 名と Firestore の読み取りだけ・書き込みなし', () => {
  const api = read('src/features/present/live/presentApi.ts');
  for (const n of ['startPresentRun', 'submitPresentHearing', 'retryPresentStage', 'deletePresentRun']) assert.match(api, new RegExp(`'${n}'`));
  assert.doesNotMatch(api, /\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction)\b/);
  // 0.68.0: 1 ページ PRESENT_RECENT_PAGE 件（全件取得しない）＋ startAfter で続き
  assert.match(api, /where\('by', '==', uid\), orderBy\('createdAt', 'desc'\)/);
  assert.match(api, /limit\(PRESENT_RECENT_PAGE\)/);
  const page = read('src/features/present/live/LivePresentPage.tsx');
  assert.doesNotMatch(page, /firebase\//, '画面は Firebase を直接 import しない');
  assert.match(page, /import\.meta\.env\.DEV && env\.VITE_PRESENT_UI_MOCK === '1'/, '見本は dev だけ');
});

test('見本の通信口: 開始（同じ requestId は同じ run）→ ヒアリング → 3 案（1 つ失敗）→ 残りだけ作り直す → 削除', async () => {
  const q = [];
  const flush = () => { while (q.length) q.shift()(); };
  const port = createMockPresentPort({ schedule: (fn) => q.push(fn), now: () => 1_000, failOnce: [1] });
  await assert.rejects(port.start({ requestId: 'req000001', url: 'https://unreachable.example' }), (e) => presentErrorFrom(e).code === 'url-unreachable');
  await assert.rejects(port.start({ requestId: 'req000001', url: 'http://192.168.0.1/' }), (e) => presentErrorFrom(e).code === 'url-blocked');
  const a = await port.start({ requestId: 'req000002', url: 'https://example.com' });
  const b = await port.start({ requestId: 'req000002', url: 'https://example.com' });
  assert.equal(b.runId, a.runId);
  assert.equal(b.created, false);
  let run = null;
  let vars = [];
  port.watchRun(a.runId, (r) => { run = r; });
  port.watchVariants(a.runId, (v) => { vars = v; });
  flush();
  assert.equal(run.insightsStatus, 'ok');
  // 2026-12-08: analyze 廃止。最初から insights [] / ok・費用 0、retry(analyze) は積まずに成功（サーバと同じ）
  assert.deepEqual(run.insights, []);
  assert.equal(run.spentJpy, 0);
  assert.deepEqual((await port.retry({ runId: a.runId, target: 'analyze' })).variants, []);
  await assert.rejects(port.submitHearing({ runId: a.runId, answers: {} }), (e) => presentErrorFrom(e).code === 'bad-answers');
  let all = {};
  for (const qq of PRESENT_QUESTIONS) if (qq.required) all = setChoices(all, qq, [qq.options[0].label]);
  await port.submitHearing({ runId: a.runId, answers: hearingReady(all) });
  flush();
  assert.equal(run.state, 'ready');
  const s = summarizeVariants(vars);
  assert.deepEqual([s.ready, s.failed, s.partial], [[0, 2], [1], true]);
  const r = await port.retry({ runId: a.runId, target: 'variants' });
  assert.deepEqual(r.variants, [1]);
  flush();
  assert.deepEqual(summarizeVariants(vars).ready, [0, 1, 2]);
  assert.ok(run.spentJpy > 0);
  await port.remove({ runId: a.runId });
  assert.equal(run, null);
  await assert.rejects(port.remove({ runId: a.runId }), (e) => presentErrorFrom(e).code === 'not-found');
});

test('0.57.4: Before はパソコン幅（1280px）で描いて欄の幅に縮小する（狭い欄でスマホ用レイアウトにしない）', async () => {
  const { beforeFrameScale, BEFORE_DESKTOP_WIDTH } = await importTsxSource('export { beforeFrameScale, BEFORE_DESKTOP_WIDTH } from "@/features/present/live/LiveFrame";');
  assert.equal(BEFORE_DESKTOP_WIDTH, 1280);
  assert.deepEqual(beforeFrameScale(640), { width: 1280, scale: 0.5 }, '狭い欄は 1280px で描いて縮小');
  assert.deepEqual(beforeFrameScale(1600), { width: 1600, scale: 1 }, '広い欄（全画面）は等倍で欄いっぱい');
  assert.deepEqual(beforeFrameScale(0), { width: 1280, scale: 1 }, '測る前');
  const src = read('src/features/present/live/LiveFrame.tsx');
  assert.match(src, /new ResizeObserver\(measure\)/);
  assert.match(src, /transformOrigin: '0 0'/);
});

// ---- 2026-12-10 ビフォーアフターの改善ポイント（AI を呼ばない。run の保存済みの値だけ） ----
const ptsRun = (o = {}) => ({
  kind: 'renewal',
  answers: { 'd1-impression': { choices: ['warm', 'bright', 'friendly'] }, 'd3-imagery': { choices: ['photo'] } },
  brief: { mustKeep: ['求人検索', 'LINE応募'], brandColor: null },
  siteStyle: { bg: '#FFFFFF', text: '#222222', primary: '#044099', accent: null, fontKind: 'sans' },
  designPick: { primaryColor: '#4FB3E8', styleNote: null },
  ...o,
});
const byLabel = (pts) => Object.fromEntries(pts.map((p) => [p.label, p.text]));

test('改善ポイント: リニューアルの案1/2/3。構成は案ごとに違い、案1 は構成を変えたと書かない・色は今の色から選んだ色へ', () => {
  const [p1, p2, p3] = [0, 1, 2].map((i) => byLabel(improvementPoints(ptsRun(), i)));
  assert.match(p1['構成'], /残し/);
  assert.doesNotMatch(p1['構成'], /組み替え|作り直す/);
  assert.match(p2['構成'], /組み替える/);
  assert.match(p3['構成'], /大胆/);
  assert.equal(p1['色'], '今の #044099 から 水色 #4FB3E8 を軸に、明るく軽い背景');
  assert.match(p2['色'], /補色/);
  assert.match(p3['色'], /パステル/);
  for (const p of [p1, p2, p3]) {
    assert.equal(p['印象'], 'あたたかい・明るい・親しみ');
    assert.equal(p['写真・イラスト'], '実写中心');
    assert.equal(p['必ず残す'], '求人検索・LINE応募');
  }
  for (const i of [0, 1, 2]) assert.ok(improvementPoints(ptsRun(), i).length <= 6);
});

test('改善ポイント: 材料が無い項目は出さない・今の色を使うとき・選んだ色が今の色と同じとき・色が取れないとき', () => {
  const bare = improvementPoints({ kind: 'renewal' }, 0);
  assert.deepEqual(bare.map((p) => p.label), ['構成', '色'], '回答・brief・色が無くても構成と色の方針だけ（色は語だけ）');
  assert.equal(byLabel(bare)['色'], '明るく軽い背景');
  const site = byLabel(improvementPoints(ptsRun({ designPick: null }), 1));
  assert.equal(site['色'], '今の色 #044099 を軸に、深い色の背景に補色のアクセント');
  const same = byLabel(improvementPoints(ptsRun({ designPick: { primaryColor: '#044099', styleNote: null } }), 0));
  assert.equal(same['色'], '#044099 を軸に、明るく軽い背景', '同じ色なら「今の A から A へ」と書かない');
  const bad = improvementPoints(ptsRun({ designPick: { primaryColor: 'red' }, siteStyle: { primary: 'x' } }), 0);
  assert.equal(byLabel(bad)['色'], '明るく軽い背景', '形が違う値は使わない');
  const longKeep = byLabel(improvementPoints(ptsRun({ brief: { mustKeep: ['あ'.repeat(30), '', 'b', 'c', 'd', 'e'] } }), 0))['必ず残す'];
  assert.equal(longKeep, `${'あ'.repeat(20)}…・b・c・d`, '空は除き・4 件まで・1 件 20 字');
});

test('改善ポイント: 新設は参考サイト基準の文言（「今の」を使わない）・見出しも変わる', () => {
  const run = ptsRun({ kind: 'new', designPick: null, brief: { mustKeep: ['料金表'] } });
  const pts = [0, 1, 2].map((i) => improvementPoints(run, i));
  for (const list of pts) for (const p of list) assert.doesNotMatch(p.text, /今の/);
  assert.match(byLabel(pts[0])['構成'], /参考サイト/);
  assert.equal(byLabel(pts[0])['色'], '参考サイトの色 #044099 を軸に、明るく軽い背景');
  assert.equal(byLabel(pts[0])['載せる情報'], '料金表');
  assert.equal(improvementTitle('new'), 'この案のポイント');
  assert.equal(improvementTitle('renewal'), '改善ポイント');
});

test('改善ポイント: ビフォーアフターの画面に配線されている（案の選択で切り替わる・PDF の入力は変えない）', () => {
  const src = read('src/features/present/live/LiveSteps.tsx');
  assert.match(src, /improvementPoints\(run, chosen\)/);
  assert.match(src, /<ImprovementList kind=/);
  assert.doesNotMatch(read('src/features/present/live/presentLiveModel.ts').split('export function buildPdfInput')[1].split(/\r?\n}\r?\n/)[0], /improvementPoints/);
});

test('2026-12-10 改善ポイントの「狙い」: r1 の行動と r2 の困りごとから 1 行（その他は出さない）', async () => {
  const { improvementAim, improvementPoints } = await import('../../src/features/present/live/presentLiveModel.ts');
  const a = (r1, r2) => ({ 'r1-action': { choices: r1 }, 'r2-pain': { choices: r2 } });
  assert.equal(improvementAim({ kind: 'renewal', answers: a(['apply'], ['dated']) }), '古く見える印象を解消し、応募を増やす');
  assert.equal(improvementAim({ kind: 'renewal', answers: a(['contact'], ['hard-to-find', 'mobile', 'dated']) }), '探しにくさ・スマホでの見づらさを解消し、問い合わせを増やす');
  assert.equal(improvementAim({ kind: 'renewal', answers: a(['other'], ['other']) }), null);
  assert.equal(improvementAim({ kind: 'renewal', answers: a(['apply'], []) }), '応募を増やす');
  assert.equal(improvementAim({ kind: 'new', answers: a(['reserve'], ['awareness', 'more-actions', 'trust']) }), '知ってもらう・信頼を伝えることで、予約を増やす');
  assert.equal(improvementAim({ kind: 'renewal' }), null);
  const pts = improvementPoints({ kind: 'renewal', answers: a(['apply'], ['dated']) }, 1);
  assert.equal(pts[0].label, '狙い');
  assert.equal(pts[1].label, '構成');
});
