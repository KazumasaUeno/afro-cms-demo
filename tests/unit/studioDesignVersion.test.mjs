// スタジオ AI 版の純関数（IMPL_PLAN_STUDIO_AI_ONLY U0）: contentHash・workHash・目録の許可リスト・連絡先の置き換え・版の種類・クライアントの読み口。
// React・Firebase を import しない。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDIO_DESIGN_MANIFEST_KEYS, StudioDesignVersionError, buildStudioDesignManifest, designVersionSource, replaceContactsInHtml,
  studioDesignContentHashOf, studioDesignWorkHash, studioDesignVariantMetas,
} from '../../src/shared/ai/studioDesignVersion.ts';
import { canonicalJson, sha256Hex } from '../../src/shared/ai/answersHash.ts';
import { PRESENT_AFTER_CSP } from '../../src/shared/ai/presentContract.ts';
import { checkStudioAiHtml } from '../../src/shared/ai/studioAiSaved.ts';
import { createAiVersionReader, loadAiVersionPage, aiManifestView } from '../../src/features/design/aiVersionRead.ts';

const IDS = ['minimal', 'creative', 'premium'];
const page = (body = '<p>こんにちは</p>') => `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><style>a{color:red}</style></head><body>${body}</body></html>`;
const utf8 = (s) => new TextEncoder().encode(s).length;

async function refs(htmls) {
  const html = {}; const docs = {};
  for (const [i, v] of IDS.entries()) {
    const h = htmls[i]; const sha = await sha256Hex(h);
    html[v] = { sha, bytes: utf8(h) }; docs[sha] = { html: h, bytes: utf8(h), htmlSha256: sha };
  }
  return { html, docs };
}
const srcGen = { minimal: 1, creative: 2, premium: 3 };

async function build(extra = {}) {
  const a = await refs([page('<p>A1</p>'), page('<p>B1</p>'), page('<p>C1</p>')]);
  const b = await refs([page('<p>A2</p>'), page('<p>B2</p>'), page('<p>C2</p>')]);
  const pages = [
    { pageKey: 'top', label: 'トップ', path: '/', html: a.html, srcGen },
    { pageKey: 'about', label: '会社概要', path: '/about', html: b.html, srcGen },
  ];
  const offered = [...IDS];
  const contentHash = await studioDesignContentHashOf({ offered, variants: studioDesignVariantMetas(offered), pages });
  const workHash = await studioDesignWorkHash(pages.map((p) => ({ pageKey: p.pageKey, cur: { minimal: ['a', 1], creative: ['b', 2], premium: ['a', 3] } })));
  const manifest = buildStudioDesignManifest({
    revision: 1, pages, workHash, contentHash, submittedAt: 'TS', submittedBy: 'devA', customerVisible: false,
    basis: { sitemapRevision: 1, sitemapContentHash: 'a'.repeat(64), reqRevision: 2, answersSeq: 3, styleVersion: 1 }, ...extra,
  });
  return { manifest, docs: { ...a.docs, ...b.docs }, pages, contentHash, workHash };
}

/* ---------- contentHash ---------- */
test('contentHash: 安定（キーの順に依存しない）・HTML の 1 文字・ページ名・ページ順で変わる・srcGen/bytes では変わらない', async () => {
  const { pages, contentHash } = await build();
  const offered = [...IDS]; const variants = studioDesignVariantMetas(offered);
  assert.match(contentHash, /^[0-9a-f]{64}$/);
  const again = await studioDesignContentHashOf({ offered, variants, pages: pages.map((p) => ({ path: p.path, html: { premium: p.html.premium, creative: p.html.creative, minimal: p.html.minimal }, label: p.label, pageKey: p.pageKey })) });
  assert.equal(again, contentHash);
  const sameButGen = await studioDesignContentHashOf({ offered, variants, pages: pages.map((p) => ({ ...p, srcGen: { minimal: 9, creative: 9, premium: 9 }, html: Object.fromEntries(Object.entries(p.html).map(([k, r]) => [k, { sha: r.sha, bytes: 1 }])) })) });
  assert.equal(sameButGen, contentHash);
  const flipped = structuredClone(pages); flipped[0].html.minimal.sha = 'b'.repeat(64);
  assert.notEqual(await studioDesignContentHashOf({ offered, variants, pages: flipped }), contentHash);
  const renamed = structuredClone(pages); renamed[1].label = '別名';
  assert.notEqual(await studioDesignContentHashOf({ offered, variants, pages: renamed }), contentHash);
  assert.notEqual(await studioDesignContentHashOf({ offered, variants, pages: [...pages].reverse() }), contentHash);
});

