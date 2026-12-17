// 0.63.0 新設サイト（PLAN_0.63.0_NEW_SITE §4.4）の画面: 判定（presentLiveModel）・PDF のファイル名・見本の通信口・描画。
// 契約（validateNewSiteInput 等）そのものの境界は presentNewSite.test.mjs。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NEW_SITE_ERROR_TEXT, START_KIND_TEXT, LIVE_STEP_LABEL, buildPdfInput, checkNewSiteForm, emptyNewSiteForm, hearingReady, infoExcerpt, missingRequired, newSiteInfoLength, composeNewSiteInfo, newSiteInfoPartsLength, NEW_SITE_INFO_FIELDS,
  newSiteOf, newSiteTitle, presentErrorFrom, questionsOf, referenceLink, referencesLoadedText, runLabel, setChoices, showNoStyleNote,
} from '../../src/features/present/live/presentLiveModel.ts';
import { presentPdfFileName } from '../../src/features/present/live/pdf/presentPdfDoc.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { PRESENT_D2_NO_STYLE_NOTE, PRESENT_NEW_SITE_INFO_NOTICE, PRESENT_QUESTIONS, presentQuestionsFor } from '../../src/shared/ai/presentContract.ts';
import { importTsxSource } from './tsxBundle.mjs';

const INFO = '看護師の求人。日勤のみ・駅から徒歩5分。教育制度が整っています。';
const NS = (o = {}) => ({
  siteType: 'recruit', info: INFO, styleFound: true,
  references: [{ host: 'a.example', url: 'https://a.example/', ok: true }, { host: 'b.example', url: 'https://b.example/x', ok: false }],
  ...o,
});
const allRequired = (kind) => {
  let a = {};
  for (const q of presentQuestionsFor(kind)) if (q.required) a = setChoices(a, q, [q.options[0].label]);
  return a;
};

test('0.63.0 呼び名: 新設は「新設・{種類}」・リニューアルはホスト名（AC10）', () => {
  assert.equal(runLabel({ kind: 'new', newSite: NS(), targetHost: null }), '新設・採用');
  assert.equal(runLabel({ kind: 'new', newSite: NS({ siteType: 'brand' }), targetHost: null }), '新設・ブランド・会社紹介');
  assert.equal(runLabel({ kind: 'new', newSite: null, targetHost: null }), '新設', '種類が読めなければ「新設」');
  assert.equal(runLabel({ targetHost: 'ex.example' }), 'ex.example', 'kind が無い run はリニューアル');
  assert.equal(runLabel({ kind: 'renewal', targetHost: null }), null);
  assert.equal(newSiteTitle(NS({ siteType: 'store' })), '新設・店舗・施設');
  assert.equal(LIVE_STEP_LABEL.url, 'サイトの入力', '①はリニューアル・新設の両方');
  assert.deepEqual(Object.keys(START_KIND_TEXT), ['renewal', 'new']);
  assert.match(`${START_KIND_TEXT.renewal.title}（${START_KIND_TEXT.renewal.sub}）`, /^リニューアル（今のサイトがある）$/);
  assert.match(`${START_KIND_TEXT.new.title}（${START_KIND_TEXT.new.sub}）`, /^新設（サイトがまだない）$/);
});

test('0.63.0 newSiteOf: Firestore の値の形を確かめる（違えば null・形の悪い参考は落とす・最大 3 件）', () => {
  assert.deepEqual(newSiteOf(NS()), NS());
  assert.equal(newSiteOf(null), null);
  assert.equal(newSiteOf({ ...NS(), siteType: 'blog' }), null);
  assert.equal(newSiteOf({ ...NS(), info: 1 }), null);
  assert.equal(newSiteOf({ ...NS(), references: 'x' }), null);
  const odd = newSiteOf(NS({ references: [{ host: 'a', url: 'https://a/', ok: true }, { host: 1 }, null, { host: 'c', url: 'https://c/', ok: 'yes' }] }));
  assert.deepEqual(odd.references, [{ host: 'a', url: 'https://a/', ok: true }]);
  const many = Array.from({ length: 5 }, (_, i) => ({ host: `h${i}`, url: `https://h${i}/`, ok: true }));
  assert.equal(newSiteOf(NS({ references: many })).references.length, 3);
  assert.equal(newSiteOf(NS({ styleFound: 'true' })).styleFound, false, 'true だけを true とする');
});

