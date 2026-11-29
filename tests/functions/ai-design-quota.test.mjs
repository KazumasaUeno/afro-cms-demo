// デザインの AI 文言の上限の名前空間とフラグ（LIVE_DESIGN_IMPL_PLAN §4 U-F2・DS-18・影響分析 穴 3）。
// reserve / refund / userDayKey は純関数（Firestore に触らない）。ビルド済みの functions/lib を読むので npm run build:functions の後に動かす。
// 単独なら node --test tests/functions/ai-design-quota.test.mjs（エミュレータ不要）。npm run test:functions（emulators:exec）からも動く。
// 要件定義書の鍵 "{day}:{uid}"・サイトマップの鍵 "sitemap:{day}:{uid}" と上限・aiUsage の 4 項目が変わらないことの回帰を含む
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const lib = (p) => freq(`./lib/ai/${p}.js`);
const { reserve, refund, userDayKey, currentDraftQuota, readUsage } = lib('quota');
const { AI_QUOTA, AI_QUOTA_SITEMAP, AI_QUOTA_DESIGN } = lib('limits');

const DAY = '2026-11-29';
const USAGE_KEYS = ['byDay', 'byUid', 'costMicroUsd', 'count'];
const empty = () => readUsage(undefined);
const fresh = () => currentDraftQuota(undefined, DAY);
const exhausted = (fn, reason) => assert.throws(fn, (e) => (assert.equal(e.code, 'resource-exhausted'), assert.equal(e.message, reason), true));

test('limits: デザインの上限は 5/日・20/月（案件）・10/日（利用者）の別枠。既存の AI_QUOTA・AI_QUOTA_SITEMAP は不変', () => {
  assert.deepEqual({ ...AI_QUOTA_DESIGN }, { projectPerDay: 5, projectPerMonth: 20, userPerDay: 10 });
  assert.deepEqual({ ...AI_QUOTA_SITEMAP }, { projectPerDay: 5, projectPerMonth: 20, userPerDay: 10 });
  assert.deepEqual({ ...AI_QUOTA }, { projectPerDay: 5, projectPerMonth: 20, userPerDay: 10, globalPerMonth: 200 });
});

test('userDayKey: requirements（省略）"{day}:{uid}"・sitemap "sitemap:{day}:{uid}"・design "design:{day}:{uid}"、知らない scope は throw', () => {
  assert.equal(userDayKey(DAY, 'u1'), `${DAY}:u1`);
  assert.equal(userDayKey(DAY, 'u1', 'requirements'), `${DAY}:u1`);
  assert.equal(userDayKey(DAY, 'u1', 'sitemap'), `sitemap:${DAY}:u1`);
  assert.equal(userDayKey(DAY, 'u1', 'design'), `design:${DAY}:u1`);
  assert.throws(() => userDayKey(DAY, 'u1', 'designs'), /unknown quota scope/);
  assert.throws(() => reserve(fresh(), empty(), 'u1', 'bogus'), /unknown quota scope/);
});

test('reserve(design): 利用者の日は design: 鍵、全体の count と byDay は共用で 1 足す・aiUsage は 4 項目のまま', () => {
  const r = reserve(fresh(), empty(), 'u1', 'design');
  assert.deepEqual(r.usage.byUid, { [`design:${DAY}:u1`]: 1 });
  assert.equal(r.usage.count, 1);
  assert.deepEqual(r.usage.byDay, { [DAY]: 1 });
  assert.deepEqual(r.quota, { day: DAY, dayCount: 1, month: '2026-11', monthCount: 1 });
  assert.deepEqual(Object.keys(r.usage).sort(), USAGE_KEYS);
});

