// demo のデザイン画面（デザインスタジオ・デザイン要件定義・全画面プレビュー・営業プレゼン・プチ要件定義・previews・ポータルのトップデザイン区画）が、
// 共用への移動（LIVE_DESIGN_IMPL_PLAN U-S1）と previews の props 化（U-P）の前後で 1 文字も変わらないことの確認（Q-4・回帰 6・AC-32・UK-2）。
// 方法: 同じ固定の日時・同じ demo の保存データで renderToStaticMarkup し、移動前（4b2db71）の出力の sha256 と比べる。
// demo の見た目を意図して変えたときだけ、`UPDATE_DEMO_SNAPSHOT=1 npm run test:unit` で表示された値に置き換える（理由をコミットに書く）。
//
// テストのための束ね方（tests/unit/tsxBundle.mjs と同じ規則に、束ねた写しだけへの書き換えを 3 つ足す。src は変えない）:
//   1. DeviceFrame の採寸 `const [avail, setAvail] = useState(0)` の初期値を 1280 にする。SSR では ResizeObserver が動かず
//      幅 0 のまま previews が描かれないため（これが無いと previews の中身が基準値に入らない）。U-P で部品を分けてもこの 1 行は残すこと
//   2. PresentPage の DesignSlide、3. PetitResult の Design を export する（どちらも state の初期値ではデザインの画面が出ないため）
//   書き換えが 1 つでも当たらなければ失敗する（黙って previews の無い基準値と比べない）。
// 実行: npm run test:unit
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';

// 日時の表示（formatDateTime は端末の時刻帯）を環境に依らず同じにする（JST）
process.env.TZ = 'Asia/Tokyo';

