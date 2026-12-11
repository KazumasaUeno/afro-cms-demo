import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RELOAD_KEY, RELOAD_WINDOW_MS, claimAutoReload, errorSummary, isChunkLoadError } from '../../src/components/layout/routeError.ts';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

test('2026-12-11: 更新後の画面ファイルの読み込み失敗を各ブラウザの文言で見分ける（ほかのエラーは別扱い）', () => {
  for (const msg of [
    'Failed to fetch dynamically imported module: https://afro-cms-4a6ff.web.app/assets/LiveTasksPage-abc.js', // Chrome
    'error loading dynamically imported module: https://x/assets/a.js', // Firefox
    'Importing a module script failed.', // Safari
    'Unable to preload CSS for /assets/a.css', // Vite
    "Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of \"text/html\". Strict MIME type checking is enforced for module scripts per HTML spec. is not a valid JavaScript MIME type",
  ]) assert.equal(isChunkLoadError(new TypeError(msg)), true, msg);
  assert.equal(isChunkLoadError({ name: 'ChunkLoadError', message: 'x' }), true);
  for (const e of [new TypeError("Cannot read properties of undefined (reading 'map')"), { status: 404, statusText: 'Not Found' }, null, undefined, 'boom']) {
    assert.equal(isChunkLoadError(e), false, String(e));
  }
});

test('自動の再読み込みは 30 秒に 1 回まで（ループしない）・sessionStorage が無い／壊れているときは読み直さない', () => {
  const s = mem();
  assert.equal(claimAutoReload(s, 1_000_000), true);
  assert.equal(s.m.get(RELOAD_KEY), '1000000');
  assert.equal(claimAutoReload(s, 1_000_000 + RELOAD_WINDOW_MS - 1), false, '続けて失敗したらボタンを出す');
  assert.equal(claimAutoReload(s, 1_000_000 + RELOAD_WINDOW_MS), true, '時間が空けば次の更新でまた自動');
  assert.equal(claimAutoReload(null, 1), false);
  assert.equal(claimAutoReload({ getItem() { throw new Error('denied'); }, setItem() {} }, 1), false);
  const junk = mem(); junk.setItem(RELOAD_KEY, 'abc');
  assert.equal(claimAutoReload(junk, 5), true, '壊れた値は無視');
});

test('問い合わせ用の 1 行は種類だけ（お客様も見るので message は出さない）', () => {
  assert.equal(errorSummary(new TypeError('Importing a module script failed.')), 'エラーの種類: chunk-load');
  assert.equal(errorSummary(new TypeError("Cannot read properties of undefined (reading 'secret-value')")), 'エラーの種類: TypeError');
  assert.equal(errorSummary({ status: 404, statusText: 'Not Found' }), 'エラーの種類: http-404');
  assert.equal(errorSummary({ name: 'x y <b>' }), 'エラーの種類: unknown');
  assert.equal(errorSummary(undefined), 'エラーの種類: unknown');
});

test('demo・live の両方のルーターで、全ルートを errorElement を持つ親でくるむ', () => {
  for (const f of ['src/App.tsx', 'src/live/LiveApp.tsx']) {
    const s = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    assert.match(s, /createBrowserRouter\(\[\{\r?\n[^\n]*\r?\n\s*errorElement: <RouteErrorPage \/>,\r?\n\s*children: \[/, f);
    assert.match(s, /\r?\n\]\}\], \{\r?\n/, f);
  }
});
