// 枠サイト（hosting:frame）の関門と serve-frame の検査（IMPL_PLAN_SITE_AVATAR §3 U4・P-1・P-2・P-4・P-5）。
// 何も送らない・firebase CLI を呼ばない（hosting:sites:list は差し替えた関数で試す）。frame-site/ の実物は frontend の担当なので fixture を使う
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDeploy, checkFrameSite, checkHostingSitesExist, cliOnlyArg, hostingKinds, readAvatarConstants, readShellConst } from '../../scripts/deploy-firebase.mjs';
import { DEPLOY_TARGETS, HOSTING_SITE_FRAME } from '../../scripts/firebase-projects.mjs';
import { buildFrameHeaders, createFrameServer, devCmsOrigins, readFrameConstants, readVitePorts, rewriteShell } from '../../scripts/serve-frame.mjs';

const REAL_JSON = new URL('../../firebase.json', import.meta.url);
const REAL_TS = new URL('../../src/shared/ai/siteAvatar.ts', import.meta.url);
const P = 'afro-cms-4a6ff';
const C = readAvatarConstants(REAL_TS);

const shellSrc = (cms = C.cmsOriginsProd, abs = C.absOrigin) =>
  `'use strict';\n// fixture\nconst CMS_ORIGINS = ${JSON.stringify(cms).replace(/"/g, "'")};\nconst ABS_ORIGIN = '${abs}';\nwindow.x = 1;\n`;

/** 一時ディレクトリに firebase.json（直す関数つき）・siteAvatar.ts・frame-site/ の fixture を作って fn に渡す */
function withFixture(fn, { mutate = (cfg) => cfg, shell = shellSrc(), files = ['after.html', 'shell.js'] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'frame-guard-'));
  try {
    const cfg = mutate(JSON.parse(readFileSync(REAL_JSON, 'utf8')));
    writeFileSync(join(dir, 'firebase.json'), JSON.stringify(cfg));
    cpSync(REAL_TS, join(dir, 'siteAvatar.ts'));
    mkdirSync(join(dir, 'frame-site'));
    for (const f of files) writeFileSync(join(dir, 'frame-site', f), f === 'shell.js' ? shell : '<!doctype html><script src="/shell.js"></script>');
    const r = fn({ firebaseJson: join(dir, 'firebase.json'), constantsFile: join(dir, 'siteAvatar.ts'), frameDir: join(dir, 'frame-site'), dir });
    // async の fn は終わるまで fixture を消さない
    return r && typeof r.then === 'function' ? r.finally(() => rmSync(dir, { recursive: true, force: true })) : (rmSync(dir, { recursive: true, force: true }), r);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}
const frameEntry = (cfg) => cfg.hosting.find((h) => h.site === HOSTING_SITE_FRAME);
const cspOf = (cfg) => frameEntry(cfg).headers[0].headers.find((h) => h.key === 'Content-Security-Policy');
const withCsp = (fn) => (cfg) => { const h = cspOf(cfg); h.value = fn(h.value); return cfg; };

// ---- --only の判定（P-5）----
test('DEPLOY_TARGETS に hosting:app・hosting:frame がある。functions と hosting* の同時は拒否、--only なしも拒否', () => {
  assert.ok(DEPLOY_TARGETS.includes('hosting:app') && DEPLOY_TARGETS.includes('hosting:frame') && DEPLOY_TARGETS.includes('hosting'));
  for (const h of ['hosting', 'hosting:app', 'hosting:frame']) {
    assert.throws(() => checkDeploy({ project: P, only: `functions,${h}` }), /1 回で出せません/, h);
    assert.throws(() => checkDeploy({ project: P, only: `${h},functions` }), /1 回で出せません/, h);
    assert.doesNotThrow(() => checkDeploy({ project: P, only: h }), h);
  }
  assert.throws(() => checkDeploy({ project: P, only: '' }), /--only が必要/);
  assert.throws(() => checkDeploy({ project: P, only: null }), /--only が必要/);
  assert.throws(() => checkDeploy({ project: P, only: 'hosting:other' }), /対象外/);
  assert.throws(() => checkDeploy({ project: P, only: 'hosting:' }), /対象外/);
  assert.doesNotThrow(() => checkDeploy({ project: P, only: 'functions' }));
});

test('hostingKinds: hosting は両方、hosting:app は app だけ、hosting:frame は frame だけ、hosting 以外は無し', () => {
  assert.deepEqual(hostingKinds(['hosting']), { app: true, frame: true });
  assert.deepEqual(hostingKinds(['hosting:app']), { app: true, frame: false });
  assert.deepEqual(hostingKinds(['hosting:frame']), { app: false, frame: true });
  assert.deepEqual(hostingKinds(['hosting:app', 'hosting:frame']), { app: true, frame: true });
  assert.deepEqual(hostingKinds(['functions', 'firestore:rules']), { app: false, frame: false });
});