test('0.63.0 参考サイト: 読めたものだけ「ページを開く」・http(s) を検査し直す・「n/m 件を読み込みました」（AC6・AC9）', () => {
  assert.equal(referenceLink({ url: 'https://a.example/p', ok: true }), 'https://a.example/p');
  assert.equal(referenceLink({ url: 'https://a.example/p', ok: false }), null);
  assert.equal(referenceLink({ url: 'javascript:alert(1)', ok: true }), null);
  assert.equal(referenceLink({ url: 'data:text/html,x', ok: true }), null);
  assert.equal(referencesLoadedText(NS().references), '参考サイト 1/2 件を読み込みました');
  assert.equal(referencesLoadedText([]), '参考サイト 0/0 件を読み込みました');
});

test('0.63.0 追加情報: 文字数は契約と同じ数え方（コードポイント・改行そろえ・trim）・冒頭 120 字', () => {
  assert.equal(newSiteInfoLength('  あ😀\r\nい\t '), 4, 'あ・😀・改行・い（😀 は 1 文字・\\r\\n は 1 文字・前後の空白は数えない）');
  assert.equal(infoExcerpt('あ'.repeat(120)), 'あ'.repeat(120));
  assert.equal(infoExcerpt('😀'.repeat(121)), `${'😀'.repeat(120)}…`, 'サロゲートの途中で切らない');
  assert.equal(infoExcerpt('  abc  '), 'abc');
});

test('0.63.0 入力の検査: 空の URL 行は送らない・理由ごとの日本語（AC2〜AC4）', () => {
  const f = emptyNewSiteForm();
  assert.equal(f.references.length, 3);
  assert.equal(checkNewSiteForm(f).reason, 'site-type');
  assert.equal(checkNewSiteForm({ ...f, siteType: 'recruit' }).reason, 'refs-count');
  const P = (job = INFO, service = '', company = '') => ({ job, service, company });
  assert.equal(checkNewSiteForm({ ...f, siteType: 'recruit', references: ['https://a.example', 'ftp://x.example', 'https://c.example'], infoParts: P() }).reason, 'url-invalid');
  assert.equal(checkNewSiteForm({ ...f, siteType: 'recruit', references: ['https://A.example', 'https://a.example/', 'https://c.example'], infoParts: P() }).reason, 'url-duplicate');
  assert.equal(checkNewSiteForm({ ...f, siteType: 'recruit', references: ['https://a.example', 'https://b.example', 'https://c.example'], infoParts: P('短い') }).reason, 'info-length');
  // 3 件ちょうど（2026-12-08 ユーザー指示）: 1 行でも空なら refs-count
  assert.equal(checkNewSiteForm({ ...f, siteType: 'recruit', references: ['https://a.example', '', 'https://c.example'], infoParts: P() }).reason, 'refs-count');
  const ok = checkNewSiteForm({ siteType: 'recruit', references: [' https://a.example ', 'https://b.example', 'https://c.example'], infoParts: P(` ${INFO} `) });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { siteType: 'recruit', references: ['https://a.example/', 'https://b.example/', 'https://c.example/'], info: `【求人概要】\n${INFO}` });
  // 旧い種類は新しい入力で選べない
  assert.equal(checkNewSiteForm({ ...f, siteType: 'brand', references: ['https://a.example', 'https://b.example', 'https://c.example'], infoParts: P() }).reason, 'site-type');
  for (const reason of ['shape', 'site-type', 'refs-count', 'url-invalid', 'url-duplicate', 'info-length', 'control-char']) {
    assert.ok(NEW_SITE_ERROR_TEXT[reason] && !/[a-z]-[a-z]/.test(NEW_SITE_ERROR_TEXT[reason]), reason);
  }
  assert.match(NEW_SITE_ERROR_TEXT['info-length'], /20〜4,000文字/);
});

