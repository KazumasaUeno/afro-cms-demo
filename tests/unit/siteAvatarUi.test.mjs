// AI アバター U3・U5（docs/design/IMPL_PLAN_SITE_AVATAR.md §3・§8 P-3/P-7/P-8/P-9/P-10。REQ AC-AV-06〜09・12・19・22）。
// 枠サイトの安全化（shell.js）は E2E で検査する（P-7）。ここでは shell の定数の形・画面の属性・CSP の不変・タグが素材に入らないことを検査する。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FRAME_SANDBOX, frameAttrs, frameSrcDoc, avatarFrameAttrs, avatarFrameKey, avatarFrameOrigin, isAvatarReady, avatarRenderMessage,
} from '../../src/features/present/live/presentLiveModel.ts';
import { afterSrcDoc, shownAfterView } from '../../src/features/present/live/afterImages.ts';
import { presentPdfSources } from '../../src/features/present/live/pdf/presentPdfDoc.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { PRESENT_AFTER_CSP } from '../../src/shared/ai/presentContract.ts';
import {
  ABS_ORIGIN, AVATAR_FRAME_SANDBOX, CMS_ORIGINS_PROD, FRAME_ORIGIN_EMULATOR, FRAME_ORIGIN_PROD, FRAME_PATH, avatarIdOf,
} from '../../src/shared/ai/siteAvatar.ts';
import { importTsxSource } from './tsxBundle.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const noop = () => undefined;
const ID = 'AbC1234567';

const PNG = (tag = 'A') => `data:image/png;base64,iVBORw0KGgoAAAANSUhEUg${tag.repeat(8)}`;
const LOGO = PNG('L');
const IMAGES = [{ id: 0, role: 'logo', w: 160, h: 40, bytes: LOGO.length }];
const BEFORE = `<!DOCTYPE html><html><head></head><body><header><img data-pid="0" src="${LOGO}" alt="ロゴ"></header></body></html>`;
const AFTER_HTML = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><style>img{background:#eee}</style></head><body><header><img data-pimg="0" src="data:,"></header></body></html>`;
const base = { by: 'u', expireAt: 9, attempt: 0, errorCode: null, execToken: null, leaseUntil: null, checkStatus: 'ok', check: { reflects: 'ok', concerns: [], unknownFacts: [] }, html: '<p>A</p>' };
const variants = [{ ...base, index: 0, status: 'ready', screenshot: { mime: 'image/png', bytes: 10, chunks: 1 }, afterHtml: AFTER_HTML }];
const runOf = (o = {}) => ({ targetHost: 'ex.example', outline: { title: 'T', headings: [], nav: [], body: '' }, brief: null, beforeImages: IMAGES, ...o });

async function renderBA(props) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep } = await importTsxSource('export { BeforeAfterStep } from "@/features/present/live/LiveSteps";');
  return renderToStaticMarkup(createElement(BeforeAfterStep, { beforeHtml: BEFORE, shots: {}, chosen: 0, ready: [0], onChoose: noop, onSlides: noop, variants, ...props }));
}
const iframes = (html) => html.match(/<iframe[^>]*>/g) ?? [];

// ---------------------------------------------------------------------------
// U3: 枠サイト（shell.js は E2E。ここでは形だけ）
// ---------------------------------------------------------------------------

