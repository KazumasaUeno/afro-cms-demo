// 方式B の違和感チェック（imageReview）: 枠を集める・候補・答えの検査・当てる・Gemini への要求。外部通信なし
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const R = req(join(libDir, 'present/imageReview.js'));
const sharp = req(join(libDir, '../node_modules/sharp'));

const WEBP = 'data:image/webp;base64,UklGRg==';
const HTML = '<body><header><img data-pimg="0" src="data:," class="logo"></header>' +
  '<section class="relative"><img class="absolute inset-0 w-full h-full" data-slot="photo" data-pimg="7" src="data:," style="object-fit:cover"><h1>日本食品を、世界のバイヤーへ。</h1></section>' +
  `<section style="padding:8px;background-image:url(${WEBP});background-size:cover;background-position:center"><h2>開催国</h2>` +
  '<img data-slot="photo" data-pimg="3" src="data:," alt="アメリカの市場"><p>アメリカ 北米市場のバイヤーへ</p>' +
  `<img data-slot="art" data-subject="exhibition booth" src="${WEBP}" style="object-fit:cover">` +
  '<img data-pimg="9001" src="data:,"><img data-pimg="" src="data:,"></section></body>';
const IMGS = [
  { id: 0, role: 'logo', w: 400, h: 100, bytes: 1 }, { id: 2, role: 'photo', w: 830, h: 466, bytes: 1 }, { id: 3, role: 'photo', w: 582, h: 306, bytes: 1 },
  { id: 5, role: 'photo', w: 786, h: 492, bytes: 1 }, { id: 7, role: 'photo', w: 1052, h: 574, bytes: 1 }, { id: 13, role: 'illustration', w: 225, h: 246, bytes: 1 },
];

test('collectReviewSlots: 今のページの写真・生成の挿絵と背景だけ（ロゴも数える・お客様の写真と空の枠は外す）。見出し・説明・直後の文字', () => {
  const s = R.collectReviewSlots(HTML);
  assert.deepEqual(s.map((x) => [x.n, x.kind, 'site' in x.current ? x.current.site : 'gen']), [[1, 'image', 0], [2, 'hero', 7], [3, 'bg', 'gen'], [4, 'image', 3], [5, 'image', 'gen']]);
  assert.equal(s[3].heading, '開催国');
  assert.equal(s[3].label, 'アメリカの市場');
  assert.match(s[3].after, /^アメリカ 北米市場/);
  assert.equal(s[1].heading, '');
});

test('reviewCandidates: 写真の役割で、使っていないもの → 1 か所で使っているもの（面積の大きい順・画像のあるものだけ）', () => {
  const s = R.collectReviewSlots(HTML);
  const srcs = new Map([[2, 'x'], [5, 'x'], [7, 'x'], [13, 'x']]);
  assert.deepEqual(R.reviewCandidates(s, IMGS, srcs), [2, 5, 7]);
  // 2 か所で使っている写真は候補にしない
  const twice = [...s, { ...s[1], n: 9 }];
  assert.deepEqual(R.reviewCandidates(twice, IMGS, srcs), [2, 5]);
  // 今のページの写真は残すのが基本・文言の違いだけで外さない
  assert.match(R.REVIEW_SYSTEM, /Keep them by default/);
  assert.match(R.REVIEW_SYSTEM, /never remove a site image just because it differs from the label wording/);
});

test('beforeImageSrcs: data-pid → data URL（最初の 1 つ・data:image だけ）', () => {
  const m = R.beforeImageSrcs('<img data-pid="2" src="data:image/jpeg;base64,AAA" alt=""><img data-pid="2" src="data:image/png;base64,BBB"><img data-pid="3" src="https://x/y.jpg"><img src="data:image/png;base64,CCC">');
  assert.deepEqual([...m], [[2, 'data:image/jpeg;base64,AAA']]);
  assert.equal(R.beforeImageSrcs(null).size, 0);
});

