// U-AI テスト共通部。ネットワークを使わない（fetch は呼ばれたら落ちる）。
import assert from 'node:assert/strict';

export const AI_IDS = ['A-S1', 'A-S2', 'A-F1', 'A-F2', 'A-C1', 'A-C2', 'A-N1', 'A-N2', 'A-N3', 'A-T1', 'A-T2'];
export const CATEGORIES = ['seo', 'firstView', 'conversion', 'content', 'design', 'mobile', 'speed', 'trust'];

export const PAGES = [
  { pageKey: 'p0', text: 'ようこそ。当院は渋谷駅前の歯科医院です。ご予約はお電話からどうぞ。診療時間は９時から１８時までです。' },
  { pageKey: 'p1', text: '料金表\n 初診料 は 3,000円 です。' },
];
export const RULES = [
  { id: 'R-S2', ok: false, display: '無し' },
  { id: 'R-M2', ok: true, display: '約 1.2MB' },
  { id: 'R-P1', ok: false, display: '1850ms' },
  { id: 'R-S1', ok: true, display: '24字' },
];
export const CTX = { pages: PAGES, ruleResults: RULES };

export function baseRaw(over = {}) {
  const items = AI_IDS.map((id) => ({ id, verdict: 'unknown', evidence: [], note: '判断できません' }));
  const set = (id, o) => Object.assign(items.find((i) => i.id === id), o);
  set('A-S1', { verdict: 'good', evidence: [{ pageKey: 'p0', quote: '当院は渋谷駅前の歯科医院です' }], note: '主題が一致' });
  set('A-F1', { verdict: 'partial', evidence: [{ pageKey: 'p0', quote: 'ご予約はお電話からどうぞ' }], note: '冒頭が弱い' });
  set('A-C1', { verdict: 'poor', evidence: [{ pageKey: 'p1', quote: '初診料 は 3,000円 です' }], note: '行動を促す文言が無い' });
  return {
    summary: '全体として基本は整っています。',
    items,
    findings: [{ categoryId: 'seo', title: '説明文が無い', detail: 'meta description がありません。', basedOn: ['R-S2'] }],
    proposals: [
      { categoryId: 'seo', title: '説明文を足す', detail: '120字ほどの説明文を追加します。', priority: 'high', effort: 'S', basedOn: ['R-S2'] },
    ],
    ...over,
  };
}

/** fetch が呼ばれたらテスト失敗（ネットワーク禁止） */
export function banNetwork() {
  const orig = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network is forbidden in tests'); };
  return () => { globalThis.fetch = orig; };
}
export const deep = (o) => JSON.parse(JSON.stringify(o));
export { assert };
