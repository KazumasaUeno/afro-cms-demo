// 0.63.0 ライブ提案の新設サイトの契約（docs/design/PLAN_0.63.0_NEW_SITE.md §4.1・§7・AC2〜AC4・AC7・AC12）。
// 実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENT_QUESTIONS, PRESENT_SITE_TYPES, PRESENT_LEGACY_SITE_TYPES, PRESENT_SITE_TYPE_LABELS, isPresentSiteType, isPresentNewSiteType, PRESENT_NEW_SITE_LIMITS, PRESENT_ERROR_MESSAGES, PRESENT_D2_NO_STYLE_NOTE,
  validateNewSiteInput, isStartPresentRunInput, presentQuestionsFor, presentRunKind, validateAnswers, presentReferenceUrl,
  isPresentStartStepError, isPresentUrlError, presentErrorMessage,
} from '../../src/shared/ai/presentContract.ts';

const INFO = '保育士の求人です。月給と勤務時間を載せたい'; // 20 字以上
/** 参考は 3 件ちょうど（2026-12-08 ユーザー指示）。足りない分は別ホストで埋める */
const refs = (...xs) => [...xs, 'https://r2.example/', 'https://r3.example/', 'https://r4.example/'].slice(0, 3);
const base = (o = {}) => ({ siteType: 'recruit', references: refs('https://example.jp/'), info: INFO, ...o });
const reason = (v) => {
  const r = validateNewSiteInput(v);
  assert.equal(r.ok, false);
  return r.reason;
};

