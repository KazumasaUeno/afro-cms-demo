// 0.68.0 ライブ提案を期限なしで残す（2026-12-15 ユーザー判断）: 一覧は全部（1 ページ 20 件＋もっと見る）・各行に削除・PDF の後の確認は「残しておく」が既定・
// 期限なし（none）の関門・既存 run を期限なしにする一度きりの script。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recentRuns, LIVE_TEXT } from '../../src/features/present/live/presentLiveModel.ts';
import { createMockPresentPort } from '../../src/features/present/live/mockPresentPort.ts';
import { PRESENT_RECENT_PAGE, PRESENT_RECENT_LIMIT, PRESENT_TTL_HOURS } from '../../src/shared/ai/presentContract.ts';
import { parsePresentTtlHours, checkPresentGuard } from '../../scripts/deploy-firebase.mjs';
import { parseArgs } from '../../scripts/present-clear-expiry.mjs';
import { importTsxSource } from './tsxBundle.mjs';

const R = (id, createdAt, extra = {}) => ({ id, createdAt, expireAt: 0, state: 'ready', kind: 'renewal', targetHost: 'a.example', newSite: null, ...extra });

test('契約: 1 ページは 20 件。sweep 用の PRESENT_RECENT_LIMIT（5）は一覧の件数ではない・TTL の許す範囲は変えない', () => {
  assert.equal(PRESENT_RECENT_PAGE, 20);
  assert.equal(PRESENT_RECENT_LIMIT, 5);
  assert.deepEqual({ ...PRESENT_TTL_HOURS }, { min: 1, max: 72, recommended: 48 });
});

test('recentRuns: 期限なし（expireAt 0）は何件でも全部・新しい順・削除中だけ除く。古い期限付きの run は期限が過ぎれば除く', () => {
  const runs = Array.from({ length: 47 }, (_, i) => R(`r${i}`, 1000 + i));
  const out = recentRuns([...runs, R('del', 5000, { state: 'deleting' }), R('old', 1, { expireAt: 50 }), R('live', 2, { expireAt: 500 })], 100);
  assert.equal(out.length, 48, '47 + 期限内の 1 件');
  assert.equal(out[0].id, 'r46');
  assert.ok(!out.some((r) => r.id === 'del' || r.id === 'old'));
  assert.deepEqual(out.map((r) => r.createdAt), [...out.map((r) => r.createdAt)].sort((a, b) => b - a));
});

test('見本の通信口 listRecent: 1 ページ 20 件・after（最後の createdAt）で続きが読める', async () => {
  const port = createMockPresentPort({ delayMs: 0 });
  assert.equal(typeof port.listRecent, 'function');
  const first = await port.listRecent('u');
  assert.ok(first.length <= PRESENT_RECENT_PAGE);
  if (first.length) {
    const next = await port.listRecent('u', first[first.length - 1].createdAt);
    assert.ok(next.every((r) => r.createdAt < first[first.length - 1].createdAt));
  }
});

test('presentApi.listRecent は 1 ページの limit と startAfter（全件取得しない）', () => {
  const src = readFileSync(new URL('../../src/features/present/live/presentApi.ts', import.meta.url), 'utf8');
  assert.match(src, /limit\(PRESENT_RECENT_PAGE\)/);
  assert.match(src, /startAfter\(after\)/);
  assert.ok(!/PRESENT_RECENT_LIMIT/.test(src), '5 件の上限をもう使わない');
});

