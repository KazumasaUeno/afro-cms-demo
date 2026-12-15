// 2026-12-15 ライブ提案 ④: 3 案それぞれの「なぜこのデザインにしたか」（brief.rationales。BRF-001@1.3.0）。
// 左の枠の「AI デザイナー」の吹き出し（案で切り替わる）・前の run は directions で代用・PDF の各案の説明の 2 段目
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importTsxSource } from './tsxBundle.mjs';
import { rationaleOf, buildPdfInput, RATIONALE_TITLE } from '../../src/features/present/live/presentLiveModel.ts';
import { presentPdfDescBlock, presentPdfLayout } from '../../src/features/present/live/pdf/presentPdfDoc.ts';

const noop = () => undefined;
const base = { by: 'u', expireAt: 9, attempt: 0, errorCode: null, execToken: null, leaseUntil: null, html: null, screenshot: null, checkStatus: 'ok', check: { reflects: 'ok', concerns: [], unknownFacts: [] } };
const V = (index, o = {}) => ({ ...base, index, status: 'ready', ...o });
const DIRS = ['今の面影を残して整える', '色を残して構成を変える', '大胆に変える'];
const WHYS = ['藍色と生成りを基調にした落ち着いた配色で、老舗らしい信頼感を伝えます。', '写真を大きく使い、店内の雰囲気が伝わる構成にしました。', '案3: 明るいオレンジと大きな見出しで、親しみやすさを大胆に打ち出しました。'];
const runOf = (brief) => ({ targetHost: 'ex.example', createdAt: 5, outline: { title: 'T', headings: [], nav: [], body: '' }, brief });

async function renderBA(run, chosen) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { BeforeAfterStep } = await importTsxSource('export { BeforeAfterStep } from "@/features/present/live/LiveSteps";');
  return renderToStaticMarkup(createElement(BeforeAfterStep, { run, beforeHtml: null, shots: {}, onChoose: noop, onSlides: noop, variants: [V(0), V(1), V(2)], chosen, ready: [0, 1, 2] }));
}
/** 吹き出しの塊（data-testid="ba-why" から、その後ろの Before の枠の中身の手前まで） */
const whyBlock = (html) => { const i = html.indexOf('data-testid="ba-why"'); return i < 0 ? null : html.slice(i, i + 4000).split('<iframe')[0]; };

test('rationaleOf: rationales[index] を優先・前の run は directions で代用・どちらも無ければ null', () => {
  assert.deepEqual(rationaleOf({ directions: DIRS, rationales: WHYS }, 0), { text: WHYS[0], fromDirection: false });
  assert.deepEqual(rationaleOf({ directions: DIRS, rationales: WHYS }, 2), { text: '明るいオレンジと大きな見出しで、親しみやすさを大胆に打ち出しました。', fromDirection: false }, '先頭の「案3:」は取る（画面が案N を付ける）');
  assert.deepEqual(rationaleOf({ directions: DIRS }, 1), { text: DIRS[1], fromDirection: true }, 'rationales の無い前の run');
  assert.deepEqual(rationaleOf({ directions: DIRS, rationales: ['', '  ', WHYS[2]] }, 0), { text: DIRS[0], fromDirection: true }, '空なら directions');
  assert.equal(rationaleOf({ directions: DIRS, rationales: WHYS }, null), null);
  assert.equal(rationaleOf(null, 0), null);
  assert.equal(rationaleOf({ directions: [], rationales: [] }, 0), null);
  assert.equal(rationaleOf({ directions: [1, 2, 3] }, 0), null, '文字以外は出さない');
});

test('④ 左の枠（新設）: コメントだけ。タブ・全画面・参考サイト一覧は出さない', async () => {
  const run = { ...runOf({ directions: DIRS, rationales: WHYS }), kind: 'new', newSite: { siteName: 'S', references: [{ url: 'https://ref.example/', title: 'R' }] } };
  const h = await renderBA(run, 0);
  assert.match(h, /data-testid="ba-why"/);
  assert.doesNotMatch(h, /ba-left-tabs/);
  assert.doesNotMatch(h, /参考サイトを全画面で見る/);
});