test('validateDecisions: 知らない枠・重複・候補に無い ID を捨てる。生成画像の swap は remove、候補の無い swap は keep、候補は 1 回だけ', () => {
  const s = R.collectReviewSlots(HTML);
  const d = R.validateDecisions({ slots: [
    { slot: 2, action: 'swap', candidate: 5, reason: 'チャット画面' },
    { slot: 2, action: 'remove' }, { slot: 99, action: 'remove' },
    { slot: 4, action: 'swap', candidate: 5 }, { slot: 5, action: 'swap', candidate: 2 },
    { slot: 3, action: 'bogus' }, { slot: 1, action: 'swap', candidate: 42 },
  ] }, s, [2, 5]);
  assert.deepEqual(d, [
    { slot: 2, action: 'swap', candidate: 5 }, { slot: 4, action: 'keep', candidate: null }, { slot: 5, action: 'remove', candidate: null }, { slot: 1, action: 'keep', candidate: null },
  ]);
  assert.deepEqual(R.validateDecisions('x', s, []), []);
});

test('applyDecisions: swap は data-pimg を替える、remove はトップなら隠す・枠なら落ち着いた面・生成の背景は url を外す', () => {
  const out = R.applyDecisions(HTML, [
    { slot: 2, action: 'remove', candidate: null }, { slot: 3, action: 'remove', candidate: null },
    { slot: 4, action: 'swap', candidate: 5 }, { slot: 5, action: 'remove', candidate: null }, { slot: 1, action: 'keep', candidate: null },
  ]);
  assert.equal(out.swapped, 1);
  assert.equal(out.removed, 3);
  assert.match(out.html, /<img class="absolute inset-0 w-full h-full" data-slot="photo" data-pimg="" src="data:," hidden style="display:none">/);
  assert.match(out.html, /<section style="padding:8px"><h2>/);
  assert.match(out.html, /data-pimg="5" src="data:," alt="アメリカの市場"/);
  assert.match(out.html, /data-subject="exhibition booth" data-pimg="" src="data:," style="background:#e5e7eb;object-fit:cover"/);
  assert.match(out.html, /<img data-pimg="0" src="data:," class="logo">/);
  assert.match(out.html, /data-pimg="9001"/);
});

test('buildReviewParts: 枠ごとに文字と縮めた JPEG。読めない画像の枠は外す・候補が無ければその旨', async () => {
  const png = 'data:image/png;base64,' + (await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#336699' } }).png().toBuffer()).toString('base64');
  const s = R.collectReviewSlots(HTML);
  const b = await R.buildReviewParts(s, [2, 5], new Map([[0, png], [7, png], [3, 'data:image/png;base64,bm9wZQ=='], [2, png]]));
  assert.deepEqual(b.slots.map((x) => x.n), [1, 2]);
  assert.deepEqual(b.candidates, [2]);
  const texts = b.parts.filter((p) => p.text).map((p) => p.text);
  assert.match(texts[2], /^Slot 2 \(full-width background behind the first view\)/);
  assert.ok(texts.includes('Candidate C2'));
  const img = b.parts.find((p) => p.inlineData);
  assert.equal(img.inlineData.mimeType, 'image/jpeg');
  const meta = await sharp(Buffer.from(img.inlineData.data, 'base64')).metadata();
  assert.equal(meta.width, 384);
  const none = await R.buildReviewParts(s.slice(0, 1), [], new Map([[0, png]]));
  assert.match(none.parts.map((p) => p.text ?? '').join('|'), /no candidate photos/);
});

test('createGeminiImageReviewer: 鍵はヘッダー・JSON の schema で要求・思考の部分を除いて読む・失敗のコード', async () => {
  const calls = [];
  const ok = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'x', thought: true }, { text: '{"slots":[]}' }] } }], usageMetadata: { promptTokenCount: 3000, candidatesTokenCount: 200, thoughtsTokenCount: 50 } }), { status: 200 }); };
  const r = await R.createGeminiImageReviewer({ apiKey: 'k', model: 'gemini-4-hydrogen', fetchImpl: ok }).review([{ text: 'hi' }]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.raw, { slots: [] });
  assert.deepEqual(r.tokens, { input: 3000, output: 250 });
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'k');
  assert.doesNotMatch(calls[0].url, /key=/);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(body.generationConfig.responseSchema.properties.slots.items.properties.action.enum, ['keep', 'swap', 'remove']);
  assert.match(body.systemInstruction.parts[0].text, /chat or form screenshot, an admin screen or a page capture used as a large hero background/);
  const bad = await R.createGeminiImageReviewer({ apiKey: 'k', model: 'xyz', fetchImpl: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }), { status: 200 }) }).review([]);
  assert.equal(bad.code, 'review-bad-shape');
  assert.equal(bad.finish, 'none');
  const http = await R.createGeminiImageReviewer({ apiKey: 'k', model: 'xyz', fetchImpl: async () => new Response('{}', { status: 500 }) }).review([]);
  assert.deepEqual([http.code, http.sent, http.httpStatus], ['review-failed', true, 500]);
  assert.equal((await R.createGeminiImageReviewer({ apiKey: '', model: 'xyz', fetchImpl: ok }).review([])).sent, false);
});

