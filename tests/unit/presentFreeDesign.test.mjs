// 0.66.0 ヒアリングの「自由設計」（自由記述＋写真）の画面側。docs/design/PLAN_0.66.0_PRESENT_FREE_DESIGN_PHOTOS.md §2・§5・§7。
// 対象: freeDesignModel.ts（検査・slot・圧縮の品質の段階）、afterImages.ts（写真を After に入れる・Before なしでも組み立てる）、
//       mockPresentPort.ts（setPhoto / loadPhotos / submit の freeDesign）、PDF の自由設計のページ（文字だけ）
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FREE_DESIGN_TEMPLATE, FREE_DESIGN_TEXT, PHOTO_QUALITY_STEPS, afterPhotosOf, encodeWithinLimit, freeDesignCounter, freeDesignError, freeDesignForSubmit, nextPhotoSlot,
  photoBase64Of, photoErrorMessage, photoFormsOf, photoNeedsResend, photoUsageError, scaledSize,
} from '../../src/features/present/live/freeDesignModel.ts';
import { afterSrcDoc, hasAfterParts, photoImageTable, afterPhotosKey, AFTER_PLACEHOLDER_IMG_SRC } from '../../src/features/present/live/afterImages.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { buildPdfInput, presentErrorFrom, setChoices, hearingReady } from '../../src/features/present/live/presentLiveModel.ts';
import {
  PRESENT_PDF_FREE_DESIGN_MAX_PAGES, presentPdfFreeDesignText, presentPdfLayout, presentPdfSources, presentPdfTextPages,
} from '../../src/features/present/live/pdf/presentPdfDoc.ts';
import { PRESENT_FREE_DESIGN_LIMITS, PRESENT_QUESTIONS, presentPhotoId } from '../../src/shared/ai/presentContract.ts';

// 先頭のバイトが本物の形（PNG / WebP の署名＋埋め草。長さは 4 の倍数）
const PNG_B64 = `iVBORw0KGgoAAAANSUhEUgAA${'A'.repeat(8)}`;
const WEBP_B64 = `UklGRgAAAABXRUJQ${'C'.repeat(8)}`;
const PNG = `data:image/png;base64,${PNG_B64}`;
const WEBP = `data:image/webp;base64,${WEBP_B64}`;
const meta = (slot, kind = 'photo', usage = '') => ({ slot, kind, usage, mime: 'image/webp', w: 1200, h: 800, bytes: 1000 });

test('自由記述: 上限・見えない文字・空は送らない・残り字数', () => {
  assert.equal(freeDesignError(''), null);
  assert.equal(freeDesignError('青を基調に\n写真を大きく'), null);
  assert.equal(freeDesignError('a'.repeat(PRESENT_FREE_DESIGN_LIMITS.textMax)), null);
  assert.match(freeDesignError('a'.repeat(PRESENT_FREE_DESIGN_LIMITS.textMax + 1)), /10,000字まで/);
  assert.match(freeDesignError('見えない​文字'), /使えない文字/);
  assert.equal(freeDesignForSubmit('   '), undefined);
  assert.equal(freeDesignForSubmit(''), undefined);
  assert.equal(freeDesignForSubmit('  落ち着いた雰囲気  '), '落ち着いた雰囲気');
  assert.equal(freeDesignForSubmit('a'.repeat(PRESENT_FREE_DESIGN_LIMITS.textMax + 1)), undefined);
  assert.equal(freeDesignCounter('あいう'), '3 / 10,000字');
  assert.match(FREE_DESIGN_TEXT.hint, /AIが読み取って3案に反映します/);
  // SEC MEDIUM-2: 自由記述は外部 AI へ送る旨と、書かないでほしいものを入力欄のそばに出す
  assert.equal(FREE_DESIGN_TEXT.textNotice, '個人名・連絡先・社外秘は書かないでください（外部AIへ送信されます）');
});