test('reserve(requirements / sitemap): 回帰 — 鍵は従来どおり（design: を作らない）', () => {
  assert.deepEqual(reserve(fresh(), empty(), 'u1').usage.byUid, { [`${DAY}:u1`]: 1 });
  assert.deepEqual(reserve(fresh(), empty(), 'u1', 'requirements').usage.byUid, { [`${DAY}:u1`]: 1 });
  assert.deepEqual(reserve(fresh(), empty(), 'u1', 'sitemap').usage.byUid, { [`sitemap:${DAY}:u1`]: 1 });
});

test('reserve: 要件定義書・サイトマップを利用者の日の上限まで使っても、デザインは別に数える（逆も）', () => {
  const full = { count: 20, costMicroUsd: 0, byDay: { [DAY]: 20 }, byUid: { [`${DAY}:u1`]: AI_QUOTA.userPerDay, [`sitemap:${DAY}:u1`]: AI_QUOTA_SITEMAP.userPerDay } };
  exhausted(() => reserve(fresh(), full, 'u1'), 'quota-user-day');
  exhausted(() => reserve(fresh(), full, 'u1', 'sitemap'), 'quota-user-day');
  assert.equal(reserve(fresh(), full, 'u1', 'design').usage.byUid[`design:${DAY}:u1`], 1);
  const fullD = { count: 10, costMicroUsd: 0, byDay: {}, byUid: { [`design:${DAY}:u1`]: AI_QUOTA_DESIGN.userPerDay } };
  exhausted(() => reserve(fresh(), fullD, 'u1', 'design'), 'quota-user-day');
  assert.equal(reserve(fresh(), fullD, 'u1').usage.byUid[`${DAY}:u1`], 1);
  assert.equal(reserve(fresh(), fullD, 'u1', 'sitemap').usage.byUid[`sitemap:${DAY}:u1`], 1);
  // 別の利用者は数えない
  assert.equal(reserve(fresh(), fullD, 'u2', 'design').usage.byUid[`design:${DAY}:u2`], 1);
});

test('reserve(design): 案件の日・月は AI_QUOTA_DESIGN、全体の月は AI_QUOTA.globalPerMonth（3 種の合算）で止める', () => {
  exhausted(() => reserve({ day: DAY, dayCount: AI_QUOTA_DESIGN.projectPerDay, month: '2026-11', monthCount: 5 }, empty(), 'u1', 'design'), 'quota-project-day');
  exhausted(() => reserve({ day: DAY, dayCount: 0, month: '2026-11', monthCount: AI_QUOTA_DESIGN.projectPerMonth }, empty(), 'u1', 'design'), 'quota-project-month');
  assert.equal(reserve({ day: DAY, dayCount: 4, month: '2026-11', monthCount: 19 }, empty(), 'u1', 'design').quota.monthCount, 20);
  const near = { ...empty(), count: AI_QUOTA.globalPerMonth - 3 };
  const a = reserve(fresh(), near, 'u1', 'design');
  const b = reserve(fresh(), a.usage, 'u1', 'sitemap');
  const c = reserve(fresh(), b.usage, 'u1');
  assert.equal(c.usage.count, AI_QUOTA.globalPerMonth);
  exhausted(() => reserve(fresh(), c.usage, 'u2', 'design'), 'quota-global-month');
});

test('reserve / refund: 他の scope の byUid の鍵をすべて保ったまま書き戻す（readUsage が全鍵を写す）', () => {
  const u = readUsage({ count: 6, costMicroUsd: 9, byDay: { [DAY]: 6 }, byUid: { [`${DAY}:u1`]: 1, [`sitemap:${DAY}:u1`]: 2, [`design:${DAY}:u1`]: 3, '2026-11-28:u9': 4 } });
  const r = reserve(fresh(), u, 'u1', 'design');
  assert.deepEqual(r.usage.byUid, { [`${DAY}:u1`]: 1, [`sitemap:${DAY}:u1`]: 2, [`design:${DAY}:u1`]: 4, '2026-11-28:u9': 4 });
  assert.equal(r.usage.costMicroUsd, 9);
  const r2 = reserve(fresh(), r.usage, 'u1');
  assert.deepEqual(r2.usage.byUid, { [`${DAY}:u1`]: 2, [`sitemap:${DAY}:u1`]: 2, [`design:${DAY}:u1`]: 4, '2026-11-28:u9': 4 });
  const back = refund(r2.quota, r2.usage, DAY, 'u1');
  assert.deepEqual(back.usage.byUid, { [`${DAY}:u1`]: 1, [`sitemap:${DAY}:u1`]: 2, [`design:${DAY}:u1`]: 4, '2026-11-28:u9': 4 });
});