test('④ 左の枠（リニューアル）: コメント／ビフォーのタブ。既定はビフォー（コメントは隠れる）。コメントの無い run はタブ無し', async () => {
  const run = runOf({ directions: DIRS, rationales: WHYS });
  const h = await renderBA(run, 0);
  assert.match(h, /role="tablist"/);
  assert.match(h, /コメント/);
  assert.match(h, /ビフォー/);
  assert.match(h, /aria-selected="true"[^>]*id="ba-tab-before"|id="ba-tab-before"[^>]*aria-selected="true"/);
  assert.doesNotMatch(h, /data-testid="ba-why"/, '既定のビフォーではコメントを出さない');
  assert.match(h, /今のページを全画面で見る/);
  const old = await renderBA(runOf({ directions: DIRS }), 0);
  assert.doesNotMatch(old, /ba-left-tabs/);
});

test('④ 左の枠: 「AI デザイナー」の吹き出しに選んでいる案の理由（案で切り替わる）。改善ポイントは残る', async () => {
  const run = { ...runOf({ directions: DIRS, rationales: WHYS, mustKeep: ['営業時間'] }), kind: 'new', newSite: { siteName: 'S', references: [] } };
  const h0 = await renderBA(run, 0);
  const b0 = whyBlock(h0);
  assert.ok(b0, '吹き出しがある');
  assert.match(b0, /AI デザイナー/);
  assert.match(b0, /<svg[^>]*aria-hidden/, 'インライン SVG の顔（外部画像なし）');
  assert.doesNotMatch(b0, /<img/);
  assert.match(b0, new RegExp(`案1：${RATIONALE_TITLE}`));
  assert.ok(b0.includes(WHYS[0]));
  assert.match(b0, /role="note"/);
  assert.match(h0, /data-testid="ba-points"/, '「この案のポイント」は残す');
  const h2 = await renderBA(run, 2);
  const b2 = whyBlock(h2);
  assert.match(b2, new RegExp(`案3：${RATIONALE_TITLE}`));
  assert.ok(b2.includes('明るいオレンジと大きな見出しで'));
  assert.ok(!b2.includes(WHYS[0]));
});

test('④: rationales の無い前の run は吹き出しを出さない（directions は見出しの下に既に出ている＝説明は 1 回だけ）。brief が無くても出さない', async () => {
  const h = await renderBA(runOf({ directions: DIRS }), 1);
  assert.doesNotMatch(h, /data-testid="ba-why"/);
  assert.equal(h.split(DIRS[1]).length - 1, 1, 'directions は 1 回だけ');
  const none = await renderBA(runOf(null), 0);
  assert.doesNotMatch(none, /data-testid="ba-why"/);
});

test('PDF: rationales があれば各案の説明の 2 段目に「なぜこのデザインにしたか：…」。無い run は今までと同じ文', () => {
  const after = { beforeHtml: null, beforeImages: null, device: 'desktop' };
  const withWhy = buildPdfInput(runOf({ directions: DIRS, rationales: WHYS }), [V(0), V(1), V(2)], {}, after);
  assert.deepEqual(withWhy.variants.map((v) => v.description), [
    `${DIRS[0]}\n${RATIONALE_TITLE}：${WHYS[0]}`,
    `${DIRS[1]}\n${RATIONALE_TITLE}：${WHYS[1]}`,
    `${DIRS[2]}\n${RATIONALE_TITLE}：明るいオレンジと大きな見出しで、親しみやすさを大胆に打ち出しました。`,
  ]);
  const old = buildPdfInput(runOf({ directions: DIRS }), [V(0)], {}, after);
  assert.equal(old.variants[0].description, DIRS[0], '前の run は directions だけ（今までと同じ）');
  // 割り付け: 最大の長さ（説明 160 字 + 理由 160 字）でも After の最低の高さを残して全文が入る（両方の向き）
  const long = `${'あ'.repeat(160)}\n${RATIONALE_TITLE}：${'い'.repeat(160)}`;
  for (const device of ['mobile', 'desktop']) {
    const b = presentPdfDescBlock(long, presentPdfLayout(device), (s, fontMm) => [...s].length * fontMm);
    assert.ok(b, device);
    assert.equal(b.truncated, false, `${device}: 省略しない`);
    assert.equal(b.lines.join(''), long.replace('\n', ''), `${device}: 全文`);
  }
});
