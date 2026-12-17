// 方式C の 2 段目（artFill）: 国旗・挿絵・背景の枠を埋める。外部通信なし（画像生成は fetch を差し替える）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const F = req(join(libDir, 'present/artFill.js'));
const { parseImageJpy, parseOnOff } = req(join(libDir, 'present/flags.js'));

const WEBP = 'data:image/webp;base64,UklGRg==';
const HTML = '<html><body><header><a>JVREX Food</a></header>' +
  '<section data-slot="bg" data-subject="soft washi paper with faint rice grains" style="padding:8px">' +
  '<img data-slot="flag" data-country="TH" data-pimg="" src="data:," style="background:#e5e7eb;object-fit:cover" alt="">' +
  '<img data-slot="flag" data-country="ZZ" data-pimg="" src="data:," alt="">' +
  '<img data-slot="art" data-subject="Thai street food" data-pimg="" src="data:," style="background:#e5e7eb;object-fit:cover" alt="">' +
  '<img data-slot="art" data-subject="JVREX Food booth" data-pimg="" src="data:," alt="">' +
  '<img data-slot="art" data-subject="寿司" alt="Japanese sushi platter" data-pimg="" src="data:,">' +
  '<img data-slot="art" data-subject="night market" data-pimg="" src="data:,">' +
  '</section></body></html>';

test('cleanSubject: 英字だけ・会社名らしい語を消す・短すぎれば null', () => {
  assert.equal(F.cleanSubject('Thai street food!', []), 'thai street food');
  assert.equal(F.cleanSubject('JVREX Food booth', ['jvrex']), 'food booth');
  assert.equal(F.cleanSubject('寿司', []), null);
  assert.equal(F.cleanSubject('call 03-1234-5678 now', []), 'call now');
  assert.deepEqual(F.brandDenyWords(HTML, 'www.bordertech.co.jp').sort(), ['bordertech', 'food', 'jvrex']);
});

test('planArt: 挿絵の題材は重複なし・3 つまで、背景は 1 つ、国旗は数えるだけ', () => {
  const p = F.planArt(HTML, F.brandDenyWords(HTML, 'www.bordertech.co.jp'));
  assert.deepEqual(p.art, ['thai street', 'booth', 'japanese sushi platter']);
  assert.equal(p.bg, 'soft washi paper with faint rice grains');
  assert.equal(p.flags, 1);
});

test('flagSvg: ISO の 2 文字で flag-icons の SVG。知らない・形違いは null', () => {
  assert.match(F.flagSvg('TH'), /^data:image\/svg\+xml;base64,/);
  assert.equal(F.flagSvg('zz'), null);
  assert.equal(F.flagSvg('../x'), null);
});

