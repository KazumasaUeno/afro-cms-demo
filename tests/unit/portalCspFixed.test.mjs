// 親 CSP と After の CSP の固定（IMPL_PLAN_STUDIO_AI_ONLY U9。SO-SEC-07・SO-TEST-01(a)・SEC HIGH-1）。
// AI 版の HTML をお客様の画面の iframe（sandbox="" ＋ srcdoc 先頭の CSP meta）で出す前提は、親ページの CSP が frame-src 'none'・form-action 'self' であること、
// 子の CSP が契約の PRESENT_AFTER_CSP と完全一致であること。どちらかが緩むと、リンク・フォームで外へ出られる。ここで文字列を固定する。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTsxSource } from './tsxBundle.mjs';
import { FRAME_ORIGIN_EMULATOR, FRAME_ORIGIN_PROD } from '../../src/shared/ai/siteAvatar.ts';
import { PRESENT_AFTER_CSP } from '../../src/shared/ai/presentContract.ts';
import { frameAttrs, FRAME_CSP, FRAME_SANDBOX } from '../../src/features/present/live/presentLiveModel.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('SO-SEC-07: vite.config.ts の親 CSP は frame-src が AI アバターの枠の 1 オリジンだけ（site-avatar 統合）・form-action \'self\'（ほかの指示も固定）', () => {
  const cfg = read('vite.config.ts');
  // 統合の注記: 12-13 本番反映済みの site-avatar（IMPL_PLAN_SITE_AVATAR LA-6）が frame-src を枠サイト 1 オリジンに変えた。'none' の固定は「1 オリジンだけ」へ置き換える（*・'self'・http の他オリジン・データ URL を許さない）
  assert.ok(cfg.includes('`frame-src ${emulator ? FRAME_ORIGIN_EMULATOR : FRAME_ORIGIN_PROD}`'), 'frame-src が枠サイトの定数だけでない');
  assert.ok(cfg.includes(`"form-action 'self'"`), "form-action 'self' が無い");
  assert.equal((cfg.match(/frame-src/g) ?? []).length, 1, 'frame-src は 1 回だけ');
  assert.equal((cfg.match(/form-action/g) ?? []).length, 1);
  assert.ok(!/frame-src[^`"]*(\*|'self'|data:|blob:)/.test(cfg.replace(/\/\/.*$/gm, '')), 'frame-src が緩んでいる');
  assert.match(FRAME_ORIGIN_PROD, /^https:\/\/[a-z0-9-]+\.web\.app$/);
  assert.equal(FRAME_ORIGIN_EMULATOR, 'http://127.0.0.1:5182');
  assert.ok(cfg.includes(`"object-src 'none'"`) && cfg.includes(`"base-uri 'self'"`));
});

test('SO-SEC-07: After の CSP（PRESENT_AFTER_CSP）は完全一致。FRAME_CSP.after は同じ値・sandbox は空文字', () => {
  assert.equal(
    PRESENT_AFTER_CSP,
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'",
  );
  assert.equal(FRAME_CSP.after, PRESENT_AFTER_CSP);
  assert.equal(FRAME_SANDBOX.after, '');
});

test('SO-TEST-01(a): frameAttrs(after) は sandbox="" ・srcdoc の先頭（DOCTYPE の直後）に CSP meta。script を許す指示を含まない', () => {
  const a = frameAttrs('after', '<!DOCTYPE html><html><body><a href="https://evil.example/">x</a></body></html>', 't');
  assert.equal(a.sandbox, '');
  assert.ok(a.srcDoc.startsWith(`<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}">`));
  assert.ok(!/allow-/.test(a.sandbox));
  assert.equal(a.referrerPolicy, 'no-referrer');
});

test('SO-TEST-01(a): ポータルの AI 版の iframe は sandbox="" ＋ CSP meta（描画して確かめる）。承認前に直接 iframe・innerHTML を使わない', async () => {
  const m = await importTsxSource(`
    import { renderToStaticMarkup } from 'react-dom/server';
    import { MemoryRouter } from 'react-router-dom';
    import { ThemeModeProvider } from '@/theme/ThemeMode';
    import { PortalAiDesignSection } from '@/features/portal/PortalAiDesignSection';
    export const render = (p) => renderToStaticMarkup(<MemoryRouter><ThemeModeProvider><PortalAiDesignSection {...p} /></ThemeModeProvider></MemoryRouter>);
  `);
  const sha = 'a'.repeat(64);
  const view = {
    revision: 1, contentHash: 'b'.repeat(64), offered: ['minimal', 'creative', 'premium'], workHash: null,
    variants: { minimal: { label: 'A', name: 'ミニマル', tagline: 't' }, creative: { label: 'B', name: 'クリエイティブ', tagline: 't' }, premium: { label: 'C', name: 'プレミアム', tagline: 't' } },
    pages: [{ pageKey: 'a-home', label: 'トップ', path: '/' }, { pageKey: 'a-job', label: '求人', path: '/job' }],
  };
  const ok = (h) => ({ ok: true, html: h, sha });
  const html = m.render({
    step: { key: 'design', status: 'pending', title: 'デザイン', description: '', lockedReason: '' }, view, pageKey: 'a-home', onPage() {}, device: 'phone', onDevice() {},
    read: { loading: false, read: { pageKey: 'a-home', allOk: false, variants: {
      minimal: ok('<!DOCTYPE html><html><body>A</body></html>'), creative: ok('<!DOCTYPE html><html><body>B</body></html>'), premium: { ok: false, reason: 'hash-mismatch' },
    } } },
    selected: null, onSelect() {}, locked: false, allRead: 'idle',
  });
  const frames = [...html.matchAll(/<iframe\b[^>]*>/g)].map((x) => x[0]);
  assert.equal(frames.length, 2, '読めた 2 案だけ iframe（読めない案は出さない）');
  for (const f of frames) {
    assert.match(f, /\ssandbox=""/);
    assert.match(f, /srcDoc="&lt;!DOCTYPE html&gt;&lt;meta http-equiv=&quot;Content-Security-Policy&quot;/i);
    assert.ok(!/allow-/.test(f));
  }
  assert.ok(html.includes('表示できません'), '読めない案は「表示できません」');
  assert.ok(html.includes('案を 1 つ選ぶと承認できます'));
  // 3 案の見出しは A / B / C
  for (const c of ['案A', '案B', '案C']) assert.ok(html.includes(c), c);
  // 新しいコードに生の HTML 出力が無い
  const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
  for (const f of ['src/features/portal/PortalAiDesignSection.tsx', 'src/features/studioAi/StudioApprovalArea.tsx', 'src/live/aiVersionApi.ts']) {
    assert.ok(!/dangerouslySetInnerHTML|\.innerHTML|insertAdjacentHTML|document\.write|<iframe/.test(code(f)), f);
  }
});
