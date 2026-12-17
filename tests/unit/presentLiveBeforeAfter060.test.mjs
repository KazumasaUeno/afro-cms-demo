// 0.60.0 C1: ④ 3 案の一覧の段をなくし、Before/After だけにする（docs/design/PLAN_0.60.0_WOW.md §5.4・§11.1 T-C-1〜T-C-5・§16 UI M1〜M4・lead F3）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LIVE_STEPS, LIVE_STEP_LABEL, initialLiveState, liveReducer, stepForRunState, summarizeVariants, buildPdfInput,
  firstChoosable, autoChooseTarget, variantButtonState, variantButtonLabel, checkMemoOf,
} from '../../src/features/present/live/presentLiveModel.ts';
import { importTsxSource } from './tsxBundle.mjs';

// Windows の autocrlf=true で作業ツリーが CRLF でも同じ判定（0.60.0 統合）
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const noop = () => undefined;
const base = { by: 'u', expireAt: 9, attempt: 0, errorCode: null, execToken: null, leaseUntil: null, html: null, screenshot: null, checkStatus: 'ok', check: { reflects: 'ok', concerns: [], unknownFacts: [] } };
const V = (index, o = {}) => ({ ...base, index, status: 'ready', ...o });
const run = { targetHost: 'ex.example', outline: { title: 'T', headings: [], nav: [], body: '' }, brief: { directions: ['今の面影を残して整える', '色を残して構成を変える', '大胆に変える'] } };

async function renderBA(props) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep } = await importTsxSource('export { BeforeAfterStep } from "@/features/present/live/LiveSteps";');
  return renderToStaticMarkup(createElement(BeforeAfterStep, { run, beforeHtml: null, shots: {}, onChoose: noop, ...props }));
}
/** 案ボタン（role=group「比べる案」の中の button）を順に取り出す */
const variantButtons = (html) => {
  const g = /<div[^>]*role="group"[^>]*aria-label="比べる案"[^>]*>([\s\S]*?)<\/div>/.exec(html);
  assert.ok(g, '案ボタンの group');
  // 0.71.0: カードは PLAN 番号・役割名・サムネイルも持つので、案のラベル（「案2 作成中」など）は data-label から読む。カードの順・状態・aria-pressed を確かめる意図は同じ
  return [...g[1].matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ attrs: m[1], text: /data-label="([^"]*)"/.exec(m[1])?.[1] ?? '' }));
};

test('T-C-1: LIVE_STEPS に designs が無い・ready は beforeAfter・run の前進も beforeAfter', () => {
  assert.ok(!LIVE_STEPS.includes('designs'));
  assert.deepEqual([...LIVE_STEPS], ['intro', 'url', 'hearing', 'generating', 'beforeAfter', 'closing']);
  assert.equal(LIVE_STEP_LABEL.designs, undefined);
  assert.equal(stepForRunState('ready'), 'beforeAfter');
  const s = liveReducer({ ...initialLiveState, step: 'generating', runId: 'run00001' }, { type: 'run', run: { state: 'ready' } });
  assert.equal(s.step, 'beforeAfter');
  assert.equal(liveReducer({ ...initialLiveState }, { type: 'reopen', runId: 'run00002', state: 'ready' }).step, 'beforeAfter');
});

test('T-C-2: 案1/2/3 のボタンは 3 つ・同じ順・作成中/失敗は disabled で文字つき・選択中に aria-pressed', async () => {
  const variants = [V(0), V(1, { status: 'generating', checkStatus: 'pending', check: null }), V(2, { status: 'failed', errorCode: 'stitch-failed', checkStatus: 'pending', check: null })];
  const html = await renderBA({ variants, chosen: 0, ready: [0] });
  const bs = variantButtons(html);
  assert.deepEqual(bs.map((b) => b.text), ['案1', '案2 作成中', '案3 失敗']);
  assert.match(bs[0].attrs, /aria-pressed="true"/);
  assert.doesNotMatch(bs[0].attrs, /disabled/);
  for (const b of bs.slice(1)) { assert.match(b.attrs, /disabled/); assert.match(b.attrs, /aria-pressed="false"/); }
  // 選んでいる案を変えても順と位置は同じ
  const all = [V(0), V(1), V(2)];
  const h2 = await renderBA({ variants: all, chosen: 2, ready: [0, 1, 2] });
  const b2 = variantButtons(h2);
  assert.deepEqual(b2.map((b) => b.text), ['案1', '案2', '案3']);
  assert.deepEqual(b2.map((b) => /aria-pressed="true"/.test(b.attrs)), [false, false, true]);
  assert.equal(variantButtonState(1, { ready: [0], failed: [2] }), 'pending');
  assert.equal(variantButtonLabel(2, 'failed'), '案3 失敗');
});

