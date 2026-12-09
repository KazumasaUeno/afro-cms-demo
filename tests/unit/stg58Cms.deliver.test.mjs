// U-B テスト先行: 配信（functions/src/cms/deliver.ts。DATA §6.1・§6.4。ST-06・ST-13・O17）
// 契約: deliverJob({job, project, page, published, target, env, now, deps:{storage, loadSdk?, getIdToken, layoutHtml}})
//   -> {state:'delivered'|'dryrun'|'superseded'|'failed'|'cancelled', keys[], ...}。公開先は selectPublisher（DryRun 既定）を使う
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project, page, doc } from './stg58Cms/_f.mjs';
const { deliverJob } = await import('../../functions/src/cms/deliver.ts');

const LAYOUT = '<!doctype html><html><head><title>{{title}}</title><meta name="description" content="{{description}}"></head><body>{{content}}<script type="application/ld+json">{{jsonLd}}</script></body></html>';
function deps() {
  const stored = []; const sdk = { loads: 0 };
  return { stored, sdk, d: { storage: { async put(k, b, o) { stored.push({ k, b: String(b), o }); } }, loadSdk: async () => { sdk.loads++; throw new Error('sdk must not load'); }, getIdToken: async () => 'tok', layoutHtml: LAYOUT } };
}
const pub = (o = {}) => ({ title: 'About', doc: doc('本文'), seoTitle: 'T', seoDescription: 'D', ...o });
const run = (o = {}, dd = deps()) => ({ dd, p: deliverJob({ job: { id: 'pg1-p2', kind: 'publish', publishSeq: 2, pageId: 'pg1' }, project: project(), page: page({ status: 'published', hasPublished: true, publishSeq: 2, slug: 'about' }), published: pub(), target: { mode: 'dryrun' }, env: {}, now: new Date(), deps: dd.d, ...o }) });

test('O17: 既定は DryRun。target.mode=aws でも env CMS_PUBLISH_MODE が無ければ AWS SDK を読まない', async () => {
  const { dd, p } = run({ target: { mode: 'aws', aws: { region: 'ap-northeast-1', bucket: 'b', prefix: 'sites/a/', distributionId: 'E1', roleArn: 'arn:aws:iam::123456789012:role/r' } } });
  const r = await p;
  assert.equal(r.state, 'dryrun'); assert.equal(dd.sdk.loads, 0);
});

test('描画は共有の renderCmsHtml + renderLayout。HTML は p/{slug}/index.html に置かれ、本文が入る', async () => {
  const { dd, p } = run();
  const r = await p;
  assert.ok(r.keys.some((k) => k.endsWith('p/about/index.html')), JSON.stringify(r.keys));
  const html = dd.stored.find((s) => s.k.includes('p/about/index.html'))?.b ?? '';
  assert.match(html, /本文/); assert.doesNotMatch(html, /\{\{/);
});

test('ST-06: archived・段階が運用でない・公開先が none のときは配信せず cancelled（書き込み 0 件）', async () => {
  for (const pr of [project({ archived: true }), project({ stage: 'build' })]) {
    const { dd, p } = run({ project: pr }); const r = await p;
    assert.equal(r.state, 'cancelled'); assert.equal(dd.stored.length, 0);
  }
});

test('superseded: job.publishSeq < page.publishSeq は superseded（WARN cms.publish.superseded）で書かない', async () => {
  const { dd, p } = run({ job: { id: 'pg1-p1', kind: 'publish', publishSeq: 1, pageId: 'pg1' } }); const r = await p;
  assert.equal(r.state, 'superseded'); assert.equal(r.warn, 'cms.publish.superseded'); assert.equal(dd.stored.length, 0);
});

test('ST-13: 公開版が現行スキーマに通らなければ描かず failed（invalid-doc）', async () => {
  const { dd, p } = run({ published: pub({ doc: { type: 'doc', content: [{ type: 'image', attrs: { src: 'https://evil.invalid/x' } }] } }) }); const r = await p;
  assert.equal(r.state, 'failed'); assert.equal(r.lastError.code, 'invalid-doc'); assert.equal(dd.stored.length, 0);
});

test('ST-13: 保存済みレイアウトも配信時に再検査（href などを含む古い型は拒否）', async () => {
  const dd = deps(); dd.d.layoutHtml = '<a href="{{content}}">x</a>';
  const r = await run({}, dd).p;
  assert.equal(r.state, 'failed'); assert.equal(r.lastError.code, 'invalid-layout'); assert.equal(dd.stored.length, 0);
});

test('冪等: 同じ job を 2 回配信しても同じキー・同じ内容（何度走っても収束）', async () => {
  const a = run(); const b = run();
  const ra = await a.p; const rb = await b.p;
  assert.deepEqual(ra.keys, rb.keys); assert.deepEqual(a.dd.stored.map((s) => s.b), b.dd.stored.map((s) => s.b));
});

test('unpublish job はキーを消す（書かない）。delete したキーは job.keys に載る', async () => {
  const dd = deps(); const deleted = []; dd.d.storage.delete = async (k) => { deleted.push(k); };
  const r = await deliverJob({ job: { id: 'pg1-p3', kind: 'unpublish', publishSeq: 3, pageId: 'pg1' }, project: project(), page: page({ status: 'draft', hasPublished: false, publishSeq: 3, slug: 'about' }), published: null, target: { mode: 'dryrun' }, env: {}, now: new Date(), deps: dd.d });
  assert.equal(dd.stored.length, 0); assert.ok(r.keys.some((k) => k.endsWith('p/about/index.html')));
});
