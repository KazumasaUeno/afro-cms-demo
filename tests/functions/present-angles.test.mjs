// 方式C（PRESENT_DESIGN_STRATEGY=angles）: 3 案を訴求の切り口で分ける。flags・① brief の検査・③ 指示文・Gemini の描画用 CSS。
// 外部通信なし（エミュレータ不要。node --test で直接動く）。PRESENT_TEST_LIB_DIR があればそこから読む（既定 functions/lib）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const P = req(join(libDir, 'present/prompts.js'));
const { validateBrief, validateAngles, validateBriefAngles, BRIEF_SCHEMA, BRIEF_SCHEMA_ANGLES, buildPresentRequest, createClaudeAdapter, PRESENT_BRIEF_ANGLES_MAX_TOKENS } = req(join(libDir, 'present/claude.js'));
const { parsePresentDesignStrategy, effectivePresentDesignStrategy } = req(join(libDir, 'present/flags.js'));
const { injectRenderHead, geminiAngleCss, GEMINI_FONT_CSS } = req(join(libDir, 'present/gemini.js'));

const ANSWERS = {
  'r1-action': { choices: ['apply'] }, 'r2-pain': { choices: ['dated'] }, 'r3-audience': { choices: ['job-seeker'] }, 'r4-keep': { choices: [], text: '' }, 'r5-timing': { choices: ['undecided'] },
  'd1-impression': { choices: ['warm'] }, 'd2-color': { choices: ['keep'] }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
};
const RAW = {
  summary: '架空の保育園の採用ページ', goal: '応募を増やす', audience: '保育士として働きたい人', mustKeep: ['求人一覧', 'よくあるご質問'], impressions: ['あたたかい'],
  colorPolicy: 'keep', brandColor: null, imagery: 'photo', density: 'glance', device: 'both', sections: ['ヒーロー', '求人一覧', '働き方', 'よくあるご質問'],
  directions: ['探す', '働く姿', '不安に答える'],
};
const angle = (o = {}) => ({
  name: '職種と働き方から探す', heroSubject: '求人を探す入口', message: 'あなたに合う働き方から探そう', sectionOrder: ['ファーストビュー', '求人一覧', '働き方', '応募'],
  firstView: 'a large search panel with three big buttons', layout: 'portal-like tiles', typeface: 'gothic', ground: 'white with light-blue panels',
  cta: '求人を探す', photos: 'some', avoid: ['full-bleed photo hero'], ...o,
});
const ANGLES = [
  angle(),
  angle({ name: '保育の1日から知る', heroSubject: '子どもと過ごす働く姿', message: '子どもと、毎日を育てる仕事。', firstView: 'full-bleed photo', typeface: 'rounded', cta: '働く場所の求人を見る', photos: 'many' }),
  angle({ name: 'はじめてでも安心', heroSubject: '応募前の不安に答える', message: 'はじめての一歩を、いっしょに。', firstView: 'centered headline with question cards', typeface: 'serif', cta: 'まずは見学を相談する', photos: 'few' }),
];
const SS = { bg: '#FFFFFF', text: '#222222', primary: '#0B7BD8', accent: '#F2A33A', fontKind: 'sans' };
const briefB = () => validateBriefAngles({ ...RAW, rationales: ['a。', 'b。', 'c。'], angles: ANGLES }, ANSWERS);
const sp = (index, brief, extra = {}) => P.buildStitchPrompt({ index, brief, outlineText: '園の紹介', siteStyle: SS, currentSections: ['ようこそ', '求人'], answers: ANSWERS, ...extra });

test('flags: 既定は roles（未設定・空・知らない値）。angles だけ方式C', () => {
  for (const v of [undefined, '', 'x', 'ROLES', null, 1]) assert.equal(parsePresentDesignStrategy(v), 'roles');
  assert.equal(parsePresentDesignStrategy(' Angles '), 'angles');
});

