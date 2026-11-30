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
  assert.equal(PROMPT_VERSION_PAGE, 'PRM-DES-002@0.2.0');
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
    assert.ok(idx.includes('before__list.html') && idx.includes('claude-opus-5-5'));
    // 一覧の iframe はスクリプトで作る（表の形・幅の切り替え）。stitch-* 以外は権限なしの sandbox（''）、allow-same-origin は付けない
    assert.ok(idx.includes("sandbox: scripts ? 'allow-scripts' : ''") && idx.includes("frame(x.file, m.id.startsWith('stitch-'))") && idx.includes('frame(p.before, false)'));
    assert.ok(!idx.includes('allow-same-origin'));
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

/* ---------------- 素材（PRM-DES-002@0.2.0。評価用の素材フォルダ＝将来の素材ドライブの代わり） ---------------- */

import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approvalOf, assetDataUris, describe, imageCandidates, imageInfo, loadManifest, pickAssets, roleOf, skipReason } from './assets.mjs';
import { assetRefs, imageTokens, sendableImage } from './prompt-page.mjs';
import { geminiBody, openaiBody } from '../ai-requirements-eval/providers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// 大きさだけを IHDR に書いた PNG の見本（中身は検査しない）
const PNG = (w = 4, h = 3) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const JPG = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('素材の取り込み: 画像の大きさ（PNG/JPEG/GIF）・画像でない中身は null・同じサイトの <img> だけ・外す候補・役割の推定・優先順', () => {
  assert.deepEqual(imageInfo(PNG(765, 665)), { mime: 'image/png', ext: 'png', width: 765, height: 665 });
  assert.deepEqual(imageInfo(JPG(1336, 1128)), { mime: 'image/jpeg', ext: 'jpg', width: 1336, height: 1128 });
  const gif = Buffer.alloc(24); gif.write('GIF89a', 0, 'ascii'); gif.writeUInt16LE(1, 6); gif.writeUInt16LE(1, 8);
  assert.equal(imageInfo(gif).width, 1);
  assert.equal(imageInfo(Buffer.from('<!doctype html><html>not found</html>')), null);
  // 途中で切れた WebP（VP8X は 30 バイト・VP8L は 25 バイト要る）は例外ではなく null（Codex P2）
  for (const [kind, len] of [['VP8X', 29], ['VP8 ', 29], ['VP8L', 24]]) { const w = Buffer.alloc(len); w.write('RIFF', 0, 'ascii'); w.write('WEBP', 8, 'ascii'); w.write(kind, 12, 'ascii'); assert.equal(imageInfo(w), null, kind); }
  const html = `<header><img src="/img/logo.png" alt="カクウ"></header><script>var s = '<img src="/x/in-script.png">';</script>
<img src="https://ads.example.net/p.gif" width="1" height="1"><img src="//cdn.example.org/a.png"><img src="/img/noimage.gif"><img src="/img/btn_on.png">
<img src="/img/img_mv01.jpg" alt=""><a href="#"><img src="/img/ico-work.png" alt="">働き方を見る</a><img src="/img/img_chara.png" alt="公式マスコットキャラクター">
${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<img src="/job/${n}/image/primary_large" alt="">`).join('')}`;
  const cands = imageCandidates(html, 'https://kakuu.example.com/jobs/');
  assert.ok(cands.every((c) => c.url.startsWith('https://kakuu.example.com/')), '他のサイト（広告・CDN）は候補にしない');
  assert.ok(!cands.some((c) => /in-script/.test(c.url)), 'script の中は読まない');
  assert.equal(cands.find((c) => /ico-work/.test(c.path)).nearby, '働き方を見る');
  assert.equal(skipReason(cands.find((c) => /noimage/.test(c.path))), 'placeholder');
  assert.equal(skipReason(cands.find((c) => /btn_on/.test(c.path))), 'hover-duplicate');
  assert.equal(roleOf({ path: '/img/logo.png' }), 'logo');
  assert.equal(roleOf({ path: '/img/img_chara.png', alt: '公式マスコットキャラクター' }), 'mascot');
  assert.equal(roleOf({ path: '/img/img_mv01.jpg' }), 'photo');
  assert.equal(roleOf({ path: '/job/1/image/primary_large' }), 'photo');
  assert.equal(roleOf({ path: '/img/kv-txt-pc.png', width: 504, height: 40 }), 'banner');
  assert.equal(roleOf({ path: '/img/ico-work.png', width: 160, height: 90 }), 'icon');
  const picked = pickAssets(cands, { max: 30, maxJobPhotos: 6 });
  assert.deepEqual(picked.slice(0, 3).map((c) => c.role), ['logo', 'mascot', 'photo']);
  assert.equal(picked.filter((c) => /\/job\//.test(c.path)).length, 6, '求人カードの写真は数を絞る');
  assert.ok(!picked.some((c) => /noimage|btn_on/.test(c.path)));
  // 説明にファイル名・URL を入れない／中身を見ていない写真は「未確認」
  const d = describe({ role: 'photo', alt: '', nearby: '', path: '/job/1/image/primary_large' }, 1);
  assert.ok(/未確認/.test(d) && !/job|primary|\//.test(d));
});

test('素材の検査: asset:<既知の ID> は外部でない・知らない ID は不合格・http(s) の画像は従来どおり禁止・使った数を数える', () => {
  const els = summarizePage({ html: SITE, css: CSS }, { ctaWords: ['応募'] }).keyElements;
  const opt = { brandHex: '#168CD6', inputs: '20', ctaWords: ['応募'], keyElements: els, assetIds: ['a01', 'a02', 'a03'] };
  const withImg = GOOD().replace('<span data-slot="logo">カクウ</span>', '<img src="asset:a01" alt="カクウ" width="170" height="40">').replace('</style>', '.hero{background:url(asset:a03) center/cover}</style>');
  const ok = checkVariant(withImg, opt);
  assert.equal(ok.forbidden, 0, JSON.stringify(ok.forbiddenSamples));
  assert.equal(ok.assetOk, true); assert.equal(ok.assetsUsed, 2); assert.deepEqual([...ok.assetIdsUsed].sort(), ['a01', 'a03']);
  const unknown = checkVariant(withImg.replace('asset:a03', 'asset:a99'), opt);
  assert.equal(unknown.assetOk, false); assert.deepEqual(unknown.assetUnknownIds, ['a99']);
  assert.ok(unknown.forbidden > 0, '知らない ID は data: に置き換えないので css-url としても数える');
  const ext = checkVariant(withImg.replace('asset:a01', 'https://kakuu.example.com/logo.png'), opt);
  assert.ok(ext.forbiddenKinds.includes('external-url') && ext.forbiddenKinds.includes('media-src'));
  assert.equal(checkVariant(GOOD(), opt).assetsUsed, 0);
  assert.deepEqual(assetRefs('<img src="asset:"><img src="ASSET:a01">', ['a01']).unknown, ['']);
});

test('PRM-DES-002@0.2.0: 素材の一覧は文字だけ（既定）・--send-images はロゴ・マスコットだけ画像を前に・Gemini は inlineData・OpenAI は断る', () => {
  const snap = summarizePage({ html: SITE, css: CSS }, { ctaWords: ['応募'] });
  const assets = [{ id: 'a01', role: 'logo', width: 170, height: 40, description: '会社のロゴ', alt: 'カクウ' }, { id: 'a02', role: 'photo', width: 1336, height: 1128, description: 'スライドの写真 1（未確認）', alt: '' }];
  const r = buildPageRequest(C, { label: '求人一覧', sitemap: 'n1' }, snap, { model: 'claude-opus-5-5', assets });
  assert.equal(typeof r.messages[0].content, 'string');
  const u = r.messages[0].content;
  assert.ok(u.includes('"素材"') && u.includes('"ID": "a01"') && u.includes('"種類": "logo"') && u.includes('1336×1128') && !u.includes('画像あり'));
  assert.match(SYSTEM_PROMPT_PAGE, /asset:a01/); assert.match(SYSTEM_PROMPT_PAGE, /一覧に無い ID・無い画像を作らない/);
  const ap = { sendApproved: true };
  assert.ok(sendableImage({ ...ap, role: 'logo', mime: 'image/png', bytes: 10_000 }) && sendableImage({ ...ap, role: 'mascot', mime: 'image/png', bytes: 10_000 }));
  assert.ok(!sendableImage({ role: 'logo', mime: 'image/png', bytes: 10_000 }), '役割の推定だけでは渡さない（人の承認が要る。Codex P1）');
  const note = { sendImage: true, checkedBy: '確認者 2026-11-30', sha1: 'abc' };
  assert.equal(approvalOf(note, 'abc'), true);
  assert.equal(approvalOf(note, 'def'), false, '同じパスで画像が差し替わったら承認しない');
  assert.equal(approvalOf({ ...note, checkedBy: ' ' }, 'abc'), false); assert.equal(approvalOf({ ...note, sha1: undefined }, 'abc'), false); assert.equal(approvalOf({ ...note, sendImage: 'yes' }, 'abc'), false);
  assert.ok(!sendableImage({ ...ap, role: 'photo', mime: 'image/jpeg', bytes: 10_000 }), '写真は承認があっても送らない');
  assert.ok(!sendableImage({ ...ap, role: 'logo', mime: 'image/gif', bytes: 10_000 }) && !sendableImage({ ...ap, role: 'logo', mime: 'image/png', bytes: 600_000 }));
  const img = { id: 'a01', role: 'logo', mime: 'image/png', data: PNG().toString('base64') };
  const ri = buildPageRequest(C, { label: '求人一覧', sitemap: 'n1' }, snap, { model: 'claude-opus-5-5', assets, images: [img] });
  const content = ri.messages[0].content;
  assert.deepEqual(content.map((b) => b.type), ['text', 'image', 'text']);
  assert.equal(content[1].source.media_type, 'image/png');
  assert.ok(content[2].text.includes('"画像あり": true'));
  const g = geminiBody({ ...ri, model: 'gemini-4-hydrogen' });
  assert.deepEqual(g.contents[0].parts.map((p) => Object.keys(p)[0]), ['text', 'inlineData', 'text']);
  assert.equal(g.contents[0].parts[1].inlineData.mimeType, 'image/png');
  assert.equal(geminiBody({ ...r, model: 'gemini-4-hydrogen' }).contents[0].parts.length, 1, '画像なしは従来と同じ形');
  assert.throws(() => openaiBody(ri), /画像/);
  assert.equal(imageTokens({ width: 765, height: 665 }), 679);
  assert.ok(imageTokens({ width: 3000, height: 3000 }, true) > imageTokens({ width: 3000, height: 3000 }));
});

test('一覧と盲検: asset:<id> を素材フォルダの画像（data URI）に差し替える・盲検にモデル名を出さない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'page-assets-'));
  try {
    const ad = join(dir, 'assets');
    mkdirSync(ad, { recursive: true });
    writeFileSync(join(ad, 'a01.png'), PNG());
    writeFileSync(join(ad, 'manifest.json'), JSON.stringify({ assets: [{ id: 'a01', file: 'a01.png', mime: 'image/png', width: 4, height: 3, bytes: 33, role: 'logo', description: 'ロゴ', alt: '' }] }));
    const m = loadManifest(ad);
    const uri = assetDataUris(m).a01;
    assert.match(uri, /^data:image\/png;base64,/);
    const cur = join(dir, 'current', 'list');
    mkdirSync(cur, { recursive: true });
    writeFileSync(join(cur, 'page.html'), SITE);
    writeFileSync(join(cur, 'before.html'), beforeHtmlOf(SITE, {}));
    const run = join(dir, 'run');
    mkdirSync(join(run, 'html'), { recursive: true });
    for (const L of 'ABC') writeFileSync(join(run, 'html', `claude-opus-5-5__r99-x__list__${L}.html`), GOOD().replace('<span data-slot="logo">カクウ</span>', '<img src="asset:a01" alt="カクウ">'));
    const g = writePageGallery(run, { caseId: 'r99-x', siteName: 'カクウ求人', pages: [{ id: 'list', label: '求人一覧' }], currentDir: join(dir, 'current'), manifest: m });
    assert.ok(readFileSync(join(run, 'gallery', 'claude-opus-5-5__r99-x__list__A.html'), 'utf8').includes(`src="${uri}"`));
    assert.ok(readFileSync(g.gallery, 'utf8').includes('素材 1 点'));
    assert.ok(readFileSync(join(run, 'html', 'claude-opus-5-5__r99-x__list__A.html'), 'utf8').includes('asset:a01'), '出力そのものは変えない');
    const blindHtml = join(run, 'blind', 'html');
    const shown = readdirSync(blindHtml).filter((f) => /_[XYZ]\.html$/.test(f));
    assert.ok(shown.length === 3 && shown.every((f) => readFileSync(join(blindHtml, f), 'utf8').includes(uri)));
    assert.ok(!/claude/.test(readFileSync(g.sheet, 'utf8')));
    // manifest の形が違えば読まない（ID・ファイル名）
    writeFileSync(join(ad, 'manifest.json'), JSON.stringify({ assets: [{ id: '../x', file: '../../secret.png' }] }));
    assert.throws(() => loadManifest(ad), /形が違う/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// 実在扱いの架空の案件（名前・ドメインは作り物）で、素材の説明・alt も同じ消毒と canary に掛かることを dry-run で確かめる（通信 0）
const REAL = {
  id: 'r98-assets',
  knownNames: { names: ['架空 太郎'], keep: ['カクウ求人'] },
  project: { siteName: 'カクウ求人', industry: '保育', accent: '#168CD6' },
  hearing: { 'q-cv': '採用応募', 'q-issue': '求人一覧が古い' },
  design: { 'q-design-dislike': 'スマホで読みにくい', 'q-brand': '既存にそろえる' },
  sitemap: [{ id: 'n1', label: '求人一覧', path: '/jobs', kind: 'section' }],
};
test('dry-run（素材あり・--send-images）: 素材の説明と alt の登録名・ドメインも伏せる・canary 0・画像なし/ありの費用・通信 0', () => {
  mkdirSync(join(here, 'out'), { recursive: true });
  const dir = mkdtempSync(join(here, 'out', 'test-assets-'));
  const tmp = mkdtempSync(join(tmpdir(), 'page-cli-'));
  try {
    writeFileSync(join(dir, 'case.mjs'), `export const CASES = ${JSON.stringify([REAL])};\n`);
    writeFileSync(join(dir, 'pages.mjs'), `export const CASE_ID = 'r98-assets';\nexport const PAGES = [{ id: 'list', label: '求人一覧', url: 'https://kakuu.example.com/jobs', site: true, sitemap: 'n1' }];\n`);
    const cur = join(dir, 'current', 'list');
    mkdirSync(cur, { recursive: true });
    writeFileSync(join(cur, 'page.html'), SITE); writeFileSync(join(cur, 'page.css'), CSS);
    writeFileSync(join(dir, 'current', 'index.json'), '{}');
    const ad = join(dir, 'assets');
    mkdirSync(ad, { recursive: true });
    writeFileSync(join(ad, 'a01.png'), PNG(170, 40)); writeFileSync(join(ad, 'a02.jpg'), JPG(1336, 1128)); writeFileSync(join(ad, 'a03.png'), PNG(170, 40));
    writeFileSync(join(ad, 'manifest.json'), JSON.stringify({ assets: [
      { id: 'a01', file: 'a01.png', mime: 'image/png', width: 170, height: 40, bytes: 33, role: 'logo', sendApproved: true, checkedBy: 'test', description: '架空 太郎さんが作ったロゴ。kakuu.example.com の左上', alt: '架空太郎 デザイン' },
      { id: 'a02', file: 'a02.jpg', mime: 'image/jpeg', width: 1336, height: 1128, bytes: 28, role: 'photo', description: 'スライドの写真 1（未確認）', alt: '' },
      { id: 'a03', file: 'a03.png', mime: 'image/png', width: 170, height: 40, bytes: 33, role: 'logo', description: '承認の無いロゴ', alt: '' },
    ] }));
    const preload = join(tmp, 'nonet.cjs');
    writeFileSync(preload, "globalThis.fetch = () => { throw new Error('NETWORK_CALLED'); };\nconst M = require('node:module'); const orig = M._load; M._load = function (r, ...a) { if (/@anthropic-ai[\\\\/]sdk/.test(r)) throw new Error('SDK_LOADED'); return orig.call(this, r, ...a); };\n");
    const cli = (extra, out) => spawnSync(process.execPath, ['--require', preload, join(here, 'run-page-eval.mjs'), '--cases-file', join(dir, 'case.mjs'), '--pages-file', join(dir, 'pages.mjs'), ...extra, '--out', join(tmp, out)], { encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '', OPENAI_API_KEY: '' } });
    const res = cli(['--models', 'claude-opus-5-5,gemini-4-hydrogen', '--allow-real-provider', 'gemini', '--send-images'], 'run');
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!/NETWORK_CALLED|SDK_LOADED/.test(res.stdout + res.stderr));
    assert.match(res.stdout, /canary 0/);
    assert.match(res.stdout, /素材: 3 点（logo 2・photo 1）／画像を送る: 1 枚（a01 logo）/, '承認の無いロゴ（a03）は渡さない');
    assert.match(res.stdout, /画像なし: 推定 \$[\d.]+・最悪 \$[\d.]+／--send-images（1 枚）: 推定/);
    const j = JSON.parse(readFileSync(join(tmp, 'run', 'requests', 'gemini-4-hydrogen__r98-assets__list.json'), 'utf8'));
    assert.deepEqual(j.messages[0].content.map((b) => b.type), ['text', 'image', 'text'], '写真（a02）は画像を送らない');
    const text = j.messages[0].content.at(-1).text.normalize('NFKC').toLowerCase();
    for (const n of ['架空太郎', '架空 太郎', '太郎', 'kakuu.example.com', 'a01.png', 'a02.jpg']) assert.ok(!text.includes(n.toLowerCase()), n);
    assert.ok(text.includes('"id": "a01"') && text.includes('[氏名]'));
    const meta = JSON.parse(readFileSync(join(tmp, 'run', 'meta.json'), 'utf8'));
    assert.equal(meta.promptVersion, 'PRM-DES-002@0.2.0'); assert.deepEqual(meta.imagesSent, ['a01']);
    // 画像を扱わない Provider（OpenAI）: 素材の一覧（文字）だけなら通る・--send-images は送る前に断る（Codex P2）
    const o = cli(['--models', 'gpt-6.2-sol', '--allow-real-provider', 'openai'], 'run-openai');
    assert.equal(o.status, 0, o.stderr); assert.match(o.stdout, /canary 0/);
    const oi = cli(['--models', 'gpt-6.2-sol', '--allow-real-provider', 'openai', '--send-images'], 'run-openai-img');
    assert.equal(oi.status, 2); assert.match(oi.stderr, /--send-images は anthropic・gemini だけ/);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(tmp, { recursive: true, force: true }); }
});