test('ロゴとオープニングの幕の中の画像はチェックしない（集める・当てるで同じ数え方）', () => {
  const html = '<header><img data-slot="art" data-subject="corporate logo" data-pimg="0" src="data:,"></header><div class="popen"><img class="popen-mascot" data-pimg="1" src="data:,"></div>' +
    '<section><img data-slot="photo" data-pimg="3" src="data:,"></section>';
  const skip = new Set([0]);
  const s = R.collectReviewSlots(html, skip);
  assert.deepEqual(s.map((x) => x.current.site), [3]);
  const out = R.applyDecisions(html, [{ slot: 1, action: 'remove', candidate: null }], skip);
  assert.match(out.html, /data-subject="corporate logo" data-pimg="0"/);
  assert.match(out.html, /class="popen-mascot" data-pimg="1"/);
  assert.match(out.html, /<section><img data-slot="photo" data-pimg="" src="data:," style="background:#e5e7eb;object-fit:cover"><\/section>/);
});

test('チェックで外した写真の枠は、そのあとの画像生成でイメージ写真が入る（題材を残す・空の印）', () => {
  const F = req(join(libDir, 'present/artFill.js'));
  const html = '<section><img class="absolute inset-0 w-full h-full" data-slot="photo" data-subject="japanese food dishes" width="1600" height="900" data-pimg="7" src="data:,"><h1>a</h1></section>' +
    '<section><img data-slot="photo" data-subject="food booth" width="800" height="600" data-pimg="3" src="data:,"></section>';
  const removed = R.applyDecisions(html, [{ slot: 1, action: 'remove', candidate: null }, { slot: 2, action: 'remove', candidate: null }]).html;
  assert.deepEqual(F.planArt(removed).photo.map((p) => p.subject), ['japanese food dishes', 'food booth']);
  const W = 'data:image/webp;base64,UklGRg==';
  const filled = F.applyArt(removed, { art: new Map(), bg: null, photo: new Map([['japanese food dishes', W], ['food booth', W]]) });
  assert.equal(filled.stats.photo, 2);
  assert.doesNotMatch(filled.html, /hidden|display:none/);
});

test('refillFromSite: 外した写真の枠に、外されていない今の写真を入れ直す（2 か所まで・すぐ前と同じ写真は避ける・外した写真は使わない）', () => {
  const imgs = [
    { id: 2, role: 'photo', w: 1200, h: 800 }, { id: 3, role: 'photo', w: 1200, h: 600 }, { id: 5, role: 'photo', w: 800, h: 600 }, { id: 0, role: 'logo', w: 300, h: 80 },
  ];
  const E = '<img data-slot="photo" data-pimg="" src="data:," style="background:#e5e7eb;object-fit:cover">';
  const html = `<img data-pimg="2" src="data:,">${E}<img data-pimg="5" src="data:,">${E}${E}`;
  const r = R.refillFromSite(html, imgs, new Set([3]));
  const ids = [...r.html.matchAll(/data-pimg="(\d*)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['2', '5', '5', '2', '']);
  assert.equal(r.refilled, 2);
  assert.doesNotMatch(r.html, /data-pimg="3"/);
  // 生成済み（data-pgen）・写真以外の枠は触らない
  const other = '<img data-slot="art" data-pimg="" src="data:,"><img data-slot="photo" data-pgen="1" data-pimg="" src="data:image/webp;base64,AA==">';
  assert.equal(R.refillFromSite(other, imgs, new Set()).refilled, 0);
});

test('data-site="no" の写真の枠: 今の写真を入れ直さない・国名のカードのはっきりした決まり', () => {
  const imgs = [{ id: 2, role: 'photo', w: 1200, h: 800 }];
  const html = '<img data-slot="photo" data-site="no" data-subject="american food market" data-pimg="" src="data:,">';
  assert.equal(R.refillFromSite(html, imgs, new Set()).refilled, 0);
  assert.match(R.REVIEW_SYSTEM, /card titled "United States"/);
});