test('flags: 方式C（angles）は image2html（方式B）と組み合わせない。ほかの出口では設定どおり', () => {
  assert.equal(effectivePresentDesignStrategy('image2html', 'angles'), 'roles');
  assert.equal(effectivePresentDesignStrategy('image2html', 'roles'), 'roles');
  for (const p of ['stitch', 'gemini', 'openai']) {
    assert.equal(effectivePresentDesignStrategy(p, 'angles'), 'angles');
    assert.equal(effectivePresentDesignStrategy(p, 'roles'), 'roles');
  }
});

test('angles の無い brief は今の指示文と 1 バイトも同じ（スイッチが off なら変わらない）', () => {
  const plain = validateBrief(RAW, ANSWERS);
  assert.equal(P.hasPresentAngles(plain), false);
  const p = sp(1, plain);
  assert.match(p, /Tone of this variant: dark/);
  assert.doesNotMatch(p, /Appeal angle/);
});

test('validateAngles: 3 件ちょうど・必須が空でない・列挙が正しいものだけ', () => {
  assert.ok(validateAngles(ANGLES));
  assert.equal(validateAngles(ANGLES.slice(0, 2)), null);
  assert.equal(validateAngles([...ANGLES, ANGLES[0]]), null);
  assert.equal(validateAngles([angle({ message: '' }), ANGLES[1], ANGLES[2]]), null);
  assert.equal(validateAngles([angle({ typeface: 'comic' }), ANGLES[1], ANGLES[2]]), null);
  assert.equal(validateAngles([angle({ sectionOrder: ['a', 'b'] }), ANGLES[1], ANGLES[2]]), null);
  assert.equal(validateAngles('x'), null);
});

test('validateAngles: 書体・写真の量が 3 案とも同じならコードでずらす', () => {
  const same = validateAngles([angle(), angle({ name: 'b' }), angle({ name: 'c' })]);
  assert.ok(new Set(same.map((a) => a.typeface)).size >= 2);
  assert.deepEqual(same.map((a) => a.photos), ['some', 'many', 'few']);
});

test('validateAngles: 長さを切る（見出し 28 字・ボタン 16 字）', () => {
  const a = validateAngles([angle({ message: 'あ'.repeat(60), cta: 'い'.repeat(40) }), ANGLES[1], ANGLES[2]]);
  assert.ok(a[0].message.length <= 28);
  assert.ok(a[0].cta.length <= 16);
});

test('validateBriefAngles: 今の brief の検査を通し angles を付ける。angles が崩れていれば失敗', () => {
  const b = briefB();
  assert.equal(b.angles.length, 3);
  assert.equal(validateBriefAngles({ ...RAW, angles: [] }, ANSWERS), null);
  assert.equal(validateBriefAngles({ ...RAW }, ANSWERS), null);
});

test('BRIEF_SCHEMA_ANGLES: 今の schema に angles を足しただけ（今の schema は変えない）', () => {
  assert.ok(!BRIEF_SCHEMA.required.includes('angles'));
  assert.ok(BRIEF_SCHEMA_ANGLES.required.includes('angles'));
  assert.deepEqual(BRIEF_SCHEMA_ANGLES.required.filter((k) => k !== 'angles'), BRIEF_SCHEMA.required);
  assert.equal(BRIEF_SCHEMA_ANGLES.additionalProperties, false);
});

test('BRIEF_SYSTEM_ANGLES: directions の行を切り口の行に替える', () => {
  assert.match(P.BRIEF_SYSTEM_ANGLES, /- angles: 3 案の「訴求の切り口」/);
  assert.doesNotMatch(P.BRIEF_SYSTEM_ANGLES, /案1 = 今の見た目を残して整える/);
  assert.match(P.BRIEF_SYSTEM, /案1 = 今の見た目を残して整える/);
});