test('写真の使い方: 100 字・改行は不可', () => {
  assert.equal(photoUsageError(''), null);
  assert.equal(photoUsageError('トップのメイン画像'), null);
  assert.match(photoUsageError('あ'.repeat(PRESENT_FREE_DESIGN_LIMITS.usageMax + 1)), /100字まで/);
  assert.match(photoUsageError('一行目\n二行目'), /改行/);
});

test('写真の枠: 空いている一番小さい slot・保存値からの復元・送り直しの判定', () => {
  assert.equal(nextPhotoSlot([]), 0);
  assert.equal(nextPhotoSlot([{ slot: 0 }, { slot: 2 }]), 1);
  assert.equal(nextPhotoSlot([0, 1, 2, 3, 4].map((slot) => ({ slot }))), null);
  const forms = photoFormsOf([meta(3, 'logo', 'ヘッダー'), meta(1, 'photo', 'トップ')], new Map([[1, WEBP]]));
  assert.deepEqual(forms.map((f) => [f.slot, f.kind, f.usage, f.src]), [[1, 'photo', 'トップ', WEBP], [3, 'logo', 'ヘッダー', null]]);
  assert.equal(photoNeedsResend(forms[0]), false);
  assert.equal(photoNeedsResend({ ...forms[0], usage: 'トップ ' }), false, '前後の空白だけの違いは送り直さない');
  assert.equal(photoNeedsResend({ ...forms[0], usage: '会社概要' }), true);
  assert.equal(photoNeedsResend({ ...forms[0], kind: 'logo' }), true);
  assert.equal(photoNeedsResend({ ...forms[1], kind: 'photo' }), false, '画像がまだ無い枠は送り直せない');
  assert.equal(photoBase64Of(WEBP), WEBP_B64);
  assert.equal(photoBase64Of('data:image/gif;base64,R0lGOD'), null);
  assert.equal(photoBase64Of('https://example.com/a.png'), null);
});

test('写真の失敗の日本語（details.code）', () => {
  for (const code of ['bad-request', 'not-found', 'deleting', 'answers-locked', 'permission-denied']) assert.match(photoErrorMessage(code), /[ぁ-んァ-ン一-龥]/);
  assert.match(photoErrorMessage('answers-locked'), /3案を作り始めた後/);
  assert.match(photoErrorMessage('bad-request'), /WebP へ変換/);
  assert.notEqual(photoErrorMessage('internal'), photoErrorMessage('bad-request'));
});

test('圧縮: 長辺 1600 以下（拡大しない）・品質を下げて上限に入れる・下限でも入らなければ失敗', async () => {
  assert.deepEqual(scaledSize(4000, 3000), { w: 1600, h: 1200 });
  assert.deepEqual(scaledSize(900, 3200), { w: 450, h: 1600 });
  assert.deepEqual(scaledSize(800, 600), { w: 800, h: 600 });
  assert.equal(PHOTO_QUALITY_STEPS[0], PRESENT_FREE_DESIGN_LIMITS.photoWebpQuality);
  assert.ok(PHOTO_QUALITY_STEPS.every((q, i) => i === 0 || q < PHOTO_QUALITY_STEPS[i - 1]) && Math.min(...PHOTO_QUALITY_STEPS) >= 0.5);
  const tried = [];
  // 品質 × 1,000,000 バイトになる見本の変換（0.82 → 820KB は 900KB に入る）
  const enc = async (q) => { tried.push(q); return { size: Math.round(q * 1_000_000) }; };
  const a = await encodeWithinLimit(enc);
  assert.deepEqual([a.ok, a.quality, tried], [true, 0.82, [0.82]]);
  tried.length = 0;
  const b = await encodeWithinLimit(enc, 650_000);
  assert.deepEqual([b.ok, b.quality, tried], [true, 0.62, [0.82, 0.72, 0.62]]);
  const c = await encodeWithinLimit(enc, 100_000);
  assert.deepEqual(c, { ok: false, reason: 'too-large' });
  const d = await encodeWithinLimit(async () => null);
  assert.deepEqual(d, { ok: false, reason: 'encode-failed' });
});

