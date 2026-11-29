/**
 * 案ごとの ctx に文言を畳み込む純関数（LIVE_DESIGN_DATA §2.4・E-2・E-3、LIVE_DESIGN_IMPL_PLAN U-F1）。クライアントとサーバーで共有。
 * - foldRuleCopy: 規則の文言（copyFor）を ctx に畳み込む（版は variantCopy を持たないので、描画時の copyFor が同じ値を返す形にする）
 * - foldAiCopy: design/internal.aiCopy の案ごとの文言を位置ごとに重ねる（AI に無い位置・欠けは規則の値のまま。ページ名・パスは変えない）
 * submitDesign（functions/src/design/version.ts）が版を組むときと、スタジオのプレビューが同じ関数を使う（版と画面の食い違いを作らない）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
import type { DesignId } from '../../types/index';
import { copyFor, type DesignContext } from './designRules';
import type { DesignCopyVariant } from './designVersion';
import { stripBareDomains } from './designRedact';

/** 案の ctx に AI 文言を重ねる（位置ごと。AI に無い位置・欠けは規則の値のまま。ページ名・パスは変えない） */
export function foldAiCopy(ctx: DesignContext, copy: DesignCopyVariant | undefined): DesignContext {
  if (!copy) return ctx;
  const t = copy.top;
  const out: DesignContext = {
    ...ctx,
    eyebrow: t.eyebrow,
    headline: t.headline,
    sub: t.sub,
    ctaLabel: t.cta,
    display: t.display,
    strip: t.strip,
    highlights: ctx.highlights.map((h, i) => (t.highlights[i] ? { ...h, title: t.highlights[i].title, text: t.highlights[i].text } : h)),
    items: ctx.items.map((it, i) => (typeof t.itemNotes[i] === 'string' ? { ...it, note: t.itemNotes[i] } : it)),
  };
  if (copy.page && ctx.pages[0]) {
    const pg = copy.page;
    const p0 = ctx.pages[0];
    out.pages = [
      { ...p0, lead: pg.lead, blocks: p0.blocks.map((b, i) => (pg.blocks[i] ? { title: pg.blocks[i].title, text: pg.blocks[i].text } : b)) },
      ...ctx.pages.slice(1),
    ];
  }
  return out;
}

/**
 * 裸のドメインだけを [URL] にする（DS-16）。ドメインが無い文は元のまま返す（stripBareDomains の NFKC で全角の括弧・数字を変えない）
 */
function stripDomainsOnly(text: string): string {
  const out = stripBareDomains(text);
  return out === text.normalize('NFKC') ? text : out;
}

/** 規則の文言（copyFor）を ctx に畳み込む。版は variantCopy を持たないので、描画時の copyFor が同じ値を返す形にする */
export function foldRuleCopy(ctx: DesignContext, id: DesignId): DesignContext {
  const c = copyFor(ctx, id);
  const { variantCopy: _drop, ...rest } = ctx;
  void _drop;
  // DS-16: 回答・サイトマップの理由から来る文言の位置（AI 文言が置き換える位置と同じ）は裸のドメインを除く。
  // サイト名・ロゴ・domain・フッター・eyebrow・strip（サイト名と業種の定型）・ページ名・パスは変えない。スタジオ・submit・AI の失敗時は同じこの関数を通る
  const s = stripDomainsOnly;
  return {
    ...rest,
    eyebrow: c.eyebrow,
    headline: c.headline.map(s),
    sub: s(c.sub),
    ctaLabel: c.cta,
    highlights: rest.highlights.map((h) => ({ ...h, title: s(h.title), text: s(h.text) })),
    items: rest.items.map((it) => ({ ...it, note: s(it.note) })),
    pages: rest.pages.map((p) => ({ ...p, lead: s(p.lead), blocks: p.blocks.map((b) => ({ ...b, title: s(b.title), text: s(b.text) })) })),
  };
}