test('cliOnlyArg: hosting:app / hosting:frame は firebase.json の site ID へ写し、hosting があれば重ねない', () => {
  assert.equal(cliOnlyArg(['hosting:app'], P), `hosting:${P}`);
  assert.equal(cliOnlyArg(['hosting:frame'], P), 'hosting:afro-cms-4a6ff-frame');
  assert.equal(cliOnlyArg(['hosting'], P), 'hosting');
  assert.equal(cliOnlyArg(['hosting', 'hosting:frame', 'firestore:rules'], P), 'hosting,firestore:rules');
  assert.equal(cliOnlyArg(['functions'], P), 'functions');
});

test('firebase.json の hosting 配列の site は、CLI へ渡す --only の写し先と一致する', () => {
  const cfg = JSON.parse(readFileSync(REAL_JSON, 'utf8'));
  assert.ok(Array.isArray(cfg.hosting) && cfg.hosting.length === 2);
  assert.deepEqual(cfg.hosting.map((h) => h.site), [P, HOSTING_SITE_FRAME]);
  assert.ok(cfg.hosting.every((h) => !('target' in h)));
  // app の entry の中身は変えていない（X-Frame-Options DENY・frame-ancestors 'none'・SPA rewrite・dist-live）
  const app = cfg.hosting[0];
  assert.equal(app.public, 'dist-live');
  assert.deepEqual(app.rewrites, [{ source: '**', destination: '/index.html' }]);
  const h = Object.fromEntries(app.headers[0].headers.map((x) => [x.key, x.value]));
  assert.equal(h['X-Frame-Options'], 'DENY');
  assert.equal(h['Content-Security-Policy'], "frame-ancestors 'none'");
});

// ---- 定数（siteAvatar.ts との一致）----
test('readAvatarConstants: siteAvatar.ts の定数を読み、frame のサイト ID は firebase-projects.mjs と同じ', () => {
  assert.equal(C.frameSiteId, HOSTING_SITE_FRAME);
  assert.equal(C.frameOriginProd, `https://${HOSTING_SITE_FRAME}.web.app`);
  assert.equal(C.absOrigin, 'https://agent-base-single.vercel.app');
  assert.deepEqual(C.cmsOriginsProd, ['https://afro-cms-4a6ff.web.app', 'https://afro-cms-4a6ff.firebaseapp.com']);
});

test('readShellConst: 行がちょうど 1 つのときだけ読む', () => {
  assert.equal(readShellConst("const ABS_ORIGIN = 'https://a';\n", 'ABS_ORIGIN'), "'https://a'");
  assert.throws(() => readShellConst('x\n', 'ABS_ORIGIN'), /0 個/);
  assert.throws(() => readShellConst("const ABS_ORIGIN = 'a';\nconst ABS_ORIGIN = 'b';\n", 'ABS_ORIGIN'), /2 個/);
});

// ---- frame の検査 ----
test('checkFrameSite: 実際の firebase.json の frame と fixture の shell.js（本番の定数）は通る', () => {
  withFixture((o) => assert.deepEqual(checkFrameSite(o), { frameSiteId: HOSTING_SITE_FRAME, frameOrigin: C.frameOriginProd }));
});

test('checkFrameSite: 実際の firebase.json・siteAvatar.ts・frame-site/（U3 の shell.js）がそのまま通る（統合時の契約確認）', () => {
  assert.deepEqual(checkFrameSite(), { frameSiteId: HOSTING_SITE_FRAME, frameOrigin: C.frameOriginProd });
});

test('checkFrameSite: firebase.json の違反を 1 つずつ拒否する', () => {
  const bad = (mutate, re) => withFixture((o) => assert.throws(() => checkFrameSite(o), re), { mutate });
  bad((c) => { c.hosting = c.hosting[0]; return c; }, /配列ではありません/);
  bad((c) => { c.hosting = [c.hosting[0]]; return c; }, /0 個/);
  bad((c) => { frameEntry(c).public = 'dist-live'; return c; }, /public/);
  bad((c) => { frameEntry(c).rewrites = [{ source: '**', destination: '/index.html' }]; return c; }, /rewrites/);
  bad((c) => { frameEntry(c).headers[0].headers.push({ key: 'X-Frame-Options', value: 'DENY' }); return c; }, /X-Frame-Options/);
  bad((c) => { frameEntry(c).headers[0].headers = frameEntry(c).headers[0].headers.filter((h) => h.key !== 'X-Content-Type-Options'); return c; }, /x-content-type-options が 0 個/);
  bad((c) => { frameEntry(c).headers[0].headers.find((h) => h.key === 'Referrer-Policy').value = 'strict-origin-when-cross-origin'; return c; }, /Referrer-Policy/);
  bad((c) => { frameEntry(c).headers[0].headers.find((h) => h.key === 'Permissions-Policy').value = 'microphone=*'; return c; }, /Permissions-Policy/);
  bad((c) => { frameEntry(c).target = 'frame'; return c; }, /target/);
});

