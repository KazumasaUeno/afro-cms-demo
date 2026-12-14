// スタジオ AI の画像の差し込み（IMPL_PLAN_STUDIO_IMAGES_PINS U6。AC-I-06・AC-I-12・AC-I-18・AC-I-19、SO2-TEST-10）。React・Firebase を import しない。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  STUDIO_AI_IMAGE_LABEL, aiImageLabel, bytesToBase64, createStudioImageCache, loadStudioImages, studioSrcDoc, toBytes, usesAiImages, verifyStudioImage,
} from '../../src/features/studioAi/studioImages.ts';
import { AFTER_PLACEHOLDER_IMG_SRC } from '../../src/features/present/live/afterImages.ts';
import { frameAttrs } from '../../src/features/present/live/presentLiveModel.ts';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (tag) => Uint8Array.from([...PNG_HEAD, ...Array.from({ length: 24 }, (_, i) => (tag * 7 + i) & 0xff)]);
const jpeg = () => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const doc = (data, over = {}) => ({ schemaVersion: 1, mime: 'image/png', w: 100, h: 50, bytes: data.length, role: 'photo', source: 'site', createdAt: 1, data, ...over });

const A = png(1), B = png(2), C = png(3);
const SA = sha(A), SB = sha(B), SC = sha(C);
const store = (m) => async (s) => m[s] ?? null;
const HTML = (a, b) => `<!DOCTYPE html><html><head><title>t</title></head><body><img data-pimg="${a}" alt="x" src="data:," style="width:10px"><div data-pbg="${b}" style="background-image:url(data:,);color:red"></div><img data-pimg="" src="data:,"></body></html>`;