test('contentHash: source を含むので旧版の式（designContentHashOf）と同じ入力でも衝突しない', async () => {
  const offered = [...IDS]; const variants = studioDesignVariantMetas(offered);
  const ai = await studioDesignContentHashOf({ offered, variants, pages: [] });
  // 旧式（designVersion.ts の designContentHashOf と同じ式。strip-only では import できないので式を写す）
  const old = await sha256Hex(canonicalJson({ templateVersion: 'dsg-tpl@1', offered, variants: {}, copySource: 'rule' }));
  assert.notEqual(ai, old);
  // source・式の版が入力に入っていること（同じ中身を source 無しの式で計算した値とは違う）
  assert.notEqual(ai, await sha256Hex(canonicalJson({ offered, variants, pages: [] })));
});

/* ---------- workHash ---------- */
test('workHash: pageKey 順に正規化・世代かスロットが違えば変わる（鍵が割れる）', async () => {
  const p1 = { pageKey: 'a', cur: { minimal: ['a', 1], creative: ['a', 1], premium: ['a', 1] } };
  const p2 = { pageKey: 'b', cur: { minimal: ['b', 2], creative: ['a', 1], premium: ['a', 1] } };
  const h = await studioDesignWorkHash([p1, p2]);
  assert.equal(await studioDesignWorkHash([p2, p1]), h);
  const regen = structuredClone(p2); regen.cur.minimal = ['a', 3];
  assert.notEqual(await studioDesignWorkHash([p1, regen]), h);
  assert.notEqual(await studioDesignWorkHash([p1]), h);
});

/* ---------- 目録の許可リスト（SO-TEST-04 項目集合） ---------- */
test('目録: 項目集合が DATA §2.2 と完全一致・禁止項目（費用・uid・runId・brief・Stitch・checkCodes・stale）は入力にあっても入らない', async () => {
  const forbidden = { cost: 1, costUsd: 2, uid: 'u', createdBy: 'u', runId: 'r', brief: 'b', stitch: { id: 1 }, stitchProjectId: 's', checkCodes: ['x'], stale: true, nodeHash: 'n', errorCode: 'e', mood: 'm' };
  const { manifest, pages } = await build({
    ...forbidden,
    pages: (await build()).pages.map((p) => ({ ...p, ...forbidden })),
  });
  assert.deepEqual(Object.keys(manifest).sort(), [...STUDIO_DESIGN_MANIFEST_KEYS].sort());
  assert.deepEqual(Object.keys(manifest.pages[0]).sort(), ['html', 'label', 'pageKey', 'path', 'srcGen']);
  assert.deepEqual(Object.keys(manifest.variants.minimal).sort(), ['description', 'label', 'name', 'tagline']);
  assert.deepEqual(Object.keys(manifest.basis).sort(), ['answersSeq', 'reqRevision', 'sitemapContentHash', 'sitemapRevision', 'styleVersion']);
  const json = JSON.stringify(manifest);
  for (const k of Object.keys(forbidden)) assert.ok(!new RegExp(`"${k}"`).test(json), k);
  assert.equal(manifest.source, 'studio-ai'); assert.equal(manifest.schemaVersion, 1);
  assert.deepEqual(manifest.offered, IDS);
  assert.equal(manifest.pageCount, 2); assert.equal(manifest.htmlHashes.length, 6);
  assert.equal(manifest.bytesTotal, pages.length && manifest.pages.flatMap((p) => Object.values(p.html)).reduce((n, r) => n + r.bytes, 0));
});

