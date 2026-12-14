// 案ごとのメモ（スタッフが書き、お客様ポータルにも出る）。純関数・demo の reducer・live のデータ層・お客様の表示の規則。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMemo, checkMemo, customerMemos, editDraft, finishSave, rebaseDrafts, memoDirty, memoLength, mergeOptimistic, normalizeMemo, runMemoSave, MEMO_MAX, MemoConflictError } from '../../src/features/design/designMemo.ts';
import { designCallableError, designMemoDoc, designMemoKey, designMemoReadable, DesignConflictError, EMPTY_DESIGN_MEMO } from '../../src/live/design.ts';
import { importTsxSource } from './tsxBundle.mjs';

// reducer・seed・描画は import.meta.env を使うので、バンドルして読む
const ENTRY = `
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeModeProvider } from '@/theme/ThemeMode';
import { DesignMemosForCustomer } from '@/features/portal/PortalApprovalParts';
import { DesignMemoPanel } from '@/features/design/DesignMemoPanel';
export { reducer } from '@/store/reducer';
export { createSeedState, isDemoState } from '@/store/seed';
const V = [{ id: 'minimal', label: 'Design A', name: 'ミニマル' }, { id: 'creative', label: 'Design B', name: 'クリエイティブ' }];
const bare = (h) => h.replace(/<style[\\s\\S]*?<\\/style>/g, '');
export const customerHtml = (memos, selected) => bare(renderToStaticMarkup(<ThemeModeProvider><DesignMemosForCustomer memos={memos} variants={V} selected={selected} /></ThemeModeProvider>));
export const panelHtml = (canEdit, notes) => bare(renderToStaticMarkup(<ThemeModeProvider><DesignMemoPanel variant="creative" variantName="クリエイティブ" memo={{ notes, canEdit, onSave: async () => {} }} /></ThemeModeProvider>));
`;
let mod;
async function load() {
  if (mod) return mod;
  mod = await importTsxSource(ENTRY);
  return mod;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('memo text: 保存する形（CRLF→LF・前後の空白を除く）・文字数・上限・見えない文字', () => {
  assert.equal(normalizeMemo('  a\r\nb \n'), 'a\nb');
  assert.equal(memoLength('  あ𠮷い  '), 3);
  assert.equal(checkMemo('x'.repeat(MEMO_MAX)), 'ok');
  assert.equal(checkMemo('x'.repeat(MEMO_MAX + 1)), 'too-long');
  assert.equal(checkMemo(`  ${'x'.repeat(MEMO_MAX)}  `), 'ok', '前後の空白は数えない');
  for (const bad of ['a\u202Eb', 'a\u200Bb', 'a\uFEFFb', 'a\u0000b', 'a\u0008b', 'a\u000Bb', 'a\u001Fb', 'a\u007Fb', 'a\u009Fb', 'a\u2028b', 'a\u2029b', 'a\u061Cb', 'a\u180Eb', 'a\u200Fb', 'a\u2060b', 'a\u2069b']) assert.equal(checkMemo(bad), 'invalid', JSON.stringify(bad));
  for (const ok of ['a\nb', 'a\tb', 'a\r\nb', 'a b', 'あ\u00A0い', 'a\u00A0b']) assert.equal(checkMemo(ok), 'ok', JSON.stringify(ok));
  assert.equal(applyMemo({}, 'minimal', 'a\u2028b').minimal, undefined, 'demo も同じ集合を拒否する');
  assert.equal(memoDirty(undefined, 'a'), false);
  assert.equal(memoDirty('a ', 'a'), false, '空白だけの違いは変更ではない');
  assert.equal(memoDirty('b', 'a'), true);
  assert.equal(memoDirty('', undefined), false);
  assert.equal(memoDirty('', 'a'), true, '空にして保存＝削除');
});

test('customerMemos: 空・空白だけの案は出さない・案の順', () => {
  assert.deepEqual(customerMemos(undefined), []);
  assert.deepEqual(customerMemos({ minimal: '', creative: '   ', premium: undefined }), []);
  assert.deepEqual(customerMemos({ premium: 'P', minimal: 'M' }).map((m) => m.id), ['minimal', 'premium']);
});

test('demo reducer: setDesignMemo は案ごとに保存・空で削除・承認の後も書ける・不正は無視', async () => {
  const { reducer, createSeedState } = await load();
  const s0 = createSeedState();
  const s1 = reducer(s0, { type: 'setDesignMemo', id: 'creative', text: '  色は青寄りです\r\n2行目 ' });
  assert.deepEqual(s1.design.memos, { creative: '色は青寄りです\n2行目' });
  const s2 = reducer(s1, { type: 'setDesignMemo', id: 'minimal', text: 'M' });
  assert.deepEqual(s2.design.memos, { creative: '色は青寄りです\n2行目', minimal: 'M' });
  const s3 = reducer(s2, { type: 'setDesignMemo', id: 'creative', text: '  ' });
  assert.deepEqual(s3.design.memos, { minimal: 'M' });
  const approved = { ...s0, design: { ...s0.design, approvedAt: '2026-11-01T00:00:00.000Z' } };
  assert.equal(reducer(approved, { type: 'setDesignMemo', id: 'premium', text: 'P' }).design.memos.premium, 'P');
  assert.equal(reducer(s1, { type: 'setDesignMemo', id: 'creative', text: 'x'.repeat(MEMO_MAX + 1) }), s1, '長すぎるのは変えない');
  assert.equal(reducer(s1, { type: 'setDesignMemo', id: 'evil', text: 'x' }), s1, '案以外のキーは受け付けない');
  assert.deepEqual(applyMemo(undefined, 'minimal', ''), {}, '空は何も足さない');
});

test('demo 保存データ: memos の無い古い状態もそのまま読める（STATE_VERSION は上げない）', async () => {
  const { createSeedState, isDemoState } = await load();
  const seed = createSeedState();
  const old = JSON.parse(JSON.stringify(seed));
  delete old.design.memos;
  assert.equal(isDemoState(old), true);
  assert.equal(old.design.memos, undefined);
  assert.equal(customerMemos(old.design.memos).length, 0);
  assert.equal(seed.design.memos, undefined, 'seed にも memos は無い（版を上げない）');
});

test('live データ層: メモ文書の読み取り・競合・入力エラー・読める条件', () => {
  assert.deepEqual(designMemoDoc(null), EMPTY_DESIGN_MEMO);
  assert.deepEqual(designMemoDoc({ notes: { minimal: 'a', creative: '', premium: 5, other: 'x' }, editSeq: 3 }), { notes: { minimal: 'a' }, editSeq: 3 });
  assert.equal(designMemoDoc({ notes: {}, editSeq: -1 }).editSeq, 0);
  const c = designCallableError({ code: 'functions/aborted' }, 'memo');
  assert.ok(c instanceof DesignConflictError);
  assert.match(c.message, /メモ/);
  assert.match(designCallableError({ code: 'invalid-argument', details: { field: 'text', code: 'too-long' } }, 'memo').message, /2000/);
  assert.match(designCallableError({ code: 'failed-precondition', details: { reason: 'archived' } }, 'memo').message, /アーカイブ/);
  assert.ok(new MemoConflictError('x') instanceof Error);
  assert.equal(designMemoReadable(null), false);
  assert.equal(designMemoReadable({ status: 'draft', revision: 2 }), false, '下書き（承認歴なし）は読めない');
  assert.equal(designMemoReadable({ status: 'draft', revision: 3, approvedRevision: 2 }), false, '下書き（承認歴あり）は版は読めてもメモは Rules で拒否される');
  assert.equal(designMemoReadable({ status: 'requested', revision: 1 }), true);
  assert.equal(designMemoReadable({ status: 'approved', revision: 1, approvedRevision: 1 }), true);
  assert.equal(designMemoReadable({ status: 'requested', revision: 0 }), false);
});

test('メモの購読の鍵（お客様）: 承認済み → 下書きに戻す（購読しない）→ 次の依頼で張り直す。担当は常に同じ鍵', () => {
  const keys = [
    { status: 'approved', revision: 2, approvedRevision: 2 },
    { status: 'draft', revision: 3, approvedRevision: 2 }, // 版は読めるがメモは読めない
    { status: 'draft', revision: 3, approvedRevision: 2 },
    { status: 'requested', revision: 3, approvedRevision: 2 },
    { status: 'approved', revision: 3, approvedRevision: 3 },
  ].map((s) => designMemoKey('p1', s, true));
  assert.equal(keys[0], 'dsm:p1:approved:2');
  assert.equal(keys[1], null);
  assert.equal(keys[2], null);
  assert.equal(keys[3], 'dsm:p1:requested:3', '下書き → 依頼中で購読が始まる（reload 不要）');
  assert.notEqual(keys[3], keys[0]);
  assert.notEqual(keys[4], keys[3], '依頼中 → 承認済みでも張り直す');
  assert.equal(designMemoKey('p1', null, true), null);
  assert.equal(designMemoKey(null, { status: 'requested', revision: 1 }, true), null);
  assert.equal(designMemoKey('p1', null, false), 'dsm:p1');
  assert.equal(designMemoKey('p1', { status: 'draft', revision: 1 }, false), 'dsm:p1');
});

test('read only (U10): saveDesignMemo を呼ぶ口は src/ に無い（サーバーは memo-readonly）。Firestore へ直接書かない。useLiveDesign にメモを混ぜない', () => {
  const s = read('src/live/repositories.tsx');
  assert.equal(s.includes('saveDesignMemo'), false);
  assert.equal(/saveMemo\b/.test(s), false);
  const a = s.indexOf('/* ---------- デザイン（');
  const b = s.indexOf('/* ---------- デザイン ここまで ---------- */');
  const sec = s.slice(a, b);
  for (const w of ['setDoc(', 'updateDoc(', 'runTransaction(', 'writeBatch(', 'addDoc(', 'deleteDoc(']) assert.equal(sec.includes(w), false, w);
  // useLiveDesign の本体（次の関数の前まで）にメモの購読が無い＝メモが読めなくても版の表示は消えない（impact G1）
  const i = sec.indexOf('export function useLiveDesign(');
  const body = sec.slice(i, sec.indexOf('export function useLiveDesignRequirements'));
  assert.equal(/design\/memo|designMemoRef|designMemoDoc/.test(body), false);
  assert.match(sec, /export function useLiveDesignMemo\(/);
});

test('お客様の表示: メモは読むだけ・テキストとして出す・denied は「メモなし」で版の表示を消さない', () => {
  const parts = read('src/features/portal/PortalApprovalParts.tsx');
  assert.equal(/dangerouslySetInnerHTML|linkify|innerHTML|<ReactMarkdown/.test(parts), false);
  assert.match(parts, /whiteSpace: 'pre-wrap'/);
  const live = read('src/live/pages/PortalApprovalPage.tsx');
  assert.match(live, /useLiveDesignMemo\(pid, \{ key: designMemoKey\(pid, dz\.summary, true\) \}\)/);
  // demo のポータルも依頼中・承認済みの間だけ出す
  assert.match(read('src/features/portal/PortalApprovalsPage.tsx'), /memos=\{state\.design\.approvedAt \|\| state\.approvalRequests\?\.design \? state\.design\.memos : undefined\}/);
  assert.match(live, /!memoQ\.denied && !memoQ\.error \? \{ memos/);
  // メモの失敗で LoadError にしない（デザインの error だけを見る）
  assert.equal(/memoQ\.(error|denied)[^\n]*LoadError/.test(live), false);
  // メモは PDF・プレゼン・LiveFrame・AI の入力に入れない
  for (const f of ['src/features/design/DeviceFrame.tsx', 'src/features/design/DeviceFrameView.tsx', 'src/features/design/DesignPreviewView.tsx']) assert.equal(/\bmemos?\b/i.test(read(f)), false, f);
  assert.equal(/\bmemos?\b/i.test(read('src/features/present/PresentPage.tsx')), false);
});

test('スタジアム: メモは承認済み（locked）でも隠さない・読むだけの経路がある', () => {
  const v = read('src/features/design/DesignStudioView.tsx');
  const line = v.split('\n').find((l) => l.includes('<DesignMemoPanel'));
  assert.ok(line, 'メモの欄がある');
  const panel = read('src/features/design/DesignMemoPanel.tsx');
  assert.match(panel, /canEdit/);
  assert.match(panel, /design-memo-readonly/);
  // メモの欄は locked の三項の外（案のプレビューの見出しにある）
  assert.equal(v.indexOf('<DesignMemoPanel') < v.indexOf('{/* 採用・構築 */}'), true);
});

test('お客様の表示（描画）: 空なら何も出さない・選んだ案のメモだけ・タグはテキストのまま', async () => {
  const { customerHtml } = await load();
  assert.equal(customerHtml(undefined, null), '');
  assert.equal(customerHtml({ minimal: '  ' }, null), '');
  const both = customerHtml({ minimal: 'M本文', creative: 'C本文' }, null);
  assert.ok(both.includes('M本文') && both.includes('C本文') && both.includes('アフロからのメモ'));
  const one = customerHtml({ minimal: 'M本文', creative: 'C本文' }, 'creative');
  assert.ok(one.includes('C本文') && !one.includes('M本文'));
  const evil = customerHtml({ minimal: '<script>alert(1)</script> <b>x</b> https://a.example\n2行目' }, null);
  assert.equal(evil.includes('<script>'), false);
  assert.ok(evil.includes('&lt;script&gt;'));
  assert.equal(evil.includes('<a '), false, 'リンクにしない');
});

test('スタッフの欄（描画）: 編集できる人は入力欄・カウンター・保存。読むだけの人は本文だけ（無ければ何も出さない）', async () => {
  const { panelHtml } = await load();
  const edit = panelHtml(true, { creative: '既存メモ' });
  assert.ok(edit.includes('メモ（お客様のポータルにも表示されます）'));
  assert.ok(edit.includes('<textarea'));
  assert.ok(edit.includes('4/2000'));
  assert.ok(edit.includes('保存'));
  const ro = panelHtml(false, { creative: '既存メモ' });
  assert.ok(ro.includes('既存メモ') && !ro.includes('<textarea') && !ro.includes('保存'));
  assert.equal(panelHtml(false, {}), '');
});

test('下書き: 基準の editSeq は入力を始めた時点の値のまま（別の人が先に保存しても最新に置き換わらない）', () => {
  let d = editDraft({}, 'minimal', 'a', 5);
  assert.equal(d.minimal.base, 5);
  d = editDraft(d, 'minimal', 'ab', 9); // その間に editSeq が 9 になった
  assert.equal(d.minimal.base, 5, '基準は変えない');
  assert.equal(d.minimal.gen, 2);
  d = editDraft(d, 'creative', 'c', 9);
  assert.equal(d.creative.base, 9, '別の案は自分の開始時点');
});

test('保存の完了は、保存を始めた時点の下書きのときだけ下書きを消す（非同期）', async () => {
  const sent = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const onSave = async (id, text, base) => { sent.push({ id, text, base }); await gate; return 7; };
  let drafts = editDraft({}, 'minimal', 'first ', 3);
  const started = drafts.minimal;
  const p = runMemoSave({ id: 'minimal', draft: started, saved: '', currentSeq: 3, rebase: false, unavailable: false, onSave });
  // 保存の途中で同じ案へ続きを打つ・別の案へ打つ
  drafts = editDraft(drafts, 'minimal', 'first second', 3);
  drafts = editDraft(drafts, 'creative', 'other', 3);
  release();
  const r = await p;
  assert.deepEqual(sent, [{ id: 'minimal', text: 'first', base: 3 }]);
  assert.deepEqual({ kind: r.kind, editSeq: r.editSeq, gen: r.gen }, { kind: 'saved', editSeq: 7, gen: started.gen });
  const after = finishSave(drafts, 'minimal', r.gen);
  assert.equal(after.minimal.text, 'first second', '保存中に打った文字は残る');
  assert.equal(after.creative.text, 'other', '別の案の下書きは残る');
  // 何も打っていなければ消える
  assert.equal(finishSave(editDraft({}, 'minimal', 'x', 0), 'minimal', 1).minimal, undefined);
});

test('保存: 競合は下書きの基準で送って検出・最新を見て保存し直すときだけ基準を更新・読めないときは送らない', async () => {
  const calls = [];
  const onSave = (fail) => async (id, text, base) => { calls.push(base); if (fail && base < 8) throw new MemoConflictError('先に保存されました'); return 9; };
  const draft = editDraft({}, 'premium', 'mine', 5).premium;
  // 別の人が editSeq 8 まで進めている。スナップショットは 8 だが、送るのは開始時点の 5
  const c = await runMemoSave({ id: 'premium', draft, saved: 'theirs', currentSeq: 8, rebase: false, unavailable: false, onSave: onSave(true) });
  assert.equal(c.kind, 'conflict');
  assert.deepEqual(calls, [5]);
  // 最新（8）を見てから保存し直す: 基準が 8 になる
  const ok = await runMemoSave({ id: 'premium', draft, saved: 'theirs', currentSeq: 8, rebase: true, unavailable: false, onSave: onSave(true) });
  assert.equal(ok.kind, 'saved');
  assert.deepEqual(calls, [5, 8]);
  // 読み込み失敗（unavailable）・変更なし・検査エラーは送らない
  const n = calls.length;
  assert.equal((await runMemoSave({ id: 'premium', draft, saved: '', currentSeq: 0, rebase: false, unavailable: true, onSave: onSave(false) })).kind, 'skipped');
  assert.equal((await runMemoSave({ id: 'premium', draft: { ...draft, text: 'mine' }, saved: 'mine', currentSeq: 8, rebase: false, unavailable: false, onSave: onSave(false) })).kind, 'skipped');
  assert.equal((await runMemoSave({ id: 'premium', draft: { ...draft, text: 'a\u202Eb' }, saved: '', currentSeq: 8, rebase: false, unavailable: false, onSave: onSave(false) })).kind, 'skipped');
  assert.equal(calls.length, n);
  // ほかのエラーは文言を返す
  const e = await runMemoSave({ id: 'premium', draft, saved: '', currentSeq: 0, rebase: false, unavailable: false, onSave: async () => { throw new Error('権限がありません'); } });
  assert.deepEqual({ kind: e.kind, message: e.message }, { kind: 'error', message: '権限がありません' });
});

test('続けて保存: 返った editSeq と本文を先に使う（自分の保存で競合しない・古い本文を出さない）。サーバーが追いついたら捨てる', () => {
  const server = { notes: { minimal: 'old' }, editSeq: 4 };
  const opt = { editSeq: 5, notes: { minimal: 'new' } };
  assert.deepEqual(mergeOptimistic(server, opt), { notes: { minimal: 'new' }, editSeq: 5 });
  assert.deepEqual(mergeOptimistic({ notes: { minimal: 'new' }, editSeq: 5 }, opt), { notes: { minimal: 'new' }, editSeq: 5 });
  assert.deepEqual(mergeOptimistic({ notes: { minimal: 'theirs' }, editSeq: 6 }, opt), { notes: { minimal: 'theirs' }, editSeq: 6 }, '別の人の新しい保存を隠さない');
  assert.deepEqual(mergeOptimistic(server, null), server);
});

/** パネルと同じ手順（保存 → 完了で finishSave → rebaseDrafts）を、サーバー役の onSave と一緒に動かす */
function simulate(serverSeq) {
  const st = { drafts: {}, server: serverSeq, conflicts: 0 };
  const onSave = async (id, text, base) => {
    if (base !== st.server) throw new MemoConflictError('conflict');
    st.server += 1;
    return st.server;
  };
  const save = async (id, rebase = false) => {
    const sent = st.drafts[id];
    const r = await runMemoSave({ id, draft: sent, saved: '', currentSeq: st.server, rebase, unavailable: false, onSave });
    if (r.kind === 'saved') st.drafts = rebaseDrafts(finishSave(st.drafts, id, sent.gen), r.base, r.editSeq, id);
    if (r.kind === 'conflict') st.conflicts += 1;
    return r;
  };
  return { st, save };
}

test('自分の保存で競合しない: 保存中に打った続きの 2 回目の保存・別の案の下書きの保存が通る', async () => {
  const { st, save } = simulate(4);
  st.drafts = editDraft(st.drafts, 'minimal', 'a', 4);
  const p = save('minimal');
  st.drafts = editDraft(st.drafts, 'minimal', 'ab', 4); // 保存中に続きを打つ（基準 4）
  st.drafts = editDraft(st.drafts, 'creative', 'c', 4); // 別の案（基準 4）
  assert.equal((await p).kind, 'saved');
  assert.equal(st.drafts.minimal.base, 5);
  assert.equal(st.drafts.creative.base, 5);
  assert.equal((await save('minimal')).kind, 'saved', '続きの保存');
  assert.equal(st.drafts.creative.base, 6);
  assert.equal((await save('creative')).kind, 'saved', '別の案の保存');
  assert.equal(st.conflicts, 0);
});

test('本当の競合は競合のまま: 間に別の人が保存した（E > B + 1）なら残りの下書きの基準は進めない', async () => {
  const st = editDraft({ }, 'creative', 'c', 4);
  assert.deepEqual(rebaseDrafts(st, 4, 6), st);
  assert.deepEqual(rebaseDrafts(st, 4, null), st);
  // 別の人が先に保存して 5 → 自分の下書きの基準 4 は古いので競合し、基準は勝手に進まない
  const { st: s, save } = simulate(5);
  s.drafts = editDraft(s.drafts, 'minimal', 'a', 4);
  s.drafts = editDraft(s.drafts, 'creative', 'c', 4);
  assert.equal((await save('minimal')).kind, 'conflict');
  assert.equal(s.drafts.creative.base, 4);
  assert.equal((await save('creative')).kind, 'conflict', '別の案も古い基準のまま競合する');
  assert.equal(s.conflicts, 2);
  // 競合を見て保存し直す（rebase）と通る
  assert.equal((await save('minimal', true)).kind, 'saved');
});

test('競合の表示中は、続けて打っても保存は最新へ基準を更新する（最新の値が欄の下に出ているため。仕様）', async () => {
  const calls = [];
  const onSave = async (id, text, base) => { calls.push(base); return base + 1; };
  let d = editDraft({}, 'minimal', 'mine', 3);
  d = editDraft(d, 'minimal', 'mine, edited after seeing the latest', 3); // 競合の表示中に打ち足す（基準 3 のまま）
  await runMemoSave({ id: 'minimal', draft: d.minimal, saved: 'theirs', currentSeq: 8, rebase: true, unavailable: false, onSave });
  assert.deepEqual(calls, [8]);
});

test('競合 → 保存し直し（途中で続きを打つ）→ 次の保存が通る（保存した案の続きの基準も進む）', async () => {
  const { st, save } = simulate(8); // 別の人が 8 まで進めた
  st.drafts = editDraft(st.drafts, 'minimal', 'mine', 3); // 基準 3 で入力を始めた
  assert.equal((await save('minimal')).kind, 'conflict');
  const p = save('minimal', true); // 最新（8）を見て保存し直す
  st.drafts = editDraft(st.drafts, 'minimal', 'mine plus', 3); // 保存中に続きを打つ（基準は 3 のまま）
  assert.equal((await p).kind, 'saved');
  assert.equal(st.drafts.minimal.base, 9, '続きの基準も保存した 9 へ');
  assert.equal((await save('minimal')).kind, 'saved');
  assert.equal(st.conflicts, 1);
  // E > B + 1 では保存した案の下書きも進めない
  assert.equal(rebaseDrafts(editDraft({}, 'minimal', 'x', 3), 8, 10, 'minimal').minimal.base, 3);
});
