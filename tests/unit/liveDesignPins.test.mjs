// live のピン（src/live/designPins.ts・repositories.tsx・各ページ）。PLAN_DESIGN_PINS §5 U5・§6 Unit liveDesignPins。U5 が入るまで赤。
// 契約で決まっている名前だけを見る: `pinCallableError`（U5）・購読のキー `${pid}:${status}:${revision}`・`useLiveDesignPins` / `useLiveDesignPinRevs` / `useDesignPinActions`・orderBy を付けない。
// 想定 API（UT が決めた。U5 が違う名前にするなら UT へ差し戻して合わせる）: designPins.ts が export する
//   pinCallableError(e) → Error（文言は利用者向け。コードをそのまま出さない）
//   pinSubscriptionKey({ projectId, status, revision }) → `${projectId}:${status}:${revision}`
// canWrite の計算（admin・担当の開発者（所属を問わない）・requested/approved のお客様）・OP-7・AC-PIN-22/26 のモデル部分は、U5 の export 名が決まってから足す（今は UNKNOWN）
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/liveDesignPins.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { designCallableError } from '../../src/live/design.ts';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const GENERIC_STATE = designCallableError({ code: 'failed-precondition', details: { reason: 'state' } }).message;
const AI_TEXT = designCallableError({ code: 'resource-exhausted' }).message;

test('AI の resource-exhausted の文言は変えない（pinCallableError で分ける。designCallableError は不変）', () => {
  assert.match(AI_TEXT, /AI の利用回数/);
});

test('pinCallableError: pin-limit / pin-limit-key / rate はそれぞれピンの文言（AI の文言・汎用文にならない。コードを出さない）', async () => {
  const { pinCallableError } = await import('../../src/live/designPins.ts');
  assert.equal(typeof pinCallableError, 'function');
  const msgs = ['pin-limit', 'pin-limit-key', 'rate'].map((reason) => pinCallableError({ code: 'resource-exhausted', details: { reason } }).message);
  assert.equal(new Set(msgs).size, 3, '3 つの理由は別の文言');
  for (const m of msgs) {
    assert.notEqual(m, AI_TEXT, 'AI の文言にならない');
    assert.doesNotMatch(m, /AI/);
    assert.doesNotMatch(m, /[a-z]+-[a-z]+/, 'コードをそのまま出さない');
    assert.ok(m.length > 5);
  }
  assert.notEqual(pinCallableError({ code: 'resource-exhausted' }).message, AI_TEXT, '理由が無くても AI の文言にしない');
});

test('pinCallableError: version-changed・not-found・state・archived は利用者向けの文言。それ以外は designCallableError に渡す', async () => {
  const { pinCallableError } = await import('../../src/live/designPins.ts');
  const vc = pinCallableError({ code: 'failed-precondition', details: { reason: 'version-changed' } }).message;
  assert.notEqual(vc, GENERIC_STATE);
  assert.doesNotMatch(vc, /[a-z]+-[a-z]+/);
  const nf = pinCallableError({ code: 'not-found' }).message;
  assert.ok(nf.length > 5 && !/not-found/.test(nf));
  assert.notEqual(nf, vc);
  assert.notEqual(pinCallableError({ code: 'failed-precondition', details: { reason: 'archived' } }).message, GENERIC_STATE);
  for (const e of [{ code: 'unavailable' }, { code: 'permission-denied' }, { code: 'invalid-argument', details: { field: 'text', code: 'too-long' } }, { code: 'aborted', details: { reason: 'conflict' } }, { code: 'failed-precondition', details: { reason: 'state' } }]) {
    assert.equal(pinCallableError(e).message, designCallableError(e).message, JSON.stringify(e));
  }
});

test('購読の張り直しのキーは `${pid}:${status}:${revision}`（status だけ変わっても張り直す。impact h）', async () => {
  const { pinSubscriptionKey } = await import('../../src/live/designPins.ts');
  assert.equal(pinSubscriptionKey({ projectId: 'p1', status: 'requested', revision: 2 }), 'p1:requested:2');
  assert.notEqual(pinSubscriptionKey({ projectId: 'p1', status: 'requested', revision: 2 }), pinSubscriptionKey({ projectId: 'p1', status: 'approved', revision: 2 }));
  assert.notEqual(pinSubscriptionKey({ projectId: 'p1', status: 'requested', revision: 2 }), pinSubscriptionKey({ projectId: 'p1', status: 'requested', revision: 3 }));
  assert.notEqual(pinSubscriptionKey({ projectId: 'p1', status: 'requested', revision: 2 }), pinSubscriptionKey({ projectId: 'p2', status: 'requested', revision: 2 }));
});

test('live のピン層の静的な形: 型ガードを通す・orderBy を付けない・今の版は onSnapshot・前の版は getDocs（開いたときだけ）・版の条件をクエリに含める', () => {
  const src = code('src/live/designPins.ts');
  assert.match(src, /pinDocOf/, '読んだ文書は型ガード（MUST-X2）');
  assert.match(src, /pinRevDocOf/);
  assert.doesNotMatch(src + code('src/live/repositories.tsx').match(/useLiveDesignPins[\s\S]{0,3000}/)?.[0], /orderBy/, '並びはクライアントで pinNo（複合 Index を作らない）');
  const repo = code('src/live/repositories.tsx');
  for (const name of ['useLiveDesignPins', 'useLiveDesignPinRevs', 'useDesignPinActions']) assert.match(repo, new RegExp(name), name);
  assert.match(src + repo, /where\(\s*['"]revision['"]/, 'お客様の list は revision の条件を含める（Rules）');
  assert.match(src + repo, /designPins/);
  assert.match(src + repo, /designPinRevs/);
  assert.doesNotMatch(src + repo, /designPinEvents|designPinRate/, '記録・回数の文書をクライアントが読まない');
});

test('U-03: /design-preview のピンの購読は previewProjectToRead の pid だけ・permission-denied は版と同じ notFound に寄せる（MUST-V1）', () => {
  const page = code('src/live/pages/LiveDesignPreviewPage.tsx');
  assert.match(page, /previewProjectToRead/);
  assert.match(page, /[Pp]in/, 'ピンの binding を渡している');
  const pinUse = [...page.matchAll(/useLiveDesignPin\w*\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(pinUse.length >= 1, 'ピンの購読を使っている');
  for (const arg of pinUse) assert.doesNotMatch(arg, /searchParams|params\.get|location|useParams/, `URL の値を直接購読に使わない: ${arg}`);
});

test('PRECONDITION_TEXT に version-changed（CR-2。liveDesign.test.mjs の一覧と対）', () => {
  assert.match(read('src/live/design.ts'), /'version-changed'\s*:/);
});

test('live 画面のピンの canWrite は「admin・担当の開発者（所属を問わない）・requested/approved のお客様」（UD-9）: 協力会社を隠す条件を足していない', () => {
  const page = code('src/live/pages/LiveDesignStudioPage.tsx');
  const pinPart = page.match(/[Pp]in[\s\S]{0,1200}/g)?.join('\n') ?? '';
  assert.ok(pinPart.length > 0, 'ピンの binding を組んでいる（U5）');
  assert.doesNotMatch(pinPart, /affiliation|partner|internal(?!Dev)/i, 'ピンの canWrite に所属の条件を入れない');
  assert.match(code('src/live/designPins.ts'), /canWrite/);
});
