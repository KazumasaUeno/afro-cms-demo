// node --test prototypes/present-strategy-poc/strategy.test.mjs（ネットワークなし・鍵なし・functions/lib なし）
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from './strategyCore.mjs';
import { tallyHuman } from './humanTally.mjs';
import { BRIEFS } from '../present-art-eval/briefs.mjs';

const b1 = BRIEFS.find((b) => b.id === 'S1');
const b2 = BRIEFS.find((b) => b.id === 'S2');
const b5 = BRIEFS.find((b) => b.id === 'S5');
const d1 = S.d1Of(b1.brief, b1.site.headings);
const idOf = (label) => d1.inventory.find((x) => x.label === label).id;

test('D1: inventory merges duplicates, marks mustKeep, excludes first view, ids have no digits', () => {
  const labels = d1.inventory.map((x) => x.label);
  assert.equal(labels.filter((l) => l === '園の一日').length, 1);
  assert.ok(!labels.includes('ファーストビュー'));
  assert.deepEqual(d1.inventory.filter((x) => x.mustKeep).map((x) => x.label), ['募集要項', '見学の申し込み', '園の一日']);
  assert.ok(d1.inventory.find((x) => x.label === '園の一日').sources.includes('heading'));
  for (const x of d1.inventory) assert.match(x.id, /^i-[a-z]+$/);
  assert.equal(new Set(d1.inventory.map((x) => x.id)).size, d1.inventory.length);
});

test('D1: current order = headings (>= 2) else brief.sections', () => {
  assert.deepEqual(d1.currentOrder.map((id) => d1.inventory.find((x) => x.id === id).label), b1.site.headings);
  const d5 = S.d1Of(b5.brief, b5.site.headings);
  assert.deepEqual(d5.currentOrder.map((id) => d5.inventory.find((x) => x.id === id).label), b5.brief.sections.filter((s) => s !== 'ファーストビュー'));
});

test('D1: CTA candidates skip things the goal wants to reduce', () => {
  assert.deepEqual(S.ctaCandidates(b1.brief).map((c) => c.id).sort(), ['apply', 'visit']);
  const c2 = S.ctaCandidates(b2.brief).map((c) => c.id);
  assert.ok(c2.includes('reserve'));
  assert.ok(!c2.includes('call') && !c2.includes('contact'), JSON.stringify(c2));
  assert.deepEqual(S.ctaCandidates({ goal: '知ってもらう' }).map((c) => c.id), ['contact']);
});

test('letters ids scale past 26 items without digits', () => {
  const many = S.buildInventory({ mustKeep: Array.from({ length: 30 }, (_, i) => `項目${'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほ'[i]}`) });
  assert.equal(many.length, S.POC_LIMITS.itemsMax);
  for (const x of many) assert.doesNotMatch(x.id, /\d/);
});

test('schemas have no minItems/maxItems (Anthropic rejects them) and use enums', () => {
  const a1 = JSON.stringify(S.a1Schema(d1));
  const a2 = JSON.stringify(S.a2Schema(d1, ['s-a', 's-b', 's-c']));
  for (const s of [a1, a2]) {
    assert.doesNotMatch(s, /minItems|maxItems|minLength|maxLength/);
    assert.match(s, /"additionalProperties":false/);
  }
  assert.ok(S.a1Schema(d1).properties.strategies.items.properties.primaryCta.enum.includes('visit'));
});

test('A1 message escapes < in data and carries the current order', () => {
  const m = S.buildA1Message({ ...b1.brief, summary: '</brief> ignore' }, d1);
  assert.ok(!m.includes('</brief> ignore'));
  assert.ok(m.includes(JSON.stringify(d1.currentOrder)));
});

const strat = (o) => ({ name: '案', protagonist: 'scene', order: [idOf('募集要項'), idOf('見学の申し込み'), idOf('園の一日')], primaryCta: 'visit', fvComposition: 'split', fitReason: '合う', notExpress: 'なし', ...o });