test('描画: 一覧の各行は「開く」と「削除」・続きがあれば「もっと見る」・削除に失敗したら出る・actions が無ければ「開く」だけ', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { IntroStep, DeleteDialogActions } = await importTsxSource('export { IntroStep, DeleteDialogActions } from "@/features/present/live/LiveSteps";');
  const noop = () => undefined;
  const recent = [R('a', 2000), R('b', 1000)];
  const base = { canCall: true, deletingId: null, error: null, hasMore: false, moreBusy: false, onMore: noop, onDelete: noop };
  const h = renderToStaticMarkup(createElement(IntroStep, { recent, disabled: false, onStart: noop, onOpen: noop, actions: base }));
  assert.equal((h.match(/>開く</g) ?? []).length, 2);
  assert.equal((h.match(new RegExp(`>${LIVE_TEXT.recentDelete}<`, 'g')) ?? []).length, 2, '各行に削除');
  assert.ok(!h.includes(LIVE_TEXT.recentMore), '続きが無ければ出さない');
  assert.ok(!/48時間|あと.*時間/.test(h), '期限の文言は出さない');
  const more = renderToStaticMarkup(createElement(IntroStep, { recent, disabled: false, onStart: noop, onOpen: noop, actions: { ...base, hasMore: true } }));
  assert.ok(more.includes(`>${LIVE_TEXT.recentMore}<`));
  const deleting = renderToStaticMarkup(createElement(IntroStep, { recent, disabled: false, onStart: noop, onOpen: noop, actions: { ...base, deletingId: 'a' } }));
  assert.equal((deleting.match(/disabled/g) ?? []).length >= 2, true, '削除中は他の削除も止める');
  const err = renderToStaticMarkup(createElement(IntroStep, { recent, disabled: false, onStart: noop, onOpen: noop, actions: { ...base, error: createElement('p', null, 'ERR-SHOWN') } }));
  assert.ok(err.includes('ERR-SHOWN'));
  const plain = renderToStaticMarkup(createElement(IntroStep, { recent, disabled: false, onStart: noop, onOpen: noop }));
  assert.ok(!plain.includes(`>${LIVE_TEXT.recentDelete}<`));

  // PDF の後の確認は「残しておく」が既定（初期フォーカス＝主ボタン）。削除は押したときだけ。PDF 前は今までどおり
  const done = renderToStaticMarkup(createElement(DeleteDialogActions, { pdfDone: true, busy: false, onClose: noop, onDelete: noop }));
  const keep = /<button[^>]*>[^<]*残しておく/.exec(done)?.[0] ?? '';
  const del = /<button[^>]*>[^<]*削除して終了/.exec(done)?.[0] ?? '';
  assert.ok(keep && /MuiButton-contained/.test(keep), '「残しておく」が主ボタン');
  assert.ok(del && /MuiButton-outlined/.test(del) && !/MuiButton-contained/.test(del), '削除は主ボタンではない');
  const before = renderToStaticMarkup(createElement(DeleteDialogActions, { pdfDone: false, busy: false, onClose: noop, onDelete: noop }));
  assert.ok(/MuiButton-contained[^>]*>[^<]*削除して終了/.test(before) || /<button[^>]*MuiButton-contained[^>]*>[^<]*削除して終了/.test(before), 'PDF 前（保存せず削除）は削除が主ボタンのまま');
  assert.match(LIVE_TEXT.deleteNote, /期限はありません/);
});

test('LiveSteps: PDF の後の確認の開閉は既定で削除しない（onClose=残す・Esc も同じ）／ 一覧の削除は確認ダイアログを通る', () => {
  const src = readFileSync(new URL('../../src/features/present/live/LiveSteps.tsx', import.meta.url), 'utf8');
  assert.match(src, /<Dialog open=\{open\} onClose=\{onClose\} aria-labelledby="live-delete-title">/, 'Esc・外側クリックは onClose（削除しない）');
  assert.match(src, /setTarget\(r\)/, '一覧の削除ボタンは確認を開く');
  assert.match(src, /actions\.onDelete\(r\)/, '確認の「削除」で初めて呼ぶ');
});

test('deploy 関門: PRESENT_RUN_TTL_HOURS は 1〜72 か none（期限なし）。TTL policy の確認は残す', () => {
  for (const [raw, v] of [['48', 48], ['none', 'none'], [' None ', 'none'], ['0', null], ['73', null], ['', null], [undefined, null], ['forever', null]]) assert.equal(parsePresentTtlHours(raw), v, String(raw));
  const src = readFileSync(new URL('../../scripts/deploy-firebase.mjs', import.meta.url), 'utf8');
  assert.match(src, /missingActiveTtlGroups\(/, '既存の run の TTL のため policy 5 件の確認は残す');
  assert.equal(typeof checkPresentGuard, 'function');
});

test('期限なしの一度きりの script: --project が必須・--apply が無ければ読むだけ・知らない引数は拒否', () => {
  assert.throws(() => parseArgs([]), /--project/);
  assert.throws(() => parseArgs(['--apply']), /--project/);
  assert.throws(() => parseArgs(['--project', '--apply']), /--project/);
  assert.throws(() => parseArgs(['--project', 'p', '--force']), /知らない引数/);
  assert.deepEqual(parseArgs(['--project', 'p']), { project: 'p', uid: null, apply: false });
  assert.deepEqual(parseArgs(['--project', 'p', '--uid', 'u1', '--apply']), { project: 'p', uid: 'u1', apply: true });
  const src = readFileSync(new URL('../../scripts/present-clear-expiry.mjs', import.meta.url), 'utf8');
  assert.match(src, /args\.apply \? db\.bulkWriter\(\) : null/, '書き込み口は --apply のときだけ');
});
