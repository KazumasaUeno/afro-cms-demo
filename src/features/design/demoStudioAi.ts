import type { DesignId, DesignVariant } from '@/types';
import type { DesignContext } from './designContext';
import type { StudioAiAfterNode } from '@/features/studioAi/studioAiUi';
import type { AiManifestView, AiVersionPageRead } from './aiVersionRead';

/**
 * デザインスタジオ（demo）の、ページごとの AI 3 案の見本（NC-SO-7。通信しない。本番の画面と同じ部品へ渡す見た目だけの値）。
 * 案の HTML は案件のデザイン文脈（サイト名・ナビ・配色・文言）から組む固定の見本。script・外部読み込みは入れない
 * （本番と同じく LiveFrame kind="after" の sandbox 内で描く）。AI は呼ばない
 */

export const DEMO_VARIANT_IDS: readonly DesignId[] = ['minimal', 'creative', 'premium'];

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 1 ページ × 1 案の見本 HTML（案ごとに構図を変える。配色は personalize 済みの案から） */
export function demoVariantHtml(v: DesignVariant, ctx: DesignContext, pageLabel: string, pagePath: string): string {
  const [bg, ink, accent, sub] = v.palette;
  const nav = ctx.nav.map((n) => `<a>${esc(n)}</a>`).join('');
  const items = ctx.items.slice(0, 3).map((i) => `<li><b>${esc(i.name)}</b><span>${esc(i.note)}</span><em>${esc(i.meta)}</em></li>`).join('');
  const lead = esc(ctx.sub);
  const common = `*{box-sizing:border-box}body{margin:0;background:${bg};color:${ink};font-family:'Noto Sans JP',system-ui,sans-serif;line-height:1.7}
a{color:inherit;text-decoration:none;font-size:13px;margin-left:18px}header{display:flex;justify-content:space-between;align-items:center;padding:18px 28px}
.logo{font-weight:800;letter-spacing:.08em}ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}li{display:flex;gap:12px;align-items:baseline;padding:12px 0;border-bottom:1px solid ${sub}}
li span{flex:1;font-size:13px;opacity:.75}li em{font-style:normal;font-weight:700}.cta{display:inline-block;background:${accent};color:${bg};padding:12px 22px;font-weight:700;font-size:14px}`;
  const head = `<header><span class="logo">${esc(ctx.logo)}</span><nav>${nav}</nav></header>`;
  const pathNote = `<small style="opacity:.6;font-family:monospace">${esc(pagePath)}</small>`;
  const css: Record<DesignId, string> = {
    minimal: `main{max-width:640px;margin:0 auto;padding:56px 28px 72px;text-align:center}h1{font-family:'Noto Serif JP',serif;font-size:34px;font-weight:500;margin:10px 0 18px}hr{border:0;border-top:1px solid ${sub};margin:36px 0}`,
    creative: `main{padding:40px 28px 72px}h1{font-size:54px;line-height:1.05;font-weight:900;margin:8px 0 18px;background:${accent};color:${bg};display:inline-block;padding:6px 16px;transform:rotate(-1.5deg)}p.lead{max-width:520px;font-size:17px}ul{margin-top:28px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}li{flex-direction:column;border:3px solid ${ink};padding:14px;background:#fff}`,
    premium: `main{padding:72px 36px;border-top:1px solid ${sub}}h1{font-family:'Cormorant',serif;font-size:42px;font-weight:500;letter-spacing:.06em;margin:12px 0 18px;color:${accent}}p.lead{max-width:480px;opacity:.85}.cta{background:transparent;color:${accent};border:1px solid ${accent}}`,
  };
  const inner: Record<DesignId, string> = {
    minimal: `<main>${pathNote}<h1>${esc(pageLabel)}</h1><p class="lead">${lead}</p><hr><ul>${items}</ul><p style="margin-top:32px"><span class="cta">${esc(ctx.ctaLabel)}</span></p></main>`,
    creative: `<main>${pathNote}<br><h1>${esc(pageLabel)}</h1><p class="lead">${lead}</p><ul>${items}</ul><p style="margin-top:28px"><span class="cta">${esc(ctx.ctaLabel)}</span></p></main>`,
    premium: `<main>${pathNote}<h1>${esc(pageLabel)}</h1><p class="lead">${lead}</p><ul style="margin:32px 0">${items}</ul><span class="cta">${esc(ctx.ctaLabel)}</span></main>`,
  };
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(pageLabel)}</title><style>${common}${css[v.id]}</style></head><body>${head}${inner[v.id]}</body></html>`;
}

/** 依頼した版（目録）の見え方。ページは「デザインを作る」がオンのページ（rows） */
export function demoManifestView(variants: readonly DesignVariant[], pages: readonly { pageKey: string; label: string; path: string }[], revision: number): AiManifestView {
  const vs: AiManifestView['variants'] = {};
  for (const v of variants) vs[v.id] = { label: v.label, name: v.name, tagline: v.tagline };
  return { revision, contentHash: '0'.repeat(64), offered: variants.map((v) => v.id) as AiManifestView['offered'], variants: vs, pages: [...pages], workHash: null, customerVisible: true };
}

/** 依頼した版の 1 ページ分（3 案とも読めた状態） */
export function demoVersionRead(variants: readonly DesignVariant[], ctx: DesignContext, page: { pageKey: string; label: string; path: string }): AiVersionPageRead {
  const out: AiVersionPageRead['variants'] = {};
  for (const v of variants) out[v.id] = { ok: true, html: demoVariantHtml(v, ctx, page.label, page.path), sha: '0'.repeat(64) };
  return { pageKey: page.pageKey, variants: out, allOk: true };
}

/** 承認済みサイトマップ（改善後）をスタジオの「ページ」の元データにする（本番は承認版の after。demo は今のサイトマップ） */
export function demoAfter(nodes: readonly { id: string; data: { label: string; path?: string; kind?: string } }[], edges: readonly { source: string; target: string }[]): { nodes: StudioAiAfterNode[]; edges: { source: string; target: string }[] } {
  return { nodes: nodes.map((n) => ({ id: n.id, data: { label: n.data.label, path: n.data.path, kind: n.data.kind } })), edges: edges.map((e) => ({ source: e.source, target: e.target })) };
}
