// U-B テスト先行: saveCmsPage の純粋な計画関数（functions/src/cms/save.ts）
// 契約: planSave({caller, project, page|null, existingSlugs:Set, assets:Set, input, requestId seen?, now})
//   -> {ok:true, page, draft, version, event?, reviewCountDelta, duplicate?:true, warn?} / 失敗は {code, reason} を持つ例外
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caller, project, page, doc, NOW, codeOf } from './stg58Cms/_f.mjs';
const { planSave, MAX_VERSIONS } = await import('../../functions/src/cms/save.ts');

const input = (o = {}) => ({ projectId: 'p1', pageId: 'pg1', requestId: 'r-1', baseEditSeq: 3, title: 'About', slug: 'about', doc: doc(), seoTitle: 'a', seoDescription: 'b', ...o });
const run = (o = {}) => planSave({ caller: caller('client'), project: project(), page: page(), existingSlugs: new Set(['about']), assets: new Set(['a1']), input: input(), lastRequestId: null, versions: [], now: NOW, ...o });

test('AC-O01: 管理者・担当の開発者・お客様は保存できる。担当外の開発者は permission-denied', () => {
  for (const r of ['admin', 'developer', 'client']) assert.equal(run({ caller: caller(r) }).page.editSeq, 4, r);
  assert.equal(codeOf(() => run({ caller: caller('developer', { assigned: false }) })), 'permission-denied');
});

test('REQ OQ-03: 運用・改善でない段階は not-operation（failed-precondition）', () => {
  assert.equal(codeOf(() => run({ project: project({ stage: 'quality' }) })), 'failed-precondition');
});

test('AC-O12: baseEditSeq が今と違えば aborted(conflict)。上書きしない', () => {
  assert.equal(codeOf(() => run({ input: input({ baseEditSeq: 2 }) })), 'aborted');
});

test('同じ requestId の再送は成功＋WARN cms.save.duplicate（二重に editSeq を進めない）', () => {
  const r = run({ lastRequestId: 'r-1' });
  assert.equal(r.duplicate, true); assert.equal(r.warn, 'cms.save.duplicate'); assert.equal(r.page.editSeq, 3);
});

test('AC-O13/ST-09: <script>・onerror・外部 img src・未知ノードを含む doc は invalid-argument', () => {
  const bad = [
    { type: 'doc', content: [{ type: 'script' }] },
    { type: 'doc', content: [{ type: 'paragraph', attrs: { onerror: 'x()' } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { src: 'https://evil.invalid/a.png' } }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }] },
  ];
  for (const d of bad) assert.equal(codeOf(() => run({ input: input({ doc: d }) })), 'invalid-argument', JSON.stringify(d).slice(0, 60));
});

test('ST-09: 画像は assetId が同じ案件の cmsAssets に存在するときだけ', () => {
  const img = (id) => ({ type: 'doc', content: [{ type: 'image', attrs: { assetId: id, alt: 'a' } }] });
  assert.equal(run({ input: input({ doc: img('a1') }) }).page.editSeq, 4);
  assert.equal(codeOf(() => run({ input: input({ doc: img('zzz') }) })), 'invalid-argument');
  assert.equal(codeOf(() => run({ input: input({ coverAssetId: 'zzz' }) })), 'invalid-argument');
});

test('AC-O15: スラッグの重複（別ページ）・不正形式・予約語は invalid-argument / already-exists', () => {
  for (const s of ['Bad Slug', 'a/b', '..', 'index.html', '_cms', 'news']) assert.equal(codeOf(() => run({ input: input({ slug: s }) })), 'invalid-argument', s);
  assert.equal(codeOf(() => run({ input: input({ slug: 'taken' }), existingSlugs: new Set(['about', 'taken']) })), 'already-exists');
});

test('AC-O10: 公開中ページの保存は status を draft に戻すが hasPublished は保つ（公開版は残る）', () => {
  const r = run({ page: page({ status: 'published', hasPublished: true, publishSeq: 2 }) });
  assert.equal(r.page.status, 'draft'); assert.equal(r.page.hasPublished, true); assert.equal(r.page.publishSeq, 2);
});

test('REQ §4.3: review 中の保存は draft に戻し reviewCount-1・withdraw event（id=pg1-v{n}-withdraw）', () => {
  const r = run({ page: page({ status: 'review', reviewSeq: 2 }) });
  assert.equal(r.page.status, 'draft'); assert.equal(r.reviewCountDelta, -1); assert.equal(r.event.action, 'withdraw'); assert.equal(r.event.id, 'pg1-v2-withdraw');
});

test('AC-O14/ST-01: 版は 50 件まで（超えたら最古を消す）。消えるのは版だけで event は消さない', () => {
  assert.equal(MAX_VERSIONS, 50);
  const versions = Array.from({ length: 50 }, (_, i) => ({ seq: i + 1 }));
  const r = run({ versions });
  assert.deepEqual(r.deleteVersionSeqs, [1]);
  assert.equal(r.deleteEvents ?? undefined, undefined);
});

test('極端値: 空 title・長大 title・SEO 上限超（60/160）・絵文字は境界どおり', () => {
  assert.equal(codeOf(() => run({ input: input({ title: '' }) })), 'invalid-argument');
  assert.equal(codeOf(() => run({ input: input({ title: 'x'.repeat(201) }) })), 'invalid-argument');
  assert.equal(codeOf(() => run({ input: input({ seoTitle: 'x'.repeat(61) }) })), 'invalid-argument');
  assert.equal(codeOf(() => run({ input: input({ seoDescription: 'x'.repeat(161) }) })), 'invalid-argument');
  assert.equal(run({ input: input({ title: '😀'.repeat(50) }) }).page.editSeq, 4);
});