test('checkFrameSite: CSP の違反（worker-src 欠落・frame-ancestors の過不足・script-src の自分のオリジン全体・unsafe-eval など）を拒否する', () => {
  const bad = (fn, re) => withFixture((o) => assert.throws(() => checkFrameSite(o), re), { mutate: withCsp(fn) });
  bad((v) => v.replace(" worker-src 'none';", ''), /worker-src がありません/);
  bad((v) => v.replace("worker-src 'none'", "worker-src 'self'"), /worker-src が 'none'/);
  // 枠の sandbox に allow-forms を付けているので（2026-12-22）、form-action 'none' がフォームの外部送信を止める要
  bad((v) => v.replace(" form-action 'none';", ''), /form-action がありません/);
  bad((v) => v.replace("form-action 'none'", "form-action 'self'"), /form-action が 'none'/);
  bad((v) => v.replace(/ https:\/\/afro-cms-4a6ff\.firebaseapp\.com/, ''), /frame-ancestors/);
  bad((v) => `${v} https://evil.example`, /frame-ancestors/);
  bad((v) => v.replace('frame-ancestors', "frame-ancestors 'self'"), /frame-ancestors/);
  bad((v) => v.replace(`${C.frameOriginProd}/shell.js`, C.frameOriginProd), /shell\.js がありません/);
  bad((v) => v.replace('script-src ', `script-src ${C.frameOriginProd} `), /許可していない値/);
  bad((v) => v.replace('script-src ', "script-src 'unsafe-eval' "), /許可していない値/);
  bad((v) => v.replace('script-src ', 'script-src https://evil.example '), /許可していない値/);
  bad((v) => v.replace('connect-src https://agent-base-single.vercel.app', "connect-src https://agent-base-single.vercel.app https://x.example"), /connect-src/);
  bad((v) => v.replace("default-src 'none'", "default-src 'self'"), /default-src/);
  bad((v) => v.replace("frame-src 'none'", "frame-src https://agent-base-single.vercel.app"), /frame-src/);
  bad((v) => v.replace('font-src data:', 'font-src data: https://fonts.example'), /font-src/);
  // codex P2: 先頭に緩い同名指令を足す（ブラウザは最初を使う）・上書き指令を足す
  bad((v) => `script-src * 'unsafe-inline'; ${v}`, /script-src が 2 回/);
  bad((v) => `${v}; script-src 'unsafe-inline'`, /script-src が 2 回/);
  bad((v) => `${v}; script-src-elem * 'unsafe-inline'`, /許可していない指令.*script-src-elem/);
  bad((v) => `${v}; script-src-attr 'unsafe-inline'`, /許可していない指令.*script-src-attr/);
  bad((v) => `${v}; style-src-elem *`, /許可していない指令.*style-src-elem/);
  bad((v) => `${v}; prefetch-src *`, /許可していない指令/);
});

test('checkFrameSite: abs の script-src は 1 オリジン（hashed な widget-voice 用）でもパス指定でも通る', () => {
  const ok = (fn) => withFixture((o) => assert.doesNotThrow(() => checkFrameSite(o)), { mutate: withCsp(fn) });
  ok((v) => v.replace(` ${C.absOrigin};`, ` ${C.absOrigin}/widget.js ${C.absOrigin}/widget-voice.;`));
  ok((v) => v);
});

test('checkFrameSite: frame-site/ のファイルと shell.js の定数（CMS_ORIGINS・ABS_ORIGIN）の不一致を拒否する', () => {
  const bad = (opts, re) => withFixture((o) => assert.throws(() => checkFrameSite(o), re), opts);
  bad({ files: ['shell.js'] }, /after\.html がありません/);
  bad({ files: ['after.html'] }, /shell\.js がありません/);
  bad({ shell: shellSrc([...C.cmsOriginsProd, 'http://127.0.0.1:5180']) }, /CMS_ORIGINS/);
  bad({ shell: shellSrc([C.cmsOriginsProd[0]]) }, /CMS_ORIGINS/);
  bad({ shell: shellSrc(['https://evil.example', C.cmsOriginsProd[1]]) }, /CMS_ORIGINS/);
  bad({ shell: shellSrc(C.cmsOriginsProd, 'https://evil.example') }, /ABS_ORIGIN/);
  bad({ shell: 'const X = 1;\n' }, /CMS_ORIGINS.*0 個/);
  bad({ shell: `${shellSrc()}const ABS_ORIGIN = '${C.absOrigin}';\n` }, /ABS_ORIGIN.*2 個/);
});

