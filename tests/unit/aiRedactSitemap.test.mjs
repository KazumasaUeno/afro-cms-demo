// サイトマップの AI へ送る前の裸のドメインの除去（U-1。docs/design/AI_SEND_REDACTION_POLICY.md §2・§5 U-1・§6.1 RD-1〜RD-4）。
// functions/src/ai の TS を直接読む（ビルド不要。register.mjs の resolve hook で拡張子なしの相対 import を解決）。純関数だけ。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../../functions/src/ai/sitemapPayload.ts';
import { postprocessSitemap } from '../../functions/src/ai/sitemapPostprocess.ts';
import * as PRM from '../../functions/src/ai/prompts/PRM-SMAP-001.ts';

// U-2 の後は buildSitemapPayload が nameMatcher を必須で受ける。ここ（U-1）では「名前 0 件」の matcher を渡す。
// nameMask がまだ無い間は undefined（今のコードは引数を読まない）。U-2 の検証は aiNameMask.test.mjs と tests/functions/ai-known-names.test.mjs
let EMPTY_MATCHER;
try {
  const NM = await import('../../functions/src/ai/shared/nameMask.ts');
  EMPTY_MATCHER = NM.buildNameMatchers([], []);
} catch {
  EMPTY_MATCHER = undefined;
}
const build = (input) => P.buildSitemapPayload({ ...input, nameMatcher: EMPTY_MATCHER });

/** 入れるドメイン（RD-1）。全角は NFKC で EXAMPLE.JP になる */
const DOMAINS = ['example.co.jp', 'ＥＸＡＭＰＬＥ．ＪＰ', 'xn--eckwd4c7c.jp', 'stg.shop.example.com'];
/** 送った JSON に元のドメインが残っていないか（全角・大文字小文字の差を吸収して見る） */
function assertNoDomain(json, where) {
  const folded = json.normalize('NFKC').toLowerCase();
  for (const d of DOMAINS) {
    assert.ok(!json.includes(d), `${where}: ${d} が残っている`);
    assert.ok(!folded.includes(d.normalize('NFKC').toLowerCase()), `${where}: ${d}（NFKC）が残っている`);
  }
  for (const frag of ['example.', 'xn--', 'stg.shop']) assert.ok(!folded.includes(frag), `${where}: ${frag} が残っている`);
}

const ANSWERS = {
  'q-purpose': '参考は example.co.jp の見せ方',
  'q-target': ['30代', '取引先 ＥＸＡＭＰＬＥ．ＪＰ の利用者'],
  'q-content': 'メニュー（xn--eckwd4c7c.jp と同じ）',
  'q-feature': '予約は stg.shop.example.com で試した',
  'q-cv': '問い合わせ example.co.jp',
  'q-improve': 'スマホ ＥＸＡＭＰＬＥ．ＪＰ',
  'q-issue': '古い xn--eckwd4c7c.jp',
  'q-strength': '老舗 stg.shop.example.com',
  'q-seo': '地域名 example.co.jp',
  'q-url': 'https://www.kocoro-client.jp/top',
};
const V3 = {
  version: 3,
  template: { id: 'TPL-WEB-REQ', version: '0.1' },
  summary: '要約 example.co.jp を参考に',
  doc: {
    items: {
      't01-03': { status: 'ok', text: '目的: 取引先 ＥＸＡＭＰＬＥ．ＪＰ と同じ導線' },
      't07-01': { status: 'ok', text: '機能: 予約（xn--eckwd4c7c.jp）と管理画面 stg.shop.example.com' },
    },
  },
};
const V2 = {
  version: 2,
  summary: '要約 stg.shop.example.com を見直す',
  points: [{ title: '論点 example.co.jp' }],
  draft: { goal: '目標 ＥＸＡＭＰＬＥ．ＪＰ', target: '対象 xn--eckwd4c7c.jp', contents: '内容', features: '機能' },
};
const NAV = [
  { text: 'サービス', path: '/service' },
  { text: 'example.co.jp', path: '/partner' },
  { text: 'ＥＸＡＭＰＬＥ．ＪＰ', path: '/zen' },
  { text: '会社概要', path: '/about' },
];

test('U-1: sanitizeForAi = stripBareDomains(sanitizeText(...))。ドメインは [URL]、他の消毒（URL・タグ）もかかる', () => {
  assert.equal(typeof P.sanitizeForAi, 'function', 'sitemapPayload に sanitizeForAi が無い');
  assert.equal(P.sanitizeForAi('参考 example.co.jp です'), '参考 [URL] です');
  assert.equal(P.sanitizeForAi('ＥＸＡＭＰＬＥ．ＪＰ'), '[URL]');
  assert.equal(P.sanitizeForAi('<b>x</b> https://evil.example/a'), 'bx/b [URL]');
  assert.equal(P.sanitizeForAi('1行目 stg.shop.example.com\n2行目', { singleLine: true }), '1行目 [URL] 2行目');
  assert.equal(P.sanitizeForAi('価格は 1.5 倍・v1.2.3'), '価格は 1.5 倍・v1.2.3');
});