test('After: 写真だけ（Before HTML なし＝新設）でも組み立てる。ロゴ・写真の ID は 9000+slot', () => {
  const photos = afterPhotosOf([meta(0, 'photo', 'トップのメイン'), meta(2, 'logo')], new Map([[0, WEBP], [2, PNG]]));
  assert.deepEqual(photos.images.map((i) => [i.id, i.role]), [[presentPhotoId(2), 'logo'], [presentPhotoId(0), 'photo']]);
  assert.equal(photos.srcs.get(9000), WEBP);
  const after = '<header><img data-pimg="9002" alt="logo"></header><main><img data-pimg="9000"><div data-pbg="9000" style="background-image:url(data:,)"></div><img data-pimg="9001"></main>';
  assert.equal(afterSrcDoc(after, null, null), null, '写真も Before も無ければ今まで通り null');
  assert.equal(hasAfterParts(after, null, null), false);
  assert.equal(hasAfterParts(after, null, null, photos), true);
  const v = afterSrcDoc(after, null, null, photos);
  assert.ok(v);
  assert.equal(v.slots, 4);
  assert.equal(v.swapped, 3);
  assert.ok(v.html.includes(`src="${PNG}"`) && v.html.includes(`src="${WEBP}"`) && v.html.includes(`url(&quot;${WEBP}&quot;)`));
  assert.ok(v.html.includes(`src="${AFTER_PLACEHOLDER_IMG_SRC}"`), '目録に無い写真の ID はプレースホルダー');
  // 鍵は ID と長さ（src を並べない）
  assert.equal(afterPhotosKey(photos), `9002:logo:${PNG.length},9000:photo:${WEBP.length}`);
});

test('After: 写真の検査（先頭のバイトが違う・目録に無い ID・写真の範囲外の ID は入れない）と Before との併用', () => {
  const bad = { images: [{ id: 9000, role: 'photo', w: 10, h: 10, bytes: 1 }, { id: 5, role: 'photo', w: 10, h: 10, bytes: 1 }], srcs: new Map([[9000, 'data:image/webp;base64,iVBORw0KGgoAAAANSUhEUgAA'], [5, PNG], [9001, PNG]]) };
  assert.equal(photoImageTable(bad).size, 0);
  assert.equal(afterSrcDoc('<img data-pimg="9000">', '', null, bad), null);
  const before = `<img data-pid="1" src="${PNG}">`;
  const beforeImages = [{ id: 1, role: 'photo', w: 100, h: 100, bytes: 10 }];
  const photos = afterPhotosOf([meta(0)], new Map([[0, WEBP]]));
  const v = afterSrcDoc('<img data-pimg="1"><img data-pimg="9000">', before, beforeImages, photos);
  assert.equal(v.swapped, 2);
  assert.ok(v.html.indexOf(PNG) < v.html.indexOf(WEBP));
  assert.equal(afterPhotosOf([meta(0)], new Map()), null, '画像を読めていなければ写真なし');
  assert.equal(afterPhotosOf([], new Map([[0, WEBP]])), null);
});