test('U3: shell.js はクラシック script。CMS_ORIGINS・ABS_ORIGIN の行が 1 行ずつで、U1 の定数と一致する（デプロイの検査・開発用サーバが書き換える行）', () => {
  const js = read('frame-site/shell.js');
  assert.doesNotMatch(js, /^\s*(export|import)\b/m, 'モジュールにしない');
  const cms = js.split('\n').filter((l) => l.includes('const CMS_ORIGINS'));
  const abs = js.split('\n').filter((l) => l.includes('const ABS_ORIGIN'));
  assert.deepEqual(cms, [`const CMS_ORIGINS = [${CMS_ORIGINS_PROD.map((o) => `'${o}'`).join(', ')}];`]);
  assert.deepEqual(abs, [`const ABS_ORIGIN = '${ABS_ORIGIN}';`]);
  assert.match(js, /event\.source !== window\.parent/);
  assert.match(js, /CMS_ORIGINS\.indexOf\(event\.origin\)/);
  assert.match(js, /afro:after/);
  assert.match(js, /afro:frame-ready/);
  assert.match(js, /createElement\('script'\)/);
  assert.match(js, /setAttribute\('data-agent-id'/);
  assert.match(js, /ABS_ORIGIN \+ '\/widget\.js'/);
  assert.doesNotMatch(js, /innerHTML|document\.write|eval\(|new Function/, 'タグを文字列で作らない');
});

test('U3: after.html は shell.js を読む script だけ（インラインの script なし）', () => {
  const h = read('frame-site/after.html');
  const scripts = [...h.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0][1], /src="\/shell\.js"/);
  assert.equal(scripts[0][2].trim(), '');
});

// ---------------------------------------------------------------------------
// U5: 属性（AC-AV-07・08・09）
// ---------------------------------------------------------------------------

test('AC-AV-09: 紐づけありの枠の sandbox に allow-same-origin / allow-top-navigation* / allow-modals が無い。allow 属性・srcdoc も無い', () => {
  const a = avatarFrameAttrs(false, '案1');
  const tokens = a.sandbox.split(/\s+/);
  assert.deepEqual(tokens, ['allow-scripts', 'allow-forms', 'allow-popups', 'allow-popups-to-escape-sandbox']);
  assert.equal(a.sandbox, AVATAR_FRAME_SANDBOX);
  for (const bad of ['allow-same-origin', 'allow-top-navigation', 'allow-top-navigation-by-user-activation', 'allow-modals']) assert.ok(!tokens.includes(bad), bad);
  assert.equal(a.referrerPolicy, 'no-referrer');
  assert.equal(a.loading, 'eager');
  assert.ok(!('allow' in a) && !('srcDoc' in a));
  assert.equal(a.src, `${FRAME_ORIGIN_PROD}${FRAME_PATH}`);
  assert.equal(avatarFrameAttrs(true, 't').src, `${FRAME_ORIGIN_EMULATOR}${FRAME_PATH}`);
  assert.equal(avatarFrameOrigin(false), FRAME_ORIGIN_PROD);
});

test('チャットの送信（2026-12-22）: allow-forms があり、フォームの外部送信は枠の CSP form-action と shell.js の form 除去で止める', () => {
  assert.ok(avatarFrameAttrs(false, 't').sandbox.split(/\s+/).includes('allow-forms'));
  const frame = JSON.parse(read('firebase.json')).hosting.find((h) => h.site === 'afro-cms-4a6ff-frame');
  const csp = frame.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /(^|;)\s*form-action 'none'\s*(;|$)/);
  const shell = read('frame-site/shell.js');
  assert.match(shell, /DROP_TAGS = \[[^\]]*'form'/);
});

test('AC-AV-08: Before の枠の sandbox は紐づけの有無にかかわらず ""。FRAME_SANDBOX のキーは変えない', () => {
  assert.deepEqual(Object.keys(FRAME_SANDBOX), ['before', 'after']);
  assert.equal(FRAME_SANDBOX.before, '');
  assert.equal(frameAttrs('before', '<p>x</p>', 't').sandbox, '');
});