test('validateNewSiteInput: 正常・正規化（href・trim・改行とタブ）', () => {
  const r = validateNewSiteInput(base({ references: ['  https://Example.JP  ', 'http://a.example.com/x?q=1#f', 'https://r3.example/'], info: `  ${INFO}\r\n2行目\tタブ  ` }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.references, ['https://example.jp/', 'http://a.example.com/x?q=1#f', 'https://r3.example/']);
  assert.equal(r.value.info, `${INFO}\n2行目 タブ`);
  assert.equal(r.value.siteType, 'recruit');
});

test('validateNewSiteInput: 種類', () => {
  // 2026-12-15 ユーザー決定: 選べるのは 5 つ（並びも画面の順）。brand・store は旧い run を読むためだけ
  assert.deepEqual([...PRESENT_SITE_TYPES], ['corporate', 'recruit', 'product', 'ir', 'other']);
  assert.deepEqual(PRESENT_SITE_TYPES.map((t) => PRESENT_SITE_TYPE_LABELS[t]), ['コーポレート', '採用', '製品・サービス・ブランド', 'IR', 'その他']);
  assert.deepEqual([...PRESENT_LEGACY_SITE_TYPES], ['brand', 'store']);
  assert.equal(PRESENT_SITE_TYPE_LABELS.brand, 'ブランド・会社紹介');
  assert.equal(PRESENT_SITE_TYPE_LABELS.store, '店舗・施設');
  for (const t of PRESENT_SITE_TYPES) assert.equal(validateNewSiteInput(base({ siteType: t })).ok, true);
  for (const t of PRESENT_LEGACY_SITE_TYPES) {
    assert.equal(reason(base({ siteType: t })), 'site-type', `旧い種類 ${t} は新しい入力では受け付けない`);
    assert.equal(isPresentSiteType(t), true, '保存済みの run は読める');
    assert.equal(isPresentNewSiteType(t), false);
  }
  assert.equal(reason(base({ siteType: 'blog' })), 'site-type');
  assert.equal(reason(base({ siteType: undefined })), 'site-type');
});

test('validateNewSiteInput: info の境界（trim 後のコードポイント 19/20/4000/4001・空白だけ・制御文字）', () => {
  const { infoMin, infoMax } = PRESENT_NEW_SITE_LIMITS;
  assert.equal(infoMin, 20);
  assert.equal(infoMax, 4000);
  assert.equal(reason(base({ info: 'あ'.repeat(19) })), 'info-length');
  assert.equal(validateNewSiteInput(base({ info: 'あ'.repeat(20) })).ok, true);
  assert.equal(validateNewSiteInput(base({ info: `  ${'あ'.repeat(20)}  ` })).ok, true);
  assert.equal(validateNewSiteInput(base({ info: 'あ'.repeat(4000) })).ok, true);
  assert.equal(reason(base({ info: 'あ'.repeat(4001) })), 'info-length');
  // サロゲートペア（絵文字）は 1 字と数える
  assert.equal(validateNewSiteInput(base({ info: '😀'.repeat(4000) })).ok, true);
  assert.equal(reason(base({ info: '😀'.repeat(4001) })), 'info-length');
  assert.equal(reason(base({ info: ' \n\t '.repeat(30) })), 'info-length');
  assert.equal(reason(base({ info: `${INFO}\u0007` })), 'control-char');
  assert.equal(reason(base({ info: `${INFO}‮` })), 'control-char');
  // ゼロ幅・行区切り・BOM も拒否（SEC L-1。追加情報だけ）
  for (const ch of ['​', '‏', '؜', ' ', ' ', '﻿']) assert.equal(reason(base({ info: `${INFO}${ch}${INFO}` })), 'control-char', ch.codePointAt(0).toString(16));
  assert.equal(reason(base({ info: 1 })), 'shape');
});

test('validateNewSiteInput: references 0/1/2/3/4（3 件ちょうど）・重複（大文字のホスト・末尾 /）・javascript: 拒否・2,048 字', () => {
  assert.equal(reason(base({ references: [] })), 'refs-count');
  assert.equal(reason(base({ references: ['https://a.jp/'] })), 'refs-count');
  assert.equal(reason(base({ references: ['https://a.jp/', 'https://b.jp/'] })), 'refs-count');
  assert.equal(validateNewSiteInput(base({ references: ['https://a.jp/', 'https://b.jp/', 'https://c.jp/'] })).ok, true);
  assert.equal(reason(base({ references: ['https://a.jp/', 'https://b.jp/', 'https://c.jp/', 'https://d.jp/'] })), 'refs-count');
  assert.equal(reason(base({ references: refs('https://EXAMPLE.jp', 'https://example.jp/') })), 'url-duplicate');
  // 認証情報・ポート指定は送る前に拒否（SEC L-3）
  assert.equal(reason(base({ references: refs('https://user:pw@a.jp/') })), 'url-invalid');
  assert.equal(reason(base({ references: refs('https://a.jp:8443/') })), 'url-invalid');
  assert.equal(reason(base({ references: refs('javascript:alert(1)') })), 'url-invalid');
  assert.equal(reason(base({ references: refs('ftp://a.jp/') })), 'url-invalid');
  assert.equal(reason(base({ references: refs('data:text/html,x') })), 'url-invalid');
  assert.equal(reason(base({ references: refs('example.jp') })), 'url-invalid');
  assert.equal(reason(base({ references: refs('') })), 'url-invalid');
  const long = (n) => `https://a.jp/${'x'.repeat(n - 'https://a.jp/'.length)}`;
  assert.equal(validateNewSiteInput(base({ references: refs(long(2048)) })).ok, true);
  assert.equal(reason(base({ references: refs(long(2049)) })), 'url-invalid');
  assert.equal(reason(base({ references: 'https://a.jp/' })), 'shape');
  assert.equal(reason(base({ references: refs(1) })), 'shape');
});

test('validateNewSiteInput: 形（知らないキー・配列・null）', () => {
  assert.equal(reason(null), 'shape');
  assert.equal(reason([]), 'shape');
  assert.equal(reason({ ...base(), extra: 1 }), 'shape');
});

test('presentReferenceUrl: origin + pathname だけ（query・fragment・userinfo を落とす）', () => {
  assert.deepEqual(presentReferenceUrl('https://user:pw@Example.jp/a/b?q=1#x'), { host: 'example.jp', url: 'https://example.jp/a/b' });
  assert.equal(presentReferenceUrl('javascript:alert(1)'), null);
  assert.equal(presentReferenceUrl('not a url'), null);
});

test('isStartPresentRunInput: newSite は url===null のときだけ・知らないキーは拒否', () => {
  const id = 'req_12345678';
  assert.equal(isStartPresentRunInput({ requestId: id, url: null, newSite: base() }), true);
  assert.equal(isStartPresentRunInput({ requestId: id, url: 'https://a.jp/', newSite: base() }), false);
  assert.equal(isStartPresentRunInput({ requestId: id, url: null, newSite: null }), false);
  assert.equal(isStartPresentRunInput({ requestId: id, url: null, newSite: 'x' }), false);
  assert.equal(isStartPresentRunInput({ requestId: id, url: null, extra: 1 }), false);
  assert.equal(isStartPresentRunInput({ requestId: id, url: 'https://a.jp/', extra: 1 }), false);
  // 今まで通り（url だけ・url null・newSite なし）
  assert.equal(isStartPresentRunInput({ requestId: id, url: 'https://a.jp/' }), true);
  assert.equal(isStartPresentRunInput({ requestId: id, url: null }), true);
});

test('presentRunKind: new 以外は renewal（無い・知らない値・null）', () => {
  assert.equal(presentRunKind({ kind: 'new' }), 'new');
  assert.equal(presentRunKind({ kind: 'renewal' }), 'renewal');
  assert.equal(presentRunKind({}), 'renewal');
  assert.equal(presentRunKind({ kind: 'NEW' }), 'renewal');
  assert.equal(presentRunKind(null), 'renewal');
  assert.equal(presentRunKind(undefined), 'renewal');
});

test('presentQuestionsFor: renewal は同じ参照・new は r1 の文言・r2 と d2 の文言と選択肢だけ違う（ID・順番・数は同じ）', () => {
  assert.equal(presentQuestionsFor('renewal'), PRESENT_QUESTIONS);
  const nq = presentQuestionsFor('new');
  assert.notEqual(nq, PRESENT_QUESTIONS);
  assert.deepEqual(nq.map((q) => q.id), PRESENT_QUESTIONS.map((q) => q.id));
  for (const [i, q] of nq.entries()) {
    const r = PRESENT_QUESTIONS[i];
    assert.equal(q.kind, r.kind);
    assert.equal(q.group, r.group);
    assert.equal(q.maxSelect, r.maxSelect);
    assert.equal(q.required, r.required);
    if (q.id !== 'r1-action' && q.id !== 'r2-pain' && q.id !== 'd2-color') assert.equal(q, r, q.id);
  }
  // r1 は文言だけ（「このページ」→「新しいサイト」）。選択肢は同じ
  const r1 = nq.find((q) => q.id === 'r1-action');
  assert.equal(r1.text, '新しいサイトで一番増やしたい行動は？');
  assert.deepEqual(r1.options, PRESENT_QUESTIONS.find((q) => q.id === 'r1-action').options);
  const r2 = nq.find((q) => q.id === 'r2-pain');
  assert.deepEqual(r2.options.map((o) => o.id), ['awareness', 'more-actions', 'trust', 'mobile', 'other']);
  assert.deepEqual(r2.options.map((o) => o.label), ['知ってもらいたい', '応募・問い合わせを増やしたい', '信頼を伝えたい', 'スマホで見やすく', 'その他']);
  const d2 = nq.find((q) => q.id === 'd2-color');
  assert.equal(d2.text, '参考サイトの色に寄せますか？');
  assert.deepEqual(d2.options, [{ id: 'keep', label: '寄せる' }, { id: 'change', label: '新しく決める' }]);
  assert.ok(PRESENT_D2_NO_STYLE_NOTE.includes('参考サイトから色を読み取れなかった'));
  // 元の設問は変わっていない
  assert.equal(PRESENT_QUESTIONS.find((q) => q.id === 'd2-color').text, '今の色を残しますか？');
});

test('validateAnswers(kind): 新設の r2 の選択肢は new だけで通る（既定は renewal）', () => {
  const minimal = (kind) => Object.fromEntries(presentQuestionsFor(kind).filter((q) => q.required).map((q) => [q.id, { choices: [q.options[0].id] }]));
  const n = minimal('new');
  assert.deepEqual(n['r2-pain'], { choices: ['awareness'] });
  assert.equal(validateAnswers(n, 'new').ok, true);
  const r = validateAnswers(n);
  assert.equal(r.ok, false);
  assert.equal(r.qid, 'r2-pain');
  assert.equal(r.reason, 'unknown-choice');
  assert.equal(validateAnswers(n, 'renewal').ok, false);
  assert.equal(validateAnswers(minimal('renewal')).ok, true);
  const rn = validateAnswers(minimal('renewal'), 'new');
  assert.equal(rn.ok, false);
  assert.equal(rn.qid, 'r2-pain');
  // 共通の id（mobile・other）は両方で通る・順は定義の順に
  assert.deepEqual(validateAnswers({ ...n, 'r2-pain': { choices: ['other', 'mobile', 'trust'] } }, 'new').answers['r2-pain'].choices, ['trust', 'mobile', 'other']);
});

test('refs-unreachable: 文言・①に留まる（URL のエラーではない）', () => {
  assert.equal(PRESENT_ERROR_MESSAGES['refs-unreachable'], '参考サイトを読み込めませんでした。URL を確認するか、別のサイトを入れてください');
  assert.equal(presentErrorMessage('refs-unreachable'), PRESENT_ERROR_MESSAGES['refs-unreachable']);
  assert.equal(isPresentStartStepError('refs-unreachable'), true);
  assert.equal(isPresentStartStepError('url-timeout'), true);
  assert.equal(isPresentStartStepError('brief-failed'), false);
  assert.equal(isPresentUrlError('refs-unreachable'), false);
});
