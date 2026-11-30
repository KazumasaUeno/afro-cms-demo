// デザインの版文書の allowlist と contentHash（LIVE_DESIGN_IMPL_PLAN U-S2・Q-6・Q-11・DS-3・DS-13・DS-24・DT-05・DT-22・sec M-1）。
// toDesignVersion が深い allowlist（ctx 18・meta 6・basis 6）だけで版を組み、未知キー・mood・brandNote・score・回答を捨て、
// 色・書体を検査し、accent のキー無しで hash がぶれないことの確認。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importTsxSource } from './tsxBundle.mjs';

const m = await importTsxSource(`
export { designContextFrom, personalize, copyFor } from '@/shared/ai/designRules';
export { DESIGN_VARIANTS, OFFERED_DESIGN_IDS } from '@/shared/ai/designVariants';
export * from '@/shared/ai/designVersion';
export { seedProjects } from '@/data/projects';
export { seedWorkFor } from '@/store/projectWork';
export { sitemapCreated, sitemapFor } from '@/data/sitemap';
`);

const CANARY = 'CANARY-7f3e-do-not-leak';
const p = m.seedProjects().find((x) => x.id !== 'p1' && x.accent) ?? m.seedProjects().find((x) => x.id !== 'p1');
const work = m.seedWorkFor(p.id, p.stage);
const sm = m.sitemapCreated(work.sitemap) ? work.sitemap : m.sitemapFor(p.id);
// q-image は規則の sub に入る（回答がお客様に出る＝DS-4 の受容）ので canary を入れない。q-brand（brandNote）・q-design-ref は版に出ない
const designAnswers = { ...work.design.answers, 'q-image': '誠実', 'q-brand': `${CANARY} brand`, 'q-design-ref': `https://x.example/${CANARY}` };
const baseCtx = (over = {}) =>
  m.designContextFrom({
    project: { id: p.id, siteName: p.siteName, clientName: p.clientName, siteUrl: p.siteUrl, industry: p.industry, accent: '#2563EB', ...over },
    hearing: work.requirements.answers,
    designAnswers,
    sitemapAfter: sm.after,
  });
const ctxByVariantOf = (ctx) => Object.fromEntries(m.OFFERED_DESIGN_IDS.map((id) => {
  const c = m.copyFor(ctx, id);
  const { variantCopy, ...rest } = ctx; // eslint-disable-line no-unused-vars
  return [id, { ...rest, eyebrow: c.eyebrow, headline: c.headline, sub: c.sub, ctaLabel: c.cta }];
}));
const metaByVariantOf = (ctx) => Object.fromEntries(m.DESIGN_VARIANTS.map((v) => [v.id, m.personalize(v, ctx)]));
const BASIS = { sitemapRevision: 2, sitemapContentHash: 'a'.repeat(64), reqRevision: 1, answersSeq: 5 };
const input = (over = {}) => {
  const ctx = baseCtx();
  return { ctxByVariant: ctxByVariantOf(ctx), metaByVariant: metaByVariantOf(ctx), copySource: 'rule', basis: BASIS, revision: 1, ...over };
};
const clone = (v) => JSON.parse(JSON.stringify(v));
const keys = (o) => Object.keys(o).sort();

