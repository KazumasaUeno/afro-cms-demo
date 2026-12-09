// U-B テスト先行: transitionCmsPage の純粋な計画関数（functions/src/cms/transition.ts）
// 契約: planTransition({caller, project, page, draft, published, versions, action, args, proxy, now})
//   -> {ok:true, page(next meta), event, job|null, reviewCountDelta, publishedCopy?} / 失敗は {code, reason} を持つ例外を投げる
//   caller={uid,role,name,email,assigned}。event.id は DATA §2.10 の決定的 ID。draftHash は functions/src/cms/hash.ts の draftHash(draft)
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/stg58Cms*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caller, project, page, draft, doc, NOW, codeOf } from './stg58Cms/_f.mjs';
const { planTransition } = await import('../../functions/src/cms/transition.ts');
const { draftHash } = await import('../../functions/src/cms/hash.ts');

const base = (o = {}) => ({ caller: caller('client'), project: project(), page: page(), draft: draft(), published: null, versions: [], action: 'publish', args: { editSeq: 3 }, now: NOW, ...o });
const run = (o) => planTransition(base(o));
const FUTURE = new Date(NOW.getTime() + 3600_000).toISOString();

test('AC-O03: 開発者は公開系（publish/schedule/cancelSchedule/unpublish/approvePublish）をどれも書けない', () => {
  for (const [action, args, pg] of [['publish', { editSeq: 3 }, {}], ['schedule', { editSeq: 3, scheduledAt: FUTURE }, {}], ['unpublish', { editSeq: 3 }, { status: 'published', hasPublished: true, publishSeq: 1 }],
    ['cancelSchedule', { editSeq: 3 }, { status: 'scheduled' }], ['approvePublish', { editSeq: 3, draftHash: draftHash(draft()) }, { status: 'review', reviewSeq: 1 }]]) {
    assert.equal(codeOf(() => run({ caller: caller('developer'), action, args, page: page(pg) })), 'permission-denied', action);
  }
});

test('開発者は requestReview / withdrawReview / restore / delete ができる（担当のとき）', () => {
  assert.equal(run({ caller: caller('developer'), action: 'requestReview', args: { editSeq: 3 } }).event.action, 'submit');
  assert.equal(codeOf(() => run({ caller: caller('developer', { assigned: false }), action: 'requestReview', args: { editSeq: 3 } })), 'permission-denied', '担当外');
});

test('AC-O02: 段階が運用・改善でない／archived では公開系を拒否（failed-precondition）', () => {
  for (const p of [project({ stage: 'build' }), project({ stage: 'quality' }), project({ archived: true })]) {
    assert.equal(codeOf(() => run({ project: p })), 'failed-precondition', JSON.stringify(p));
  }
  assert.equal(run({ project: project({ stage: 'improvement' }) }).ok, true);
});

test('AC-O05/ST-01: お客様の publish は公開版・publishSeq+1・job(publish, queued)・event(publish) 1 件を作る', () => {
  const r = run();
  assert.equal(r.page.status, 'published'); assert.equal(r.page.publishSeq, 1); assert.equal(r.page.hasPublished, true);
  assert.deepEqual(r.publishedCopy.doc, doc());
  assert.equal(r.job.kind, 'publish'); assert.equal(r.job.state, 'queued'); assert.equal(r.job.id, 'pg1-p1'); assert.equal(r.job.attempts, 0);
  assert.equal(r.event.action, 'publish'); assert.equal(r.event.id, 'pg1-p1-publish'); assert.equal(r.event.draftHash, draftHash(draft())); assert.equal(r.event.publishSeq, 1);
  assert.equal(r.event.actorUid, 'client-1'); assert.equal(r.event.side, 'client');
});

test('AC-O06: approvePublish は見た版（draftHash・editSeq）だけ。変わっていれば aborted(conflict)', () => {
  const pg = page({ status: 'review', reviewSeq: 1 });
  const ok = run({ action: 'approvePublish', page: pg, args: { editSeq: 3, draftHash: draftHash(draft()) } });
  assert.equal(ok.event.action, 'approve'); assert.equal(ok.event.id, 'pg1-v1-approve'); assert.equal(ok.reviewCountDelta, -1); assert.equal(ok.job.kind, 'publish');
  assert.equal(codeOf(() => run({ action: 'approvePublish', page: pg, args: { editSeq: 3, draftHash: 'x'.repeat(64) } })), 'aborted');
  assert.equal(codeOf(() => run({ action: 'approvePublish', page: pg, args: { editSeq: 2, draftHash: draftHash(draft()) } })), 'aborted');
  assert.equal(codeOf(() => run({ action: 'approvePublish', page: pg, args: { editSeq: 3 } })), 'invalid-argument', 'draftHash 必須');
});