test('AC-AV-07: 紐づけなし（解除後）の After は sandbox="" の srcdoc。LiveFrame は agentId があっても Before には枠を使わない', async () => {
  assert.equal(frameAttrs('after', '<p>x</p>', 't').sandbox, '');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { LiveFrame } = await importTsxSource('export { LiveFrame } from "@/features/present/live/LiveFrame";');
  const off = iframes(renderToStaticMarkup(createElement(LiveFrame, { html: '<p>x</p>', title: 'T', kind: 'after' })));
  assert.equal(off.length, 1);
  assert.match(off[0], /sandbox=""/);
  assert.match(off[0], /srcDoc=/);
  assert.doesNotMatch(off[0], /\ssrc=/);
  const on = iframes(renderToStaticMarkup(createElement(LiveFrame, { html: '<p>x</p>', title: 'T', kind: 'after', agentId: ID })));
  assert.equal(on.length, 1);
  assert.match(on[0], /sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"/);
  assert.match(on[0], new RegExp(`src="${FRAME_ORIGIN_PROD.replace(/\./g, '\\.')}/after\\.html"`));
  assert.match(on[0], /referrerPolicy="no-referrer"/);
  assert.match(on[0], /loading="eager"/);
  assert.doesNotMatch(on[0], /srcDoc=|\sallow=/);
  const before = iframes(renderToStaticMarkup(createElement(LiveFrame, { html: '<p>x</p>', title: 'T', agentId: ID })));
  assert.match(before[0], /sandbox=""/, 'Before は agentId を無視');
  assert.match(before[0], /srcDoc=/);
});

test('P-9: ready は枠の window・origin "null"・type ready のときだけ。送る中身は type・html・agentId だけ', () => {
  const w = {};
  const ok = { source: w, origin: 'null', data: { type: 'afro:frame-ready' } };
  assert.equal(isAvatarReady(ok, w), true);
  assert.equal(isAvatarReady({ ...ok, source: {} }, w), false, '別の window');
  assert.equal(isAvatarReady({ ...ok, origin: FRAME_ORIGIN_PROD }, w), false, 'origin が null 以外');
  assert.equal(isAvatarReady({ ...ok, data: { type: 'afro:after' } }, w), false);
  assert.equal(isAvatarReady({ ...ok, data: null }, w), false);
  assert.equal(isAvatarReady(ok, null), false);
  assert.deepEqual(Object.keys(avatarRenderMessage('<p>x</p>', ID)).sort(), ['agentId', 'html', 'type']);
  assert.equal(avatarRenderMessage('<p>x</p>', ID).type, 'afro:after');
});

test('LiveFrame: ready の受け取りは 1 回で listener を外し、load から 5 秒で srcdoc へ戻す（ソースの形）', () => {
  const src = read('src/features/present/live/LiveFrame.tsx');
  assert.match(src, /removeEventListener\('message', onMessage\)/);
  assert.match(src, /AVATAR_READY_TIMEOUT_MS/);
  assert.match(src, /isAvatarReady\(e, w\)/);
  assert.match(src, /postMessage\(avatarRenderMessage\(cur\.html, cur\.agentId\), '\*'\)/);
});

// ---------------------------------------------------------------------------
// U5: 画面の配線（P-8）・AC-AV-06
// ---------------------------------------------------------------------------

test('P-8・AC-AV-06: run.avatar が正しければ見えている After に枠。壊れた値ではタグも枠も作らない。紐づけなしは今のまま（AC-AV-22）', async () => {
  const link = { publicId: ID, by: 'u', at: 1 };
  const withAvatar = iframes(await renderBA({ run: runOf({ avatar: link }) }));
  const avatarFrames = withAvatar.filter((f) => /allow-scripts/.test(f));
  assert.equal(avatarFrames.length, 1, 'ウィジェットの枠は 1 つだけ');
  assert.equal(withAvatar.length, 2, 'Before + After');
  for (const bad of [{ publicId: 'short' }, { publicId: `${ID}x` }, { publicId: '<script>' }, 'x', 5, [], { publicId: 5 }]) {
    assert.equal(avatarIdOf({ avatar: bad }), null);
    const f = iframes(await renderBA({ run: runOf({ avatar: bad }) }));
    assert.equal(f.filter((x) => /allow-scripts/.test(x)).length, 0);
    assert.ok(f.every((x) => /sandbox=""/.test(x)));
  }
  for (const none of [undefined, null]) {
    const f = iframes(await renderBA({ run: runOf({ avatar: none }) }));
    assert.equal(f.length, 2);
    assert.ok(f.every((x) => /sandbox=""/.test(x) && /srcDoc=/.test(x)), '紐づけなしは srcdoc・sandbox=""');
  }
});

test('AC-AV-12: タグ（widget.js・data-agent-id・abs オリジン）は画面の素材・srcdoc・PDF の srcdoc に入らない', async () => {
  const forbidden = [/widget\.js/, /data-agent-id/, new RegExp(ABS_ORIGIN.replace(/[.]/g, '\\.'))];
  const check = (s, label) => forbidden.forEach((re) => assert.doesNotMatch(s, re, `${label}: ${re}`));
  const view = shownAfterView(afterSrcDoc(AFTER_HTML, BEFORE, IMAGES));
  assert.ok(view);
  check(view.html, 'afterSrcDoc');
  check(frameSrcDoc(view.html, 'after'), 'frameSrcDoc(after)');
  check(frameAttrs('after', view.html, 't').srcDoc, 'frameAttrs');
  const pdf = presentPdfSources({
    beforeHtml: BEFORE, beforeImages: IMAGES, device: 'pc',
    variants: [{ index: 0, ok: true, afterHtml: AFTER_HTML, screenshot: null, description: '' }],
    targetHost: 'ex.example', createdAt: 0,
  });
  assert.ok(pdf.some((p) => p.kind === 'html'));
  pdf.forEach((p) => check(JSON.stringify(p), 'PDF'));
  // 画面（紐づけあり）の HTML 全体にも、タグは文字列として現れない（枠は src で別オリジンを指すだけ。タグは枠の中で DOM API が作る）
  check(await renderBA({ run: runOf({ avatar: { publicId: ID, by: 'u', at: 1 } }) }), 'BeforeAfterStep（紐づけあり）');
  // 保存側: 見本の通信口も avatar に publicId しか持たない
  const port = createMockPresentPort({ schedule: (fn) => fn(), now: () => 1_000 });
  const { runId } = await port.start({ requestId: 'req000012', url: 'https://example.com' });
  let run = null;
  port.watchRun(runId, (r) => { run = r; });
  await port.setPresentAvatar({ runId, publicId: ID });
  assert.deepEqual(Object.keys(run.avatar).sort(), ['at', 'by', 'publicId']);
  check(JSON.stringify(run), 'run');
  await port.setPresentAvatar({ runId, publicId: null });
  assert.equal(run.avatar, null);
  await assert.rejects(() => port.setPresentAvatar({ runId, publicId: '<script src=x>' }));
});

test('P-8: AfterDesign はインラインと全画面の 2 か所で avatarId を渡す。インラインは全画面が開いている間は渡さない', () => {
  const src = read('src/features/present/live/LiveSteps.tsx');
  assert.match(src, /const avatarId = avatarIdOf\(run\)/);
  assert.match(src, /agentId=\{typeof full === 'number' \? null : avatarId\}/);
  assert.match(src, /device=\{after\.device\} agentId=\{avatarId\} \/>\)\}/);
  // 0.66.0: スマホ版（MobileAfter）も同じ 2 か所（インラインは全画面の間は null）。MobileAfter の中の AfterDesign は受け取った agentId をそのまま渡す
  assert.match(src, /view=\{mView\} agentId=\{typeof full === 'number' \? null : avatarId\}/);
  assert.match(src, /view=\{fullMView\} agentId=\{avatarId\}/);
  assert.match(src, /device="mobile" agentId=\{agentId\} mark=\{mark\} \/>/);
  // 2026-12-23: インラインの枠だけ選んだ改善ポイントの番号を送る（全画面は番号を出さない＝12-17）
  assert.equal((src.match(/mark=\{avatarMark\}/g) ?? []).length, 3);
  assert.equal((src.match(/<AfterDesign\b/g) ?? []).length, 3);
});