test('refund(design): design: 鍵と共用の count・byDay を 1 戻す（要件定義書・サイトマップの鍵は触らない・0 未満にしない）', () => {
  const u = { count: 3, costMicroUsd: 0, byDay: { [DAY]: 3 }, byUid: { [`design:${DAY}:u1`]: 1, [`sitemap:${DAY}:u1`]: 1, [`${DAY}:u1`]: 1 } };
  const r = refund({ day: DAY, dayCount: 1, month: '2026-11', monthCount: 1 }, u, DAY, 'u1', 'design');
  assert.deepEqual(r.usage.byUid, { [`design:${DAY}:u1`]: 0, [`sitemap:${DAY}:u1`]: 1, [`${DAY}:u1`]: 1 });
  assert.equal(r.usage.count, 2);
  assert.deepEqual(r.usage.byDay, { [DAY]: 2 });
  assert.deepEqual(r.quota, { day: DAY, dayCount: 0, month: '2026-11', monthCount: 0 });
  const again = refund(r.quota, r.usage, DAY, 'u1', 'design');
  assert.equal(again.usage.byUid[`design:${DAY}:u1`], 0);
  assert.deepEqual(Object.keys(again.usage).sort(), USAGE_KEYS);
  // scope 省略の refund は要件定義書の鍵（従来どおり）
  assert.deepEqual(refund(null, u, DAY, 'u1').usage.byUid, { [`design:${DAY}:u1`]: 1, [`sitemap:${DAY}:u1`]: 1, [`${DAY}:u1`]: 0 });
});

test('readDesignFlags: AI_DESIGN_MODE・ALLOWLIST を parseMode・parseAllowlist で読む（未設定・不明は off）。要件定義書・サイトマップのフラグとは独立', () => {
  const { readDesignFlags, readSitemapFlags, readFlags, generationAllowed } = lib('flags');
  const KEYS = ['AI_REQUIREMENTS_MODE', 'AI_SITEMAP_MODE', 'AI_DESIGN_MODE', 'AI_DESIGN_PROJECT_ALLOWLIST'];
  const keep = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const k of KEYS) delete process.env[k];
    assert.deepEqual(readDesignFlags(), { mode: 'off', allowlist: [] });
    process.env.AI_REQUIREMENTS_MODE = 'on';
    process.env.AI_SITEMAP_MODE = 'on';
    assert.equal(readDesignFlags().mode, 'off');
    process.env.AI_DESIGN_MODE = ' Internal ';
    process.env.AI_DESIGN_PROJECT_ALLOWLIST = 'p1, bad id ,p2';
    const d = readDesignFlags();
    assert.deepEqual(d, { mode: 'internal', allowlist: ['p1', 'p2'] });
    assert.equal(generationAllowed(d, 'admin', 'p1'), true);
    assert.equal(generationAllowed(d, 'developer', 'p1'), false);
    assert.equal(generationAllowed(d, 'admin', 'p9'), false);
    assert.equal(readFlags().mode, 'on');
    assert.equal(readSitemapFlags().mode, 'on');
    process.env.AI_DESIGN_MODE = 'yes';
    assert.equal(readDesignFlags().mode, 'off');
  } finally {
    for (const k of KEYS) {
      if (keep[k] === undefined) delete process.env[k];
      else process.env[k] = keep[k];
    }
  }
});