test('見本の通信口: 写真を置く・使い方を送り直す・消す・読む、送信後は answers-locked、自由記述は redact して保存', async () => {
  const q = [];
  const flush = () => { while (q.length) q.shift()(); };
  const port = createMockPresentPort({ schedule: (fn) => q.push(fn), now: () => 1_000 });
  const { runId } = await port.start({ requestId: 'req000101', url: 'https://example.com' });
  let run = null;
  port.watchRun(runId, (r) => { run = r; });
  flush();
  await assert.rejects(port.setPhoto({ runId, slot: 5, kind: 'photo', usage: '', data: WEBP_B64 }), (e) => presentErrorFrom(e).code === 'bad-request');
  await assert.rejects(port.setPhoto({ runId, slot: 0, kind: 'photo', usage: '', data: 'R0lGODlhAQABAAAA' }), (e) => presentErrorFrom(e).code === 'bad-request');
  // SEC LOW-2: サーバーと同じく WebP だけ（PNG・JPEG は画面が WebP に作り直すので送られない）
  await assert.rejects(port.setPhoto({ runId, slot: 0, kind: 'photo', usage: '', data: PNG_B64 }), (e) => presentErrorFrom(e).code === 'bad-request');
  await assert.rejects(port.setPhoto({ runId: 'nope00001', slot: 0, kind: 'photo', usage: '', data: WEBP_B64 }), (e) => presentErrorFrom(e).code === 'not-found');
  const r1 = await port.setPhoto({ runId, slot: 1, kind: 'photo', usage: 'トップのメイン', data: WEBP_B64 });
  await port.setPhoto({ runId, slot: 0, kind: 'logo', usage: '', data: WEBP_B64 });
  assert.deepEqual(r1.photos.map((p) => p.slot), [1]);
  assert.deepEqual(run.photos.map((p) => [p.slot, p.kind, p.mime]), [[0, 'logo', 'image/webp'], [1, 'photo', 'image/webp']]);
  // メタだけの更新は無い: 同じ画像ごと送り直す
  await port.setPhoto({ runId, slot: 1, kind: 'photo', usage: '会社概要の横', data: WEBP_B64 });
  assert.equal(run.photos.find((p) => p.slot === 1).usage, '会社概要の横');
  const srcs = await port.loadPhotos(runId, run.photos);
  assert.deepEqual([...srcs.entries()], [[0, WEBP], [1, WEBP]]);
  await port.setPhoto({ runId, slot: 0, data: null });
  assert.deepEqual(run.photos.map((p) => p.slot), [1]);
  assert.equal((await port.loadPhotos(runId, [meta(0)])).size, 0);
  // 自由記述（見えない文字は bad-request。メールアドレスは redact）
  let all = {};
  for (const qq of PRESENT_QUESTIONS) if (qq.required) all = setChoices(all, qq, [qq.options[0].label]);
  await assert.rejects(port.submitHearing({ runId, answers: hearingReady(all), freeDesign: 'a​b' }), (e) => presentErrorFrom(e).code === 'bad-request');
  await port.submitHearing({ runId, answers: hearingReady(all), freeDesign: '連絡は taro@example.com まで。青を基調に' });
  assert.equal(run.state, 'generating');
  assert.ok(typeof run.freeDesign === 'string' && !run.freeDesign.includes('taro@example.com') && run.freeDesign.includes('青を基調に'));
  // 同じ内容の二重送信は同じ gen、違う自由記述は answers-locked
  const gen = run.gen;
  assert.equal((await port.submitHearing({ runId, answers: hearingReady(all), freeDesign: '連絡は taro@example.com まで。青を基調に' })).gen, gen);
  await assert.rejects(port.submitHearing({ runId, answers: hearingReady(all), freeDesign: '赤にして' }), (e) => presentErrorFrom(e).code === 'answers-locked');
  await assert.rejects(port.setPhoto({ runId, slot: 2, kind: 'photo', usage: '', data: WEBP_B64 }), (e) => presentErrorFrom(e).code === 'answers-locked');
  flush();
  await port.remove({ runId });
});