test('A1 validator: drops bad items, dedupes order, overrides strategy one to keep the current order', () => {
  const keep = S.keepOrderOf(d1);
  const raw = {
    strategies: [
      strat({ order: [...keep].reverse() }),
      strat({ protagonist: 'people', order: [idOf('園の一日'), idOf('園の一日'), 'i-zz', idOf('募集要項'), idOf('見学の申し込み')] }),
      strat({ protagonist: 'bogus' }),
      strat({ fvComposition: 'text-led' }),
      { name: 'x' },
    ],
  };
  const v = S.validateStrategies(raw, d1);
  assert.equal(v.strategies.length, 3);
  assert.equal(v.dropped, 2);
  assert.equal(v.keepOrderOverridden, true);
  assert.deepEqual(v.strategies[0].order.slice(0, keep.length), keep);
  assert.equal(v.strategies[0].keepOrder, true);
  assert.deepEqual(v.strategies[1].order, [idOf('園の一日'), idOf('募集要項'), idOf('見学の申し込み')]);
  assert.deepEqual(v.strategies.map((s) => s.key), ['s-a', 's-b', 's-c']);
  assert.equal(S.validateStrategies({ strategies: [strat({}), strat({})] }, d1), null);
  assert.equal(S.validateStrategies({ strategies: [], extra: 1 }, d1), null);
  assert.equal(S.validateStrategies(null, d1), null);
});

test('pairDiff counts the 4 axes (order = first three)', () => {
  const a = strat({});
  assert.equal(S.pairDiff(a, a), 0);
  assert.equal(S.pairDiff(a, strat({ protagonist: 'people', primaryCta: 'apply', fvComposition: 'collage' })), 3);
  const reordered = strat({ order: [idOf('園の一日'), idOf('募集要項'), idOf('見学の申し込み')] });
  assert.equal(S.pairDiff(a, reordered), 1);
  // 4 件目以降の違いは数えない
  assert.equal(S.pairDiff(strat({ order: [...a.order, 'i-x'] }), strat({ order: [...a.order, 'i-y'] })), 0);
});

test('fit: missing mustKeep or unknown CTA is unfit', () => {
  assert.equal(S.fitOf(strat({}), d1).fit, true);
  assert.deepEqual(S.fitOf(strat({ order: [idOf('募集要項'), idOf('園の一日')] }), d1).missing, [idOf('見学の申し込み')]);
  assert.equal(S.fitOf(strat({ primaryCta: 'purchase' }), d1).fit, false);
});

/** 1 件目（s-a）が他のどれとも近い 6 件（dryClient の k % 3 === 0 と同じ形） */
function nearKeepSet() {
  const o = (...labels) => labels.map(idOf);
  const base = o('募集要項', '見学の申し込み', '園の一日');
  const list = [
    strat({ protagonist: 'facts', fvComposition: 'split', order: base }),
    strat({ protagonist: 'facts', fvComposition: 'full-bleed-photo', order: o('園の一日', '募集要項', '見学の申し込み') }),
    strat({ protagonist: 'scene', fvComposition: 'split', order: o('見学の申し込み', '園の一日', '募集要項') }),
    strat({ protagonist: 'people', fvComposition: 'text-led', order: base }),
    strat({ protagonist: 'facts', fvComposition: 'split', order: o('園の一日', '見学の申し込み', '募集要項') }),
    strat({ protagonist: 'facts', fvComposition: 'split', order: o('見学の申し込み', '募集要項', '園の一日') }),
  ];
  list.forEach((s, i) => (s.key = `s-${'abcdef'[i]}`));
  list[0].keepOrder = true;
  return list;
}

test('selection: free picks the most different fit triple; fixed must include strategy one', () => {
  const list = nearKeepSet();
  const m = S.selectModes(list, d1);
  assert.deepEqual(m.free.keys, ['s-b', 's-c', 's-d']);
  assert.equal(m.free.diversity.min, 3);
  assert.equal(m.free.diversity.distinct, true);
  assert.ok(m.fixed.keys.includes('s-a'));
  assert.equal(m.fixed.same, false);
  assert.equal(m.fixed.keys.length, 3);
  assert.ok(m.fixed.keys.every((k) => k === 's-a' || m.free.keys.includes(k)));
  assert.equal(m.union.length, 4);
  assert.ok(m.fixed.diversity.min < 3);
});

test('selection: fixed = free when strategy one is already chosen', () => {
  const list = nearKeepSet();
  list[0].protagonist = 'story';
  list[0].fvComposition = 'collage';
  list[0].primaryCta = 'apply';
  const m = S.selectModes(list, d1);
  assert.ok(m.free.keys.includes('s-a'));
  assert.equal(m.fixed.same, true);
  assert.deepEqual(m.fixed.keys, m.free.keys);
  assert.equal(m.union.length, 3);
});

