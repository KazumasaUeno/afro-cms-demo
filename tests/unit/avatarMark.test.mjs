// 2026-12-23: アバター付きの After でも、改善ポイントを押すと場所（枠・番号・スクロール）が分かる。
// 枠（frame-site/shell.js）は作り直さず {type:'afro:mark', selected} を受けて style を差し替える。見た目は hotspotStyle と同じ。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { avatarMarkMessage } from '../../src/features/present/live/presentLiveModel.ts';
import { hotspotStyle } from '../../src/features/present/live/showcase/showcaseModel.ts';
import { CMS_ORIGINS_PROD } from '../../src/shared/ai/siteAvatar.ts';

const SHELL = readFileSync(new URL('../../frame-site/shell.js', import.meta.url), 'utf8');

/** shell.js を最小の DOM の代わりで動かす（render は DOMParser を使うので、ここでは render の代わりに done にする経路だけ見る） */
function runShell() {
  const appended = [];
  const scrolled = [];
  let listener = null;
  const parent = { postMessage() {} };
  const boxes = { '[data-hs="2"]': { scrollIntoView: (o) => scrolled.push(['2', o]) } };
  const nodes = new Map();
  const head = {
    appendChild(el) { appended.push(el); nodes.set(el.id, el); el.parentNode = head; },
    removeChild(el) { nodes.delete(el.id); const i = appended.indexOf(el); if (i >= 0) appended.splice(i, 1); },
  };
  const document = {
    head,
    documentElement: {},
    body: { appendChild() {} },
        createElement: (tag) => ({ tagName: tag, id: '', textContent: '', setAttribute() {} }),
    querySelector: (sel) => (sel.startsWith('style#') ? nodes.get(sel.slice(6)) ?? null : boxes[sel] ?? null),
    querySelectorAll: () => [],
    importNode: (n) => n,
    replaceChild() {},
  };
  class DOMParser { parseFromString() { return { documentElement: {}, querySelectorAll: () => [] }; } }
  const window = { parent, addEventListener: (t, fn) => { if (t === 'message') listener = fn; } };
  vm.runInNewContext(SHELL, { window, document, DOMParser });
  const send = (data, origin = CMS_ORIGINS_PROD[0], source = parent) => listener({ source, origin, data });
  return { send, appended, scrolled };
}

test('avatarMarkMessage: 1〜4 の整数だけ番号、それ以外は null', () => {
  assert.deepEqual(avatarMarkMessage(2), { type: 'afro:mark', selected: 2 });
  for (const bad of [0, 5, 1.5, NaN, null, undefined, -1]) assert.equal(avatarMarkMessage(bad).selected, null, String(bad));
});

test('shell.js: html を受ける前の afro:mark は無視する', () => {
  const s = runShell();
  s.send({ type: 'afro:mark', selected: 2 });
  assert.equal(s.appended.length, 0);
});

test('shell.js: 描いた後の afro:mark で hotspotStyle と同じ style を 1 つだけ出し、その箱へスクロール・null で消す', () => {
  const s = runShell();
  s.send({ type: 'afro:after', html: '<p>x</p>', agentId: 'bad' });
  s.send({ type: 'afro:mark', selected: 2 });
  assert.equal(s.appended.length, 1);
  assert.equal(s.appended[0].tagName, 'style');
  assert.equal(`<style>${s.appended[0].textContent}</style>`, hotspotStyle(2).replace('</style>', '[data-hs="2"]{scroll-margin-top:24px}</style>'), '見た目は srcdoc の After と同じ（止まる位置も hotspotScrollStyle の 24px 上）');
  assert.equal(s.scrolled.length, 1);
  s.send({ type: 'afro:mark', selected: 3 });
  assert.equal(s.appended.length, 1, '前の style は外す');
  s.send({ type: 'afro:mark', selected: null });
  assert.equal(s.appended.length, 0);
});

test('shell.js: 範囲外・数でない番号、別の送り主・別のオリジンからの afro:mark は何もしない', () => {
  const s = runShell();
  s.send({ type: 'afro:after', html: '<p>x</p>', agentId: 'bad' });
  for (const bad of [0, 5, 1.5, '2', '2}body{display:none']) s.send({ type: 'afro:mark', selected: bad });
  assert.equal(s.appended.length, 0);
  s.send({ type: 'afro:mark', selected: 2 }, 'https://evil.example');
  s.send({ type: 'afro:mark', selected: 2 }, CMS_ORIGINS_PROD[0], {});
  assert.equal(s.appended.length, 0);
});