test('checkFrameSite: siteAvatar.ts の定数が変わると（firebase.json・shell.js が古いままなら）拒否する', () => {
  withFixture((o) => {
    const ts = readFileSync(o.constantsFile, 'utf8').replace("'https://agent-base-single.vercel.app'", "'https://other.example'");
    writeFileSync(o.constantsFile, ts);
    assert.throws(() => checkFrameSite(o), /abs のオリジン|ABS_ORIGIN|許可していない値/);
  });
  withFixture((o) => {
    writeFileSync(o.constantsFile, readFileSync(o.constantsFile, 'utf8').replace("'afro-cms-4a6ff-frame'", "'afro-cms-4a6ff-frame2'"));
    assert.throws(() => checkFrameSite(o), /HOSTING_SITE_FRAME/);
  });
});

// ---- サイトの存在（P-1。hosting:sites:list は差し替え）----
const listJson = (ids) => JSON.stringify({ status: 'success', result: { sites: ids.map((id) => ({ name: `projects/${P}/sites/${id}`, defaultUrl: `https://${id}.web.app` })) } });

test('checkHostingSitesExist: frame のサイトが無ければ止める・あれば通る（スタブ。本番へは触らない）', () => {
  let called = 0;
  const run = (ids) => (project) => { called++; assert.equal(project, P); return listJson(ids); };
  assert.throws(() => checkHostingSitesExist(P, { app: false, frame: true }, run([P])), /afro-cms-4a6ff-frame.*ありません/);
  assert.deepEqual(checkHostingSitesExist(P, { app: false, frame: true }, run([P, HOSTING_SITE_FRAME])), [HOSTING_SITE_FRAME]);
  assert.deepEqual(checkHostingSitesExist(P, { app: true, frame: true }, run([P, HOSTING_SITE_FRAME])), [P, HOSTING_SITE_FRAME]);
  assert.throws(() => checkHostingSitesExist(P, { app: true, frame: false }, run([HOSTING_SITE_FRAME])), new RegExp(`${P}.*ありません`));
  // sec MED-1: app だけを出すときも、枠のサイトが無ければ止める
  assert.throws(() => checkHostingSitesExist(P, { app: true, frame: false }, run([P])), /afro-cms-4a6ff-frame.*ありません/);
  assert.deepEqual(checkHostingSitesExist(P, { app: true, frame: false }, run([P, HOSTING_SITE_FRAME])), [P, HOSTING_SITE_FRAME]);
  assert.ok(called >= 6);
  assert.equal(checkHostingSitesExist(P, { app: false, frame: false }, () => assert.fail('呼ばない')).length, 0);
});

test('checkHostingSitesExist: 実行失敗・壊れた JSON・想定外の形は止める（fail-closed）', () => {
  assert.throws(() => checkHostingSitesExist(P, { app: false, frame: true }, () => { throw new Error('boom'); }), /boom/);
  assert.throws(() => checkHostingSitesExist(P, { app: false, frame: true }, () => '{'), /読めません/);
  assert.throws(() => checkHostingSitesExist(P, { app: false, frame: true }, () => '{"status":"success"}'), /sites がありません/);
  // 前方一致で誤って通さない（afro-cms-4a6ff-frame-old だけがある）
  assert.throws(() => checkHostingSitesExist(P, { app: false, frame: true }, () => listJson([`${HOSTING_SITE_FRAME}-old`])), /ありません/);
});

// ---- serve-frame（P-2）----
test('serve-frame: 開発用 CMS オリジンは vite の dev(5180)・preview のポートの 127.0.0.1 / localhost', () => {
  const ports = readVitePorts();
  assert.equal(ports.dev, 5180);
  const origins = devCmsOrigins(ports);
  for (const o of [`http://127.0.0.1:5180`, `http://localhost:5180`, `http://127.0.0.1:${ports.preview}`, `http://localhost:${ports.preview}`]) assert.ok(origins.includes(o), o);
  assert.equal(origins.length, new Set(origins).size);
});

