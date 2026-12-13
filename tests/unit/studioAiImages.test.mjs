// スタジオ AI の画像の共有契約（IMPL_PLAN_STUDIO_IMAGES_PINS U1。DATA §3・§4・§5、AC-I-17・AC-I-20・SO2-SEC-04・06・10）。React・Firebase を import しない。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDIO_IMAGE_LIMITS, STUDIO_SITE_PHOTO_MIN, STUDIO_STITCH_IMAGE_ALLOW, isAllowedStitchImageUrl, isStudioImageDoc, isStudioImageSha,
  sniffStudioImageMime, studioImageRefs, usesAiGeneratedImages,
} from '../../src/shared/ai/studioAiImages.ts';

const S1 = 'a'.repeat(64), S2 = 'b'.repeat(64), S3 = 'c'.repeat(64);

test('上限と定数（REQ §3.2・DATA §2）', () => {
  assert.equal(STUDIO_IMAGE_LIMITS.perRun, 20); assert.equal(STUDIO_IMAGE_LIMITS.eachBytes, 300 * 1024); assert.equal(STUDIO_IMAGE_LIMITS.totalBytes, 4 * 1024 * 1024);
  assert.equal(STUDIO_IMAGE_LIMITS.maxPixels, 8_000_000); assert.equal(STUDIO_IMAGE_LIMITS.maxWidth, 1200); assert.equal(STUDIO_IMAGE_LIMITS.stitchPerVariant, 6);
  assert.equal(STUDIO_SITE_PHOTO_MIN, 3);
});
test('Stitch の許可リストは空（INV-1 の Review まで。空の間は何も許さない）', () => {
  assert.deepEqual([...STUDIO_STITCH_IMAGE_ALLOW], []);
  for (const u of ['https://lh3.googleusercontent.com/x', 'https://evil.example/a.png', '', null, 5]) assert.equal(isAllowedStitchImageUrl(u), false, String(u));
});
test('isAllowedStitchImageUrl: host 完全一致・https・接頭辞（SO2-TEST-04）。サブドメイン・別パス・http・ポート・userinfo・.. ・%2f は拒否', () => {
  const allow = [{ host: 'lh3.googleusercontent.com', pathPrefix: '/aida' }];
  const ok = (u) => isAllowedStitchImageUrl(u, allow);
  assert.equal(ok('https://lh3.googleusercontent.com/aida/abc'), true);
  assert.equal(ok('https://lh3.googleusercontent.com/aida'), true);
  assert.equal(ok('https://lh3.googleusercontent.com/aida/abc?sz=1'), true);
  for (const u of [
    'https://evil.googleusercontent.com/aida/abc', 'https://lh3.googleusercontent.com.evil.test/aida/abc', 'https://lh3.googleusercontent.com/aidax/abc', 'https://lh3.googleusercontent.com/other/a',
    'http://lh3.googleusercontent.com/aida/a', 'https://lh3.googleusercontent.com:8443/aida/a', 'https://user:pw@lh3.googleusercontent.com/aida/a', 'https://lh3.googleusercontent.com/aida/../x',
    'https://lh3.googleusercontent.com/aida/%2e%2e/x', 'https://lh3.googleusercontent.com/aida%2fx', 'https://lh3.googleusercontent.com/aida/a#f', 'not a url', 'data:image/png;base64,AAAA',
  ]) assert.equal(ok(u), false, u);
  assert.equal(isAllowedStitchImageUrl('https://x/aida', [{ host: '*.googleusercontent.com', pathPrefix: '/aida' }]), false, 'ワイルドカードは許さない');
  assert.equal(isAllowedStitchImageUrl('https://lh3.googleusercontent.com/x', [{ host: 'lh3.googleusercontent.com', pathPrefix: 'aida' }]), false, '接頭辞は / で始まる');
});
test('studioImageRefs: data-pimg / data-pbg の hex64 だけ・順序どおり・重複なし。空・数値 ID・大文字・コメント内・別名の属性は参照でない', () => {
  const html = `<img data-pimg="${S1}" alt="x"><div data-pbg='${S2}'></div><img data-pimg="${S1}"><img data-pimg=""><img data-pimg="12"><img data-pimg="${'A'.repeat(64)}">`
    + `<!-- <img data-pimg="${S3}"> --><span xdata-pimg="${S3}"></span><span data-pimgx="${S3}"></span><p>data-pimg="${S3}"</p>`;
  assert.deepEqual(studioImageRefs(html), [S1, S2]);
  assert.deepEqual(studioImageRefs(''), []); assert.deepEqual(studioImageRefs(null), []);
  assert.deepEqual(studioImageRefs(`<img DATA-PIMG = "${S3}">`), [S3]);
});
test('isStudioImageSha', () => { assert.equal(isStudioImageSha(S1), true); for (const v of ['', 'A'.repeat(64), 'a'.repeat(63), 5, null]) assert.equal(isStudioImageSha(v), false); });
test('isStudioImageDoc: 形と上限（画素 ≤800 万・bytes ≤300KB）。未知の mime・role・source は拒否', () => {
  const d = { schemaVersion: 1, mime: 'image/webp', w: 1200, h: 800, bytes: 1000, role: 'photo', source: 'site', createdAt: 1 };
  assert.equal(isStudioImageDoc(d), true);
  for (const o of [{ mime: 'image/svg+xml' }, { mime: 'image/gif' }, { w: 4000, h: 3000 }, { w: 0 }, { w: 1.5 }, { bytes: 300 * 1024 + 1 }, { bytes: 0 }, { role: 'skip' }, { source: 'x' }, { schemaVersion: 2 }, { createdAt: 'x' }]) assert.equal(isStudioImageDoc({ ...d, ...o }), false, JSON.stringify(o));
  assert.equal(isStudioImageDoc({ ...d, w: 3000, h: 2666 }), true);
  for (const v of [null, [], 'x', undefined]) assert.equal(isStudioImageDoc(v), false);
});
test('sniffStudioImageMime: PNG / JPEG / WebP だけ。GIF・SVG・HTML・ポリグロットの先頭は null', () => {
  assert.equal(sniffStudioImageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
  assert.equal(sniffStudioImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffStudioImageMime(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'image/webp');
  for (const s of ['GIF89a....', '<svg xmlns="http://www.w3.org/2000/svg"/>', '<!doctype html>', '']) assert.equal(sniffStudioImageMime(new TextEncoder().encode(s)), null, s);
});
test('usesAiGeneratedImages: 参照し読めた画像に stitch が 1 枚でもあれば true（AC-I-12）。参照していない・読めていないものは数えない', () => {
  const loaded = new Map([[S1, { source: 'site' }], [S2, { source: 'stitch' }]]);
  assert.equal(usesAiGeneratedImages([S1, S2], loaded), true);
  assert.equal(usesAiGeneratedImages([S1], loaded), false);
  assert.equal(usesAiGeneratedImages([S1, S3], loaded), false, '読めなかった sha は数えない');
  assert.equal(usesAiGeneratedImages([S2], { [S2]: { source: 'stitch' } }), true);
  assert.equal(usesAiGeneratedImages([], loaded), false);
});