test('T-C-2: 失敗のときだけ 1 行で「作り直す」・partial は「残りを作り直す」・「3案に戻る」は無い・作り直しは retry へ届く', async () => {
  const ok = await renderBA({ variants: [V(0), V(1), V(2)], chosen: 0, ready: [0, 1, 2], canRetry: true, onRetryVariants: noop });
  assert.doesNotMatch(ok, /作り直す/, '全部できたら出さない');
  const pending = [V(0), V(1, { status: 'generating' }), V(2, { status: 'failed', errorCode: 'stitch-failed' })];
  const h1 = await renderBA({ variants: pending, chosen: 0, ready: [0], canRetry: true, onRetryVariants: noop });
  assert.match(h1, />作り直す<\/button>/);
  assert.doesNotMatch(h1, /残りを作り直す/);
  assert.match(h1, /案3: /, '失敗の文言');
  const partial = [V(0), V(1, { status: 'failed', errorCode: 'stitch-failed' }), V(2, { status: 'failed', errorCode: 'stitch-failed' })];
  const h2 = await renderBA({ variants: partial, chosen: 0, ready: [0], canRetry: true, onRetryVariants: noop });
  assert.match(h2, />残りを作り直す<\/button>/);
  assert.equal((h2.match(/作り直す<\/button>/g) ?? []).length, 1, '1 行だけ');
  for (const h of [ok, h1, h2]) assert.doesNotMatch(h, /3案に戻る/);
  const page = read('src/features/present/live/LivePresentPage.tsx');
  assert.match(page, /canRetry=\{generatable\} onRetryVariants=\{\(\) => retry\('variants'\)\}/, 'Before/After から作り直せる');
  assert.match(page, /onRetryVariants=\{\(\) => retry\('variants'\)\} onShow=/, '生成中の段の作り直しも残る');
});

test('T-C-2（2026-12-08 改2）: directions は見出しのすぐ下に大きめで全文（案で切り替わる）。After の枠の中には出さない・枠の高さ（md 520）は変えない', async () => {
  const html = await renderBA({ variants: [V(0), V(1)], chosen: 1, ready: [0, 1] });
  assert.match(html, /After：案2/);
  // 見出し（h2）の直後の lead に選んだ案の説明が 1 回だけ出る
  const h2 = html.indexOf('今のページと、新しいデザインを並べて</h2>');
  const desc = html.indexOf('data-testid="ba-direction"');
  const pill = html.indexOf('After：案2');
  // user 12-17: mock layout — direction はコメント枠の見出し（案ボタンの下）へ移した。見出し(h2)より下・After の枠より上は同じ
  assert.ok(h2 > 0 && desc > h2 && desc > html.indexOf('比べる案'), '説明は見出しの下・案ボタンの下のコメント枠');
  assert.ok(desc < pill, 'After の枠より上');
  assert.equal(html.split('色を残して構成を変える').length - 1, 1, '説明は 1 回だけ（After の枠に重複しない）');
  assert.match(html, /data-testid="ba-direction"[^>]*>色を残して構成を変える</);
  // 案を変えると説明も変わる
  const html0 = await renderBA({ variants: [V(0), V(1)], chosen: 0, ready: [0, 1] });
  assert.match(html0, /data-testid="ba-direction"[^>]*>今の面影を残して整える</);
  assert.doesNotMatch(html0, /色を残して構成を変える/);
  // 未選択・説明が空なら出さない
  assert.doesNotMatch(await renderBA({ variants: [V(0)], chosen: null, ready: [] }), /ba-direction/);
  assert.doesNotMatch(await renderBA({ variants: [V(0)], chosen: 0, ready: [0], run: { ...run, brief: { directions: ['', '', ''] } } }), /ba-direction/);
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.match(steps, /const h = \{ xs: 360, md: 520 \};/);
  assert.match(steps, /overflowWrap: 'anywhere' \}\}>\{direction\}<\/Typography>/, '長い説明は折り返す（user 12-17: コメント枠の h2）');
  assert.doesNotMatch(steps, /title=\{direction\}|\{direction\}[^\n]*noWrap|noWrap[^\n]*\{direction\}/, '省略表示に戻さない');
  // 全画面の見出しも省略しない
  assert.doesNotMatch(read('src/features/present/live/FullView.tsx'), /noWrap/);
});