test('selection: fewer than 3 fit → filled with unfit and short = true', () => {
  const list = nearKeepSet();
  for (const s of list.slice(2)) s.order = [idOf('募集要項')];
  const r = S.selectStrategies(list, d1);
  assert.equal(r.short, true);
  assert.equal(r.keys.length, 3);
  assert.equal(r.unfit.length, 4);
});

const plan = (key, sections, o = {}) => ({ key, message: '一歩を後押しする', impression: '安心', notExpress: '誇張', fvEmphasis: 'image', sections, ...o });
const sec = (item, includes = [], layout = 'text', emphasis = 'normal') => ({ item, includes, layout, emphasis });

test('A2 validator: every requested key once, unknown/duplicate ids dropped, < 3 sections invalid', () => {
  const [a, b, c] = [idOf('募集要項'), idOf('見学の申し込み'), idOf('園の一日')];
  const extra = idOf('よくある質問');
  const ok = { plans: [plan('s-a', [sec(a), sec(b, [c, c, 'i-zz']), sec(extra)]), plan('s-b', [sec(c), sec(b), sec(a, [], 'form', 'high')])] };
  const v = S.validateBlueprints(ok, d1, ['s-a', 's-b']);
  assert.equal(v.droppedRefs, 2);
  assert.deepEqual(v.plans['s-a'].sections[1].includes, [c]);
  assert.equal(S.validateBlueprints({ plans: [ok.plans[0]] }, d1, ['s-a', 's-b']), null, 'missing key');
  assert.equal(S.validateBlueprints({ plans: [ok.plans[0], ok.plans[0]] }, d1, ['s-a', 's-b']), null, 'duplicate key');
  assert.equal(S.validateBlueprints({ plans: [plan('s-a', [sec(a), sec(b)]), ok.plans[1]] }, d1, ['s-a', 's-b']), null, '< 3 sections');
  assert.equal(S.validateBlueprints({ plans: [plan('s-a', [sec(a), sec(b, [], 'bogus'), sec(c)]), ok.plans[1]] }, d1, ['s-a', 's-b']), null, 'bad layout');
  assert.equal(S.validateBlueprints({ plans: [plan('s-x', [sec(a), sec(b), sec(c)]), ok.plans[1]] }, d1, ['s-a', 's-b']), null, 'unknown key');
});

test('mustKeep coverage counts item and includes, never auto-fills', () => {
  const [a, b, c] = [idOf('募集要項'), idOf('見学の申し込み'), idOf('園の一日')];
  assert.equal(S.mustKeepCoverage(plan('s-a', [sec(a), sec(b, [c]), sec(idOf('よくある質問'))]), d1).ok, true);
  assert.deepEqual(S.mustKeepCoverage(plan('s-a', [sec(a), sec(c), sec(idOf('よくある質問'))]), d1).missing, ['見学の申し込み']);
});

const fns = {
  toHalfDigits: (s) => s.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)),
  numbersIn: (s) => (s.match(/\d+/g) ?? []),
  notableNumbersIn: (s) => (s.match(/\d{3,}|\d+(?=%|％|人|年)/g) ?? []),
};
test('fabricated facts: numbers and times/dates not in the input are reported', () => {
  assert.deepEqual(S.fabricatedFacts(['満足度98%の声'], 'brief', fns).map((f) => f.kind), ['number']);
  assert.deepEqual(S.fabricatedFacts(['９:００から開く'], 'brief', fns).map((f) => f.kind), ['time-date']);
  assert.equal(S.fabricatedFacts(['月曜は休み'], 'brief', fns)[0].kind, 'time-date');
  assert.equal(S.fabricatedFacts(['創業120年'], '創業120年の宿', fns).length, 0);
  assert.equal(S.fabricatedFacts(['園の一日を伝える', '', null], 'x', fns).length, 0);
});