test('目録: 不正な形は throw（sha・世代・ページ数・重複 pageKey・ハッシュ）', async () => {
  const { pages, contentHash, workHash } = await build();
  const base = { revision: 1, pages, workHash, contentHash, submittedAt: 'TS', submittedBy: 'devA', basis: { sitemapRevision: 1, sitemapContentHash: 'a'.repeat(64), reqRevision: 2, answersSeq: 3, styleVersion: 1 } };
  const bad = (o) => assert.throws(() => buildStudioDesignManifest({ ...base, ...o }), StudioDesignVersionError);
  bad({ revision: 0 }); bad({ pages: [] }); bad({ workHash: 'zz' }); bad({ contentHash: 'A'.repeat(64) }); bad({ submittedBy: '' });
  bad({ pages: [pages[0], { ...pages[1], pageKey: 'top' }] });
  bad({ pages: [{ ...pages[0], html: { ...pages[0].html, premium: { sha: 'x', bytes: 1 } } }] });
  bad({ pages: [{ ...pages[0], srcGen: { minimal: 1, creative: 1 } }] });
  bad({ pages: Array.from({ length: 61 }, (_, i) => ({ ...pages[0], pageKey: `p${i}` })) });
});

/* ---------- 版の種類 ---------- */
test('designVersionSource: キー無し＝template・studio-ai・それ以外（null・未知・非オブジェクト）＝unknown', () => {
  assert.equal(designVersionSource({ schemaVersion: 1, templateVersion: 'dsg-tpl@1' }), 'template');
  assert.equal(designVersionSource({ source: undefined }), 'template');
  assert.equal(designVersionSource({ source: 'studio-ai' }), 'studio-ai');
  for (const v of [{ source: null }, { source: '' }, { source: 'template' }, { source: 'studio-ai2' }, { source: 1 }, null, undefined, 'studio-ai', [], 5]) assert.equal(designVersionSource(v), 'unknown', JSON.stringify(v));
});

/* ---------- 連絡先の置き換え（SO-TEST-09。両方向） ---------- */
test('replaceContactsInHtml: 表示文字の電話・メール・URL・裸のドメイン・郵便番号を [連絡先] へ', () => {
  const src = page('<p>電話 03-1234-5678 / info@example.com / https://example.com/x / example.co.jp / 〒100-0001</p><img alt="tel 090-1234-5678" src="data:,"><a href="#">問い合わせ</a>');
  const r = replaceContactsInHtml(src);
  for (const s of ['03-1234-5678', 'info@example.com', 'https://example.com', 'example.co.jp', '100-0001', '090-1234-5678']) assert.ok(!r.html.includes(s), s);
  assert.ok(r.html.includes('[連絡先]'));
  assert.equal(r.replaced, 6);
  // 通過後も保存形の安全検査を通る（CSP の meta・タグ・style は壊れない）
  assert.deepEqual(checkStudioAiHtml(r.html), []);
  assert.ok(r.html.includes(PRESENT_AFTER_CSP)); assert.ok(r.html.includes('a{color:red}'));
});
test('replaceContactsInHtml: 連絡先でない表示（価格・日付・営業時間・普通の文）・タグ・属性・style/script の中は変えない。2 回掛けても同じ', () => {
  const body = '<h1>ミニマルな暮らし</h1><p>1,200円〜 / 2026年12月13日 / 10:00-18:00 / 全国送料無料</p><div class="c1 c2" id="x"></div>';
  const src = page(body);
  const r = replaceContactsInHtml(src);
  assert.equal(r.html, src); assert.equal(r.replaced, 0);
  const withStyle = page('<p>a</p>').replace('a{color:red}', 'a{content:"info@example.com"}');
  assert.equal(replaceContactsInHtml(withStyle).html, withStyle);
  const once = replaceContactsInHtml(page('<p>03-1234-5678</p>')).html;
  assert.equal(replaceContactsInHtml(once).html, once);
  assert.equal(replaceContactsInHtml(once).replaced, 0);
});