test('RD-1: v3 の本文・回答 9 問・ナビの文字のドメインは payload に無く [URL] になる', () => {
  const before = P.beforeTreeFromNav(NAV);
  const p = build({ proposal: V3, answers: ANSWERS, before });
  const json = JSON.stringify(p);
  assertNoDomain(json, 'v3 payload');
  assert.match(JSON.stringify(p.requirements), /\[URL\]/, '要件定義書の本文に [URL]');
  assert.match(p.requirements.summary, /\[URL\]/);
  for (const id of P.SITEMAP_SENT_QUESTION_IDS) assert.match(JSON.stringify(p.answers[id]), /\[URL\]/, `回答 ${id} に [URL]`);
  const labels = p.currentSite.pages.map((x) => x.label);
  assert.ok(labels.includes('サービス') && labels.includes('会社概要'), 'ドメインの無いナビの文字はそのまま');
  assert.equal(labels.filter((l) => l === '[URL]').length, 2, 'ナビの文字のドメインは [URL]');
});

test('RD-1: v2 の summary・論点・4 項目のドメインも [URL]', () => {
  const p = build({ proposal: V2, answers: ANSWERS, before: P.beforeTreeFromNav([]) });
  assertNoDomain(JSON.stringify(p.requirements), 'v2 requirements');
  assert.match(p.requirements.summary, /\[URL\]/);
  assert.match(p.requirements.points[0], /\[URL\]/);
  assert.match(p.requirements.goal, /\[URL\]/);
  assert.match(p.requirements.target, /\[URL\]/);
});

test('RD-1: 保存する「現在」の図のラベルは変えない（payload だけ除く）', () => {
  const before = P.beforeTreeFromNav(NAV);
  const snapshot = JSON.stringify(before);
  build({ proposal: V3, answers: ANSWERS, before });
  assert.equal(JSON.stringify(before), snapshot, 'before を書き換えない');
  assert.ok(before.pages.some((x) => x.label === 'example.co.jp'), 'チームが見る値はそのまま');
  assert.equal(P.beforeTreeFromNav(NAV).pages.find((x) => x.path === '/partner').label, 'example.co.jp');
});

test('RD-1: 予算（文字数）は除去後の文字で数える（上限を超えない）', () => {
  const big = P.requirementsForSitemap({ version: 2, summary: 'example.co.jp '.repeat(2000), points: [], draft: {} });
  assertNoDomain(JSON.stringify(big), 'budget');
  assert.ok([...big.summary].length <= 8000);
});

test('RD-2: currentSite に hostname キーが無く、q-url の値・ホスト名が payload のどこにも無い', () => {
  const p = build({ proposal: V3, answers: ANSWERS, before: P.beforeTreeFromNav(NAV) });
  assert.deepEqual(Object.keys(p.currentSite).sort(), ['beforeSource', 'pages']);
  assert.ok(!('hostname' in p.currentSite));
  const json = JSON.stringify(p);
  for (const bad of ['kocoro-client', 'kocoro-client.jp', 'www.kocoro-client.jp', '/top', 'hostname']) assert.ok(!json.includes(bad), bad);
  // 配列の q-url でも同じ
  const p2 = build({ proposal: null, answers: { 'q-url': ['https://kocoro-client.jp/'] }, before: P.beforeTreeFromNav([]) });
  assert.ok(!JSON.stringify(p2).includes('kocoro-client'));
});

test('RD-2: PRM-SMAP-001 は 1.1.0（configHash が変わる）・ユーザーメッセージと system にホスト名が出ない', () => {
  assert.equal(PRM.PROMPT_SEMVER, '1.1.0');
  assert.equal(PRM.PROMPT_VERSION, 'PRM-SMAP-001@1.1.0');
  const p = build({ proposal: V3, answers: ANSWERS, before: P.beforeTreeFromNav(NAV) });
  const msg = PRM.buildUserMessage(p);
  assert.ok(!msg.includes('hostname'));
  assert.ok(!msg.includes('kocoro-client'));
  assertNoDomain(msg, 'user message');
  const sys = Array.isArray(PRM.SYSTEM_PROMPT) ? PRM.SYSTEM_PROMPT.join('\n') : String(PRM.SYSTEM_PROMPT);
  assert.ok(!/hostname|ホスト名/.test(sys), 'system に current_site のホスト名の説明が残っていない');
});