test('verifyStudioImage: 正しい画像は data URL になる（sha 再計算・型・画素）', async () => {
  const r = await verifyStudioImage(SA, doc(A));
  assert.ok(r); assert.equal(r.dataUrl, `data:image/png;base64,${Buffer.from(A).toString('base64')}`); assert.equal(r.source, 'site');
});
test('SO2-TEST-10: sha 不一致・mime 詐称・bytes 不一致・巨大画素・13MB は差し込まない（AC-I-06）', async () => {
  const tampered = Uint8Array.from(A); tampered[20] ^= 1;
  assert.equal(await verifyStudioImage(SA, doc(tampered)), null, '1 バイト違えば sha 不一致');
  assert.equal(await verifyStudioImage(SA, doc(A, { mime: 'image/jpeg' })), null, '宣言の種類と先頭が違う');
  assert.equal(await verifyStudioImage(sha(jpeg()), doc(jpeg(), { mime: 'image/png' })), null);
  assert.equal(await verifyStudioImage(SA, doc(A, { bytes: A.length + 1 })), null, 'bytes が実際と違う');
  assert.equal(await verifyStudioImage(SA, doc(A, { w: 4000, h: 2001 })), null, '800 万画素超');
  const big = new Uint8Array(13 * 1024 * 1024); big.set(PNG_HEAD);
  assert.equal(await verifyStudioImage(sha(big), doc(big, { bytes: big.length })), null, '13MB');
  assert.equal(await verifyStudioImage(SA, doc(A, { source: 'x' })), null);
  assert.equal(await verifyStudioImage(SA, doc('not-bytes')), null);
  assert.equal(await verifyStudioImage('Z'.repeat(64), doc(A)), null);
  assert.equal(await verifyStudioImage(SA, null), null);
  // SVG・HTML の中身を image/png と詐称
  const svg = new TextEncoder().encode('<svg onload=alert(1)>'); assert.equal(await verifyStudioImage(sha(svg), doc(svg)), null);
});
test('toBytes: Firestore の Bytes（toUint8Array）・ArrayBuffer を受ける', () => {
  assert.deepEqual([...toBytes({ toUint8Array: () => A })], [...A]);
  assert.deepEqual([...toBytes(A.buffer.slice(0))], [...A]);
  assert.equal(toBytes({ toUint8Array: () => { throw new Error('x'); } }), null);
  assert.equal(toBytes('s'), null);
  assert.equal(bytesToBase64(A), Buffer.from(A).toString('base64'));
});
test('loadStudioImages: 読めたものだけ・キャッシュ・失敗は握る・20 件まで', async () => {
  let calls = 0;
  const cache = createStudioImageCache();
  const fetchImage = async (s) => { calls++; if (s === SC) throw new Error('boom'); return ({ [SA]: doc(A), [SB]: doc(B, { source: 'stitch' }) })[s] ?? null; };
  const m = await loadStudioImages([SA, SB, SC, 'bad', SA], fetchImage, { cache, retryDelaysMs: [] });
  assert.deepEqual([...m.keys()].sort(), [SA, SB].sort()); assert.equal(calls, 3);
  await loadStudioImages([SA, SB], fetchImage, { cache });
  assert.equal(calls, 3, '検査を通ったものはキャッシュ');
  const many = Array.from({ length: 30 }, (_, i) => sha(png(100 + i)));
  let n = 0;
  await loadStudioImages(many, async () => { n++; return null; }, { cache: createStudioImageCache() });
  assert.equal(n, 20);
});
test('studioSrcDoc: 画像の差し込み・読めない枠は灰色のプレースホルダー（AC-I-06）', async () => {
  const loaded = await loadStudioImages([SA], store({ [SA]: doc(A) }), { cache: createStudioImageCache() });
  const v = studioSrcDoc(HTML(SA, SB), loaded);
  assert.equal(v.swapped, 1); assert.equal(v.slots, 3); assert.deepEqual(v.missing, [SB]);
  assert.ok(v.html.includes(`src="data:image/png;base64,${Buffer.from(A).toString('base64')}"`));
  assert.ok(!v.html.includes('src="data:,"'), '印 data:, は残さない');
  assert.ok(v.html.includes(AFTER_PLACEHOLDER_IMG_SRC), '空の data-pimg はプレースホルダー');
  assert.ok(v.html.includes('background-image:url(data:,)'), '読めない背景は印のまま');
  const both = await loadStudioImages([SA, SB], store({ [SA]: doc(A), [SB]: doc(B) }), { cache: createStudioImageCache() });
  const w = studioSrcDoc(HTML(SA, SB), both);
  assert.equal(w.swapped, 2); assert.ok(w.html.includes('url(&quot;data:image/png;base64,'), '背景は画像に');
  assert.ok(w.html.includes('color:red'), '他の宣言は残す');
});
test('studioSrcDoc: 1 バイト変えた画像はプレースホルダー（sha 不一致）', async () => {
  const t = Uint8Array.from(A); t[20] ^= 1;
  const loaded = await loadStudioImages([SA], store({ [SA]: doc(t) }), { cache: createStudioImageCache() });
  const v = studioSrcDoc(`<img data-pimg="${SA}" src="data:,">`, loaded);
  assert.equal(v.swapped, 0); assert.ok(v.html.includes(AFTER_PLACEHOLDER_IMG_SRC));
});
test('studioSrcDoc: sha でない値・数値 ID・引用符を含む値は差し込まない。script・空・非文字列は null', () => {
  const m = new Map();
  for (const bad of ['3', 'g'.repeat(64), `${SA}"onerror=x`]) { const v = studioSrcDoc(`<img data-pimg='${bad}' src="data:,">`, m); assert.equal(v.swapped, 0); assert.ok(!v.html.includes('onerror=x') || v.html.includes(`data-pimg='${bad}'`)); }
  assert.equal(studioSrcDoc('<script>1</script>', m), null);
  assert.equal(studioSrcDoc('', m), null); assert.equal(studioSrcDoc(5, m), null);
  assert.equal(studioSrcDoc('<p>画像なし</p>', m).slots, 0);
});
test('studioSrcDoc: 12MB の上限を超える分の枠はプレースホルダー（R-7）', async () => {
  const bigDoc = (tag) => { const d = new Uint8Array(250 * 1024); d.set(PNG_HEAD); d[8] = tag; return d; };
  const imgs = Array.from({ length: 20 }, (_, i) => bigDoc(i + 1));
  const loaded = await loadStudioImages(imgs.map(sha), async (s) => { const i = imgs.findIndex((d) => sha(d) === s); return doc(imgs[i], { bytes: imgs[i].length }); }, { cache: createStudioImageCache() });
  assert.equal(loaded.size, 20);
  const html = imgs.map((d) => `<img data-pimg="${sha(d)}" src="data:,">`).join('').repeat(3);
  const v = studioSrcDoc(html, loaded);
  assert.ok(v.html.length <= 12 * 1024 * 1024); assert.ok(v.swapped < v.slots);
});
test('AC-I-12: 生成画像（stitch）を読めて使う案だけラベル。使わない案・読めなかった案には出ない', async () => {
  const loaded = await loadStudioImages([SA, SB], store({ [SA]: doc(A), [SB]: doc(B, { source: 'stitch' }) }), { cache: createStudioImageCache() });
  assert.equal(STUDIO_AI_IMAGE_LABEL, 'イメージ画像（AI 生成）を含みます');
  assert.equal(aiImageLabel(`<img data-pimg="${SB}">`, loaded), STUDIO_AI_IMAGE_LABEL);
  assert.equal(aiImageLabel(`<img data-pimg="${SA}">`, loaded), null);
  assert.equal(aiImageLabel(`<img data-pimg="${SC}">`, loaded), null, '読めなかった画像では出さない');
  assert.equal(aiImageLabel('<p>x</p>', loaded), null);
  assert.equal(usesAiImages(`<img data-pimg="${SA}"><div data-pbg="${SB}"></div>`, loaded), true);
});
test('AC-I-13: 差し込み後も iframe は sandbox="" と CSP（LiveFrame kind=after の frameAttrs）で出る', async () => {
  const loaded = await loadStudioImages([SA], store({ [SA]: doc(A) }), { cache: createStudioImageCache() });
  const v = studioSrcDoc(HTML(SA, SB), loaded);
  const a = frameAttrs('after', v.html, 't');
  assert.equal(a.sandbox, ''); assert.ok(a.srcDoc.includes('Content-Security-Policy')); assert.ok(a.srcDoc.includes("img-src data:"));
});