test('2026-12-15 追加情報の 3 欄: 見出し付きで 1 つの info にまとめる・空の欄は出さない・20 文字は見出しを除いた合計・上限は見出し込みで契約が判定', () => {
  assert.deepEqual(NEW_SITE_INFO_FIELDS.map((x) => x.label), ['求人概要', 'サービスの特徴', '会社の特徴']);
  const f = { ...emptyNewSiteForm(), siteType: 'corporate', references: ['https://a.example', 'https://b.example', 'https://c.example'] };
  assert.deepEqual(f.infoParts, emptyNewSiteForm().infoParts, '最初は 3 欄とも空');
  assert.equal(composeNewSiteInfo({ job: '', service: '', company: '' }), '');
  assert.equal(composeNewSiteInfo({ job: ' 看護師\r\n日勤 ', service: '\t', company: '創業50年' }), '【求人概要】\n看護師\n日勤\n\n【会社の特徴】\n創業50年');
  // 1 欄だけでもよい（どの欄も単独では必須にしない）
  for (const key of ['job', 'service', 'company']) {
    const parts = { job: '', service: '', company: '', [key]: 'あ'.repeat(20) };
    assert.equal(checkNewSiteForm({ ...f, infoParts: parts }).ok, true, key);
  }
  // 合計で数える（10 + 10 = 20 は通る・19 は通らない。見出しの文字では届かない）
  assert.equal(checkNewSiteForm({ ...f, infoParts: { job: 'あ'.repeat(10), service: 'い'.repeat(10), company: '' } }).ok, true);
  assert.equal(checkNewSiteForm({ ...f, infoParts: { job: 'あ'.repeat(10), service: 'い'.repeat(9), company: '' } }).reason, 'info-length');
  assert.equal(newSiteInfoPartsLength({ job: ' あ😀 ', service: '', company: 'い' }), 3);
  // 上限は送る info（見出し込み）で 4,000
  assert.equal(checkNewSiteForm({ ...f, infoParts: { job: 'あ'.repeat(3993), service: '', company: '' } }).ok, true, '【求人概要】\n の 7 字＋3,993 = 4,000');
  assert.equal(checkNewSiteForm({ ...f, infoParts: { job: 'あ'.repeat(3994), service: '', company: '' } }).reason, 'info-length');
  assert.equal(checkNewSiteForm({ ...f, infoParts: { job: `${'あ'.repeat(20)}\u0007`, service: '', company: '' } }).reason, 'control-char');
});

test('0.63.0 ヒアリング: kind の設問（新設は r2・d2 が違う）・d2 の補足は新設で色が取れなかった run だけ（AC7）', () => {
  const r2 = questionsOf('requirements', 'new').find((q) => q.id === 'r2-pain');
  assert.deepEqual(r2.options.map((o) => o.id), ['awareness', 'more-actions', 'trust', 'mobile', 'other']);
  assert.equal(questionsOf('design', 'new').find((q) => q.id === 'd2-color').text, '参考サイトの色に寄せますか？');
  assert.deepEqual(questionsOf('requirements'), PRESENT_QUESTIONS.filter((q) => q.group === 'requirements'), '既定はリニューアル');
  const newAll = allRequired('new');
  assert.ok(hearingReady(newAll, 'new'));
  assert.equal(hearingReady(newAll, 'renewal'), null, 'awareness はリニューアルの r2 に無い');
  assert.equal(missingRequired(newAll, 'new'), 0);
  const d2 = { id: 'd2-color' };
  assert.equal(showNoStyleNote(d2, { kind: 'new', newSite: NS({ styleFound: false }) }), true);
  assert.equal(showNoStyleNote(d2, { kind: 'new', newSite: NS() }), false);
  assert.equal(showNoStyleNote({ id: 'd1-impression' }, { kind: 'new', newSite: NS({ styleFound: false }) }), false);
  assert.equal(showNoStyleNote(d2, { targetHost: 'x', newSite: NS({ styleFound: false }) }), false, 'リニューアルには出さない');
});

test('0.63.0 PDF のファイル名: 新設は ライブ提案_新設-{種類}_{日付}.pdf・リニューアルは今まで通り（AC10）', () => {
  const t = Date.UTC(2026, 11, 8, 3);
  assert.equal(presentPdfFileName({ kind: 'new', siteType: 'recruit', targetHost: null, createdAt: t }), 'ライブ提案_新設-採用_2026-12-08.pdf');
  assert.equal(presentPdfFileName({ kind: 'new', siteType: 'product', targetHost: null, createdAt: t }), 'ライブ提案_新設-製品・サービス・ブランド_2026-12-08.pdf');
  assert.equal(presentPdfFileName({ kind: 'new', siteType: null, targetHost: null, createdAt: t }), 'ライブ提案_新設_2026-12-08.pdf');
  assert.equal(presentPdfFileName({ targetHost: 'ex.example', createdAt: t }), 'ライブ提案_ex.example_2026-12-08.pdf');
  const after = { beforeHtml: null, beforeImages: null, device: 'desktop' };
  const pin = buildPdfInput({ kind: 'new', newSite: NS({ siteType: 'store' }), targetHost: null, createdAt: t }, [], {}, after);
  assert.equal(pin.kind, 'new');
  assert.equal(pin.siteType, 'store');
  assert.equal(presentPdfFileName(pin), 'ライブ提案_新設-店舗・施設_2026-12-08.pdf');
  const ren = buildPdfInput({ targetHost: 'ex.example', createdAt: t }, [], {}, after);
  assert.equal('kind' in ren, false, 'リニューアルの入力の形は変えない');
  assert.equal('siteType' in ren, false);
});

