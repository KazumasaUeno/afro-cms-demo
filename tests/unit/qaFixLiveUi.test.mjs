// QA 2026-12-09（段階 5〜8 の UI 側）: 承認待ち・お知らせ一覧がサーバーの実際の値で動くこと／live に demo の見本を出さないこと。
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/qaFixLiveUi.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { caller, project, page, draft, NOW } from './stg58Cms/_f.mjs';
import { pageStatusOf, pageTypeOf, reviewWaiting } from '../../src/live/cms.ts';
const { planTransition } = await import('../../functions/src/cms/transition.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('QA-1: サーバーの requestReview が書いた page（status）を、live の承認待ちが一覧にする', () => {
  const r = planTransition({ caller: caller('developer'), project: project(), page: page(), draft: draft(), published: null, versions: [], action: 'requestReview', args: { editSeq: 3 }, now: NOW });
  // 画面が読む形（useCmsData の toMeta → CmsPage）へ: status は pageStatusOf を通る
  const shown = { id: r.page.pageId, status: pageStatusOf(r.page.status), updatedAt: String(r.page.updatedAt) };
  assert.equal(r.page.status, 'review');
  assert.deepEqual(reviewWaiting([shown, { id: 'd', status: 'draft', updatedAt: '2026-01-01' }]).map((p) => p.id), [shown.id]);
});

test('QA-1: 承認待ちは古い順。review 以外・未知の status は含めない', () => {
  const ids = reviewWaiting([{ id: 'b', status: 'review', updatedAt: '2026-12-02' }, { id: 'a', status: 'review', updatedAt: '2026-12-01' }, { id: 'p', status: 'published', updatedAt: '2026-12-01' }]).map((p) => p.id);
  assert.deepEqual(ids, ['a', 'b']);
  assert.equal(pageStatusOf('weird'), 'draft');
  assert.equal(pageStatusOf('review'), 'review');
});

test('QA-2: サーバーが書く type（news）は、お知らせの一覧の絞り込み（type === kind）に合う', () => {
  assert.equal(pageTypeOf('news'), 'news');
  assert.equal(pageTypeOf('page'), 'page');
  assert.equal(pageTypeOf(undefined), 'page');
});

test('QA-3: live の提案書は保存された提案書だけ。無いとき demo の見本（buildProposal）を出さない', () => {
  const c = strip(read('src/features/requirements/ProposalView.tsx'));
  const guard = c.indexOf('live && !req.proposal');
  assert.ok(guard > 0, 'live で提案書が無いときの空表示が無い');
  assert.ok(guard < c.indexOf('改善提案書'), '空表示は表紙より前で return する');
});

test('QA-3: AiBadge は live で「AIシミュレーション」「デモ用」と言わない', () => {
  const c = strip(read('src/components/ui/AiBadge.tsx'));
  assert.match(c, /DATA_MODE\s*===\s*'live'/);
  assert.match(c, /live && label === 'AIシミュレーション'/);
});

test('QA-4: src/live/** に demo の見本（example.jp）・demo の store・fixtures を置かない（model.ts の保存時の穴埋めだけ既知）', () => {
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const f = path.join(d, n); statSync(f).isDirectory() ? walk(f) : /\.(ts|tsx)$/.test(n) && files.push(f); } };
  walk(path.join(root, 'src/live'));
  const bad = /example[.]jp|from '[^']*store\/DemoStore'|from '@\/data\/(projects)'/;
  const hits = files.filter((f) => bad.test(strip(readFileSync(f, 'utf8')))).map((f) => path.relative(root, f).split(path.sep).join('/'));
  assert.deepEqual(hits, ['src/live/model.ts']);
});