test('RD-3: redactPathForAi はドメインを含む段を redacted にする（key にも残らない）。ドメインの無い段は変えない', () => {
  assert.equal(P.redactPathForAi('/partners/example.co.jp'), '/partners/redacted');
  assert.equal(P.redactPathForAi('/link/example.jp'), '/link/redacted');
  assert.equal(P.redactPathForAi('/stg.shop.example.com/a'), '/redacted/a');
  assert.equal(P.redactPathForAi('/xn--eckwd4c7c.jp'), '/redacted');
  for (const ok of ['/about', '/v1.2', '/', '/a/b-c', '/news/2024', '/service/web']) assert.equal(P.redactPathForAi(ok), ok, ok);

  // 段ごとに見る（他の段・階層は残す）。数字 7 桁以上の既存の規則も残る
  assert.equal(P.redactPathForAi('/a/example.co.jp/b/090-1234-5678'), '/a/redacted/b/redacted');
  assert.equal(P.redactPathForAi('/partners/ＥＸＡＭＰＬＥ．ＪＰ'), '/partners/redacted', '全角（NFKC で比べる）');

  // ナビ経由: パスの規則（PATH_RE。`.` 不可）で入らないものも含め、payload の key・path にドメインが出ない
  const before = P.beforeTreeFromNav([
    { text: '取引先', path: '/partners' },
    { text: '取引先 A', path: '/partners/example.co.jp' },
    { text: 'リンク', path: '/link/example.jp' },
  ]);
  const p = build({ proposal: null, answers: {}, before });
  const site = JSON.stringify(p.currentSite);
  for (const bad of ['example', 'co-jp', 'co.jp', 'example-jp']) assert.ok(!site.includes(bad), `payload の key・path に ${bad}`);
  for (const pg of before.pages) assert.ok(!pg.key.includes('example'), `key ${pg.key}`);
  assert.equal(new Set(before.pages.map((x) => x.key)).size, before.pages.length, 'key は重ならない');
});

/* ---------- RD-4: 出力の後処理 ---------- */

const page = (o) => ({ key: 'k', label: 'ページ', path: '/k', kind: 'section', parentKey: null, change: 'new', fromBeforeKeys: [], reason: '理由', ...o });
const HOME = page({ key: 'home', label: 'トップ', path: '/', kind: 'home', change: 'keep', reason: '' });
const BEFORE = P.beforeTreeFromNav([{ text: 'サービス', path: '/service' }, { text: '会社概要', path: '/about' }]);
const keyOf = (path) => BEFORE.pages.find((x) => x.path === path).key;

test('RD-4: 理由・課題・要約・未決事項のドメインは [URL]', () => {
  const r = postprocessSitemap({
    summary: '参考 ＥＸＡＭＰＬＥ．ＪＰ の構成',
    beforeIssues: [{ key: keyOf('/about'), issue: '管理画面 stg.shop.example.com が見える' }],
    after: [HOME, page({ key: 'svc', label: 'サービス', path: '/service', reason: 'example.co.jp と同じ並びにします' })],
    openQuestions: ['xn--eckwd4c7c.jp は残しますか'],
  }, { before: BEFORE, inputText: '要件' });
  assertNoDomain(JSON.stringify(r), 'postprocess');
  assert.match(r.summary, /\[URL\]/);
  assert.match(r.openQuestions[0], /\[URL\]/);
  assert.match(r.after.nodes.find((n) => n.id === 'a-svc').data.reason, /\[URL\]/);
  assert.match(r.before.nodes.find((n) => n.id === `b-${keyOf('/about')}`).data.reason, /\[URL\]/);
});

test('RD-4: ページ名にドメインがあれば捨てる（[URL] が残るものも捨てる。除去でごまかさない）', () => {
  const r = postprocessSitemap({
    summary: '要約',
    beforeIssues: [],
    after: [
      HOME,
      page({ key: 'ok', label: 'サービス', path: '/service' }),
      page({ key: 'dom', label: 'example.co.jp', path: '/dom' }),
      page({ key: 'zen', label: 'ＥＸＡＭＰＬＥ．ＪＰ のご案内', path: '/zen' }),
      page({ key: 'url', label: 'https://x.example/a', path: '/url' }),
      page({ key: 'lit', label: '[URL]', path: '/lit' }),
    ],
    openQuestions: [],
  }, { before: BEFORE, inputText: '要件' });
  const ids = r.after.nodes.map((n) => n.id);
  assert.ok(ids.includes('a-ok'));
  for (const id of ['a-dom', 'a-zen', 'a-url', 'a-lit']) assert.ok(!ids.includes(id), `${id} は捨てる`);
  assert.equal(r.stats.drop.label, 4);
  for (const n of r.after.nodes) assert.ok(!n.data.label.includes('[URL]'), n.data.label);
  assertNoDomain(JSON.stringify(r), 'postprocess labels');
});