test('0.63.0 見本の通信口: 新設で開始 → kind new・参考の読めた/読めない・styleFound → 新設の設問で送れる → 3 案', async () => {
  const q = [];
  const flush = () => { while (q.length) q.shift()(); };
  const port = createMockPresentPort({ schedule: (fn) => q.push(fn), now: () => 1_000 });
  const ns = (references, info = INFO) => ({ siteType: 'recruit', references, info });
  await assert.rejects(port.start({ requestId: 'req100001', url: null, newSite: ns(['https://unreachable.example/', 'https://x.unreachable.example/', 'https://y.unreachable.example/']) }), (e) => presentErrorFrom(e).code === 'refs-unreachable');
  await assert.rejects(port.start({ requestId: 'req100002', url: null, newSite: ns(['https://a.example/', 'https://b.example/', 'https://c.example/'], '短い') }), (e) => presentErrorFrom(e).code === 'bad-request');
  await assert.rejects(port.start({ requestId: 'req100003', url: 'https://a.example/', newSite: ns(['https://a.example/', 'https://b.example/', 'https://c.example/']) }), (e) => presentErrorFrom(e).code === 'bad-request');
  const a = await port.start({ requestId: 'req100004', url: null, newSite: ns(['https://a.example/p?q=1#f', 'https://unreachable.example/', 'https://unreachable2.example/']) });
  let run = null;
  let vars = [];
  port.watchRun(a.runId, (r) => { run = r; });
  port.watchVariants(a.runId, (v) => { vars = v; });
  flush();
  assert.equal(run.kind, 'new');
  assert.equal(run.targetHost, null);
  assert.deepEqual(run.newSite.references, [{ host: 'a.example', url: 'https://a.example/p', ok: true }, { host: 'unreachable.example', url: 'https://unreachable.example/', ok: false }, { host: 'unreachable2.example', url: 'https://unreachable2.example/', ok: false }]);
  assert.equal(run.newSite.styleFound, true);
  assert.equal(await port.loadBefore(a.runId), null, '新設に Before は無い');
  // 2026-12-08 analyze 廃止（main）: 新設でも retry(analyze) は積まずに ok で閉じる
  assert.deepEqual((await port.retry({ runId: a.runId, target: 'analyze' })).variants, []);
  assert.equal(run.insightsStatus, 'ok');
  await assert.rejects(port.submitHearing({ runId: a.runId, answers: hearingReady(allRequired('renewal')) }), (e) => presentErrorFrom(e).code === 'bad-answers', 'リニューアルの r2 の選択肢は新設では通らない');
  await port.submitHearing({ runId: a.runId, answers: hearingReady(allRequired('new'), 'new') });
  flush();
  assert.equal(run.state, 'ready');
  assert.equal(vars.length, 3);
  const b = await port.start({ requestId: 'req100005', url: null, newSite: ns(['https://nostyle.example/', 'https://nostyle2.example/', 'https://nostyle3.example/']) });
  port.watchRun(b.runId, (r) => { run = r; });
  flush();
  assert.equal(run.newSite.styleFound, false);
  const recent = await port.listRecent('mock-admin');
  assert.equal(runLabel(recent[0]), '新設・採用');
});