test('draftHash: title/doc/seo/cover の変化で変わり、キー順では変わらない（canonical）', () => {
  const a = draftHash(draft()); assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, draftHash(draft({ title: 'B' })));
  assert.notEqual(a, draftHash(draft({ doc: doc('x') })));
  assert.notEqual(a, draftHash(draft({ coverAssetId: 'a1' })));
  const d = draft(); const reordered = { coverAssetId: d.coverAssetId, seoDescription: d.seoDescription, seoTitle: d.seoTitle, doc: d.doc, title: d.title };
  assert.equal(draftHash(reordered), a);
});

test('AC-O07: reject はコメント任意（≦200）で draft に戻し reviewCount-1・event(reject, comment)', () => {
  const r = run({ action: 'reject', page: page({ status: 'review', reviewSeq: 2 }), args: { editSeq: 3, comment: '直して' } });
  assert.equal(r.page.status, 'draft'); assert.equal(r.reviewCountDelta, -1); assert.equal(r.event.comment, '直して'); assert.equal(r.event.id, 'pg1-v2-reject');
  assert.equal(codeOf(() => run({ action: 'reject', page: page({ status: 'review', reviewSeq: 2 }), args: { editSeq: 3, comment: 'x'.repeat(201) } })), 'invalid-argument');
  assert.equal(run({ action: 'reject', page: page({ status: 'review', reviewSeq: 2 }), args: { editSeq: 3 } }).event.comment, undefined);
});

test('AC-O04: requestReview は reviewSeq+1・reviewCount+1・event(submit, id=pg-v{n}-submit)', () => {
  const r = run({ caller: caller('developer'), action: 'requestReview' });
  assert.equal(r.page.status, 'review'); assert.equal(r.page.reviewSeq, 1); assert.equal(r.reviewCountDelta, 1); assert.equal(r.event.id, 'pg1-v1-submit');
  assert.equal(codeOf(() => run({ caller: caller('developer'), action: 'requestReview', page: page({ status: 'review' }) })), 'failed-precondition');
});

test('AC-O08/O09: schedule は未来 5 分以上だけ。公開版はまだ写さず job も積まない。cancelSchedule で draft へ', () => {
  const r = run({ action: 'schedule', args: { editSeq: 3, scheduledAt: FUTURE } });
  assert.equal(r.page.status, 'scheduled'); assert.equal(r.page.scheduledAt, FUTURE); assert.equal(r.job, null); assert.equal(r.publishedCopy, undefined);
  assert.equal(r.event.action, 'schedule'); assert.equal(r.event.id, 'pg1-e1-schedule'); assert.equal(r.event.scheduledAt, FUTURE);
  for (const at of [new Date(NOW.getTime() - 1000).toISOString(), new Date(NOW.getTime() + 4 * 60_000).toISOString(), 'not-a-date', undefined]) {
    assert.equal(codeOf(() => run({ action: 'schedule', args: { editSeq: 3, scheduledAt: at } })), 'invalid-argument', String(at));
  }
  const c = run({ action: 'cancelSchedule', page: page({ status: 'scheduled', scheduledAt: FUTURE, eventSeq: 1 }) });
  assert.equal(c.page.status, 'draft'); assert.equal(c.event.action, 'cancelSchedule'); assert.equal(c.event.id, 'pg1-e2-cancelSchedule');
});

test('AC-O10: 公開中ページの保存後（published でない draft）でも publish の公開版は新しい本文。unpublish は公開版を消し job(unpublish)', () => {
  const r = run({ action: 'unpublish', page: page({ status: 'published', hasPublished: true, publishSeq: 4 }) });
  assert.equal(r.page.hasPublished, false); assert.equal(r.page.status, 'draft'); assert.equal(r.deletePublished, true);
  assert.equal(r.job.kind, 'unpublish'); assert.equal(r.job.id, 'pg1-p5'); assert.equal(r.event.id, 'pg1-p5-unpublish');
  assert.equal(codeOf(() => run({ action: 'unpublish', page: page() })), 'failed-precondition', '公開版が無い');
});

test('AC-O11: 公開版ありページ・トップは delete できない。delete は event を 1 件残し公開前だけ', () => {
  assert.equal(codeOf(() => run({ action: 'delete', page: page({ hasPublished: true, status: 'published' }) })), 'failed-precondition');
  assert.equal(codeOf(() => run({ action: 'delete', page: page({ isTop: true }) })), 'failed-precondition');
  const r = run({ action: 'delete' });
  assert.equal(r.event.action, 'delete'); assert.equal(r.deletePage, true); assert.equal(r.event.id, 'pg1-e1-delete');
});