test('createClaudeAdapter: strategy=angles のリニューアルだけ angles の schema・system・max_tokens で送る', async () => {
  const sent = [];
  const create = (strategy) => createClaudeAdapter({ client: { create: async (p) => { sent.push(p); return { message: { stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ ...RAW, rationales: ['a。', 'b。', 'c。'], angles: ANGLES }) }] } }; } }, strategy });
  const r = await create('angles').brief({ outline: null, answers: ANSWERS });
  assert.equal(r.ok, true);
  assert.equal(r.value.angles.length, 3);
  const p = sent.at(-1);
  assert.equal(p.max_tokens, PRESENT_BRIEF_ANGLES_MAX_TOKENS);
  assert.ok(p.output_config.format.schema.required.includes('angles'));
  assert.match(p.system[0].text, /訴求の切り口/);
  // roles（既定）は今の schema
  const before = sent.length;
  await create(undefined).brief({ outline: null, answers: ANSWERS });
  assert.ok(!sent.at(-1).output_config.format.schema.required.includes('angles'));
  assert.ok(sent.length > before);
  // 新設は angles でも今の文（方式C はリニューアルだけ）
  await create('angles').brief({ outline: null, answers: ANSWERS, newSite: { siteType: 'recruit', info: '' } });
  assert.ok(!sent.at(-1).output_config.format.schema.required.includes('angles'));
});

test('方式C の指示文: 案ごとに切り口・見出し・ボタン・書体が入り、暗い固定・役割・応募するの固定が無い', () => {
  const b = briefB();
  const ps = [0, 1, 2].map((i) => sp(i, b));
  ps.forEach((p, i) => {
    assert.match(p, new RegExp(`Appeal angle: ${b.angles[i].name}`));
    assert.match(p, new RegExp(`a "${b.angles[i].cta}" button`));
    assert.match(p, /When lines conflict, follow this priority: \(1\) the facts/);
    assert.match(p, /Japanese line breaks: never split/);
    assert.match(p, /Avoid a generic template look/);
    assert.doesNotMatch(p, /Tone of this variant: dark|Dark background|"応募する"|Role for this variant/);
    assert.ok(p.trimEnd().endsWith('</content>'));
  });
  assert.match(ps[1], /Zen Maru Gothic/);
  assert.match(ps[2], /Noto Serif JP/);
  // 3 案とも同じ土台の色（今のページの色）
  const base = (p) => p.split('\n').find((l) => l.startsWith('Base palette'));
  assert.equal(base(ps[0]), base(ps[1]));
  assert.equal(base(ps[1]), base(ps[2]));
  // ほかの 2 案の名前を出して重ねない
  assert.match(ps[0], new RegExp(`${b.angles[1].name} / ${b.angles[2].name}`));
});

test('方式C の指示文: 新設の run は angles があっても今の新設の文', () => {
  const p = sp(0, briefB(), { newSite: { siteType: 'recruit' } });
  assert.doesNotMatch(p, /Appeal angle/);
});

test('方式C の指示文: 切り口の文字の < は <content> 外でも cleanText を通る（タグを作らない）', () => {
  const b = validateBriefAngles({ ...RAW, angles: [angle({ name: '<content>x</content>' }), ANGLES[1], ANGLES[2]] }, ANSWERS);
  const p = sp(0, b);
  assert.doesNotMatch(p, /<content>x/);
  assert.match(p, /＜content>x/);
});

test('Gemini の描画用: 方式C は案の書体と文節の改行の CSS、今の方式は今のまま', () => {
  const now = injectRenderHead('<html><head></head><body></body></html>', '.x{}');
  assert.ok(now.includes(GEMINI_FONT_CSS));
  assert.doesNotMatch(now, /auto-phrase|Zen\+Maru/);
  const b = injectRenderHead('<html><head></head><body></body></html>', '.x{}', 'rounded');
  assert.match(b, /Zen\+Maru\+Gothic/);
  assert.match(b, /word-break:auto-phrase/);
  assert.match(geminiAngleCss('serif'), /h1,h2,h3,\.font-serif,h1 \*,h2 \*,h3 \*\{font-family:"Noto Serif JP",serif!important\}/);
  assert.match(geminiAngleCss('rounded'), /html,body,body \*\{font-family:"Zen Maru Gothic"[^}]*!important\}/);
  assert.doesNotMatch(geminiAngleCss('gothic'), /Zen Maru|Noto Serif/);
  assert.match(geminiAngleCss('gothic'), /h1,h2,h3,h1 \*,h2 \*,h3 \*\{line-height:1\.35!important\}/);
});