test('設定 UI: avatar を渡したときだけ「AI アバター」ボタン。渡さなければ出ない（AC-AV-22）', async () => {
  const off = await renderBA({ run: runOf() });
  assert.doesNotMatch(off, /AI アバター/);
  const on = await renderBA({ run: runOf(), avatar: { canCall: true, onSave: async () => undefined } });
  assert.match(on, /aria-label="AI アバターの設定"/);
});

// ---------------------------------------------------------------------------
// AC-AV-19: CMS トップの CSP（script-src・connect-src は変更前と同じ。frame-src だけ枠オリジンの 1 つ）
// ---------------------------------------------------------------------------

test('AC-AV-19: vite.config.ts の CSP は script-src・connect-src が変更前と同じ。frame-src は枠オリジン 1 つだけ', () => {
  const v = read('vite.config.ts');
  // 変更前（84d7ce2）の行と同じであること
  assert.ok(v.includes("          `script-src 'self' ${scripts.join(' ')}`,\n"));
  assert.ok(v.includes("          `connect-src ${connect.join(' ')}`,\n"));
  assert.ok(v.includes("const connect = [\"'self'\", 'https://firestore.googleapis.com', 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'];"));
  assert.ok(v.includes('if (!emulator) connect.push(functionsOrigin(projectId));'));
  assert.ok(v.includes("if (emulator) connect.push('http://127.0.0.1:8080', 'ws://127.0.0.1:8080', 'http://127.0.0.1:9099', 'http://127.0.0.1:5001');"));
  assert.ok(v.includes('`frame-src ${emulator ? FRAME_ORIGIN_EMULATOR : FRAME_ORIGIN_PROD}`,'));
  assert.doesNotMatch(v, /frame-src 'none'/);
  // abs・枠のオリジンが script-src・connect-src・default-src に混ざらない
  for (const line of v.split('\n').filter((l) => /script-src|connect-src|default-src|img-src/.test(l))) {
    assert.doesNotMatch(line, /FRAME_ORIGIN|ABS_ORIGIN|agent-base-single/);
  }
  // 枠の定数（CSP に出るのは 1 つだけ）
  assert.equal(FRAME_ORIGIN_PROD, 'https://afro-cms-4a6ff-frame.web.app');
  assert.equal(FRAME_ORIGIN_EMULATOR, 'http://127.0.0.1:5182');
});

test('CR M-1: 枠の key はアバター（A→B）・HTML の中身で変わる。紐づけなしは undefined。AfterDesign は avatarFrameKey を使う', () => {
  const html = '<p>x</p>';
  assert.equal(avatarFrameKey(null, '案1', 'pc', html), undefined);
  assert.equal(avatarFrameKey(undefined, '案1', 'pc', html), undefined);
  const a = avatarFrameKey('AAAAAAAAAA', '案1', 'pc', html);
  assert.equal(a, avatarFrameKey('AAAAAAAAAA', '案1', 'pc', html));
  assert.notEqual(a, avatarFrameKey('BBBBBBBBBB', '案1', 'pc', html));
  assert.notEqual(a, avatarFrameKey('AAAAAAAAAA', '案1', 'pc', '<p>y</p>'));
  assert.notEqual(a, avatarFrameKey('AAAAAAAAAA', '案1', 'mobile', html));
  const src = read('src/features/present/live/LiveSteps.tsx');
  assert.match(src, /const frameKey = useMemo\(\(\) => \(html \? avatarFrameKey\(agentId, title, device, html\) : undefined\), \[agentId, title, device, html\]\);/);
  assert.match(src, /key=\{frameKey\}/);
});
