// 2026-12-08 ユーザー決定: デザイン案を作った後に回答を変えて作り直さない（案内だけ）。
// サーバは違う回答を answers-locked（古い画面の bad-state と分ける）・同じ回答は何もしない。見本の通信口も同じ。
// /present の「デザインヒアリング」のスライドはライブ提案と連動しない見本である旨を出す
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIVE_TEXT, hearingReady, presentErrorFrom, setChoices } from '../../src/features/present/live/presentLiveModel.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { PRESENT_ERROR_CODES, PRESENT_QUESTIONS, presentErrorMessage } from '../../src/shared/ai/presentContract.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('契約: answers-locked の文言（bad-state とは別）', () => {
  assert.ok(PRESENT_ERROR_CODES.includes('answers-locked'));
  assert.equal(presentErrorMessage('answers-locked'), 'デザイン案を作り始めたあとは回答を変えられません。新しいライブ提案から始めてください。');
  assert.notEqual(presentErrorMessage('answers-locked'), presentErrorMessage('bad-state'));
  const fn = read('functions/src/ai/shared/presentContract.ts');
  assert.ok(fn.includes("'answers-locked': 'デザイン案を作り始めたあとは回答を変えられません。新しいライブ提案から始めてください。'"), 'functions の写しも同じ');
});

test('画面のエラー変換: callable の details.code が answers-locked ならそのまま', () => {
  assert.equal(presentErrorFrom({ code: 'functions/failed-precondition', details: { code: 'answers-locked' } }).code, 'answers-locked');
});

test('見本の通信口: 案を作り始めた後（生成中・失敗・完成）、同じ回答は同じ gen（何もしない）・違う回答は answers-locked', async () => {
  const q = [];
  const flush = () => { while (q.length) q.shift()(); };
  const port = createMockPresentPort({ schedule: (fn) => q.push(fn), now: () => 1_000 });
  const a = await port.start({ requestId: 'req000101', url: 'https://example.com' });
  let all = {};
  for (const qq of PRESENT_QUESTIONS) if (qq.required) all = setChoices(all, qq, [qq.options[0].label]);
  const answers = hearingReady(all);
  const first = await port.submitHearing({ runId: a.runId, answers });
  // 生成中（まだ案ができていない）でも違う回答は answers-locked（文言は「作り始めたあと」）
  let other0 = {};
  for (const qq of PRESENT_QUESTIONS) if (qq.required) other0 = setChoices(other0, qq, [qq.options.at(-1).label]);
  await assert.rejects(port.submitHearing({ runId: a.runId, answers: hearingReady(other0) }), (e) => presentErrorFrom(e).code === 'answers-locked');
  flush();
  let run = null;
  port.watchRun(a.runId, (r) => { run = r; });
  flush();
  assert.equal(run.state, 'ready');
  const again = await port.submitHearing({ runId: a.runId, answers });
  assert.equal(again.gen, first.gen, '同じ回答（二重送信）は同じ gen');
  flush();
  assert.equal(run.gen, first.gen, '作り直さない');
  let other = {};
  for (const qq of PRESENT_QUESTIONS) if (qq.required) other = setChoices(other, qq, [qq.options.at(-1).label]);
  await assert.rejects(port.submitHearing({ runId: a.runId, answers: hearingReady(other) }), (e) => presentErrorFrom(e).code === 'answers-locked');
});

test('ビフォーアフター: 案ボタンの下に作り直しの案内（新しいライブ提案から）', async () => {
  assert.equal(LIVE_TEXT.remakeNote, '回答を変えたいときは「新しいライブ提案」から始めてください（この提案の案は残ります）');
  const steps = read('src/features/present/live/LiveSteps.tsx');
  const ba = steps.slice(steps.indexOf('export function BeforeAfterStep('), steps.indexOf('/* ⑥ PDF'));
  assert.ok(ba.indexOf('<VariantButtons') < ba.indexOf('LIVE_TEXT.remakeNote'), '案ボタンの後');
  assert.match(ba, /<Typography variant="caption" sx=\{\{ display: 'block', mt: 1, color: c\.muted \}\}>\{LIVE_TEXT\.remakeNote\}<\/Typography>/);
  assert.match(steps, />新しいライブ提案<\/Button>/, '案内の語と同じボタンがおわりにある');
});

test('/present の「デザインヒアリング」は見本（ライブ提案とは連動しない）と eyebrow に出す・見出しの構成は同じ', () => {
  const page = read('src/features/present/PresentPage.tsx');
  assert.match(page, /<SlideFrame eyebrow="④ 制作 — デザインヒアリング ｜ サンプル（ライブ提案とは連動しません）" title="貴社ブランドのデザインを整理"/);
});