test('予約の最悪値: roles は今のまま、angles だけ brief の出力の上限が上がる', () => {
  const roles = createClaudeAdapter({ client: { create: async () => ({}) } }).worstCase('brief');
  const angles = createClaudeAdapter({ client: { create: async () => ({}) }, strategy: 'angles' }).worstCase('brief');
  assert.equal(roles.outputTokens, 5500);
  assert.equal(angles.outputTokens, PRESENT_BRIEF_ANGLES_MAX_TOKENS);
  assert.ok(angles.inputTokens >= roles.inputTokens);
});

test('buildPresentRequest: max_tokens を渡さなければ今の値', () => {
  const p = buildPresentRequest('brief', 'x', BRIEF_SCHEMA);
  assert.equal(p.max_tokens, 5500);
});

// ---------- 方式C の After（主ボタンの数・写真の枠・背景・飾り）と指示文の枠の印 ----------
const A = req(join(libDir, 'present/afterHtml.js'));
const { presentAfterBuildOptions } = req(join(libDir, 'present/task.js'));
const { annotateBeforeImages } = req(join(libDir, 'present/imageInventory.js'));
const noCss = async () => '';
const IMGS = [
  { id: 0, role: 'logo', w: 400, h: 100, bytes: 1000 },
  { id: 1, role: 'photo', w: 1200, h: 800, bytes: 9000 },
  { id: 2, role: 'photo', w: 800, h: 600, bytes: 8000, jpeg: true },
  { id: 3, role: 'illustration', w: 300, h: 300, bytes: 500 },
];
const page = (body) => `<!DOCTYPE html><html><head></head><body><header><img src="x" alt="logo"></header>${body}</body></html>`;

test('方式C の指示文: 主ボタンは 3 回まで・各セクションの後に置く行が無い・画像の枠の印の行がある', () => {
  const ans = { ...ANSWERS, 'r2-pain': { choices: ['dated', 'few-actions'] } };
  const p = sp(0, briefB(), { answers: ans });
  assert.match(p, /used at most three times on the whole page/);
  assert.doesNotMatch(p, /after each key section/);
  assert.match(p, /data-slot="photo"/);
  assert.match(p, /data-slot="flag" with data-country/);
  assert.match(p, /data-slot="bg"/);
});

test('limitCtaButtons: 同じ文言のボタンが 4 つ以上なら先頭 2 つと最後だけ残し、ほかは文字リンク', () => {
  const b = (n) => `<a class="btn bg-primary px-6" style="x" href="#">出展を申し込む <svg><path/></svg></a><p>${n}</p>`;
  const out = A.limitCtaButtons([1, 2, 3, 4, 5].map(b).join(''), '出展を申し込む');
  assert.equal((out.match(/class="btn bg-primary px-6"/g) ?? []).length, 3);
  assert.equal((out.match(/class="underline underline-offset-4 font-semibold"/g) ?? []).length, 2);
  const kept = [...out.matchAll(/<a class="([^"]+)"/g)].map((m) => m[1].startsWith('btn'));
  assert.deepEqual(kept, [true, true, false, false, true]);
  assert.equal(A.limitCtaButtons(b(1) + b(2) + b(3), '出展を申し込む'), b(1) + b(2) + b(3));
  assert.match(A.limitCtaButtons(b(1) + '<a href="#">資料請求</a>', '出展を申し込む'), /資料請求/);
});