test('2026-12-08: PDF の段は無い。④ に「PDFをダウンロード」（PDF の処理・失敗の文言は同じ）・主ボタンは「スライドに戻る」（2026-12-10。次へは無い）', async () => {
  assert.ok(!LIVE_STEPS.includes('pdf'));
  assert.equal(LIVE_STEP_LABEL.pdf, undefined);
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.doesNotMatch(steps, /PdfStep|提案をPDFにまとめる|PDFにまとめる/);
  const page = read('src/features/present/live/LivePresentPage.tsx');
  assert.doesNotMatch(page, /step: 'pdf'|PdfStep/);
  const ba = page.slice(page.indexOf('<BeforeAfterStep'), page.indexOf('/>', page.indexOf('<BeforeAfterStep')));
  // 2026-12-10: 「次へ」をやめ、主ボタンを「スライドに戻る」にした（おわりにへの onNext は渡さない。削除後は presentLiveModel の遷移でおわりにへ）
  assert.doesNotMatch(ba, /onNext/);
  assert.match(ba, /onSlides=\{back\}/);
  assert.match(ba, /pdf=\{\{ busy: pdfBusy \|\| s\.busy, done: s\.pdfDone, error: pdfError, errorMessage: PRESENT_PDF_ERROR_MESSAGE, canCall: callable, onPdf: pdf, onDelete: remove \}\}/);
  // 画面: PDF ボタン（案ボタンと同じ段）・スライドに戻る・保存せず削除
  let pdfCalls = 0;
  const P = (o = {}) => ({ busy: false, done: false, error: false, errorMessage: 'PDF失敗の文言', canCall: true, onPdf: () => { pdfCalls++; }, onDelete: noop, ...o });
  const html = await renderBA({ variants: [V(0), V(1)], chosen: 0, ready: [0, 1], pdf: P(), onSlides: noop });
  assert.match(html, />PDFをダウンロード<\/button>/);
  // user 12-17: mock layout — PDF ボタンはフッター（Before/After の枠より下・「スライドに戻る」より左）
  assert.ok(html.indexOf('PDFをダウンロード') > html.indexOf('Before：現在のページ') && html.indexOf('PDFをダウンロード') < html.lastIndexOf('スライドに戻る'), 'PDF はフッター');
  assert.doesNotMatch(html, />次へ/);
  assert.match(html, /MuiButton-contained[^>]*>(?:(?!<\/button>)[\s\S])*スライドに戻る<\/button>/, '主ボタン（contained）');
  assert.equal((html.match(/スライドに戻る/g) ?? []).length, 1, '重複なし');
  assert.match(html, /保存せず削除/);
  assert.doesNotMatch(html, /role="alert"/);
  // 作成中は spinner・押せない。失敗は契約の文言と「もう一度」
  const busy = await renderBA({ variants: [V(0)], chosen: 0, ready: [0], pdf: P({ busy: true }) });
  assert.match(busy, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*MuiCircularProgress(?:(?!<\/button>)[\s\S])*PDFをダウンロード<\/button>/);
  const err = await renderBA({ variants: [V(0)], chosen: 0, ready: [0], pdf: P({ error: true }) });
  assert.match(err, /role="alert"[\s\S]*PDF失敗の文言[\s\S]*もう一度/);
  // PDF 後は「提案データを削除して終了」
  assert.match(await renderBA({ variants: [V(0)], chosen: 0, ready: [0], pdf: P({ done: true }) }), /提案データを削除して終了/);
  // 出せる案が無ければ PDF は押せない
  assert.match(await renderBA({ variants: [V(0, { status: 'generating' })], chosen: null, ready: [], pdf: P() }), /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*PDFをダウンロード<\/button>/);
  // pdf を渡さない描画（見本など）では出さない
  assert.doesNotMatch(await renderBA({ variants: [V(0)], chosen: 0, ready: [0] }), /PDFをダウンロード|保存せず削除/);
  // reducer: ④ → おわりに。run は残す（削除しない）
  const next = liveReducer({ ...initialLiveState, step: 'beforeAfter', runId: 'run00001', chosen: 0 }, { type: 'go', step: 'closing' });
  assert.equal(next.step, 'closing');
  assert.equal(next.runId, 'run00001', '削除しない（run は残す）');
  // 開き直し: どの状態からも pdf の段には出ない
  for (const st of ['fetched', 'hearing', 'generating', 'failed', 'ready', 'deleting']) assert.notEqual(liveReducer(initialLiveState, { type: 'reopen', runId: 'run00002', state: st }).step, 'pdf');
});