/* ---------- RD-5: パスの段・key・parentKey の既知名（U-2。codex P1） ---------- */

test('RD-5: redactPathForAi は既知名を含む段を redacted にする（- _ . %20 を空白・%xx を戻し・NFKC・大文字小文字を無視）', async () => {
  const NM = await import('../../functions/src/ai/shared/nameMask.ts');
  // 架空の名前（実在の個人の情報を使わない）
  const m = NM.buildNameMatchers(['Taro Yamada', '山田 太郎'], ['YAMADA COFFEE']);
  for (const p of ['/staff/taro-yamada', '/staff/yamada_taro', '/staff/Taro.Yamada', '/staff/TARO%20YAMADA', '/staff/taro', '/staff/ｔａｒｏ-ｙａｍａｄａ',
    `/staff/${encodeURIComponent('山田太郎')}`, `/staff/${encodeURIComponent('太郎')}`]) {
    assert.equal(P.redactPathForAi(p, m), '/staff/redacted', p);
  }
  // keep に含まれる部分（yamada は屋号 YAMADA COFFEE の中）は単独では当てない。名前の無い段・英数字の境界の内側は変えない
  for (const ok of ['/staff', '/yamada', '/about/coffee', '/tarot', '/staff/hanako-sato', '/news/2024']) assert.equal(P.redactPathForAi(ok, m), ok, ok);
  // 不正な %xx でも落ちない
  assert.equal(P.redactPathForAi('/staff/%E5%XX-taro', m), '/staff/redacted');
  // matcher 無し（既定）は今までどおり
  assert.equal(P.redactPathForAi('/staff/taro-yamada'), '/staff/taro-yamada');
});

test('RD-5: beforeTreeFromNav に matcher を渡すと key に名前が残らず、parentKey の対応は変わらない。payload の path・key にも名前が無い', async () => {
  const NM = await import('../../functions/src/ai/shared/nameMask.ts');
  const m = NM.buildNameMatchers(['Taro Yamada', 'Hanako Sato'], []);
  const NAV = [
    { text: 'スタッフ', path: '/staff' },
    { text: '太郎', path: '/staff/taro-yamada' },
    { text: '花子', path: '/staff/sato_hanako' },
    { text: '太郎の記事', path: '/staff/taro-yamada/blog' },
    { text: '佐藤', path: '/sato' },
    { text: '会社概要', path: '/about' },
  ];
  const plain = P.beforeTreeFromNav(NAV);
  const masked = P.beforeTreeFromNav(NAV, m);
  assert.equal(masked.pages.length, plain.pages.length, 'ページ数は同じ');
  const byPath = (t) => new Map(t.pages.map((x) => [x.path, x]));
  const pm = byPath(plain);
  const mm = byPath(masked);
  for (const pg of masked.pages) {
    for (const bad of ['taro', 'yamada', 'hanako', 'sato']) assert.ok(!pg.key.includes(bad), `key ${pg.key} に ${bad}`);
    // 親子: マスク前の木と同じパスの親を指す
    const parentPathPlain = plain.pages.find((x) => x.key === pm.get(pg.path).parentKey)?.path ?? null;
    const parentPathMasked = masked.pages.find((x) => x.key === pg.parentKey)?.path ?? null;
    assert.equal(parentPathMasked, parentPathPlain, `${pg.path} の親`);
    assert.equal(pg.kind, pm.get(pg.path).kind, `${pg.path} の kind`);
  }
  assert.equal(new Set(masked.pages.map((x) => x.key)).size, masked.pages.length, 'key は重ならない');
  assert.equal(mm.get('/staff/taro-yamada').parentKey, mm.get('/staff').key);
  assert.equal(mm.get('/staff/taro-yamada/blog').parentKey, mm.get('/staff').key, '3 段目は第 1 階層へ');
  // 保存する「現在」の図のパスは変えない（チームが見る値）
  assert.ok(mm.has('/staff/taro-yamada'));

  const p = P.buildSitemapPayload({ proposal: null, answers: {}, before: masked, nameMatcher: m });
  const site = JSON.stringify(p.currentSite).toLowerCase();
  for (const bad of ['taro', 'yamada', 'hanako', 'sato']) assert.ok(!site.includes(bad), `payload に ${bad}`);
  assert.ok(p.currentSite.pages.some((x) => x.path === '/staff/redacted'));
  assert.ok(p.currentSite.pages.some((x) => x.path === '/staff/redacted/blog'));

  // 別の matcher（名前 0 件）で作った木は送らない（key に名前が残るため）
  assert.throws(() => P.buildSitemapPayload({ proposal: null, answers: {}, before: plain, nameMatcher: m }), /same nameMatcher/);
});