test('applyArt: 国旗・挿絵・背景を入れ、data-pimg と灰色を外す。無い題材の枠はそのまま', () => {
  const deny = ['jvrex', 'food'];
  const r = F.applyArt(HTML, { art: new Map([['thai street', WEBP]]), bg: WEBP }, deny);
  assert.deepEqual(r.stats, { flags: 1, art: 1, bg: 1, photo: 0 });
  assert.match(r.html, /<img data-slot="flag" data-country="TH" alt="" src="data:image\/svg\+xml;base64,[^"]+" style="object-fit:cover">/);
  assert.match(r.html, /<img data-slot="art" data-subject="Thai street food" alt="" src="data:image\/webp;base64,UklGRg==" style="object-fit:cover">/);
  assert.match(r.html, /data-slot="bg"[^>]*style="padding:8px;background-image:url\(data:image\/webp;base64,UklGRg==\);background-size:cover/);
  assert.match(r.html, /data-country="ZZ" data-pimg=""/);
  assert.match(r.html, /data-subject="night market" data-pimg=""/);
});

test('fillsFromHtml: PC 案の After から題材→画像と背景を取り出す（スマホ案で使い回す）', () => {
  const pc = F.applyArt(HTML, { art: new Map([['thai street', WEBP]]), bg: WEBP }, ['jvrex', 'food']).html;
  const f = F.fillsFromHtml(pc, ['jvrex', 'food']);
  assert.equal(f.art.get('thai street'), WEBP);
  assert.equal(f.bg, WEBP);
  assert.deepEqual(F.fillsFromHtml(null).art.size, 0);
});

test('fitArtFills: 大きさの上限を超えたら背景→後ろの挿絵の順に外す', () => {
  const big = 'data:image/webp;base64,' + 'A'.repeat(400 * 1024);
  const r = F.fitArtFills(HTML, { art: new Map([['thai street', big]]), bg: big }, ['jvrex', 'food']);
  assert.deepEqual(r.stats, { flags: 1, art: 1, bg: 0, photo: 0 });
});

test('artPrompt: 題材・作風・配色だけ。文字・ロゴを描かせない', () => {
  const a = F.artPrompt('art', 'thai street food', 'rounded', ['#0b7bd8', '#ffffff']);
  assert.match(a, /An illustration of thai street food\. Style: friendly rounded/);
  assert.match(a, /#0b7bd8, #ffffff/);
  assert.match(a, /No text, no letters, no numbers, no logos/);
  assert.match(F.artPrompt('bg', 'washi paper', 'serif', []), /subtle seamless background texture inspired by washi paper/);
  assert.deepEqual(F.paletteOf({ extend: { colors: { brand: { primary: '#C2410C', bg: '#fff' }, x: 'red' } } }), ['#c2410c', '#fff']);
});

test('createGeminiImageGenerator: 鍵はヘッダー・URL に載せない・IMAGE だけ要求・inlineData を返す', async () => {
  const calls = [];
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'x' }, { inlineData: { mimeType: 'image/png', data: png } }] } }] }), { status: 200 }); };
  const g = F.createGeminiImageGenerator({ apiKey: 'k', model: 'gemini-nano-banana-3', fetchImpl });
  const r = await g.generate({ kind: 'art', prompt: 'An illustration of tea', aspect: '4:3' });
  assert.equal(r.ok, true);
  assert.equal(r.mime, 'image/png');
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent');
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'k');
  assert.equal(calls[0].init.redirect, 'manual');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.generationConfig, { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '4:3', imageSize: '1K' } });
  const bad = F.createGeminiImageGenerator({ apiKey: 'k', model: 'xyz', fetchImpl: async () => new Response('{}', { status: 429 }) });
  assert.deepEqual({ ...(await bad.generate({ kind: 'art', prompt: 'p', aspect: '1:1' })), durationMs: 0 }, { ok: false, code: 'image-failed', sent: true, httpStatus: 429, durationMs: 0 });
  const empty = F.createGeminiImageGenerator({ apiKey: 'k', model: 'xyz', fetchImpl: async () => new Response('{"candidates":[]}', { status: 200 }) });
  assert.equal((await empty.generate({ kind: 'art', prompt: 'p', aspect: '1:1' })).code, 'image-empty');
  assert.equal((await F.createGeminiImageGenerator({ apiKey: '', model: 'xyz', fetchImpl }).generate({ kind: 'art', prompt: 'p', aspect: '1:1' })).sent, false);
});

test('toWebpDataUrl: 縮めて WebP に。読めなければ null', async () => {
  const sharp = req(join(libDir, '../node_modules/sharp'));
  const png = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#ff8800' } }).png().toBuffer();
  const url = await F.toWebpDataUrl(png, 'art');
  assert.match(url, /^data:image\/webp;base64,/);
  const meta = await sharp(Buffer.from(url.split(',')[1], 'base64')).metadata();
  assert.equal(meta.width, 640);
  assert.equal(await F.toWebpDataUrl(Buffer.from('nope'), 'art'), null);
});

test('flags: 画像生成は on のときだけ・1 枚の額は 1〜100 の整数（それ以外は 8）', () => {
  assert.equal(parseOnOff('on'), true);
  for (const v of ['off', '', 'ON ', undefined]) assert.equal(parseOnOff(v), v === 'ON ');
  assert.equal(parseImageJpy('6'), 6);
  for (const v of ['0', '101', 'x', '', undefined]) assert.equal(parseImageJpy(v), 8);
});

test('ensureBgSlot: bg の印が無ければ最初の section に付ける。あれば変えない', () => {
  assert.equal(F.ensureBgSlot('<header></header><section class="a">x</section><section>y</section>'), '<header></header><section data-slot="bg" class="a">x</section><section>y</section>');
  assert.equal(F.ensureBgSlot(HTML), HTML);
});

