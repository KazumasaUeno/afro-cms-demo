/**
 * dry run の Claude client（ネットワークなし・費用 0）。本番の client と同じ形 { create(req) → { message } } を返す。
 * 送られた要求（json_schema の enum と本文の <inventory> など）から形の正しい応答を組み、わざと揺らして全部の経路を通す:
 *  A1: 1 件目が今の順を守らない（補正）／mustKeep を欠く候補（不適合）／形の合わない候補（捨てる）／自由文の数字（捏造の検出）／max_tokens で止まる／HTTP 500
 *  A2: mustKeep を欠く plan（A-M3）／plan が足りない（invalid）／自由文の時刻（捏造の検出）
 * dry run の数字は評価に使わない。
 */
import { PROTAGONISTS, FV_COMPOSITIONS, SECTION_LAYOUTS, EMPHASIS } from './strategyCore.mjs';

const between = (text, tag) => {
  const m = new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(text);
  return m ? JSON.parse(m[1]) : null;
};
const rotate = (xs, n) => xs.map((_, i) => xs[(i + n) % xs.length]);

export function createDryClient() {
  let a1 = 0;
  let a2 = 0;
  const msg = (obj, req, out, stop = 'end_turn') => {
    const chars = req.system.map((s) => s.text).join('').length + String(req.messages[0].content).length;
    return {
      message: {
        stop_reason: stop,
        content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }],
        usage: { input_tokens: Math.round(chars * 0.55), output_tokens: out, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    };
  };
  return {
    async create(req) {
      await new Promise((r) => setTimeout(r, 2));
      const schema = req.output_config.format.schema;
      const text = String(req.messages[0].content);
      if (schema.properties.strategies) {
        const k = a1++;
        if (k === 9) throw Object.assign(new Error('mock overloaded'), { status: 500, error: { error: { type: 'api_error', message: 'mock overloaded' } } });
        if (k === 4) return msg('{"strategies":[', req, 4000, 'max_tokens');
        const inv = between(text, 'inventory');
        const cur = between(text, 'current_order');
        const ctas = between(text, 'ctas').map((c) => c.id);
        const ids = inv.map((x) => x.id);
        const must = inv.filter((x) => x.mustKeep).map((x) => x.id);
        const keep = [...cur, ...must.filter((x) => !cur.includes(x))];
        const strategies = [];
        strategies.push({ name: '今の順を保つ案', protagonist: 'facts', order: k % 5 === 2 ? [...keep].reverse() : keep, primaryCta: ctas[0], fvComposition: 'split', fitReason: '今の構成を保って読みやすくする', notExpress: '新しい装飾' });
        if (k % 3 === 0) {
          // 1 件目が他のどの案とも 2 軸以上同じ → free は 1 件目を選ばず、fixed ≠ free（A2 は 4 件を書く経路）
          const P = PROTAGONISTS;
          const F = FV_COMPOSITIONS;
          const c = ctas[0];
          const mk = (i, protagonist, fvComposition, order) => ({ name: `案の${'いろはにほ'[i]}`, protagonist, order, primaryCta: c, fvComposition, fitReason: '目的と読み手に合う', notExpress: '細かい説明' });
          strategies.push(mk(1, 'facts', F[0], rotate(ids, 1)), mk(2, P[0], 'split', rotate(ids, 2)), mk(3, P[1], F[2], strategies[0].order), mk(4, 'facts', 'split', rotate(ids, 3)), mk(5, 'facts', 'split', rotate(ids, 4)));
          return msg({ strategies }, req, 1800);
        }
        for (let i = 1; i < 6; i++) {
          let order = rotate(ids, i + k);
          if (k % 4 === 1 && i === 3) order = order.filter((x) => x !== must[0]);
          strategies.push({
            name: `案の${'いろはにほ'[i]}`,
            protagonist: PROTAGONISTS[(i + k) % PROTAGONISTS.length],
            order,
            primaryCta: ctas[i % ctas.length],
            fvComposition: FV_COMPOSITIONS[(i * 3 + k) % FV_COMPOSITIONS.length],
            fitReason: k % 6 === 3 && i <= 3 ? '満足度98%の声を前に出す' : '目的と読み手に合う',
            notExpress: '細かい説明',
          });
        }
        if (k % 7 === 5) strategies.push({ name: 'x' });
        return msg({ strategies }, req, 1800);
      }
      const k = a2++;
      const keys = schema.properties.plans.items.properties.key.enum;
      const strategies = between(text, 'strategies');
      const inv = between(text, 'inventory');
      const must = inv.filter((x) => x.mustKeep).map((x) => x.id);
      const plans = keys.map((key, pi) => {
        const s = strategies.find((x) => x.key === key);
        let order = [...s.order];
        if (k % 5 === 3 && pi === 0) order = order.filter((x) => x !== must[must.length - 1]);
        const sections = [];
        for (let i = 0; i < order.length; i++) {
          const includes = i === order.length - 2 ? [order[i + 1]] : [];
          sections.push({ item: order[i], includes, layout: SECTION_LAYOUTS[(i + pi + k) % SECTION_LAYOUTS.length], emphasis: EMPHASIS[(i + pi) % EMPHASIS.length] });
          if (includes.length) break;
        }
        return { key, message: k % 8 === 2 && pi === 0 ? '9:00から気軽に立ち寄れる' : '読み手が次の一歩を踏み出せるページ', impression: 'あたたかく信頼できる', notExpress: '誇張した言い回し', fvEmphasis: ['image', 'headline', 'cta', 'information'][(pi + k) % 4], sections };
      });
      if (k === 6) plans.pop();
      return msg({ plans }, req, 2600);
    },
  };
}