/** 移動前（4b2db71）の出力の sha256（先頭 16 桁） */
const BASELINE = {
  'studio-admin-sitemapPending': '59b7fa449079159d',
  'studio-admin-reqMissing': 'a229deefacd2b56d',
  'studio-admin-ready': '2206d84edeab1e08',
  'studio-admin-requested': '4f33c99ed73e1f1c',
  'studio-admin-approved': '01c54ae2d8ac1523',
  'studio-admin-built': '7a15abc255952517',
  'studio-admin-p1': '6b50a29e87cc9482',
  'req-admin-editable': '45361262df984c63',
  'req-admin-approved': '632e1c9f530bdb3f',
  'req-admin-empty': '90947737554e2616',
  'studio-dev-sitemapPending': 'a7e6cd793222f00a',
  'studio-dev-reqMissing': '77f27f7a8261bf8d',
  'studio-dev-ready': '8b76c472eff0a7ca',
  'studio-dev-requested': '387fcc8fb354899f',
  'studio-dev-approved': '135770c3da5783bb',
  'studio-dev-built': '7169204e5c59badc',
  'studio-dev-p1': 'cdc0fd977db2de9d',
  'req-dev-editable': '9f4dcbfe7e4293b2',
  'req-dev-approved': '901d7c69cedc1711',
  'req-dev-empty': 'ef1f69bbb78bde4f',
  'preview-p3-minimal-0-pc': '1b40b0561298a840',
  'preview-p3-minimal-0-tablet': '95c77230dfc5914f',
  'preview-p3-minimal-0-phone': 'a51b761f898738cf',
  'preview-p3-minimal-1-pc': '7020350d529c84e8',
  'preview-p3-minimal-1-tablet': 'a2d0914c0bc597c2',
  'preview-p3-minimal-1-phone': '2aa091096405f22c',
  'preview-p3-creative-0-pc': '125c6dafa73aa1cf',
  'preview-p3-creative-0-tablet': '07811108fc08f468',
  'preview-p3-creative-0-phone': '3ed0fa157b42c02f',
  'preview-p3-creative-1-pc': '424ef7732a1a939a',
  'preview-p3-creative-1-tablet': '51d21adc2c160196',
  'preview-p3-creative-1-phone': '77e5e833cb8f0a46',
  'preview-p3-premium-0-pc': '55efd4be445b0fc6',
  'preview-p3-premium-0-tablet': '0dc98f2cc9841b73',
  'preview-p3-premium-0-phone': '1071de297117bfa5',
  'preview-p3-premium-1-pc': 'ca5728094400422c',
  'preview-p3-premium-1-tablet': '775cd8b781fa1622',
  'preview-p3-premium-1-phone': '57ff3e0a22bbed5c',
  'preview-p3-site': '304a3db1fbb00b02',
  'preview-p6-site-live': 'f87d7600868439bd',
  'preview-p1-default': 'fec49b24a2e9df60',
  'preview-p3-invalid': '7020350d529c84e8',
  'frame-p3-minimal-0-pc': '27697473dedff3eb',
  'frame-p3-minimal-0-tablet': 'c717357339345933',
  'frame-p3-minimal-0-phone': '76c1f51afe43c0ed',
  'frame-p3-minimal-1-pc': 'c6204af939331a6d',
  'frame-p3-minimal-1-tablet': '01472430c54b63fe',
  'frame-p3-minimal-1-phone': '1cdde7ed678fb18f',
  'frame-p3-minimal-thumb': '816f437f93f519fe',
  'frame-p3-minimal-bare': '2199c5d28c516035',
  'frame-p3-creative-0-pc': 'eecd88b3baa4f906',
  'frame-p3-creative-0-tablet': '7c94ded277ef114b',
  'frame-p3-creative-0-phone': '24198162465ca8d9',
  'frame-p3-creative-1-pc': 'cb001123f55e7ff1',
  'frame-p3-creative-1-tablet': '724356d46fa50bab',
  'frame-p3-creative-1-phone': '0a69ed4a36ff036c',
  'frame-p3-creative-thumb': 'f880d16a624f7f75',
  'frame-p3-creative-bare': '63ee50ffd068e259',
  'frame-p3-premium-0-pc': 'b3a620a225b9853e',
  'frame-p3-premium-0-tablet': 'd31833a918aab7db',
  'frame-p3-premium-0-phone': 'a8ae9e67e4f0b507',
  'frame-p3-premium-1-pc': 'c1a3b813b76fd78a',
  'frame-p3-premium-1-tablet': 'fa94544fb34321d1',
  'frame-p3-premium-1-phone': 'ae859285dfbb80c2',
  'frame-p3-premium-thumb': 'e079572abcd1db1e',
  'frame-p3-premium-bare': '7aeea7031eb62060',
  'frame-p1-minimal-0-pc': '93fd186192e98e5d',
  'frame-p1-minimal-0-tablet': '329bc7138e13a4d5',
  'frame-p1-minimal-0-phone': 'b904ce6145ce7e13',
  'frame-p1-minimal-1-pc': 'feebe460c3014d04',
  'frame-p1-minimal-1-tablet': '908a2167817e0457',
  'frame-p1-minimal-1-phone': '4ed7e19c8e692ad9',
  'frame-p1-minimal-thumb': '09d522d623e2bd50',
  'frame-p1-minimal-bare': 'ce6146710a43a905',
  'frame-p1-creative-0-pc': '7abdc38ae0295a46',
  'frame-p1-creative-0-tablet': 'a34812edc56e3463',
  'frame-p1-creative-0-phone': '80f98e41a25da837',
  'frame-p1-creative-1-pc': 'cf579779e91407f2',
  'frame-p1-creative-1-tablet': 'd5bed1e9a1817180',
  'frame-p1-creative-1-phone': '530212b8d4eac694',
  'frame-p1-creative-thumb': 'f82877b77ceb88a8',
  'frame-p1-creative-bare': '760074c6608a9355',
  'frame-p1-premium-0-pc': '97b9c3d33f670ae7',
  'frame-p1-premium-0-tablet': 'dd98288c774766e6',
  'frame-p1-premium-0-phone': 'e8c61d812b53d799',
  'frame-p1-premium-1-pc': 'a8dc60743ebec116',
  'frame-p1-premium-1-tablet': '3ba81a9bc5ff5389',
  'frame-p1-premium-1-phone': 'a5f8fce204a9a712',
  'frame-p1-premium-thumb': '4fa789db144dd15b',
  'frame-p1-premium-bare': '3997877913521fd5',
  'present-design-p1': 'b45e72041eba418f',
  'present-design-p3': '60ca2ced7ad89152',
  'petit-summary': 'a452636a4da0c231',
  'petit-design-auto': '16e2835e5a4cb71f',
  'petit-design-minimal': 'cbcf74e21a45372c',
  'petit-frame-minimal-0': '9f6c1bc31043931a',
  'petit-frame-minimal-1': 'c59ecbf820a819e5',
  'petit-frame-creative-0': '8deb2728c41055b7',
  'petit-frame-creative-1': '7cdbb9b1bea8a892',
  'petit-frame-premium-0': '3da31b406e490bd7',
  'petit-frame-premium-1': '2b954cd79912f5ca',
  'portal-design-notRequested': '99cb419e3a78e506',
  'portal-design-beforeSelect': 'fd9787882923f769',
  'portal-design-selected': '638a64d3984c5891',
  'portal-design-approved': '0e3176156167d58c',
  'portal-design-built': '83be26f72c30422e',
  'portal-design-preview': '6a032937f4e829ee',
};