test('buildAfterHtml（方式C）: 背景の画像・art の枠に写真を入れない、全面の枠は JPEG だけ、イラストを使わない', async () => {
  const html = page(
    '<section style="background-image:url(https://x/y.png)"><h1>a</h1></section>' +
    '<div class="relative"><img class="absolute inset-0 w-full h-full object-cover" src="https://x/h.png" alt="hero"></div>' +
    '<img data-slot="art" data-subject="Thai food" src="https://x/a.png" alt="タイ料理">' +
    '<img data-slot="photo" src="https://x/p.png" alt="働く人">' +
    '<img data-slot="photo" src="https://x/q.png" alt="働く人2">' +
    '<img data-slot="photo" src="https://x/r.png" alt="働く人3">' +
    '<img data-slot="photo" src="https://x/s.png" alt="働く人4">' +
    '<img data-slot="photo" src="https://x/t.png" alt="働く人5">');
  const r = await A.buildAfterHtml(html, null, IMGS, { compileCss: noCss, angles: { cta: '出展を申し込む' } });
  assert.equal(r.status, 'ok');
  assert.doesNotMatch(r.html, /data-pbg="\d/);
  assert.match(r.html, /<img[^>]*data-pimg="2"[^>]*object-fit:cover/); // 全面の枠 = JPEG の写真
  assert.match(r.html, /<img data-slot="art"[^>]*data-pimg=""/);
  assert.doesNotMatch(r.html, /data-pimg="3"/); // イラストは使わない
  assert.equal(r.slots.illustration, 0);
});

test('buildAfterHtml（方式C）: JPEG の写真が無ければ全面の枠は消す（地の色）', async () => {
  const imgs = IMGS.map((i) => ({ ...i, jpeg: undefined }));
  const r = await A.buildAfterHtml(page('<div><img class="absolute inset-0" src="https://x/h.png" alt="hero"></div>'), null, imgs, { compileCss: noCss, angles: { cta: 'x' } });
  assert.match(r.html, /<img class="absolute inset-0"[^>]*hidden[^>]*display:none/);
  assert.equal(r.slots.hidden, 1);
});

test('presentAfterBuildOptions: 方式C の brief は飾りなし・動きの層・案の CTA。angles の無い brief は今のまま', () => {
  const b = presentAfterBuildOptions(1, briefB(), true);
  assert.equal(b.pack, undefined);
  assert.deepEqual(b.angles, { cta: '働く場所の求人を見る', typeface: 'rounded' });
  // オープニングは 1 案だけ（AI が選ばなければ案1 に wipe）
  assert.deepEqual([0, 1, 2].map((i) => presentAfterBuildOptions(i, briefB(), true).angles.opening), ['wipe', undefined, undefined]);
  const old = presentAfterBuildOptions(1, validateBrief(RAW, ANSWERS), true);
  assert.ok(old.pack);
  assert.equal(old.angles, undefined);
});

test('annotateBeforeImages: 認証マーク・バナー（alt・URL）は skip、JPEG は jpeg: true', () => {
  const png = 'data:image/png;base64,' + Buffer.from(pngHeader(600, 600)).toString('base64');
  const jpg = 'data:image/jpeg;base64,' + Buffer.from(jpegHeader(900, 600)).toString('base64');
  const html = `<html><body><img src="${png}" alt="SECURITY ACTION 自己宣言"><img src="${jpg}" alt="社員"></body></html>`;
  const r = annotateBeforeImages(html, new Set(), new Set(), new Set(), true);
  assert.equal(r.images[0].role, 'skip');
  assert.equal(r.images[1].jpeg, true);
  assert.equal(r.images[0].jpeg, undefined);
  const viaUrl = annotateBeforeImages(`<html><body><img src="${png}" alt=""></body></html>`, new Set(), new Set([png]), new Set(), true);
  assert.equal(viaUrl.images[0].role, 'skip');
});

test('annotateBeforeImages: strict でなければバッジらしい alt・URL でも写真のまま（main と同じ）', () => {
  const png = 'data:image/png;base64,' + Buffer.from(pngHeader(600, 600)).toString('base64');
  const r = annotateBeforeImages(`<html><body><img src="${png}" alt="認定こども園"></body></html>`, new Set(), new Set([png]));
  assert.equal(r.images[0].role, 'photo');
});

function pngHeader(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 2;
  return b;
}
function jpegHeader(w, h) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
}

