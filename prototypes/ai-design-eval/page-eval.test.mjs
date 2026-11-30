// PRM-DES-002（今のページ → 改善版）の道具のテスト（作り物のページだけ。通信しない）
//   node --test prototypes/ai-design-eval/page-eval.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeHtmlOf, beforeForbidden, keyElementsCheck, summarizePage } from './page-snapshot.mjs';
import { buildPageRequest, checkVariant, OUTPUT_SCHEMA_PAGE, parsePageOutput, PROMPT_VERSION_PAGE, SYSTEM_PROMPT_PAGE } from './prompt-page.mjs';
import { PROMPT_VERSION } from './prompt.mjs';
import { logoDataUri, scorePageBlind, withLogo, writePageGallery } from './gallery-page.mjs';

const SITE = `<!doctype html><html lang="ja"><head><script>track()</script><link rel="stylesheet" href="/a.css"></head><body>
<div id="header"><header><img src="/img/logo.png" alt="カクウ"><nav><ul><li><a href="/jobs">求人一覧</a><ul><li><a href="/jobs?new">新卒</a></li></ul></li><li><a href="/work">働き方</a></li><li><a href="https://corp.example.com/">会社サイト</a></li></ul></nav></header></div>
<main><h1>求人検索</h1><form action="/search"><table><tr><th>勤務地</th><td><select name="area"><option>全国</option><option>関東</option></select></td></tr><tr><th>職種</th><td><ul><li><a href="/x?jobtype=1")">正社員 保育士</a></li><li><a href="/x?jobtype=2")">パート 保育士</a></li></ul></td></tr></table></form>
<article><h2><a href="/job/1">カクウ保育園 一丁目</a></h2><dl><dt>給与</dt><dd>月給 20万円</dd></dl><a href="/entry/1" onclick="x()">1分で簡単応募</a></article>
<article><h2><a href="/job/2">カクウ保育園 二丁目</a></h2><a href="tel:0120000000">電話での応募</a></article></main>
<div id="footer"><footer><a href="/policy">広告配信ポリシー</a><small>Copyright Kakuu</small></footer></div>
<noscript><iframe src="https://tag.example.net/ns"></iframe></noscript></body></html>`;
const CSS = 'body{color:#333333;background:#ffffff;font-family:Outfit,sans-serif}.btn{background:#168cd6;background-image:url("https://kakuu.example.com/img/bg.png")}';