test('serve-frame: ヘッダは firebase.json の frame と同じで、CSP の script-src・frame-ancestors だけ開発用になる', () => {
  const cfg = JSON.parse(readFileSync(REAL_JSON, 'utf8'));
  const k = readFrameConstants();
  assert.equal(k.frameOriginEmulator, 'http://127.0.0.1:5182');
  const cms = devCmsOrigins();
  const h = Object.fromEntries(buildFrameHeaders(cfg, k, cms));
  const prod = Object.fromEntries(frameEntry(cfg).headers[0].headers.map((x) => [x.key, x.value]));
  for (const key of ['X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']) assert.equal(h[key], prod[key], key);
  assert.ok(!('X-Frame-Options' in h));
  const csp = h['Content-Security-Policy'];
  assert.match(csp, /script-src http:\/\/127\.0\.0\.1:5182\/shell\.js https:\/\/agent-base-single\.vercel\.app;/);
  assert.match(csp, new RegExp(`frame-ancestors ${cms.map((o) => o.replace(/[.]/g, '\\.')).join(' ')}$`));
  assert.ok(!csp.includes('afro-cms-4a6ff'), 'エミュレータのヘッダに本番のオリジンが残っている');
  // CSP のそれ以外の指令は本番と同じ
  const rest = (v) => v.split(';').map((s) => s.trim()).filter((d) => !/^(script-src|frame-ancestors)/.test(d)).join(';');
  assert.equal(rest(csp), rest(prod['Content-Security-Policy']));
});

test('serve-frame: rewriteShell は CMS_ORIGINS の 1 行だけを差し替え、ABS_ORIGIN は変えない。行が 0・2 つなら throw', () => {
  const out = rewriteShell(shellSrc(), ['http://127.0.0.1:5180']);
  assert.match(out, /^const CMS_ORIGINS = \['http:\/\/127\.0\.0\.1:5180'\];$/m);
  assert.match(out, new RegExp(`^const ABS_ORIGIN = '${C.absOrigin}';$`, 'm'));
  assert.ok(!out.includes('afro-cms-4a6ff'));
  assert.throws(() => rewriteShell('const A = 1;\n', ['x']), /0 個/);
  assert.throws(() => rewriteShell(`${shellSrc()}${shellSrc()}`, ['x']), /2 個/);
});

test('serve-frame: 実際に配る（ヘッダ・shell.js の差し替え・本番の fixture は無変更・パス脱出と POST は拒否）', async () => {
  await withFixture(async (o) => {
    const server = createFrameServer({ publicDir: o.frameDir, firebaseJson: o.firebaseJson, constantsFile: o.constantsFile, cmsOrigins: ['http://127.0.0.1:5180', 'http://localhost:5180'] });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const shell = await fetch(`${base}/shell.js`);
      assert.equal(shell.status, 200);
      assert.match(shell.headers.get('content-type'), /javascript/);
      assert.equal(shell.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(shell.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(shell.headers.get('x-frame-options'), null);
      assert.match(shell.headers.get('content-security-policy'), /frame-ancestors http:\/\/127\.0\.0\.1:5180 http:\/\/localhost:5180$/);
      const body = await shell.text();
      assert.match(body, /^const CMS_ORIGINS = \['http:\/\/127\.0\.0\.1:5180', 'http:\/\/localhost:5180'\];$/m);
      assert.ok(!body.includes('https://afro-cms-4a6ff.web.app'));
      // ディスク上の shell.js（本番に出るもの）は本番の定数のまま
      assert.deepEqual(checkFrameSite(o).frameSiteId, HOSTING_SITE_FRAME);
      const html = await fetch(`${base}/after.html`);
      assert.equal(html.status, 200);
      assert.match(html.headers.get('content-type'), /text\/html/);
      assert.equal((await fetch(`${base}/nope.html`)).status, 404);
      assert.equal((await fetch(`${base}/..%2Ffirebase.json`)).status, 404);
      assert.equal((await fetch(`${base}/%2e%2e/firebase.json`)).status, 404);
      assert.equal((await fetch(`${base}/shell.js`, { method: 'POST' })).status, 405);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

test('serve-frame: shell.js に CMS_ORIGINS の行が無ければ 500（本番の値のまま黙って配らない）', async () => {
  await withFixture(async (o) => {
    const server = createFrameServer({ publicDir: o.frameDir, firebaseJson: o.firebaseJson, constantsFile: o.constantsFile, cmsOrigins: ['http://127.0.0.1:5180'] });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/shell.js`);
      assert.equal(res.status, 500);
      assert.ok(!(await res.text()).includes('afro-cms-4a6ff.web.app'));
    } finally {
      await new Promise((r) => server.close(r));
    }
  }, { shell: 'const NOTHING = 1;\n' });
});