test('PDF: 自由設計のページ（文字だけ。無い run は足さない）と After の写真', () => {
  assert.equal(presentPdfFreeDesignText({}), null);
  assert.equal(presentPdfFreeDesignText({ freeDesign: '  ', photoUses: [] }), null);
  const text = presentPdfFreeDesignText({ freeDesign: '青を基調に', photoUses: [{ kind: 'logo', usage: 'ヘッダー' }, { kind: 'photo', usage: '' }] });
  assert.equal(text, '■ 自由設計\n青を基調に\n\n■ 写真・ロゴの使い方\n1. ロゴ：ヘッダー\n2. 写真：（使い方の指定なし）');
  assert.equal(presentPdfFreeDesignText({ photoUses: [{ kind: 'photo', usage: 'トップ' }] }), '■ 写真・ロゴの使い方\n1. 写真：トップ');
  const layout = presentPdfLayout('desktop');
  const measure = (s, fontMm) => s.length * fontMm;
  assert.deepEqual(presentPdfTextPages(null, layout, measure), []);
  const one = presentPdfTextPages(text, layout, measure);
  assert.equal(one.length, 1);
  assert.ok(one[0].h <= layout.contentH && one[0].y === layout.contentY);
  // 10,000 字でもページの上限以内・各ページは本文の高さに収まる
  const long = presentPdfTextPages(presentPdfFreeDesignText({ freeDesign: 'あ'.repeat(PRESENT_FREE_DESIGN_LIMITS.textMax) }), presentPdfLayout('mobile'), measure);
  assert.ok(long.length > 1 && long.length <= PRESENT_PDF_FREE_DESIGN_MAX_PAGES);
  assert.ok(long.every((b) => b.h <= presentPdfLayout('mobile').contentH + 1e-9));
  // buildPdfInput: run.freeDesign・run.photos を読む。無い run は今までと同じキー
  const base = { targetHost: null, createdAt: 0, kind: 'new', newSite: null, brief: null };
  const variants = [{ index: 0, status: 'ready', afterHtml: '<img data-pimg="9000">', attempt: 0 }];
  const plain = buildPdfInput(base, variants, {}, { beforeHtml: null, beforeImages: null, device: 'desktop' });
  assert.equal('freeDesign' in plain || 'photoUses' in plain || 'photos' in plain, false);
  const photos = afterPhotosOf([meta(0, 'photo', 'トップ')], new Map([[0, WEBP]]));
  const input = buildPdfInput({ ...base, freeDesign: '青を基調に', photos: [meta(0, 'photo', 'トップ')] }, variants, {}, { beforeHtml: null, beforeImages: null, device: 'desktop', photos });
  assert.equal(input.freeDesign, '青を基調に');
  assert.deepEqual(input.photoUses, [{ kind: 'photo', usage: 'トップ' }]);
  // 新設（Before なし）でも写真で After の HTML になる（今まではスクリーンショットが無ければ飛ばしていた）
  assert.equal(presentPdfSources(plain).length, 0);
  const src = presentPdfSources(input);
  assert.equal(src.length, 1);
  assert.equal(src[0].kind, 'html');
  assert.ok(src[0].srcdoc.includes(WEBP));
});

test('12-18 岸本さん: 自由設計のテンプレート（4 つの見出し＋「・」）。手を入れずに送ったら自由記述なし・書き足したら全文を送る', () => {
  assert.match(FREE_DESIGN_TEMPLATE, /^サイトの目的についての補足：\n・\n・\nターゲットについての補足：/);
  assert.match(FREE_DESIGN_TEMPLATE, /サイトの演出・ギミックについての補足：\n・\n・$/);
  assert.equal(freeDesignForSubmit(FREE_DESIGN_TEMPLATE), undefined);
  assert.equal(freeDesignForSubmit(FREE_DESIGN_TEMPLATE.replace(/\n/g, '\r\n') + '\n\n'), undefined, '改行の違い・末尾の空行も未入力');
  const filled = FREE_DESIGN_TEMPLATE.replace('ターゲットについての補足：\n・', 'ターゲットについての補足：\n・30代の保護者');
  assert.equal(freeDesignForSubmit(filled), filled.normalize('NFKC'), '書き足した全文（サーバーと同じ NFKC）');
  assert.equal(freeDesignError(FREE_DESIGN_TEMPLATE), null);
});
