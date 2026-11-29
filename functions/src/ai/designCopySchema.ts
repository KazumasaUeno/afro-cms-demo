/**
 * デザインの AI 文言の構造化出力（output_config.format: json_schema）と、受け側の形の検査（LIVE_DESIGN_AI.md §3.1・§3.3 ①）。
 * - additionalProperties:false・全項目 required・案の id は enum（schema.ts・sitemapSchema.ts と同じ書き方）
 * - 長さ・件数は Schema に頼らない（maxLength・maxItems の強制は [UNKNOWN] U-7。サーバーの designCopyPostprocess が切る・補う）
 * - 形が違えば null（呼び出し側は 'schema' の失敗にする。再要求しない＝X-1）
 */
import type { DesignId } from './shared/types';

export const DESIGN_COPY_IDS = ['minimal', 'creative', 'premium'] as const satisfies readonly DesignId[];

const str = { type: 'string' } as const;
const strList = { type: 'array', items: str } as const;
const titleText = { type: 'object', additionalProperties: false, required: ['title', 'text'], properties: { title: str, text: str } } as const;

const ROOT_KEYS = ['variants'] as const;
const VARIANT_KEYS = ['id', 'top', 'page'] as const;
const TOP_KEYS = ['eyebrow', 'headline', 'sub', 'cta', 'cta2', 'display', 'strip', 'highlights', 'itemNotes'] as const;
const PAGE_KEYS = ['lead', 'blocks'] as const;
const TT_KEYS = ['title', 'text'] as const;

export const DESIGN_COPY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [...ROOT_KEYS],
  properties: {
    variants: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [...VARIANT_KEYS],
        properties: {
          id: { type: 'string', enum: [...DESIGN_COPY_IDS] },
          top: {
            type: 'object',
            additionalProperties: false,
            required: [...TOP_KEYS],
            properties: {
              eyebrow: str, headline: strList, sub: str, cta: str, cta2: str, display: strList, strip: str,
              highlights: { type: 'array', items: titleText }, itemNotes: strList,
            },
          },
          page: {
            anyOf: [
              { type: 'object', additionalProperties: false, required: [...PAGE_KEYS], properties: { lead: str, blocks: { type: 'array', items: titleText } } },
              { type: 'null' },
            ],
          },
        },
      },
    },
  },
};

export interface RawTitleText { title: string; text: string }
export interface RawDesignTop {
  eyebrow: string; headline: string[]; sub: string; cta: string; cta2: string;
  display: string[]; strip: string; highlights: RawTitleText[]; itemNotes: string[];
}
export interface RawDesignVariant { id: DesignId; top: RawDesignTop; page: { lead: string; blocks: RawTitleText[] } | null }
export type RawDesignCopy = Record<DesignId, RawDesignVariant>;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (o: Obj, keys: readonly string[]) => Object.keys(o).length === keys.length && keys.every((k) => k in o);
/** 巨大な出力を後段に渡さない（件数の上限は後処理が切る。ここでは極端な値だけを形の不正にする） */
const HARD_MAX_ITEMS = 100;
const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= HARD_MAX_ITEMS && v.every((x) => typeof x === 'string');

function titleTexts(v: unknown): RawTitleText[] | null {
  if (!Array.isArray(v) || v.length > HARD_MAX_ITEMS) return null;
  const out: RawTitleText[] = [];
  for (const x of v) {
    if (!isObj(x) || !exactKeys(x, TT_KEYS) || typeof x.title !== 'string' || typeof x.text !== 'string') return null;
    out.push({ title: x.title, text: x.text });
  }
  return out;
}

/** 形（キー完全一致・型・id が 3 案ちょうど・重複なし）だけを確かめる（§3.3 ①）。違えば null */
export function validateDesignCopy(v: unknown): RawDesignCopy | null {
  if (!isObj(v) || !exactKeys(v, ROOT_KEYS) || !Array.isArray(v.variants) || v.variants.length !== DESIGN_COPY_IDS.length) return null;
  const out: Partial<RawDesignCopy> = {};
  for (const x of v.variants) {
    if (!isObj(x) || !exactKeys(x, VARIANT_KEYS)) return null;
    const id = x.id;
    if (typeof id !== 'string' || !(DESIGN_COPY_IDS as readonly string[]).includes(id) || out[id as DesignId]) return null;
    const t = x.top;
    if (!isObj(t) || !exactKeys(t, TOP_KEYS)) return null;
    if (typeof t.eyebrow !== 'string' || typeof t.sub !== 'string' || typeof t.cta !== 'string' || typeof t.cta2 !== 'string' || typeof t.strip !== 'string') return null;
    if (!isStrList(t.headline) || !isStrList(t.display) || !isStrList(t.itemNotes)) return null;
    const highlights = titleTexts(t.highlights);
    if (!highlights) return null;
    let page: RawDesignVariant['page'] = null;
    if (x.page !== null) {
      const p = x.page;
      if (!isObj(p) || !exactKeys(p, PAGE_KEYS) || typeof p.lead !== 'string') return null;
      const blocks = titleTexts(p.blocks);
      if (!blocks) return null;
      page = { lead: p.lead, blocks };
    }
    out[id as DesignId] = {
      id: id as DesignId,
      top: {
        eyebrow: t.eyebrow, headline: [...t.headline], sub: t.sub, cta: t.cta, cta2: t.cta2,
        display: [...t.display], strip: t.strip, highlights, itemNotes: [...t.itemNotes],
      },
      page,
    };
  }
  return out as RawDesignCopy;
}
