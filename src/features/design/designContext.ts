import { useMemo } from 'react';
import type { AnswerValue, DemoState, Project, SitemapState } from '@/types';
import { sitemapCreated, sitemapFor } from '@/data/sitemap';
import { useDemoOptional } from '@/store/DemoStore';
import { workOf } from '@/store/projectWork';
import { designContextFrom, type DesignContext } from '@/shared/ai/designRules';

/**
 * デザイン案（3 案 × 2 画面。2026-11-19 ユーザー指示）に流し込む、案件ごとの中身（0.29.5。2026-11-12 ユーザー決定「デザイン案は案件ごと」）。
 * 案（minimal / creative / premium）はレイアウトと書体だけを持ち、文言・ナビ・CTA・色はここから取る。
 * 出所: 案件（サイト名・URL・ブランド色・業種）、ヒアリング（q-strength・q-target・q-cv・q-content）、
 * デザイン要件定義（q-image・q-brand）、改善後のサイトマップ（ナビ・各案の 2 画面目）。
 * MINAMO COFFEE（p1）はヒアリング前でも見本が崩れないよう、従来の見本の文言を持つ（P1_PRESET）
 */
// 規則（業種の英字見出し・CV からの CTA・2 画面目・配色）の正は src/shared/ai/designRules.ts（U-S1）。ここは re-export と demo だけの分岐
//（sitemapFor の見本・P1_PRESET・demo の既定値・useDemoOptional）
export type { DesignBlock, DesignPage, DesignContext } from '@/shared/ai/designRules';
export { firstLevel, designPageOf, copyFor, mix, paletteFor, personalize } from '@/shared/ai/designRules';

/** p1（MINAMO COFFEE）の見本。ヒアリング前でも従来の見た目にする */
const P1_PRESET: Partial<DesignContext> = {
  logo: 'MINAMO',
  nav: ['SHOP', 'STORY', 'CAFE', 'JOURNAL'],
  ctaLabel: 'オンラインで購入',
  ctaShort: 'Order',
  eyebrow: 'SINGLE ORIGIN — ETHIOPIA',
  headline: ['一杯から、', '日常を少し', '特別に。'],
  sub: '産地を訪ねて選んだ豆を、店舗で毎朝焙煎しています。華やかな香りと、澄んだ後味を。',
  display: ['BREW', 'YOUR', 'MOOD.'],
  strip: 'NEW BLEND 凪 — 12.1 RELEASE — ROASTED DAILY — ',
  highlights: [
    { no: '01', title: '産地', en: 'Origin', text: '標高2,000mの農園を毎年訪ね、その年いちばんの豆だけを。' },
    { no: '02', title: '焙煎', en: 'Roast', text: '一釜ずつ、香りの頂点で火を止める。' },
    { no: '03', title: '包む', en: 'Wrap', text: '和紙と木箱で、開ける瞬間まで贈り物に。' },
  ],
  listTitle: 'COLLECTION',
  items: [
    { name: 'Ethiopia', note: '華やか・柑橘', meta: '¥1,620' },
    { name: 'Guatemala', note: 'まろやか・ナッツ', meta: '¥1,480' },
    { name: 'Blend 凪', note: '深煎り・甘い余韻', meta: '¥1,380' },
  ],
  coffee: true,
  footer: '© MINAMO COFFEE',
  variantCopy: {
    creative: { sub: '気分で選べる12の豆。焙煎したての一杯を、街のカフェとオンラインで。' },
    premium: {
      eyebrow: 'CORPORATE GIFT COLLECTION', headline: ['想いを、', '香りで贈る。'],
      sub: '周年記念、お歳暮、大切な取引先へ。名入れ50個から、焙煎士が選んだ一箱をお届けします。',
      cta: '法人ギフトを相談する', cta2: 'コレクションを見る',
    },
  },
};

/** 案件と制作データから、デザイン案に流し込む中身を作る（project が無いときは p1 の見本） */
export function designContextOf(project: Project | undefined, work: { requirements: { answers: Record<string, AnswerValue> }; sitemap: SitemapState; design: { answers?: Record<string, AnswerValue> } } | undefined): DesignContext {
  const projectId = project?.id ?? 'p1';
  const isP1 = projectId === 'p1';
  const designAns = work?.design.answers ?? {};
  const sm = work && sitemapCreated(work.sitemap) ? work.sitemap : sitemapFor(projectId);
  const siteName = project?.siteName ?? 'MINAMO COFFEE';
  const base = designContextFrom({
    project: {
      id: projectId,
      siteName,
      clientName: project?.clientName ?? siteName,
      siteUrl: project?.siteUrl ?? 'https://minamo-coffee.example.jp',
      industry: project?.industry ?? '',
      accent: project?.accent,
    },
    hearing: work?.requirements.answers ?? {},
    designAnswers: designAns,
    sitemapAfter: sm.after,
  });
  const { brandNote, mood } = base;
  // p1 はヒアリングの回答が無くても見本の文言・色で出す（回答があっても見本の文言を優先。色も各案の既定）
  return isP1 ? { ...base, ...P1_PRESET, accent: undefined, pages: base.pages, brandNote, mood } as DesignContext : base;
}

/** 案件のデザインの中身（projectId 省略時は選んでいる案件。ストアの外では p1 の見本） */
export function designContextFromState(state: DemoState | undefined, projectId?: string): DesignContext {
  if (!state) return designContextOf(undefined, undefined);
  const id = projectId ?? state.requirements.projectId;
  return designContextOf(state.projects.find((p) => p.id === id), workOf(state, id));
}

export function useDesignContext(projectId?: string): DesignContext {
  const store = useDemoOptional();
  const state = store?.state;
  return useMemo(() => designContextFromState(state, projectId), [state, projectId]);
}