/* ---------- クライアントの読み口 ---------- */
const fetcher = (docs, log = []) => async (sha) => { log.push(sha); return docs[sha] ?? null; };

test('読み口: 目録どおりの 3 案が sha 一致・検査通過なら allOk。同じ版は再取得しない（キャッシュ）', async () => {
  const { manifest, docs } = await build();
  const log = []; const reader = createAiVersionReader(fetcher(docs, log));
  const a = await reader.loadPage(manifest, 'top');
  assert.equal(a.allOk, true); assert.deepEqual(Object.keys(a.variants).sort(), [...IDS].sort());
  assert.ok(a.variants.minimal.ok && a.variants.minimal.html.includes('A1'));
  assert.equal(log.length, 3);
  await reader.loadPage(manifest, 'top');
  assert.equal(log.length, 3, 'キャッシュ');
  const b = await reader.loadPage(manifest, 'about');
  assert.equal(b.allOk, true); assert.equal(log.length, 6);
});
test('読み口: HTML を改ざん（sha 不一致）→ その案だけ表示不可・allOk=false。html を返さない', async () => {
  const { manifest, docs } = await build();
  const sha = manifest.pages[0].html.creative.sha;
  const tampered = { ...docs, [sha]: { ...docs[sha], html: docs[sha].html.replace('B1', 'B1-evil') } };
  const r = await loadAiVersionPage(manifest, 'top', fetcher(tampered));
  assert.equal(r.allOk, false);
  assert.deepEqual(r.variants.creative, { ok: false, reason: 'hash-mismatch' });
  assert.equal(r.variants.minimal.ok, true);
  // 文書の申告 sha を本文に合わせても、目録の sha と合わなければ不可
  const html2 = docs[sha].html.replace('B1', 'B1-evil'); const sha2 = await sha256Hex(html2);
  const forged = { ...docs, [sha]: { html: html2, bytes: utf8(html2), htmlSha256: sha2 } };
  assert.deepEqual((await loadAiVersionPage(manifest, 'top', fetcher(forged))).variants.creative, { ok: false, reason: 'hash-mismatch' });
});
test('読み口: sha が合っても script を含む（保存後の改ざんが sha ごと目録に載った）→ invalid・読めない文書→missing・取得失敗→fetch-failed', async () => {
  const evil = page('<p>x</p><script>alert(1)</script>'); const esha = await sha256Hex(evil);
  const { manifest, docs } = await build();
  const m = structuredClone(manifest); m.pages[0].html.premium = { sha: esha, bytes: utf8(evil) };
  const d = { ...docs, [esha]: { html: evil, bytes: utf8(evil), htmlSha256: esha } };
  delete d[manifest.pages[0].html.minimal.sha];
  const r = await loadAiVersionPage(m, 'top', fetcher(d));
  assert.deepEqual(r.variants.premium, { ok: false, reason: 'invalid' });
  assert.deepEqual(r.variants.minimal, { ok: false, reason: 'missing' });
  assert.equal(r.allOk, false);
  const cache = new Map();
  const boom = await loadAiVersionPage(manifest, 'top', async () => { throw new Error('net'); }, cache);
  assert.deepEqual(boom.variants.minimal, { ok: false, reason: 'fetch-failed' });
  assert.equal(cache.size, 0, 'fetch-failed はキャッシュしない');
  const again = await loadAiVersionPage(manifest, 'top', fetcher(docs), cache);
  assert.equal(again.variants.minimal.ok, true, '次の読み込みで取り直せる');
});
test('読み口: 旧版・未知の source・ページ無しは何も取得せず表示不可（旧版を AI 版として描かない）', async () => {
  const { manifest } = await build();
  let called = 0; const f = async () => { called++; return null; };
  for (const m of [{ ...manifest, source: undefined }, { ...manifest, source: 'x' }, null, 'str']) {
    const r = await loadAiVersionPage(m, 'top', f); assert.equal(r.allOk, false); assert.equal(r.reason, 'not-ai-version');
  }
  assert.equal((await loadAiVersionPage(manifest, 'nope', f)).reason, 'no-page');
  assert.equal(called, 0);
});