test('loadStudioImagesDetailed: 通信エラーは再試行・確定 null（無い・検査落ち）は再試行しない', async () => {
  const { loadStudioImagesDetailed } = await import('../../src/features/studioAi/studioImages.ts');
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  // 2 回投げて 3 回目に成功
  let n = 0;
  const flaky = async () => { if (n++ < 2) throw new Error('unavailable'); return doc(A); };
  let r = await loadStudioImagesDetailed([SA], flaky, { cache: createStudioImageCache(), sleep });
  assert.equal(r.loaded.size, 1); assert.deepEqual(r.failed, []); assert.equal(n, 3); assert.deepEqual(sleeps, [500, 1500]);
  // 常に失敗: 4 回試して failed。キャッシュには入らず、後の呼び直しで読める
  sleeps.length = 0; n = 0;
  const cache = createStudioImageCache();
  r = await loadStudioImagesDetailed([SA], async () => { n++; throw new Error('x'); }, { cache, sleep });
  assert.equal(n, 4); assert.deepEqual(r.failed, [SA]); assert.equal(r.loaded.size, 0); assert.deepEqual(sleeps, [500, 1500, 4000]);
  r = await loadStudioImagesDetailed(r.failed, store({ [SA]: doc(A) }), { cache, sleep });
  assert.equal(r.loaded.size, 1); assert.deepEqual(r.failed, []);
  // 無い・sha 不一致は 1 回だけ・failed に入らない
  n = 0;
  const tampered = Uint8Array.from(B); tampered[20] ^= 1;
  r = await loadStudioImagesDetailed([SB, SC], async (s) => { n++; return s === SB ? doc(tampered) : null; }, { cache: createStudioImageCache(), sleep });
  assert.equal(n, 2); assert.equal(r.loaded.size, 0); assert.deepEqual(r.failed, []);
  // 読めた分はキャッシュから返り再取得しない
  n = 0;
  await loadStudioImagesDetailed([SA], async () => { n++; return null; }, { cache, sleep });
  assert.equal(n, 0);
});

test('loadStudioImagesDetailed: 1 回目（待ち 0）は再試行を待たず返り、失敗分を後から読み直すと足せる', async () => {
  const { loadStudioImagesDetailed } = await import('../../src/features/studioAi/studioImages.ts');
  const cache = createStudioImageCache();
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  let bOk = false, calls = 0;
  const fetchImage = async (s) => { calls++; if (s === SB && !bOk) throw new Error('x'); return s === SA ? doc(A) : doc(B); };
  const first = await loadStudioImagesDetailed([SA, SB], fetchImage, { cache, sleep, retryDelaysMs: [] });
  assert.equal(calls, 2); assert.deepEqual(sleeps, []); assert.deepEqual([...first.loaded.keys()], [SA]); assert.deepEqual(first.failed, [SB]);
  bOk = true;
  const bg = await loadStudioImagesDetailed(first.failed, fetchImage, { cache, sleep });
  assert.deepEqual([...bg.loaded.keys()], [SB]); assert.deepEqual(bg.failed, []);
});