test('deep allowlist keys exact (ctx 19（cta2 は任意）/meta 6/basis 6)', () => {
  assert.equal(m.DESIGN_CTX_SHAPE.keys.length, 19);
  assert.equal(m.DESIGN_META_KEYS.length, 6);
  assert.equal(m.DESIGN_BASIS_KEYS.length, 6);
  const doc = m.toDesignVersion(input({ basis: { ...BASIS, aiRequestId: '0b8f8e5e-4c1d-4a3e-9f00-000000000001', promptVersion: 'PRM-DSGN-001@1' }, copySource: 'ai' }));
  assert.deepEqual(keys(doc), ['basis', 'copySource', 'offered', 'revision', 'schemaVersion', 'templateVersion', 'variants']);
  assert.deepEqual(keys(doc.basis), [...m.DESIGN_BASIS_KEYS].sort());
  assert.deepEqual(keys(doc.variants), [...m.OFFERED_DESIGN_IDS].sort());
  for (const id of m.OFFERED_DESIGN_IDS) {
    const { ctx, meta } = doc.variants[id];
    assert.deepEqual(keys(doc.variants[id]), ['ctx', 'meta']);
    // cta2 は AI 文言の版だけ（規則の ctx には無い＝キー無し）
    assert.deepEqual(keys(ctx), m.DESIGN_CTX_SHAPE.keys.filter((k) => k !== 'cta2').sort(), id);
    assert.deepEqual(keys(meta), [...m.DESIGN_META_KEYS].sort(), id);
    for (const h of ctx.highlights) assert.deepEqual(keys(h), [...m.DESIGN_CTX_SHAPE.highlightKeys].sort());
    for (const it of ctx.items) assert.deepEqual(keys(it), [...m.DESIGN_CTX_SHAPE.itemKeys].sort());
    for (const pg of ctx.pages) {
      assert.deepEqual(keys(pg), [...m.DESIGN_CTX_SHAPE.pageKeys].sort());
      for (const b of pg.blocks) assert.deepEqual(keys(b), [...m.DESIGN_CTX_SHAPE.blockKeys].sort());
    }
    assert.equal(ctx.display.length, 3);
    assert.equal(meta.palette.length, 4);
  }
  assert.ok(doc.variants.minimal.ctx.highlights.length > 0, 'fixture に highlights が無い');
  assert.ok(doc.variants.minimal.ctx.items.length > 0, 'fixture に items が無い');
  // basis の任意キーは無ければキー無し
  const rule = m.toDesignVersion(input());
  assert.deepEqual(keys(rule.basis), ['answersSeq', 'reqRevision', 'sitemapContentHash', 'sitemapRevision']);
});

test('nested unknown keys dropped (pages[0].blocks[0].secret, highlights[0].x)', () => {
  const inp = input();
  const c = inp.ctxByVariant.minimal;
  c.highlights[0] = { ...c.highlights[0], x: CANARY };
  c.items[0] = { ...c.items[0], secret: CANARY };
  c.pages = [{ key: 'k', label: 'L', path: '/l', lead: 'lead', cta: false, extra: CANARY, blocks: [{ title: 't', text: 'x', secret: CANARY }] }];
  const doc = m.toDesignVersion(inp);
  assert.ok(!JSON.stringify(doc).includes(CANARY));
  assert.deepEqual(doc.variants.minimal.ctx.pages[0], { key: 'k', label: 'L', path: '/l', lead: 'lead', cta: false, blocks: [{ title: 't', text: 'x' }] });
});

test('array caps (pages 3 → 2, display 4 → 3, palette 5 → 4)', () => {
  const inp = input();
  const pg = (k) => ({ key: k, label: k, path: `/${k}`, lead: '', blocks: [], cta: false });
  inp.ctxByVariant.creative.pages = [pg('a'), pg('b'), pg('c')];
  inp.ctxByVariant.creative.display = ['A', 'B', 'C', 'D'];
  inp.metaByVariant.creative = { ...inp.metaByVariant.creative, palette: ['#000000', '#111111', '#222222', '#333333', '#444444'] };
  const doc = m.toDesignVersion(inp);
  assert.deepEqual(doc.variants.creative.ctx.pages.map((x) => x.key), ['a', 'b']);
  assert.deepEqual(doc.variants.creative.ctx.display, ['A', 'B', 'C']);
  assert.deepEqual(doc.variants.creative.meta.palette, ['#000000', '#111111', '#222222', '#333333']);
  // 足りない形は拒否
  const short = input();
  short.ctxByVariant.premium.display = ['A', 'B'];
  assert.throws(() => m.toDesignVersion(short), m.DesignVersionError);
  const shortPal = input();
  shortPal.metaByVariant.premium = { ...shortPal.metaByVariant.premium, palette: ['#000000', '#111111', '#222222'] };
  assert.throws(() => m.toDesignVersion(shortPal), m.DesignVersionError);
});