test('要約: 構造と文字・ナビ第 1 階層・絞り込み・カード・応募・フッター。URL は送らない', () => {
  const s = summarizePage({ html: SITE, css: CSS }, { ctaWords: ['応募'] });
  assert.match(s.main, /# 求人検索/);
  assert.match(s.main, /項目名: 職種/);
  assert.match(s.main, /リンク: 正社員 保育士/);
  assert.match(s.main, /リンク: パート 保育士/, '崩れた属性 ")" でタグを読み違えない');
  assert.match(s.main, /選択肢（area）: 全国 \/ 関東/);
  assert.match(s.chrome, /#168cd6/);
  assert.ok(!/https?:|example|track\(|tel:/.test(s.main + s.chrome));
  const ids = Object.fromEntries(s.keyElements.map((e) => [e.id, e]));
  assert.deepEqual(ids.nav.words, ['求人一覧', '働き方', '会社サイト']);
  assert.deepEqual(ids.filters.words, ['勤務地', '職種']);
  assert.deepEqual(ids.cards.words, ['カクウ保育園 一丁目', 'カクウ保育園 二丁目']);
  assert.equal(ids.cards.min, 2);
  assert.ok(ids.footer.words.includes('広告配信ポリシー'));
  // 消毒は行ごとに掛かり、主要な要素も消毒後の文字で作る
  const red = summarizePage({ html: SITE, css: CSS }, { sendText: (t) => t.replace(/カクウ/g, '[氏名]') });
  assert.ok(!red.main.includes('カクウ') && red.keyElements.find((e) => e.id === 'cards').words[0].includes('[氏名]'));
});

test('主要な要素の検査: 足りなければ落ち、全角・空白の違いは同じとみなす', () => {
  const els = [{ id: 'cards', label: 'c', words: ['カクウ保育園 一丁目', 'カクウ保育園 二丁目'], min: 2 }, { id: 'cta', label: 'a', words: ['応募'], min: 1 }];
  assert.equal(keyElementsCheck('カクウ保育園　一丁目 カクウ保育園二丁目 応募する', els).ok, true);
  const r = keyElementsCheck('カクウ保育園 一丁目 応募', els);
  assert.equal(r.ok, false);
  assert.deepEqual(r.results[0].missingWords, ['カクウ保育園 二丁目']);
});

test('Before: スクリプト・追跡・外部 URL・送信先・イベントを消し、同じサイトの画像は data URI・CSS はその場に', () => {
  const png = { bytes: 10, dataUri: 'data:image/png;base64,AAAA' };
  const b = beforeHtmlOf(SITE, { cssFor: (h) => (h === '/a.css' ? CSS : null), imageFor: (r) => (r.includes('logo') || r.includes('bg.png') ? png : null) });
  assert.deepEqual(beforeForbidden(b), []);
  assert.ok(b.includes('data:image/png;base64,AAAA') && b.includes('#168cd6') && !/<script|onclick|action=|tel:/i.test(b));
  assert.equal(logoDataUri(SITE, b), 'data:image/png;base64,AAAA');
  assert.match(withLogo('<p><span data-slot="logo">カクウ</span></p>', 'data:image/png;base64,AAAA'), /<img src="data:image\/png;base64,AAAA" alt="カクウ"/);
});

const C = { id: 'r99-x', project: { siteName: 'カクウ求人', industry: '保育', accent: '#168CD6' }, hearing: { 'q-cv': '採用応募', 'q-issue': '求人一覧が古い', 'q-dns-owner': '不明' }, design: { 'q-design-dislike': 'スマホで読みにくい', 'q-brand': '既存にそろえる', 'q-design-sp': '応募ボタンを常に' }, sitemap: [{ id: 'n1', label: '求人一覧', path: '/jobs', kind: 'section', reason: '絞り込みを追加' }] };
const GOOD = (accent = '#168cd6', bg = '#ffffff') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{color:#222222;background-color:${bg}}.c{color:${accent}}@media (max-width:600px){body{font-size:16px}}</style></head><body><header><span data-slot="logo">カクウ</span><nav><a href="#">求人一覧</a><a href="#">働き方</a><a href="#">会社サイト</a></nav></header><main><h1>求人一覧</h1><p>勤務地 職種 で絞り込み。カクウ保育園 一丁目 月給 20万円。カクウ保育園 二丁目。スマホでも読みやすく、応募ボタンを常に表示します。${'保育の求人をわかりやすく。'.repeat(12)}</p><a class="c" href="#">1分で簡単応募</a></main><footer><a href="#">広告配信ポリシー</a></footer></body></html>`;

test('PRM-DES-002: 要求の形・入力の中身（今のページ・共通部分・要件・該当ページ）・PRM-DES-001 は変えない', () => {
  const snap = summarizePage({ html: SITE, css: CSS }, { ctaWords: ['応募'] });
  const r = buildPageRequest(C, { label: '求人一覧', sitemap: 'n1' }, snap, { model: 'claude-opus-5-5' });
  assert.equal(PROMPT_VERSION_PAGE, 'PRM-DES-002@0.1.0');
  assert.match(PROMPT_VERSION, /^PRM-DES-001@/);
  assert.equal(r.output_config.format.schema, OUTPUT_SCHEMA_PAGE);
  assert.equal(r.system[0].text, SYSTEM_PROMPT_PAGE);
  const u = r.messages[0].content;
  assert.ok(u.includes('今のページの構造と文字') && u.includes('サイト共通部分') && u.includes('絞り込みを追加') && u.includes('求人一覧が古い'));
  assert.ok(!u.includes('q-dns-owner') && !u.includes('不明'), '求人に関係しない要件は送らない');
  assert.equal(r.temperature, undefined);
});

test('出力の読み取りと 1 案の検査（形・禁止・ブランド色・主要な要素）', () => {
  const ok = JSON.stringify({ variants: [0, 1, 2].map((i) => ({ name: `案${i}`, concept: 'c', changes: '・x', palette: { background: '#ffffff', text: '#222222', accent: '#168cd6', sub: '#eeeeee' }, html: GOOD() })) });
  const p = parsePageOutput(ok);
  assert.equal(p.ok, true);
  assert.equal(parsePageOutput('{"variants":[]}').ok, false);
  const els = summarizePage({ html: SITE, css: CSS }, { ctaWords: ['応募'] }).keyElements;
  const good = checkVariant(GOOD(), { brandHex: '#168CD6', inputs: '20', ctaWords: ['応募'], keyElements: els });
  assert.equal(good.forbidden, 0); assert.equal(good.brandPresent, true); assert.equal(good.keyOk, true, JSON.stringify(good.keyResults.filter((x) => !x.ok)));
  const bad = checkVariant(GOOD().replace('カクウ保育園 二丁目', '').replace('</body>', '<script>x()</script></body>'), { brandHex: '#168CD6', inputs: '', ctaWords: ['応募'], keyElements: els });
  assert.equal(bad.keyOk, false); assert.ok(bad.forbidden > 0);
});

test('一覧と盲検: Before と 3 案・モデルを伏せる・採点の集計（情報の正しさ 4 未満は不合格）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'page-eval-'));
  try {
    const cur = join(dir, 'current', 'list');
    mkdirSync(cur, { recursive: true });
    writeFileSync(join(cur, 'page.html'), SITE);
    writeFileSync(join(cur, 'before.html'), beforeHtmlOf(SITE, { imageFor: () => ({ bytes: 4, dataUri: 'data:image/png;base64,QUJD' }) }));
    const run = join(dir, 'run');
    mkdirSync(join(run, 'html'), { recursive: true });
    for (const m of ['claude-opus-5-5', 'gemini-4-hydrogen']) for (const L of 'ABC') writeFileSync(join(run, 'html', `${m}__r99-x__list__${L}.html`), GOOD());
    const g = writePageGallery(run, { caseId: 'r99-x', siteName: 'カクウ求人', pages: [{ id: 'list', label: '求人一覧' }], currentDir: join(dir, 'current') });
    const idx = readFileSync(g.gallery, 'utf8');
    assert.ok(idx.includes('before__list.html') && idx.includes('claude-opus-5-5') && idx.includes('sandbox=""'));
    assert.ok(readFileSync(join(run, 'gallery', 'claude-opus-5-5__r99-x__list__A.html'), 'utf8').includes('data:image/png;base64,QUJD'), 'ロゴを差し込む');
    const sheet = readFileSync(g.sheet, 'utf8');
    assert.ok(!/claude|gemini/.test(sheet) && sheet.includes('今のサイトらしさ') && sheet.includes('参考: 今のページ'));
    const key = JSON.parse(readFileSync(join(run, 'blind', 'key.json'), 'utf8'));
    const ids = Object.keys(key);
    const csv = (fact) => `id,variant,req,tone,sp,fact,ready,comment\n${ids.flatMap((id) => ['X', 'Y', 'Z'].map((v) => `${id},${v},4,4,4,${key[id].model === 'gemini-4-hydrogen' ? fact : 5},4,`)).join('\n')}\n`;
    const r = scorePageBlind(key, { scorer1: csv(5), scorer2: csv(3) });
    assert.equal(r.rows.find((x) => x.model === 'claude-opus-5-5').pass, '合格');
    assert.equal(r.rows.find((x) => x.model === 'gemini-4-hydrogen').pass, '不合格');
    assert.equal(scorePageBlind(key, { scorer1: csv(''), scorer2: csv(5) }).ok, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