test('T-C-3: firstChoosable は無効なときだけ動かす（有効な選択から飛ばない）', () => {
  assert.equal(firstChoosable(null, [1, 2]), 1);
  assert.equal(firstChoosable(0, [1, 2]), 1, '選んだ案が失敗・作成中なら最初にできた案');
  assert.equal(firstChoosable(2, [0, 1, 2]), 2, '選んだ案が出せるならそのまま');
  assert.equal(firstChoosable(1, [2, 1]), 1);
  assert.equal(firstChoosable(null, [2, 0]), 0, '案1→2→3 の順で最初');
  assert.equal(firstChoosable(null, []), null);
  assert.equal(firstChoosable(1, []), null);
  // 自動選択の規則（LivePresentPage の effect が使う純関数）: 失敗・作成中の選択は最初にできた案へ、有効な選択はそのまま
  assert.equal(autoChooseTarget('beforeAfter', 0, [1, 2]), 1, '選んだ案が失敗 → 最初にできた案');
  assert.equal(autoChooseTarget('beforeAfter', null, [2]), 2, '未選択 → 最初にできた案');
  assert.equal(autoChooseTarget('beforeAfter', 2, [0, 1, 2]), null, '有効な選択は動かさない');
  assert.equal(autoChooseTarget('beforeAfter', 1, []), null, '出せる案が無ければ動かさない');
  assert.equal(autoChooseTarget('closing', 0, [1]), null, '別の段では動かさない');
  // 状態遷移と合わせて: 失敗した案 → 自動選択 → 出せる案が選ばれ、そこで止まる
  let s = liveReducer({ ...initialLiveState, step: 'beforeAfter' }, { type: 'choose', index: 0 });
  s = liveReducer(s, { type: 'choose', index: autoChooseTarget(s.step, s.chosen, [2]) });
  assert.equal(s.chosen, 2);
  assert.equal(autoChooseTarget(s.step, s.chosen, [2]), null, '一度選んだら止まる（dispatch を繰り返さない）');
});

test('CR Minor（2026-12-08 改）: 「PDFをダウンロード」はできた案が 1 つでもあれば押せる（PDF は 3 案の After。選んだ案によらない）・「スライドに戻る」は作成中以外いつでも押せる', async () => {
  const P = { busy: false, done: false, error: false, errorMessage: 'x', canCall: true, onPdf: noop, onDelete: noop };
  const btn = (html, label) => new RegExp(String.raw`<button([^>]*)>(?:(?!<\/button>)[\s\S])*` + label).exec(html)?.[1] ?? '';
  assert.doesNotMatch(btn(await renderBA({ variants: [V(0)], chosen: 0, ready: [0], pdf: P }), 'PDFをダウンロード'), /disabled/);
  assert.doesNotMatch(btn(await renderBA({ variants: [V(0)], chosen: null, ready: [0], pdf: P }), 'PDFをダウンロード'), /disabled/);
  assert.match(btn(await renderBA({ variants: [V(0, { status: 'failed' })], chosen: 0, ready: [], pdf: P }), 'PDFをダウンロード'), /disabled/);
  assert.doesNotMatch(btn(await renderBA({ variants: [V(0, { status: 'failed' })], chosen: 0, ready: [], pdf: P, onSlides: noop }), 'スライドに戻る'), /disabled/);
  assert.match(btn(await renderBA({ variants: [V(0)], chosen: 0, ready: [0], pdf: { ...P, busy: true }, onSlides: noop }), 'スライドに戻る'), /disabled/);
});