test('accent absent key keeps hash stable', async () => {
  const ctx = baseCtx({ accent: undefined });
  assert.ok('accent' in ctx && ctx.accent === undefined, 'designContextFrom は accent を undefined で持つ（前提）');
  const withUndef = { ctxByVariant: ctxByVariantOf(ctx), metaByVariant: metaByVariantOf(ctx), copySource: 'rule', basis: BASIS, revision: 1 };
  const noKey = clone({ ...withUndef, ctxByVariant: ctxByVariantOf(ctx) }); // JSON 往復でキーごと消える
  for (const id of m.OFFERED_DESIGN_IDS) assert.ok(!('accent' in noKey.ctxByVariant[id]));
  const a = m.toDesignVersion(withUndef);
  const b = m.toDesignVersion(noKey);
  for (const id of m.OFFERED_DESIGN_IDS) {
    assert.ok(!Object.prototype.hasOwnProperty.call(a.variants[id].ctx, 'accent'), 'undefined を書かない');
    assert.ok(!Object.prototype.hasOwnProperty.call(b.variants[id].ctx, 'accent'));
  }
  assert.deepEqual(a, b);
  assert.equal(await m.designContentHashOf(a), await m.designContentHashOf(b));
  // null も キー無し
  const nul = clone(withUndef);
  for (const id of m.OFFERED_DESIGN_IDS) nul.ctxByVariant[id].accent = null;
  assert.equal(await m.designContentHashOf(m.toDesignVersion(nul)), await m.designContentHashOf(a));
  // accent があれば書く
  const withAccent = m.toDesignVersion(input());
  assert.equal(withAccent.variants.minimal.ctx.accent, '#2563EB');
});

test('unknown/mood/brandNote/score dropped', () => {
  const inp = input();
  for (const id of m.OFFERED_DESIGN_IDS) {
    Object.assign(inp.ctxByVariant[id], { mood: CANARY, brandNote: CANARY, projectId: CANARY, variantCopy: { minimal: { sub: CANARY } }, futureKey: CANARY });
    Object.assign(inp.metaByVariant[id], { extra: CANARY });
    assert.ok(inp.metaByVariant[id].score, 'personalize は score を残す（前提）');
  }
  inp.basis = { ...BASIS, lastError: CANARY, usage: { in: 1 } };
  const doc = m.toDesignVersion(inp);
  const json = JSON.stringify(doc);
  for (const k of ['mood', 'brandNote', 'projectId', 'variantCopy', 'futureKey', 'score', 'extra', 'lastError', 'usage', '"id"']) assert.ok(!json.includes(k), k);
  assert.ok(!json.includes(CANARY));
});

test('canary in answers not in version JSON', () => {
  const inp = input();
  // 入力そのものに回答・answerMeta・editSeq を足しても版に出ない
  const doc = m.toDesignVersion({ ...inp, answers: designAnswers, answerMeta: { x: CANARY }, editSeq: 9, lastError: CANARY });
  const json = JSON.stringify(doc);
  assert.ok(!json.includes(CANARY));
  assert.ok(!json.includes('"answers"') && !json.includes('"answerMeta"') && !json.includes('editSeq'));
  // fixture の ctx（mood・brandNote）には canary が入っている（前提）
  assert.ok(JSON.stringify(baseCtx()).includes(CANARY));
});

test('accent/palette non-hex and unknown font rejected', () => {
  const bad = [
    (i) => { i.ctxByVariant.minimal.accent = 'red;background:url(https://x)'; },
    (i) => { i.ctxByVariant.minimal.accent = '#12345'; },
    (i) => { i.ctxByVariant.minimal.accent = 123; },
    (i) => { i.metaByVariant.creative = { ...i.metaByVariant.creative, palette: ['#000000', 'url(https://x)', '#222222', '#333333'] }; },
    (i) => { i.metaByVariant.creative = { ...i.metaByVariant.creative, palette: ['#000000', '#11111g', '#222222', '#333333'] }; },
    (i) => { i.metaByVariant.premium = { ...i.metaByVariant.premium, fonts: 'Comic Sans; src:url(https://x)' }; },
    (i) => { i.ctxByVariant.minimal.headline = [1, 2]; },
    (i) => { i.ctxByVariant.minimal.coffee = 'false'; },
    (i) => { delete i.ctxByVariant.premium; },
    (i) => { i.copySource = 'human'; },
    (i) => { i.revision = 0; },
    (i) => { i.basis = { ...BASIS, answersSeq: -1 }; },
  ];
  for (const [n, f] of bad.entries()) {
    const i = input();
    f(i);
    assert.throws(() => m.toDesignVersion(i), m.DesignVersionError, `case ${n}`);
  }
  for (const font of m.DESIGN_FONTS) assert.ok(m.DESIGN_VARIANTS.some((v) => v.fonts === font));
  assert.equal(m.DESIGN_FONTS.length, 3);
});

