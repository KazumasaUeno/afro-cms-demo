// デモ（GitHub Pages）の手直し（IMPL_PLAN_STUDIO_HTML_IO U12・A-HIO-10・NC-HIO-8・AC-HIO-26）。純関数。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demoRefineFetch, demoRefineImport, demoRefineRevert, demoRefineRevs, demoRefineSeed, demoRefineStatus } from '../../src/features/design/demoRefine.ts';
import { demoVariantHtml } from '../../src/features/design/demoStudioAi.ts';
import { createRefineHtmlReader, refineChangedPageKeys } from '../../src/live/designRefineRead.ts';

const ctx = {
  projectId: 'p', siteName: '山の上カフェ', logo: 'YM', domain: 'yama.example.jp', nav: ['メニュー', '店舗'], ctaLabel: 'ご予約', ctaShort: 'Book', eyebrow: 'CAFE',
  headline: ['見出し', '二行目'], sub: '説明', display: ['A', 'B', 'C'], strip: 's', highlights: [], listTitle: '一覧', items: [{ name: '品', note: 'n', meta: 'm' }], coffee: false, footer: 'f', pages: [],
};
const variant = { id: 'minimal', label: 'Design A', name: 'ミニマル', tagline: 't', palette: ['#ffffff', '#111111', '#cc0000', '#cccccc'] };
const pages = [
  { pageKey: 'a-home', html: demoVariantHtml(variant, ctx, 'トップ', '/') },
  { pageKey: 'a-menu', html: demoVariantHtml(variant, ctx, 'メニュー', '/menu') },
];
const at = '2026-12-14T00:00:00.000Z';
const readerOf = (store) => createRefineHtmlReader([demoRefineFetch(store)]);

test('seed: 見本の HTML は本番と同じ読み口（sha の再計算＋保存の関所）を通る。第 0 版は変更なし', async () => {
  const store = await demoRefineSeed(pages);
  const st = demoRefineStatus(store);
  assert.equal(st.mode, 'on');
  assert.equal(st.usable, true);
  assert.deepEqual(st.pages.map((p) => [p.pageKey, p.cur, p.curSha === p.rootSha]), [['a-home', 0, true], ['a-menu', 0, true]]);
  assert.deepEqual(refineChangedPageKeys(st.pages), []);
  const r = readerOf(store);
  for (const p of st.pages) { const got = await r.read(p.curSha); assert.equal(got.ok, true, p.pageKey); }
});

test('import: 共有の検査を通った HTML だけ積む。script は断られ、何も積まれない（デモでも検査は同じ）', async () => {
  const store = await demoRefineSeed(pages);
  const st = demoRefineStatus(store);
  const home = st.pages[0];
  const bad = await demoRefineImport(store, { pageKey: 'a-home', html: pages[0].html.replace('</body>', '<script>alert(1)</script></body>'), expectCurSha: home.curSha, at });
  assert.equal(bad.ok, false);
  assert.ok(['unsafe-html', 'no-csp'].includes(bad.reason), bad.reason);
  const edited = pages[0].html.replace('トップ', 'トップ（手直し）');
  const ok = await demoRefineImport(store, { pageKey: 'a-home', html: edited, expectCurSha: home.curSha, at });
  assert.equal(ok.ok, true);
  assert.equal(ok.k, 1);
  assert.equal(ok.unchanged, false);
  const st2 = demoRefineStatus(ok.store);
  assert.deepEqual(refineChangedPageKeys(st2.pages), ['a-home']);
  assert.equal((await readerOf(ok.store).read(st2.pages[0].curSha)).ok, true);
  // 元の store は変わらない（不変。保存先も無い）
  assert.deepEqual(refineChangedPageKeys(demoRefineStatus(store).pages), []);
  // 同じ内容の取り込みは版を増やさない
  const same = await demoRefineImport(ok.store, { pageKey: 'a-home', html: edited, expectCurSha: st2.pages[0].curSha, at });
  assert.equal(same.ok && same.unchanged, true);
});

test('import・revert: 画面が見ていた sha と違えば state-moved。未知のページは断る', async () => {
  const store = await demoRefineSeed(pages);
  const r = await demoRefineImport(store, { pageKey: 'a-home', html: pages[0].html, expectCurSha: 'f'.repeat(64), at });
  assert.deepEqual([r.ok, r.reason], [false, 'state-moved']);
  assert.equal((await demoRefineImport(store, { pageKey: 'zzz', html: pages[0].html, expectCurSha: 'f'.repeat(64), at })).ok, false);
  assert.equal(demoRefineRevert(store, { pageKey: 'a-home', toRev: 0, expectCurSha: 'f'.repeat(64), at }).reason, 'state-moved');
});

test('revert: 過去の版（0＝承認版）を新しい版として積む。履歴は k の昇順で、戻した印が付く', async () => {
  let store = await demoRefineSeed(pages);
  const root = demoRefineStatus(store).pages[0];
  const i1 = await demoRefineImport(store, { pageKey: 'a-home', html: pages[0].html.replace('トップ', 'A案'), expectCurSha: root.curSha, at });
  store = i1.store;
  const cur1 = demoRefineStatus(store).pages[0].curSha;
  const rv = demoRefineRevert(store, { pageKey: 'a-home', toRev: 0, expectCurSha: cur1, at });
  assert.equal(rv.ok, true);
  assert.equal(rv.k, 2);
  const revs = demoRefineRevs(rv.store, 'a-home');
  assert.deepEqual(revs.map((r) => [r.k, r.origin, r.revertTo]), [[1, 'import', undefined], [2, 'revert', 0]]);
  // 戻すと承認版と同じ中身なので「変更なし」に戻る
  assert.deepEqual(refineChangedPageKeys(demoRefineStatus(rv.store).pages), []);
  // 今と同じ中身へ戻しても積まない
  const again = demoRefineRevert(rv.store, { pageKey: 'a-home', toRev: 0, expectCurSha: demoRefineStatus(rv.store).pages[0].curSha, at });
  assert.equal(again.ok && again.unchanged, true);
  assert.equal(demoRefineRevert(store, { pageKey: 'a-home', toRev: 9, expectCurSha: cur1, at }).ok, false);
});

test('配線の固定（NC-HIO-8）: デモの手直しは保存も通信もしない。HTML を DOM に入れない', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  for (const f of ['../../src/features/design/DemoRefineSection.tsx', '../../src/features/design/demoRefine.ts']) {
    const src = read(f);
    assert.ok(!/firebase|httpsCallable|fetch\(|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|from '@\/live\/(designRefineApi|firebase)/.test(src), f);
  }
  const page = read('../../src/features/design/DesignStudioPage.tsx');
  assert.match(page, /DemoRefineSection/);
  assert.match(page, /after=\{locked && selectedVariant/);
});