test('T-C-4: AIチェックは本文に出さず「確認メモ N件」のトグル（unknownFacts > 0 で warning）→ popover で ○/△・気になる点', async () => {
  const check = { reflects: 'partial', concerns: ['見出しが長い'], unknownFacts: ['電話 03-0000'] };
  const html = await renderBA({ variants: [V(0, { check })], chosen: 0, ready: [0] });
  assert.match(html, /確認メモ 2件(?:<style[^>]*>[^<]*<\/style>)?<span[^>]*>要確認<\/span>/, 'warning は色だけでなく文字でも（CR Minor）');
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"[^>]*data-warn="true"/);
  assert.doesNotMatch(html, /要件の反映|気になる点：|入力に無い数字・連絡先：/, '本文に並べない（既定は閉じる）');
  const calm = await renderBA({ variants: [V(0, { check: { reflects: 'ok', concerns: ['x'], unknownFacts: [] } })], chosen: 0, ready: [0] });
  assert.match(calm, /確認メモ 1件/);
  assert.doesNotMatch(calm, /data-warn|要確認/);
  assert.deepEqual(checkMemoOf(V(0, { check })), { label: '確認メモ 2件', count: 2, warn: true });
  assert.equal(checkMemoOf(V(0, { checkStatus: 'pending', check: null })).count, null);
  assert.equal(checkMemoOf(V(0, { checkStatus: 'failed', check: null })).label, '確認メモ（未確認）');
  // popover の中身（CheckView）
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { CheckView } = await importTsxSource('export { CheckView } from "@/features/present/live/LiveSteps";');
  const cv = renderToStaticMarkup(createElement(CheckView, { v: V(0, { check }) }));
  assert.match(cv, /要件の反映 △/);
  assert.match(cv, /気になる点：見出しが長い/);
  assert.match(cv, /入力に無い数字・連絡先：電話 03-0000/);
  const steps = read('src/features/present/live/LiveSteps.tsx');
  assert.equal((steps.match(/<CheckView /g) ?? []).length, 1, 'CheckView は popover の中の 1 か所だけ');
  assert.match(steps, /<Popover[\s\S]*?<CheckView v=\{v\} \/>[\s\S]*?<\/Popover>/);
});

test('T-C-5（2026-12-08 改）: PDF は選んだ案によらず 3 案の After（画面と同じ材料 afterPartsOf）', () => {
  const r = { targetHost: 'example.com', createdAt: 5 };
  const input = buildPdfInput(r, [V(0), V(1)], {}, { beforeHtml: null, beforeImages: null, device: 'desktop' });
  assert.deepEqual(input.variants.map((v) => v.index), [0, 1]);
  assert.equal('chosenIndex' in input, false);
  const page = read('src/features/present/live/LivePresentPage.tsx');
  // 0.66.0: できたスマホ案も渡す（無ければ今までと同じ入力。presentBothDevices.test.mjs）
  assert.match(page, /buildPdfInput\(runView \?\? run, cur\.variants, cur\.shots, afterPartsOf\(runView \?\? run, beforeHtml\), \{ docs: cur\.mobiles, shots: cur\.mobileShots \}\)/);
});

test('lead F3: 3 案の一覧の段（designs・DesignsStep）が無い', () => {
  assert.equal(LIVE_STEPS.includes('designs'), false);
  for (const p of ['src/features/present/live/LiveSteps.tsx', 'src/features/present/live/LivePresentPage.tsx']) assert.doesNotMatch(read(p), /\bDesignsStep\b/, p);
});

test('summarizeVariants の ready は案1→2→3 の順（全画面の前後・案ボタンと同じ順）', () => {
  assert.deepEqual(summarizeVariants([V(2), V(0), V(1, { status: 'failed' })]).ready, [0, 2]);
});