test('offered equals constant exactly', () => {
  const doc = m.toDesignVersion(input());
  assert.deepEqual(doc.offered, ['minimal', 'creative', 'premium']);
  assert.deepEqual(doc.offered, [...m.OFFERED_DESIGN_IDS]);
  assert.notEqual(doc.offered, m.OFFERED_DESIGN_IDS, '定数を共有しない（写し）');
  assert.equal(doc.templateVersion, 'dsg-tpl@1');
  assert.equal(m.DESIGN_TEMPLATE_VERSION, 'dsg-tpl@1');
  assert.equal(doc.schemaVersion, 1);
  // 入力に余分な案があっても offered と variants は定数のまま
  const inp = input();
  inp.ctxByVariant.extra = inp.ctxByVariant.minimal;
  inp.metaByVariant.extra = inp.metaByVariant.minimal;
  const d2 = m.toDesignVersion(inp);
  assert.deepEqual(Object.keys(d2.variants), ['minimal', 'creative', 'premium']);
});

test('hash changes per visible field', async () => {
  const base = m.toDesignVersion(input());
  const h0 = await m.designContentHashOf(base);
  assert.match(h0, /^[0-9a-f]{64}$/);
  // 同じ入力 → 同じ hash（キーの順に依らない）
  const reordered = clone(base);
  reordered.variants = { premium: reordered.variants.premium, creative: reordered.variants.creative, minimal: reordered.variants.minimal };
  assert.equal(await m.designContentHashOf(reordered), h0);
  const seen = new Set([h0]);
  const mutate = [
    (d) => { d.templateVersion = 'dsg-tpl@2'; },
    (d) => { d.offered = ['minimal', 'creative']; },
    (d) => { d.copySource = 'ai'; },
    (d) => { d.variants.minimal.ctx.headline = ['別の', '見出し']; },
    (d) => { d.variants.creative.ctx.sub += '。'; },
    (d) => { d.variants.premium.meta.palette[0] = '#000001'; },
    (d) => { d.variants.minimal.meta.fonts = m.DESIGN_FONTS[2]; },
    (d) => { d.variants.minimal.ctx.accent = '#000000'; },
    (d) => { d.variants.minimal.ctx.display[2] = 'X'; },
    (d) => { d.variants.creative.ctx.nav = [...d.variants.creative.ctx.nav, '追加']; },
    (d) => { d.variants.premium.ctx.footer = '© other'; },
  ];
  for (const [n, f] of mutate.entries()) {
    const d = clone(base);
    f(d);
    const h = await m.designContentHashOf(d);
    assert.ok(!seen.has(h), `case ${n} で hash が変わらない／重複`);
    seen.add(h);
  }
  // hash に入らない項目（revision・basis・schemaVersion）は hash を変えない
  const d = clone(base);
  d.revision = 7;
  d.basis = { ...d.basis, answersSeq: 99 };
  assert.equal(await m.designContentHashOf(d), h0);
});

test('cta2 (CX-B4): ctx.cta2 があれば版に写り、無ければキー無し（規則の版の contentHash を変えない）。文字列でなければ throw', async () => {
  const rule = m.toDesignVersion(input());
  const withCta2 = input();
  withCta2.ctxByVariant = Object.fromEntries(Object.entries(withCta2.ctxByVariant).map(([id, c]) => [id, { ...c, cta2: `${id} を見る` }]));
  const ai = m.toDesignVersion(withCta2);
  for (const id of m.OFFERED_DESIGN_IDS) {
    assert.equal(rule.variants[id].ctx.cta2, undefined);
    assert.ok(!('cta2' in rule.variants[id].ctx));
    assert.equal(ai.variants[id].ctx.cta2, `${id} を見る`);
    assert.equal(m.copyFor({ projectId: 'x', ...ai.variants[id].ctx }, id).cta2, `${id} を見る`, '描画（copyFor）が版の cta2 を使う');
  }
  assert.equal(await m.designContentHashOf(m.toDesignVersion(input())), await m.designContentHashOf(rule));
  const bad = input();
  bad.ctxByVariant.minimal = { ...bad.ctxByVariant.minimal, cta2: 1 };
  assert.throws(() => m.toDesignVersion(bad), m.DesignVersionError);
});
