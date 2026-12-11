// 案ごとのメモ（スタッフが書き、お客様ポータルにも出る）。純関数・demo の reducer・live のデータ層・お客様の表示の規則。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMemo, checkMemo, customerMemos, memoDirty, memoLength, normalizeMemo, MEMO_MAX, MemoConflictError } from '../../src/features/design/designMemo.ts';
import { designCallableError, designMemoDoc, designMemoReadable, DesignConflictError, EMPTY_DESIGN_MEMO } from '../../src/live/design.ts';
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
  for (const bad of ['a\u202Eb', 'a\u200Bb', 'a\uFEFFb']) assert.equal(checkMemo(bad), 'invalid');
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
  assert.equal(designMemoReadable({ status: 'requested', revision: 1 }), true);
  assert.equal(designMemoReadable({ status: 'approved', revision: 1, approvedRevision: 1 }), true);
});

test('callable only: saveDesignMemo は callable の名前で呼び、Firestore へ直接書かない。useLiveDesign にメモを混ぜない', () => {
  const s = read('src/live/repositories.tsx');
  assert.ok(s.includes("'saveDesignMemo'"));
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
  assert.match(live, /useLiveDesignMemo\(pid, \{ enabled: designMemoReadable\(dz\.summary\) \}\)/);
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