test('0.63.0 描画: ①の選択・新設の入力（注意書き・文字数）・ヒアリングの左側・比較の参考サイト・最近の一覧', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { StartStep, NewSiteStep, HearingStep, BeforeAfterStep, IntroStep } = await importTsxSource(
    'export { StartStep, NewSiteStep, HearingStep, BeforeAfterStep, IntroStep } from "@/features/present/live/LiveSteps";',
  );
  const noop = () => undefined;
  const start = renderToStaticMarkup(createElement(StartStep, { busy: false, disabled: false, error: null, errorCode: null, onSubmitUrl: noop, onSubmitNew: noop }));
  assert.match(start, /リニューアル（今のサイトがある）/);
  assert.match(start, /新設（サイトがまだない）/);
  assert.match(start, /role="group" aria-label="提案の種類"/);

  const form = renderToStaticMarkup(createElement(NewSiteStep, { busy: false, disabled: false, error: null, errorCode: 'refs-unreachable', onSubmit: noop }));
  assert.ok(form.includes(PRESENT_NEW_SITE_INFO_NOTICE), '注意書き（AC4）');
  assert.match(form, /合計 0 \/ 4,000文字（20文字以上）/);
  assert.match(form, /aria-label="サイトの種類"/);
  // 2026-12-15: 種類は 5 つ（旧い「ブランド・会社紹介」「店舗・施設」は出さない）
  for (const l of ['コーポレート', '採用', '製品・サービス・ブランド', 'IR', 'その他']) assert.ok(form.includes(`>${l}<`), l);
  for (const l of ['ブランド・会社紹介', '店舗・施設']) assert.ok(!form.includes(l), l);
  assert.equal((form.match(/type="url"/g) ?? []).length, 3, 'URL は 3 行');
  assert.match(form, /参考サイトのURL（3件）<\/div><span[^>]*>[^]*?必須/, '参考サイトの見出しの横に「必須」');
  assert.equal((form.match(/>必須</g) ?? []).length, 3, '種類・参考サイト・追加情報の見出しに「必須」');
  // 追加情報は最初から 3 欄（見出し付き・複数行）
  for (const l of ['求人概要', 'サービスの特徴', '会社の特徴']) assert.match(form, new RegExp(`<label[^>]*>${l}</label>`), l);
  assert.equal((form.match(/<textarea/g) ?? []).length >= 3, true, '3 欄とも複数行');
  assert.doesNotMatch(form, /追加情報（必須）/);
  assert.match(form, /aria-invalid="true"/, 'refs-unreachable のとき URL の欄を赤くする');

  const run = { id: 'r1', kind: 'new', targetHost: null, outline: null, insights: [], insightsStatus: 'ok', newSite: NS({ styleFound: false, info: 'あ'.repeat(130) }), brief: null, createdAt: 0 };
  const h = renderToStaticMarkup(createElement(HearingStep, { run, beforeHtml: null, pageUrl: null, answers: {}, onChange: noop, canSubmit: false, busy: false, onSubmit: noop, error: null }));
  assert.match(h, /新設・採用/);
  assert.match(h, /参考サイト 1\/2 件を読み込みました/);
  assert.match(h, /<a[^>]*href="https:\/\/a.example\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*aria-label="a.example のページを開く（新しいタブ）"/);
  assert.doesNotMatch(h, /href="https:\/\/b.example/, '読めなかった参考は開かない');
  assert.match(h, /読み込めませんでした/);
  assert.ok(h.includes(`${'あ'.repeat(120)}…`), '追加情報は冒頭 120 字');
  assert.doesNotMatch(h, /現在のページ|<iframe/, '新設に今のページは無い');
  assert.ok(h.includes(PRESENT_D2_NO_STYLE_NOTE), 'd2 の補足');
  assert.match(h, /新しいサイトで実現したいことは？/);
  assert.match(h, /あと 9 問/);

  const ba = renderToStaticMarkup(createElement(BeforeAfterStep, { run, beforeHtml: null, variants: [], shots: {}, chosen: null, ready: [], onChoose: noop }));
  // 2026-12-17 ユーザー: 新設は切り替え（左右比較／スライダー／新デザイン）を出さず、新デザインだけ
  assert.match(ba, /新しいデザインのご提案/);
  assert.doesNotMatch(ba, /比較の表示|左右比較|スライダー|参考サイトを全画面で見る/);
  assert.doesNotMatch(ba, /現在のページ|<iframe/);

  const intro = renderToStaticMarkup(createElement(IntroStep, { recent: [{ ...run, state: 'ready', createdAt: Date.UTC(2026, 11, 8) }], disabled: false, onStart: noop, onOpen: noop }));
  assert.match(intro, /新設・採用・/);
  assert.doesNotMatch(intro, /URLなし/);
});

test('2026-12-17 ユーザー: 全画面では ①〜④ の番号を出さない（素の HTML を渡す）', () => {
  const steps = readFileSync(new URL('../../src/features/present/live/LiveSteps.tsx', import.meta.url), 'utf8');
  assert.match(steps, /const fullView = full === chosen \? viewPlain : fullOwn;/);
  assert.match(steps, /const fullMView = full === chosen \? mViewPlain : fullMOwn;/);
  assert.doesNotMatch(steps, /viewFixed/);
});