test('SO-INT: customerVisible は contentHash の入力・目録の項目（boolean 必須）。省略は false として束ねる', async () => {
  const { pages, manifest, contentHash } = await build();
  const offered = [...IDS]; const variants = studioDesignVariantMetas(offered);
  assert.equal(manifest.customerVisible, false);
  assert.notEqual(await studioDesignContentHashOf({ offered, variants, pages, customerVisible: true }), contentHash);
  assert.equal(await studioDesignContentHashOf({ offered, variants, pages }), await studioDesignContentHashOf({ offered, variants, pages, customerVisible: false }));
  await assert.rejects(build({ customerVisible: undefined }), StudioDesignVersionError);
  await assert.rejects(build({ customerVisible: 'true' }), StudioDesignVersionError);
});

test('replaceContactsInHtml: 実体参照で隠した連絡先（&#45; &#x40; &commat; &period;）も置き換え、無関係な実体参照は書き換えない。2 回掛けても同じ', () => {
  const src = '<p>電話 03&#45;1234&#x2D;5678 / info&#64;example&period;com</p><p>A &amp; B &lt;ok&gt; &copy;</p><img alt="mail&#x40;example.co.jp">';
  const r = replaceContactsInHtml(src);
  assert.ok(!/1234|example/.test(r.html), r.html);
  assert.ok(r.replaced >= 3);
  assert.equal(replaceContactsInHtml(r.html).html, r.html);
  const plain = '<p>A &amp; B &lt;ok&gt; &copy; &#169;</p>';
  assert.equal(replaceContactsInHtml(plain).html, plain, '連絡先が無ければ 1 文字も変えない');
  const mixed = replaceContactsInHtml('<p>x&#60;y&#45;03-1234-5678</p>');
  assert.ok(mixed.html.includes('&lt;') && !mixed.html.includes('<y'), mixed.html);
});

test('SO-INT: aiManifestView.customerVisible は true だけが true（false・キー無し・文字列は false＝ポータルは「社内で確認中」）', async () => {
  const { manifest } = await build();
  assert.equal(aiManifestView({ ...manifest, customerVisible: true }).customerVisible, true);
  for (const v of [false, undefined, 'true', 1, null]) assert.equal(aiManifestView({ ...manifest, customerVisible: v }).customerVisible, false, String(v));
});

test('P2: 属性値の中の実体参照で隠した連絡先を置き換えても、引用符（" \'）は実体参照のまま（属性が壊れない）', () => {
  const r = replaceContactsInHtml('<img alt="&quot; 03&#45;1234&#45;5678 &#39;x" title=\'a&#x27; 090-1234-5678\'>');
  assert.ok(!/1234/.test(r.html), r.html);
  const m = /alt="([^"]*)"/.exec(r.html);
  assert.ok(m && !m[1].includes('"'), r.html);
  assert.match(r.html, /^<img alt="[^"]*" title='[^']*'>$/);
  const t = replaceContactsInHtml('<p title="&quot;q&quot;">03-1234-5678</p>');
  assert.ok(t.html.includes('title="&quot;q&quot;"'), t.html);
});