test('オープニング: body の直後に幕（ロゴ）・ふだんは見えない CSS・動きを減らす設定では動かない', async () => {
  const cfg = { darkMode: null, extend: { colors: { primary: '#0B7BD8' } } };
  const r = await A.buildAfterHtml(page('<section><h1>a</h1></section>'), cfg, IMGS, { compileCss: noCss, angles: { cta: 'x', opening: 'wipe' } });
  assert.match(r.html, /<body><div class="popen" aria-hidden="true"><div class="popen-in"><img class="popen-logo" data-pimg="0"/);
  assert.match(r.html, /\.popen\{position:fixed;[^}]*visibility:hidden;opacity:0\}/);
  // ロゴの明るさが不明（dark 扱い）→ 白い幕に、下端にブランド色の帯
  assert.match(r.html, /@media \(prefers-reduced-motion: no-preference\)\{\.popen\{background:#fff;box-shadow:inset 0 -6px 0 #0B7BD8\}/);
  for (const k of A.PRESENT_OPENINGS) assert.match(A.presentOpeningCss(k, '#123456'), new RegExp(`popen-${k}`));
  const none = await A.buildAfterHtml(page('<section><h1>a</h1></section>'), cfg, IMGS, { compileCss: noCss, angles: { cta: 'x' } });
  assert.doesNotMatch(none.html, /popen/);
  const nested = await A.buildAfterHtml(page('<section><h1>a</h1></section>'), { darkMode: null, extend: { colors: { brand: { bg: '#ffffff', primary: '#C2410C' } } } }, IMGS, { compileCss: noCss, angles: { cta: 'x', opening: 'iris' } });
  assert.match(nested.html, /\.popen\{background:#fff;box-shadow:inset 0 -6px 0 #C2410C\}/);
});

test('オープニング: 白抜きのロゴはブランド色の幕に白い線、マスコットがいればロゴの上にぴょんと出る（幕が 0.5 秒長い）', async () => {
  const cfg = { darkMode: null, extend: { colors: { primary: '#0B7BD8' } } };
  const imgs = [{ id: 0, role: 'logo', w: 400, h: 100, bytes: 1, tone: 'light' }, { id: 1, role: 'illustration', w: 400, h: 400, bytes: 1, mascot: true }, ...IMGS.filter((i) => i.id > 1)];
  const r = await A.buildAfterHtml(page('<section><h1>a</h1></section>'), cfg, imgs, { compileCss: noCss, angles: { cta: 'x', opening: 'wipe' } });
  assert.match(r.html, /<div class="popen-in"><img class="popen-mascot" data-pimg="1" src="data:," alt=""><img class="popen-logo" data-pimg="0"/);
  assert.match(r.html, /\.popen\{background:#0B7BD8\}/);
  assert.match(r.html, /\.popen-line\{[^}]*background:#fff\}/);
  assert.match(r.html, /popen-wipe 2\.1s/);
  const css = A.presentOpeningCss('wipe', '#123456');
  assert.match(css, /popen-wipe 1\.6s/);
});

test('保存する afterHtml にも案の書体と見出しの行間（Tailwind の sm:text-4xl の行間より強い）。書体の指定が無ければ入れない', async () => {
  const r = await A.buildAfterHtml(page('<section><h1 class="sm:text-4xl leading-[1.35]">a</h1></section>'), null, IMGS, { compileCss: noCss, angles: { cta: 'x', typeface: 'serif' } });
  assert.match(r.html, /h1,h2,h3,h1 \*,h2 \*,h3 \*\{line-height:1\.35!important\}/);
  assert.match(r.html, /"Noto Serif JP",serif!important/);
  const none = await A.buildAfterHtml(page('<section><h1>a</h1></section>'), null, IMGS, { compileCss: noCss, angles: { cta: 'x' } });
  assert.doesNotMatch(none.html, /line-height:1\.35!important/);
});

test('opening: 3 案のうち 1 案だけ（AI が選んだ最初の 1 案）。どれにも無ければ案1 に wipe', () => {
  const pick = (os) => validateAngles(ANGLES.map((a, i) => ({ ...a, opening: os[i] }))).map((a) => a.opening);
  assert.deepEqual(pick(['none', 'fade', 'none']), [undefined, 'fade', undefined]);
  assert.deepEqual(pick(['iris', 'fade', 'wipe']), ['iris', undefined, undefined]);
  assert.deepEqual(pick(['none', 'x', 'none']), ['wipe', undefined, undefined]);
  const b = validateBriefAngles({ ...RAW, rationales: ['a。', 'b。', 'c。'], angles: ANGLES.map((a, i) => ({ ...a, opening: ['none', 'none', 'fade'][i] })) }, ANSWERS);
  assert.deepEqual([0, 1, 2].map((i) => presentAfterBuildOptions(i, b, true).angles.opening), [undefined, undefined, 'fade']);
  assert.deepEqual(BRIEF_SCHEMA_ANGLES.properties.angles.items.properties.opening.enum, ['wipe', 'iris', 'fade', 'none']);
  assert.match(P.BRIEF_SYSTEM_ANGLES, /1 案だけに付け/);
  assert.ok(BRIEF_SCHEMA_ANGLES.properties.angles.items.properties.opening);
  assert.match(P.BRIEF_SYSTEM_ANGLES, /opening: ページを開いたとき/);
});

// ---------- 業種の題材（motif）と動く背景（bgMotion） ----------
const BM = req(join(libDir, 'present/bgMotion.js'));

test('motif・bgMotion: brief の検査で受け取り、知らない値は外す。schema と system に入っている', () => {
  const a = validateAngles(ANGLES.map((x, i) => ({ ...x, motif: ['soft shadows of eyeglasses', '', 'washi paper'][i], bgMotion: ['circuit', 'x', 'glow'][i] })));
  assert.deepEqual(a.map((x) => x.motif), ['soft shadows of eyeglasses', undefined, 'washi paper']);
  assert.deepEqual(a.map((x) => x.bgMotion), ['circuit', undefined, 'glow']);
  const props = BRIEF_SCHEMA_ANGLES.properties.angles.items.properties;
  assert.ok(props.motif && props.bgMotion);
  assert.match(P.BRIEF_SYSTEM_ANGLES, /メガネ店→soft shadows of eyeglasses/);
  assert.match(P.BRIEF_SYSTEM_ANGLES, /circuit（線の上を小さな点が走り続ける/);
});

test('指示文: motif と bgMotion があれば場所を空ける行、無ければ出さない（英字以外は落とす）', () => {
  assert.deepEqual(P.angleBackgroundLines(angle()), []);
  const l = P.angleBackgroundLines(angle({ motif: 'soft shadows of eyeglasses <b>', bgMotion: 'circuit' }));
  assert.match(l[0], /texture of "soft shadows of eyeglasses b"/);
  assert.match(l[1], /small dots travelling along them/);
  assert.equal(P.angleBackgroundLines(angle({ bgMotion: 'none' })).length, 0);
});

test('applyBgMotion: 最初の section に層（z-index:-1）・isolation。位置の class があれば relative を足さない', () => {
  const r = BM.applyBgMotion('<header></header><section class="py-24"><h1>a</h1></section><section></section>', 'circuit', ['#0b7bd8', '#f2a33a']);
  assert.ok(r.applied);
  assert.match(r.html, /^<header><\/header><section class="py-24 pbgfx-host pbgfx-rel"><div class="pbgfx" aria-hidden="true"><svg/);
  assert.match(r.html, /<animateMotion dur="9s" repeatCount="indefinite"/);
  assert.match(r.css, /\.pbgfx\{position:absolute;inset:0;z-index:-1;[^}]*mask-image/);
  assert.match(r.css, /prefers-reduced-motion: reduce\)\{\.pbgfx \.pbgfx-mv\{display:none\}/);
  assert.match(BM.applyBgMotion('<section class="relative">x</section>', 'geometric', []).html, /class="relative pbgfx-host"/);
  assert.match(BM.applyBgMotion('<section>x</section>', 'glow', []).html, /<section class="pbgfx-host pbgfx-rel"><div class="pbgfx"[\s\S]*feGaussianBlur/);
  assert.equal(BM.applyBgMotion('<section>x</section>', 'none', []).applied, false);
  assert.equal(BM.applyBgMotion('<div>x</div>', 'circuit', []).applied, false);
});

test('buildAfterHtml（方式C）: bgMotion があれば層と CSS が入り、安全の検査を通る', async () => {
  const cfg = { darkMode: null, extend: { colors: { brand: { primary: '#0B7BD8', bg: '#ffffff' } } } };
  const r = await A.buildAfterHtml(page('<section class="py-24"><h1>a</h1></section>'), cfg, IMGS, { compileCss: noCss, angles: { cta: 'x', bgMotion: 'circuit' } });
  assert.equal(r.status, 'ok');
  assert.match(r.html, /<div class="pbgfx" aria-hidden="true"><svg[^>]*><path id="pbgfx-p0"[^>]*stroke="#0B7BD8"/);
  assert.match(r.html, /\.pbgfx-host\{isolation:isolate\}/);
  assert.equal(A.unsafeAfterHtml(r.html), false);
  const b = presentAfterBuildOptions(0, validateBriefAngles({ ...RAW, rationales: ['a。', 'b。', 'c。'], angles: ANGLES.map((x, i) => ({ ...x, bgMotion: ['circuit', 'none', 'glow'][i] })) }, ANSWERS), true);
  assert.equal(b.angles.bgMotion, 'circuit');
});

test('写真・イラストの答え: 実写中心なら 3 案とも some 以上で 1 案は many、少なめなら many にしない', () => {
  const C = req(join(libDir, 'present/claude.js'));
  const base = validateAngles(ANGLES);
  const set = (ps) => base.map((a, i) => ({ ...a, photos: ps[i] }));
  assert.deepEqual(C.anglesForImagery(set(['few', 'some', 'few']), 'photo').map((a) => a.photos), ['some', 'many', 'some']);
  assert.deepEqual(C.anglesForImagery(set(['many', 'few', 'some']), 'photo').map((a) => a.photos), ['many', 'some', 'some']);
  assert.deepEqual(C.anglesForImagery(set(['many', 'few', 'some']), 'minimal').map((a) => a.photos), ['some', 'few', 'some']);
  assert.deepEqual(C.anglesForImagery(set(['many', 'few', 'some']), 'illustration').map((a) => a.photos), ['many', 'few', 'some']);
  // ヒアリングの行に写真・イラストの答えが入る・切り口の例に Q&A を誘う文言が無い
  assert.doesNotMatch(P.BRIEF_SYSTEM_ANGLES, /surrounded by question cards|応募前の不安に答える/);
  assert.match(P.BRIEF_SYSTEM_ANGLES, /Q&A はページの一部（1 セクション）にとどめ/);
});

test('2026-12-16 写真の枠の指示: 会社の写真で写せない場所は data-site="no"・写真の指示文は人なし', () => {
  const P = req(join(libDir, 'present/prompts.js'));
  const lines = P.STC_SLOT_LINES_EN.join('\n');
  assert.match(lines, /data-site="no"/);
  assert.match(lines, /scene WITHOUT people/);
});

test('buildAfterHtml（方式C）: data-site="no" の写真の枠には今の写真を入れない（空の印＝あとでイメージ写真）', async () => {
  const html = page('<img data-slot="photo" data-site="no" data-subject="american market" src="https://x/p.png" alt="アメリカ"><img data-slot="photo" src="https://x/q.png" alt="会場">');
  const r = await A.buildAfterHtml(html, null, IMGS, { compileCss: noCss, angles: { cta: 'x' } });
  assert.equal(r.status, 'ok');
  assert.match(r.html, /<img data-slot="photo" data-site="no"[^>]*data-pimg=""/);
  assert.match(r.html, /alt=""[^>]*data-pimg="\d+"|data-pimg="\d+"[^>]*>(?![\s\S]*data-site)/);
});