/**
 * ピンの道具を出す描画（U4。理由: ピンの道具と caption の 1 文の追加）。BASELINE は変えず、ピンありの場合だけをここへ足す
 * 値は UPDATE_DEMO_SNAPSHOT=1 で出す。DUMP_DIR の前後差分がピンの要素（ボタン・件数・一覧の枠・caption 1 文）だけであることを確かめてから更新する
 */
const BASELINE_PINS = {
  'pins-studio-requested': 'e72b3b267bc06c0c',
  'pins-studio-dev-requested': '3c14b8fa13f790ca',
  'pins-studio-withPin': '367b15db2f62eefe',
  'pins-preview-p3-minimal-0-pc': '3c39b86c284f7619',
  'pins-preview-p3-minimal-0-phone-withPin': 'bdfa6afa75aed29c',
  'pins-preview-p3-site-noPins': '304a3db1fbb00b02',
  'pins-portal-withPin': '9961e2c5e6154ff4',
};

const NOW = Date.parse('2026-11-28T03:00:00.000Z');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const out = path.join(root, 'node_modules', '.cache', 'unit-tsx');

function pick(base) {
  for (const c of [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

const AVAIL_RE = /(const \[avail, setAvail\] = useState)\(0\)/g;
const hits = { avail: 0, designSlide: 0, petitDesign: 0 };
const CSS_STUB = '\0unit-css-stub';
const plugin = {
  name: 'unit-tsx-design-same',
  resolveId(spec, importer) {
    if (spec.endsWith('.css')) return CSS_STUB;
    if (spec.startsWith('@/')) return pick(path.join(src, spec.slice(2)));
    if (path.isAbsolute(spec)) return pick(spec);
    if (spec.startsWith('.') && importer) return pick(path.resolve(path.dirname(importer), spec));
    if (/^(react|react-dom)(\/|$)/.test(spec)) return { id: spec, external: true };
    return null;
  },
  load(id) {
    return id === CSS_STUB ? 'export {};' : null;
  },
  transform(code, id) {
    const f = id.replace(/\\/g, '/');
    let next = code;
    if (f.includes('/src/features/design/')) {
      next = next.replace(AVAIL_RE, (_, head) => { hits.avail++; return `${head}(1280)`; });
    }
    if (f.endsWith('/src/features/present/PresentPage.tsx') && /\bfunction DesignSlide\(/.test(code)) {
      hits.designSlide++;
      next += '\nexport { DesignSlide as __UB_DesignSlide };\n';
    }
    if (f.endsWith('/src/features/present/petit/PetitResult.tsx') && /\bfunction Design\(/.test(code)) {
      hits.petitDesign++;
      next += '\nexport { Design as __UB_PetitDesign };\n';
    }
    return next === code ? null : { code: next };
  },
};

async function importEntry(code) {
  fs.mkdirSync(out, { recursive: true });
  const tag = `ub-${process.pid}-${Date.now()}`;
  const entry = path.join(out, `entry-${tag}.tsx`);
  fs.writeFileSync(entry, code);
  const bundle = await rolldown({
    input: entry, plugins: [plugin], platform: 'node', logLevel: 'silent',
    transform: { define: { 'import.meta.env': '{}' }, jsx: { runtime: 'automatic' } },
  });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(out, `bundle-${tag}.mjs`);
  fs.writeFileSync(file, output[0].code);
  try {
    return await import(pathToFileURL(file).href);
  } finally {
    fs.rmSync(entry, { force: true });
    fs.rmSync(file, { force: true });
  }
}

const ENTRY = `
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DemoStoreProvider } from '@/store/DemoStore';
import { ThemeModeProvider } from '@/theme/ThemeMode';
import { ToastProvider } from '@/hooks/useToast';
import DesignStudioPage from '@/features/design/DesignStudioPage';
import DesignRequirementsPage from '@/features/design/DesignRequirementsPage';
import DesignPreviewPage from '@/features/design/DesignPreviewPage';
import { DeviceFrame } from '@/features/design/DeviceFrame';
import PortalApprovalsPage from '@/features/portal/PortalApprovalsPage';
import { __UB_DesignSlide as DesignSlide } from '@/features/present/PresentPage';
import { PetitResult, __UB_PetitDesign as PetitDesign } from '@/features/present/petit/PetitResult';
import { petitSitemap, petitDesignContext } from '@/features/present/petit/petitPlan';
export { createSeedState } from '@/store/seed';
export { STORAGE_KEY } from '@/services/storage';
const wrap = (url, el) => renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><DemoStoreProvider><ThemeModeProvider><ToastProvider>{el}</ToastProvider></ThemeModeProvider></DemoStoreProvider></MemoryRouter>);
export const studio = (url) => wrap(url, <DesignStudioPage pinsOff />);
export const studioPins = (url) => wrap(url, <DesignStudioPage />);
export const req = (url) => wrap(url, <DesignRequirementsPage />);
export const preview = (url) => wrap(url, <DesignPreviewPage pinsOff />);
export const previewPins = (url) => wrap(url, <DesignPreviewPage />);
export const portal = (url, p) => wrap(url, <PortalApprovalsPage preview={p} />);
export const slide = (url) => wrap(url, <DesignSlide />);
export const petit = (input) => wrap('/present/petit', <PetitResult input={input} onEdit={() => {}} onRegister={() => {}} registerBlocker={null} />);
export const petitDesign = (input) => wrap('/present/petit', <PetitDesign input={input} />);
export const frame = (p) => wrap('/ai-studio/design', <DeviceFrame {...p} />);
export const petitFrame = (input, p) => { const sm = petitSitemap(input); return wrap('/present/petit', <DeviceFrame {...p} ctx={petitDesignContext(input, sm.state)} />); };
`;

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

const PETIT = {
  clientName: '山田工務店', siteUrl: 'https://yamada-koumuten.example.jp', industry: '工務店', purposes: ['採用を強化したい', 'ブランドを刷新したい'],
  issue: 'スマホで見づらい', target: '30代の子育て世帯', mustPages: ['施工事例'], cv: '問い合わせ', cap: 5, direction: 'auto',
};

test('demo のデザイン画面・previews・ポータルのトップデザイン区画の出力が移動前と同じ（props が無い経路）', async () => {
  const m = await importEntry(ENTRY);
  assert.ok(hits.avail >= 1, 'DeviceFrame の採寸の初期値（const [avail, setAvail] = useState(0)）が見つからない。previews を描けない');
  assert.equal(hits.designSlide, 1, 'PresentPage の DesignSlide が見つからない');
  assert.equal(hits.petitDesign, 1, 'PetitResult の Design が見つからない');
  const store = new Map();
  globalThis.window = {
    innerHeight: 800, innerWidth: 1280, addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  };
  const origError = console.error;
  // SSR の既知の警告（useLayoutEffect・MUI の prop-types）は出力に関係しないので黙らせる
  console.error = () => {};
  mock.timers.enable({ apis: ['Date'], now: NOW });
  try {
    const seed = m.createSeedState();
    const withP3 = (patch) => {
      const s = structuredClone(seed);
      s.currentProjectId = 'p3';
      const w = s.projectWork.p3;
      patch(w);
      return s;
    };
    // seed の p3: サイトマップ承認済み・デザイン要件の回答あり・デザインの承認依頼済み・案は未選択
    // 段階: サイトマップ未承認 → 要件未完 → 3 案（依頼前） → 依頼済み・選択前（seed のまま） → 選択後 → 採用・承認済み → 構築完了
    const ready = (w) => { delete w.approvalRequests.design; };
    const sitemapPending = (w) => { ready(w); delete w.sitemap.approvedAt; delete w.approvalRequests.sitemap; };
    const reqMissing = (w) => { ready(w); w.design.answers = {}; w.design.answerMeta = {}; };
    const selected = (w) => { w.design.selected = 'premium'; };
    const approved = (w) => { selected(w); w.design.approvedAt = '2026-11-28T01:00:00.000Z'; };
    const built = (w) => { approved(w); w.design.buildCompletedAt = '2026-11-28T02:00:00.000Z'; };
    const cases = {};
    for (const [area, base] of [['admin', '/ai-studio/design'], ['dev', '/dev/design']]) {
      cases[`studio-${area}-sitemapPending`] = ['studio', base, withP3(sitemapPending), 'サイトマップのお客様承認の後に作成します'];
      cases[`studio-${area}-reqMissing`] = ['studio', base, withP3(reqMissing), '先にデザイン要件定義を入力してください'];
      cases[`studio-${area}-ready`] = ['studio', base, withP3(ready), 'お客様の採用待ち'];
      cases[`studio-${area}-requested`] = ['studio', base, withP3(() => {}), 'お客様の採用待ち'];
      cases[`studio-${area}-approved`] = ['studio', base, withP3(approved), '承認済み'];
      cases[`studio-${area}-built`] = ['studio', base, withP3(built), '構築が完了しました'];
      cases[`studio-${area}-p1`] = ['studio', base, seed, null];
      cases[`req-${area}-editable`] = ['req', `${base}/requirements`, withP3(ready), 'デザインスタジオで3つのデザイン案を作れます'];
      cases[`req-${area}-approved`] = ['req', `${base}/requirements`, withP3(approved), '閲覧だけできます'];
      cases[`req-${area}-empty`] = ['req', `${base}/requirements`, withP3(reqMissing), '必須の質問があと'];
    }
    for (const design of ['minimal', 'creative', 'premium']) {
      for (const screen of [0, 1]) {
        for (const device of ['pc', 'tablet', 'phone']) {
          cases[`preview-p3-${design}-${screen}-${device}`] = ['preview', `/design-preview?project=p3&design=${design}&screen=${screen}&device=${device}`, withP3(() => {}), '見本の表示だけです'];
        }
      }
    }
    cases['preview-p3-site'] = ['preview', '/design-preview?project=p3&design=premium&mode=site&check=品質確認', withP3(built), '制作中のサイト'];
    cases['preview-p6-site-live'] = ['preview', '/design-preview?project=p6&design=premium&mode=site', seed, '公開中のサイト'];
    cases['preview-p1-default'] = ['preview', '/design-preview', seed, '見本の表示だけです'];
    cases['preview-p3-invalid'] = ['preview', '/design-preview?project=p3&design=evil&screen=99&device=tv', withP3(() => {}), '見本の表示だけです'];
    // previews（DeviceFrame 経由。3 案 × 2 画面 × 3 端末、サムネイル・枠なし、案件 p3（ブランド色あり）・p1（見本））
    for (const [pid, state] of [['p3', withP3(() => {})], ['p1', seed]]) {
      for (const design of ['minimal', 'creative', 'premium']) {
        for (const screen of [0, 1]) {
          for (const device of ['pc', 'tablet', 'phone']) {
            cases[`frame-${pid}-${design}-${screen}-${device}`] = ['frame', { design, device, screen, projectId: pid, label: 'x' }, state, null];
          }
        }
        cases[`frame-${pid}-${design}-thumb`] = ['frame', { design, device: 'pc', screen: 1, projectId: pid, thumbnail: true, viewportHeight: 760 }, state, null];
        cases[`frame-${pid}-${design}-bare`] = ['frame', { design, device: 'pc', screen: 0, projectId: pid, bare: true, viewportHeight: 900 }, state, null];
      }
    }
    // 営業プレゼン（デザインのスライド）・プチ要件定義
    cases['present-design-p1'] = ['slide', '/present', seed, '3つのデザイン案を生成'];
    cases['present-design-p3'] = ['slide', '/present', withP3(() => {}), '3つのデザイン案を生成'];
    cases['petit-summary'] = ['petit', PETIT, seed, 'プチ要件定義'];
    cases['petit-design-auto'] = ['petitDesign', PETIT, seed, 'デザインの方向'];
    cases['petit-design-minimal'] = ['petitDesign', { ...PETIT, direction: 'minimal', cv: '来店予約' }, seed, 'デザインの方向'];
    for (const design of ['minimal', 'creative', 'premium']) {
      for (const screen of [0, 1]) cases[`petit-frame-${design}-${screen}`] = ['petitFrame', { design, device: 'pc', screen }, seed, null];
    }
    // ポータルのトップデザイン区画（依頼前・選択前・選択後・承認後・構築完了・説明用の表示）
    cases['portal-design-notRequested'] = ['portal', '/portal/approvals', withP3(ready), null];
    cases['portal-design-beforeSelect'] = ['portal', '/portal/approvals', withP3(() => {}), '案を 1 つ選ぶと承認できます'];
    cases['portal-design-selected'] = ['portal', '/portal/approvals', withP3(selected), '選んだ案・ページを開きます'];
    cases['portal-design-approved'] = ['portal', '/portal/approvals', withP3(approved), '承認済み 2026/11/28 10:00'];
    cases['portal-design-built'] = ['portal', '/portal/approvals', withP3((w) => { built(w); w.approvalRequests.build = '2026-11-28T02:30:00.000Z'; }), '全ページの制作が'];
    cases['portal-design-preview'] = ['portalPreview', '/client-view/approvals', withP3(() => {}), '説明用の表示'];

    // ピンあり（BASELINE_PINS）: 道具だけ（0 件）と、1 件置いた後の studio・preview・portal の caption
    const PIN = {
      schemaVersion: 1, revision: 1, variant: 'minimal', pageKey: 'top', screen: 0, pageLabel: 'トップ', device: 'pc', x: 200, y: 300, pinNo: 1,
      text: 'ロゴを大きくしたい', resolved: false, side: 'client', createdAt: '2026-11-28T02:00:00.000Z', updatedAt: '2026-11-28T02:00:00.000Z',
      editSeq: 1, textSide: 'client', textAt: '2026-11-28T02:00:00.000Z',
    };
    const REV = { schemaVersion: 1, revision: 1, nextPinNo: 2, activeCount: 1, byKey: { 'minimal|pc|0': 1 }, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 1, updatedAt: '2026-11-28T02:00:00.000Z' };
    const withPin = (w) => { w.design.pins = { abcdefghij0123456789: PIN }; w.design.pinRevs = { r1: REV }; };
    const pinCases = {
      'pins-studio-requested': ['studioPins', '/ai-studio/design', withP3(() => {}), 'ピン'],
      'pins-studio-dev-requested': ['studioPins', '/dev/design', withP3(() => {}), 'ピン'],
      'pins-studio-withPin': ['studioPins', '/ai-studio/design', withP3(withPin), '未解決 1 件'],
      'pins-preview-p3-minimal-0-pc': ['previewPins', '/design-preview?project=p3&design=minimal&screen=0&device=pc', withP3(() => {}), 'ピン'],
      'pins-preview-p3-minimal-0-phone-withPin': ['previewPins', '/design-preview?project=p3&design=minimal&screen=0&device=phone', withP3(withPin), 'ピン'],
      'pins-preview-p3-site-noPins': ['previewPins', '/design-preview?project=p3&design=premium&mode=site&check=品質確認', withP3(built), '制作中のサイト'],
      'pins-portal-withPin': ['portal', '/portal/approvals', withP3(withPin), '未解決のピンが 1 件あります'],
    };
    const gotPins = {};
    for (const [name, [kind, arg, state, must]] of Object.entries(pinCases)) {
      store.clear();
      store.set(m.STORAGE_KEY, JSON.stringify(state));
      const html = kind === 'portal' ? m.portal(arg, false) : m[kind](arg);
      if (process.env.DUMP_DIR) fs.writeFileSync(`${process.env.DUMP_DIR}/${name}.html`, html);
      assert.ok(html.includes(must), `${name}: 想定の画面になっていない（${must}）`);
      gotPins[name] = hash(html);
    }
    if (process.env.UPDATE_DEMO_SNAPSHOT) console.log(JSON.stringify(gotPins, null, 2));
    assert.deepEqual(gotPins, BASELINE_PINS);
    // 件数ゼロで pinsOff でない studio は BASELINE と違う（ピンの道具が出る）。mode=site の preview は BASELINE と同じ（出さない）
    assert.equal(gotPins['pins-preview-p3-site-noPins'], BASELINE['preview-p3-site']);

    const got = {};
    for (const [name, [kind, arg, state, must]] of Object.entries(cases)) {
      store.clear();
      store.set(m.STORAGE_KEY, JSON.stringify(state));
      const html = kind === 'portal' ? m.portal(arg, false) : kind === 'portalPreview' ? m.portal(arg, true)
        : kind === 'petitFrame' ? m.petitFrame(PETIT, arg) : m[kind](arg);
      if (process.env.DUMP_DIR) fs.writeFileSync(`${process.env.DUMP_DIR}/${name}.html`, html);
      if (process.env.DUMP) console.log(name, html.replace(/<style[^>]*>[^<]*<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 600));
      if (must) assert.ok(html.includes(must), `${name}: 想定の画面になっていない（${must}）`);
      got[name] = hash(html);
    }
    if (process.env.UPDATE_DEMO_SNAPSHOT) console.log(JSON.stringify(got, null, 2));
    assert.deepEqual(got, BASELINE);
  } finally {
    mock.timers.reset();
    console.error = origError;
    delete globalThis.window;
  }
});