test('目録: imgHashes（版の画像の sha。省略は []・重複除去・hex64 以外・1,200 超は拒否）。キー一覧に入っており contentHash の式は変えない（AC-I-18）', async () => {
  assert.ok(STUDIO_DESIGN_MANIFEST_KEYS.includes('imgHashes'));
  const base = await build();
  assert.deepEqual(base.manifest.imgHashes, []);
  const a = 'a'.repeat(64), b = 'b'.repeat(64);
  const withImg = await build({ imgHashes: [a, b, a] });
  assert.deepEqual(withImg.manifest.imgHashes, [a, b]);
  assert.equal(withImg.manifest.contentHash, base.manifest.contentHash, '画像の目録は contentHash の入力に入れない（HTML の sha が束ねる）');
  for (const bad of [['A'.repeat(64)], ['x'], [5], 'a', Array.from({ length: 1201 }, (_, i) => i.toString(16).padStart(64, '0'))]) await assert.rejects(() => build({ imgHashes: bad }), (e) => e instanceof StudioDesignVersionError && e.code === 'imgHashes');
});

/* ---------- 再承認の版（kind: 'refine'。IMPL_PLAN_STUDIO_HTML_IO U0） ---------- */
test('refine の目録: offered は [selected] 1 つ・srcGen なし・kind/rootRevision/prevApprovedRevision/changedPages を持ち、項目集合は固定（系列の番号・取り込んだ人・ack が無い）。既存の 3 案の項目集合は不変', async () => {
  const { buildStudioRefineManifest, STUDIO_REFINE_MANIFEST_KEYS } = await import('../../src/shared/ai/studioDesignVersion.ts');
  const a = await sha256Hex(page('<p>A</p>')); const b = await sha256Hex(page('<p>B</p>'));
  const pages = [{ pageKey: 'top', label: 'トップ', path: '/', html: { creative: { sha: a, bytes: 10 } } }, { pageKey: 'about', label: '会社概要', path: '/about', html: { creative: { sha: b, bytes: 20 } } }];
  const variants = studioDesignVariantMetas(['creative']);
  const contentHash = await studioDesignContentHashOf({ offered: ['creative'], variants, pages });
  const input = { revision: 5, selected: 'creative', rootRevision: 2, prevApprovedRevision: 2, changedPages: ['about'], pages, workHash: 'c'.repeat(64), contentHash, submittedAt: 'TS', submittedBy: 'devA', customerVisible: false, basis: { sitemapRevision: 1, sitemapContentHash: 'a'.repeat(64), reqRevision: 2, answersSeq: 3, styleVersion: 1 } };
  const m = buildStudioRefineManifest({ ...input, srcGen: { creative: 9 }, ackBy: 'x', series: { k: 3 } });
  assert.deepEqual(Object.keys(m).sort(), [...STUDIO_REFINE_MANIFEST_KEYS].sort());
  for (const k of ['srcGen', 'ackBy', 'series', 'k']) assert.ok(!(k in m), k);
  assert.deepEqual(m.offered, ['creative']); assert.deepEqual(Object.keys(m.variants), ['creative']); assert.equal(m.kind, 'refine'); assert.deepEqual(m.changedPages, ['about']);
  assert.ok(m.pages.every((p) => !('srcGen' in p) && Object.keys(p.html).join() === 'creative')); assert.equal(m.bytesTotal, 30); assert.deepEqual(m.htmlHashes.sort(), [a, b].sort());
  assert.equal(m.contentHash, contentHash, 'contentHash の式は変えない（offered を [selected] で計算）');
  assert.deepEqual(Object.keys((await build()).manifest).sort(), [...STUDIO_DESIGN_MANIFEST_KEYS].sort(), '既存の 3 案の目録の項目集合は不変');
  for (const bad of [{ selected: 'nope' }, { rootRevision: 0 }, { changedPages: ['zzz'] }, { changedPages: ['top', 'top'] }, { pages: [] }]) assert.throws(() => buildStudioRefineManifest({ ...input, ...bad }), StudioDesignVersionError, JSON.stringify(bad));
});