test('ST-13: restore は snap を現行スキーマで再検査。通らなければ invalid-argument。通れば event(restore, versionSeq)', () => {
  const good = { seq: 2, snap: draft({ title: 'old' }) };
  const bad = { seq: 3, snap: draft({ doc: { type: 'doc', content: [{ type: 'image', attrs: { src: 'https://evil.invalid/x.png' } }] } }) };
  const r = run({ caller: caller('developer'), action: 'restore', args: { editSeq: 3, versionSeq: 2 }, versions: [good, bad] });
  assert.equal(r.event.action, 'restore'); assert.equal(r.event.versionSeq, 2); assert.equal(r.page.status, 'draft');
  assert.equal(codeOf(() => run({ action: 'restore', args: { editSeq: 3, versionSeq: 3 }, versions: [good, bad] })), 'invalid-argument');
  assert.equal(codeOf(() => run({ action: 'restore', args: { editSeq: 3, versionSeq: 9 }, versions: [good, bad] })), 'not-found');
});

test('AC-O16: admin は proxy で代行できるが note 必須（1〜200）。event に proxy:true・actorRole:admin・note', () => {
  const a = caller('admin');
  assert.equal(codeOf(() => run({ caller: a, proxy: true })), 'invalid-argument', 'note なし');
  assert.equal(codeOf(() => run({ caller: a, proxy: true, args: { editSeq: 3, note: 'x'.repeat(201) } })), 'invalid-argument');
  const r = run({ caller: a, proxy: true, args: { editSeq: 3, note: '電話で依頼' } });
  assert.equal(r.event.proxy, true); assert.equal(r.event.actorRole, 'admin'); assert.equal(r.event.note, '電話で依頼'); assert.equal(r.event.action, 'publish');
  assert.equal(codeOf(() => run({ caller: caller('client'), proxy: true, args: { editSeq: 3, note: 'x' } })), 'permission-denied', 'お客様は代理にできない');
  assert.equal(codeOf(() => run({ caller: caller('developer'), proxy: true, args: { editSeq: 3, note: 'x' } })), 'permission-denied');
});

test('AC-O12: editSeq が今と違えば aborted（全 action）', () => {
  for (const [action, pg] of [['publish', {}], ['requestReview', {}], ['delete', {}], ['reject', { status: 'review', reviewSeq: 1 }]]) {
    assert.equal(codeOf(() => run({ caller: caller(action === 'requestReview' ? 'developer' : 'client'), action, page: page(pg), args: { editSeq: 2 } })), 'aborted', action);
  }
});

test('ST-01: 全 action が event を必ず 1 件返す（event 無しの遷移が無い）', () => {
  const cases = [['requestReview', 'developer', {}, {}], ['withdrawReview', 'developer', { status: 'review', reviewSeq: 1 }, {}], ['reject', 'client', { status: 'review', reviewSeq: 1 }, {}],
    ['publish', 'client', {}, {}], ['schedule', 'client', {}, { scheduledAt: FUTURE }], ['cancelSchedule', 'client', { status: 'scheduled' }, {}], ['unpublish', 'client', { status: 'published', hasPublished: true }, {}], ['delete', 'client', {}, {}]];
  for (const [action, role, pg, extra] of cases) {
    const r = run({ caller: caller(role), action, page: page(pg), args: { editSeq: 3, ...extra } });
    assert.ok(r.event && typeof r.event.id === 'string' && r.event.at, action);
  }
});

test('ST-01/ST-06: scheduledPublish は actor=system・scheduledByUid・id=pg-p{n}-scheduledPublish・job。条件不成立は scheduledCancelled{reason}（公開しない）', () => {
  const { planScheduledArrival } = tickMod;
  const pg = page({ status: 'scheduled', scheduledAt: new Date(NOW.getTime() - 1000).toISOString(), scheduledByUid: 'client-1', eventSeq: 1 });
  const ok = planScheduledArrival({ project: project(), page: pg, draft: draft(), now: NOW });
  assert.equal(ok.event.action, 'scheduledPublish'); assert.equal(ok.event.actorUid, 'system'); assert.equal(ok.event.scheduledByUid, 'client-1');
  assert.equal(ok.event.id, 'pg1-p1-scheduledPublish'); assert.equal(ok.page.status, 'published'); assert.equal(ok.job.kind, 'publish');
  for (const [p, reason] of [[project({ archived: true }), 'archived'], [project({ stage: 'build' }), 'stage'], [project({ publishMode: 'none' }), 'mode']]) {
    const c = planScheduledArrival({ project: p, page: pg, draft: draft(), now: NOW });
    assert.equal(c.event.action, 'scheduledCancelled', reason); assert.equal(c.event.reason, reason); assert.equal(c.page.status, 'draft'); assert.equal(c.job ?? null, null);
  }
});
const tickMod = await import('../../functions/src/cms/tick.ts');