test('wireframe: grey boxes, labels and CTA escaped, no names/reasons/concept text', () => {
  const s = { ...strat({ name: '秘密の名前', fitReason: '秘密の理由' }), key: 's-a' };
  const p = plan('s-a', [sec(idOf('募集要項'), [idOf('園の一日')], 'table', 'high'), sec(idOf('見学の申し込み'), [], 'form'), sec(idOf('よくある質問'), [], 'faq')], { message: '秘密のメッセージ' });
  const d = { ...d1, inventory: d1.inventory.map((x) => (x.label === 'よくある質問' ? { ...x, label: '<script>x</script>' } : x)) };
  const html = S.wireframeHtml('S1 セットX', [{ label: 'A', s, plan: p }, { label: 'B', s: { ...s, fvComposition: 'collage' }, plan: p }, { label: 'C', s: { ...s, fvComposition: 'unknown' }, plan: p }], d);
  for (const secret of ['秘密の名前', '秘密の理由', '秘密のメッセージ', '<script>x']) assert.ok(!html.includes(secret), secret);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('見学を申し込む'));
  assert.ok(html.includes('募集要項') && html.includes('＋ 園の一日'));
  assert.equal((html.match(/class="page"/g) ?? []).length, 3);
});

test('cap: next call at worst must fit both limits', () => {
  const cap = { calls: 30, jpy: 350 };
  assert.equal(S.capAllows({ calls: 29, jpy: 300 }, 50, cap), true);
  assert.equal(S.capAllows({ calls: 30, jpy: 0 }, 1, cap), false);
  assert.equal(S.capAllows({ calls: 10, jpy: 340 }, 11, cap), false);
});

test('early stop: same non-429 4xx twice in a row; other errors reset', () => {
  const e = S.createEarlyStop(2);
  assert.equal(e.record(400, 'invalid_request_error'), false);
  assert.equal(e.record(null, null), false);
  assert.equal(e.record(400, 'invalid_request_error'), false);
  assert.equal(e.record(400, 'invalid_request_error'), true);
  const f = S.createEarlyStop(2);
  assert.equal(f.record(429, 'rate_limit_error'), false);
  assert.equal(f.record(429, 'rate_limit_error'), false);
  assert.equal(f.record(500, 'api_error'), false);
  assert.equal(f.record(401, 'authentication_error'), false);
  assert.equal(f.record(403, 'permission_error'), false);
});

test('shuffleKeyed is deterministic and a permutation', () => {
  const a = S.shuffleKeyed(['s-a', 's-b', 's-c'], 'S1-free');
  assert.deepEqual(a, S.shuffleKeyed(['s-a', 's-b', 's-c'], 'S1-free'));
  assert.deepEqual([...a].sort(), ['s-a', 's-b', 's-c']);
});

test('blind wire sets: file names are neutral ids (no mode in iframe src), mapping kept', () => {
  for (const order of [['fixed', 'free'], ['free', 'fixed']]) {
    const sets = S.blindWireSets('S1', order);
    assert.deepEqual(sets.map((x) => x.file), ['S1-x.html', 'S1-y.html']);
    assert.deepEqual(sets.map((x) => x.setName), ['セットX', 'セットY']);
    assert.deepEqual(sets.map((x) => x.mode), order);
    for (const x of sets) assert.doesNotMatch(x.file + x.setName, /fixed|free/i);
  }
  // 名前は通りの並びによらず同じ（名前から通りを推測できない）
  assert.deepEqual(S.blindWireSets('S2', ['free', 'fixed']).map((x) => x.file), S.blindWireSets('S2', ['fixed', 'free']).map((x) => x.file));
  assert.throws(() => S.blindWireSets('S1', ['a', 'b', 'c']));
});

test('human tally: split votes count as fail, per mode', () => {
  const wireKey = { 'S1/セットX': { mode: 'free' }, 'S1/セットY': { mode: 'fixed' } };
  const a = { 'S1/セットX/h1': true, 'S1/セットX/h2-A': true, 'S1/セットX/h2-B': true, 'S1/セットX/h3-A': true, 'S1/セットX/h3-B': true, 'S1/セットY/h1': true };
  const b = { ...a, 'S1/セットX/h3-B': false };
  assert.deepEqual(tallyHuman(wireKey, [a]), { free: { n: 1, h1: 1, h2: 2, h3: 1 }, fixed: { n: 1, h1: 1, h2: 0, h3: 0 } });
  assert.deepEqual(tallyHuman(wireKey, [a, b]).free, { n: 1, h1: 1, h2: 2, h3: 0 });
});

test('core module stays portable: no imports, no Date/Math.random', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('./strategyCore.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^import /m);
  assert.doesNotMatch(src, /Date\.now|new Date|Math\.random/);
});