// 0.60.0 受入 G5: お客様の前の画面（③ 作成中・エラー帯）に金額・費用を出さない（0.59.1 ユーザー指示。costView のテストを外したあとの回帰の網）
test('G5: 作成中の段とエラー帯は、どのエラーでも金額（¥・円・費用）を描かない', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { PRESENT_ERROR_CODES } = await import('../../src/shared/ai/presentContract.ts');
  const { ErrorBanner, GeneratingStep } = await importTsxSource('export { ErrorBanner, GeneratingStep } from "@/features/present/live/LiveSteps";');
  const MONEY = /[¥￥]|円|費用|Jpy/;
  assert.ok(PRESENT_ERROR_CODES.length >= 5);
  for (const code of PRESENT_ERROR_CODES) {
    const banner = renderToStaticMarkup(createElement(ErrorBanner, { code }));
    assert.ok(!MONEY.test(banner), `${code}: ${banner}`);
    const rows = [
      { key: 'brief', label: '要件整理', status: 'done', errorCode: null },
      { key: 'v0', label: '案1', status: 'failed', index: 0, errorCode: code },
      { key: 'v1', label: '案2', status: 'running', index: 1, errorCode: null },
      { key: 'v2', label: '案3', status: 'waiting', index: 2, errorCode: null },
    ];
    const summary = summarizeVariants([V(0, { status: 'failed', errorCode: code }), V(1, { status: 'generating' }), V(2, { status: 'queued' })]);
    const gen = renderToStaticMarkup(createElement(GeneratingStep, { rows, summary, error: createElement(ErrorBanner, { code }), canRetry: true, onRetryVariants: noop, onShow: noop }));
    assert.ok(gen.includes('作成中'), 'GeneratingStep を描いた');
    assert.ok(!MONEY.test(gen.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '')), `${code}: ${gen.slice(0, 300)}`);
  }
  // 画面のソース（コメントを除く）に費用の表示の部品が戻っていない
  for (const p of ['src/features/present/live/LiveSteps.tsx', 'src/features/present/live/LivePresentPage.tsx']) {
    const src = read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.ok(!/costView|runJpy|monthJpy|[¥￥]\s*[\d{$]|\d[\d,]*\s*円|\}\s*円/.test(src), p);
  }
});

// 2026-12-10 リハーサル F4: LLM の説明が「案1:」で始まっても「案1：案1:…」と二重にしない
test('F4: cleanDirection は先頭の「案N」ラベルだけを取る', async () => {
  const { cleanDirection, cleanDirections } = await import('../../src/features/present/live/presentLiveModel.ts');
  assert.equal(cleanDirection('案1: 今の面影を残す'), '今の面影を残す');
  assert.equal(cleanDirection('案1：今の面影を残す'), '今の面影を残す');
  assert.equal(cleanDirection('案 2 - 色を残す'), '色を残す');
  assert.equal(cleanDirection('　案３－大胆に'), '大胆に');
  assert.equal(cleanDirection('今の面影を残す'), '今の面影を残す');
  assert.equal(cleanDirection('提案1の方向で'), '提案1の方向で', '文中・語頭以外の「案」は触らない');
  assert.equal(cleanDirection('案1:'), '案1:', '取ると空になるなら元の文字');
  assert.equal(cleanDirection('【案2】構成を変える'), '構成を変える');
  assert.equal(cleanDirection('案1は今の面影を残す'), '案1は今の面影を残す', '区切りが無い「案1は…」は文の一部');
  assert.equal(cleanDirection('案1の方向で整える'), '案1の方向で整える');
  assert.equal(cleanDirection('案1、大胆に'), '大胆に');
  assert.deepEqual(cleanDirections(undefined), []);
});
test('F4: 説明の読み口は画面（LiveSteps）も PDF も正規化済み', async () => {
  // After の見出し（FullView の title）は LiveSteps 内の state なので、読み口が正規化済みかをソースで固定する
  assert.match(read('src/features/present/live/LiveSteps.tsx'), /const directions = cleanDirections\(run\.brief\?\.directions\)/);
  const { buildPdfInput } = await import('../../src/features/present/live/presentLiveModel.ts');
  const out = buildPdfInput({ targetHost: 'ex.example', createdAt: 1, kind: 'renewal', brief: { directions: ['案1: 今の面影を残す'] } }, [V(0)], {}, { beforeHtml: null, beforeImages: null, device: 'desktop' });
  assert.equal(out.variants[0].description, '今の面影を残す');
});