test('isFlatGraphic: 色の少ない不透明な画像（画面のキャプチャ・図）は true、写真らしいノイズ・透過のイラストは false', async () => {
  const { isFlatGraphic } = req(join(libDir, 'present/imageInventory.js'));
  const sharp = req(join(libDir, '../node_modules/sharp'));
  const url = (b, mime = 'png') => `data:image/${mime};base64,${b.toString('base64')}`;
  const ui = await sharp({ create: { width: 800, height: 500, channels: 3, background: '#111827' } })
    .composite([{ input: { create: { width: 300, height: 500, channels: 3, background: '#1f2937' } }, left: 0, top: 0 }]).jpeg().toBuffer();
  assert.equal(await isFlatGraphic(url(ui, 'jpeg')), true);
  const noise = Buffer.alloc(200 * 200 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
  const photo = await sharp(noise, { raw: { width: 200, height: 200, channels: 3 } }).jpeg().toBuffer();
  assert.equal(await isFlatGraphic(url(photo, 'jpeg')), false);
  const clear = await sharp({ create: { width: 300, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  assert.equal(await isFlatGraphic(url(clear)), false);
  assert.equal(await isFlatGraphic('data:image/png;base64,bm9wZQ=='), false);
});

test('logoTone: 白い文字を 3 割以上含む透過のロゴは light、色の文字・透過の無いロゴは dark', async () => {
  const { logoTone } = req(join(libDir, 'present/imageInventory.js'));
  const sharp = req(join(libDir, '../node_modules/sharp'));
  const url = (b) => `data:image/png;base64,${b.toString('base64')}`;
  const clear = { r: 0, g: 0, b: 0, alpha: 0 };
  const logo = async (color) => url(await sharp({ create: { width: 400, height: 100, channels: 4, background: clear } })
    .composite([{ input: { create: { width: 200, height: 60, channels: 4, background: color } }, left: 100, top: 20 }]).png().toBuffer());
  assert.equal(await logoTone(await logo({ r: 255, g: 255, b: 255, alpha: 1 })), 'light');
  assert.equal(await logoTone(await logo({ r: 0, g: 62, b: 153, alpha: 1 })), 'dark');
  const opaque = url(await sharp({ create: { width: 200, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer());
  assert.equal(await logoTone(opaque), 'dark');
  assert.equal(await logoTone('data:image/png;base64,bm9wZQ=='), 'dark');
});

test('annotateBeforeImages: alt にマスコット・キャラクターがある透過のイラストに mascot（ファイル名の手がかりでも）', async () => {
  const { annotateBeforeImages, MASCOT_RE } = req(join(libDir, 'present/imageInventory.js'));
  const sharp = req(join(libDir, '../node_modules/sharp'));
  const png = async (r) => `data:image/png;base64,${(await sharp({ create: { width: 300, height: 300, channels: 4, background: { r, g: 10, b: 10, alpha: 0.5 } } }).png().toBuffer()).toString('base64')}`;
  const [a, b, c] = [await png(1), await png(2), await png(3)];
  const html = `<body><main><img src="${a}" alt="公式マスコットキャラクター"><img src="${b}" alt=""><img src="${c}" alt="イラスト"></main></body>`;
  const { images } = annotateBeforeImages(html, new Set(), new Set(), new Set([b]));
  assert.deepEqual(images.map((i) => [i.role, i.mascot ?? false]), [['illustration', true], ['illustration', true], ['illustration', false]]);
  assert.ok(MASCOT_RE.test('img_chara_01.png'));
  assert.equal(MASCOT_RE.test('photo-team.jpg'), false);
});

test('イメージ写真: 空いた写真の枠の題材（重複なし・4 つまで・縦横比）、1 枚は 2 枠まで、隠した全面の枠も見せる、section の最後に注記', () => {
  const F = req(join(libDir, 'present/artFill.js'));
  const W = 'data:image/webp;base64,UklGRg==';
  const html = '<body><section><img class="absolute inset-0 w-full h-full" data-slot="photo" data-subject="bright nursery playroom" width="1600" height="900" src="data:," data-pimg="" hidden style="display:none"><h1>a</h1></section>' +
    '<section>' + Array.from({ length: 3 }, () => '<img data-slot="photo" data-subject="Wooden toys on a shelf" width="600" height="800" src="data:," data-pimg="" style="background:#e5e7eb;object-fit:cover">').join('') +
    '<img data-slot="photo" data-subject="garden" src="data:," data-pimg="3"><img data-slot="photo" src="data:," data-pimg=""></section></body>';
  const plan = F.planArt(html);
  assert.deepEqual(plan.photo, [{ subject: 'bright nursery playroom', aspect: '16:9' }, { subject: 'wooden toys on a shelf', aspect: '3:4' }]);
  assert.deepEqual([F.aspectOf('800', '600'), F.aspectOf('600', '600'), F.aspectOf(null, null)], ['4:3', '1:1', '4:3']);
  const r = F.applyArt(html, { art: new Map(), bg: null, photo: new Map([['bright nursery playroom', W], ['wooden toys on a shelf', W]]) });
  assert.equal(r.stats.photo, 3);
  assert.match(r.html, /<img class="absolute inset-0 w-full h-full" data-slot="photo" data-subject="bright nursery playroom" width="1600" height="900" src="data:image\/webp[^"]*" style="object-fit:cover" data-pgen="1">/);
  assert.equal((r.html.match(/data-pgen="1"/g) || []).length, 3);
  assert.match(r.html, /data-pimg="" style="background:#e5e7eb;object-fit:cover"><img data-slot="photo" data-subject="garden"/);
  assert.equal((r.html.match(/※写真はイメージです/g) || []).length, 2);
  assert.match(r.html, /<h1>a<\/h1><p class="pgen-note"[^>]*>※写真はイメージです<\/p><\/section>/);
  // スマホ案へ使い回す
  assert.deepEqual([...F.fillsFromHtml(r.html).photo.keys()], ['bright nursery playroom', 'wooden toys on a shelf']);
  // 人・文字を描かせない
  assert.match(F.artPrompt('photo', 'garden', 'serif', ['#003e99']), /^A natural, high-quality photograph of garden[\s\S]*No people, no faces, no hands, no text/);
});

test('ロゴらしい題材は作らない（偽のロゴにしない）', () => {
  const F = req(join(libDir, 'present/artFill.js'));
  assert.equal(F.cleanSubject('corporate logo for nursery recruitment'), null);
  assert.equal(F.cleanSubject('clean corporate wordmark'), null);
  assert.equal(F.planArt('<img data-slot="art" data-subject="corporate logo" src="data:,">').art.length, 0);
});

test('枠ごとの指示文（data-prompt）: 会社名・URL・電話・日本語を落として使う・大きさを読む・無ければ今の型', () => {
  const F = req(join(libDir, 'present/artFill.js'));
  const deny = ['jvrex'];
  const c = F.cleanPrompt('A wide photo of a JVREX booth at https://x.jp, call 03-1234-5678, 株式会社テスト. Keep the left half empty for a headline.', deny);
  assert.doesNotMatch(c, /jvrex|https|x\.jp|1234|5678|株式/i);
  assert.match(c, /^A wide photo of a booth at call.*Keep the left half empty for a headline\.$/);
  assert.equal(F.cleanPrompt('short'), null);
  assert.ok(F.cleanPrompt('x '.repeat(400)).length <= F.PROMPT_CHARS);
  const html = '<section data-slot="bg" data-subject="paper" data-prompt="A soft pale paper texture with faint wave lines, calm and airy" width="1440" height="720"></section>'
    + '<img data-slot="art" data-subject="tea set" data-prompt="Isometric illustration of a ceramic tea set on a wooden tray, centered, generous margins" width="640" height="480" src="data:,">'
    + '<img data-slot="photo" data-subject="food booth" width="1200" height="750" data-pimg="" src="data:,">';
  const plan = F.planArt(html);
  assert.equal(plan.detail.get('bg').size.w, 1440);
  assert.match(plan.detail.get('art:tea set').prompt, /^Isometric illustration/);
  assert.equal(plan.detail.get('photo:food booth').prompt, null);
  assert.deepEqual(plan.detail.get('photo:food booth').size, { w: 1200, h: 750 });
  // 指示文があればそれを主に・決まり（文字・ロゴ無し）を必ず足す。無ければ今の型
  const p = F.artPrompt('photo', 'food booth', 'gothic', ['#123456'], 'A bright booth with shelves of tea, viewed from the front.');
  assert.match(p, /^A bright booth with shelves of tea/);
  assert.match(p, /No people, no faces.*no logos/);
  assert.match(F.artPrompt('photo', 'food booth', 'gothic', []), /^A natural, high-quality photograph of food booth/);
});

test('2026-12-16 作った画像を捨てない: 入れたあとの上限は 640 KB（300 KB を超えても入れる）・最後まで空いた写真の枠は隠す', () => {
  const F = req(join(libDir, 'present/artFill.js'));
  assert.equal(F.PRESENT_ART_LIMITS.afterBytes, 640 * 1024);
  const big = 'data:image/webp;base64,' + 'A'.repeat(60 * 1024);
  const subjects = ['a market', 'b harbor', 'c bay', 'd temple', 'e skyline', 'f hall'];
  const html = subjects.map((s) => `<img data-slot="photo" data-subject="${s}" width="480" height="394" data-pimg="" src="data:," style="background:#e5e7eb;object-fit:cover">`).join('');
  const r = F.fitArtFills(html, { art: new Map(), bg: null, photo: new Map(subjects.map((s) => [s, big])) });
  assert.equal(r.stats.photo, 6); // 約 360 KB でも全部入る
  const h = F.hideEmptyPhotos('<img data-slot="photo" data-subject="x" data-pimg="" src="data:," style="background:#e5e7eb;object-fit:cover"><img data-slot="photo" data-pgen="1" data-pimg="" src="' + big.slice(0, 40) + '">');
  assert.equal(h.hidden, 1);
  assert.match(h.html, /^<img data-slot="photo" data-subject="x" data-pimg="" src="data:," hidden style="display:none">/);
  assert.doesNotMatch(h.html.slice(h.html.indexOf('data-pgen')), /hidden/);
});
