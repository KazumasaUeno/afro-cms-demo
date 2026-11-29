/**
 * デザインの AI 文言の検査と正規化（LIVE_DESIGN_AI.md §3.2・§3.3 ②〜⑥）。純粋関数。AI の出力を信用しない。
 * ② 全欄に sanitizeText（redactText を含む）→ 裸のドメインの除去。改行は空白（cleanDesignText の singleLine）
 * ③ §3.2 の上限で切る・件数を slots に合わせる（多い分は捨てる）
 * ④ 空・不正の欄は規則の値。**補った欄が全欄の 50% を超えたら schema の失敗**（AI の版と名乗らない）
 * ⑤ 入力に無い数字（numbersIn）を含む欄は規則の値に置き換え、flags.unsupportedNumbers に件数（お客様に出るので置き換える）
 * ⑥ 案の間で headline・sub が同じ → flags.sameAcrossVariants（捨てない）
 * - 子ページ由来の枠（slots.page.blockTitlesFromPages[i] != null）の title は規則のページ名で上書き（AI にページ名を決めさせない。数に入れない）
 * - [DECISION ai-engineer U-F2b] ⑤ で置き換えた欄も ④ の「補った欄」に数える（AiBadge の虚偽を防ぐ側に倒す）
 * - notes・stats は種別と件数だけ（文言を入れない。ログに出せる形）
 * - 規則で補う値（文章の欄・見出し）も同じ正規化（cleanDesignText＝消毒・redactText・裸のドメイン・上限）を通す（CX-B3。
 *   aiCopy は版で規則の文言を上書きするので、ここで素の規則の値を入れると foldRuleCopy の除去を迂回する）。
 *   eyebrow・display（サイト名・業種の定型）と子ページ由来のブロック見出し（ページ名）は規則の経路と同じく変えない
 */
import { cleanDesignText, type DesignSlots } from './designPayload';
import type { RawDesignCopy } from './designCopySchema';
import { DESIGN_AI_LIMITS as L } from './limits';
import { numbersIn } from './shared/numbersIn';
import { OFFERED_DESIGN_IDS } from './shared/designVariants';
import type { DesignCopy, DesignCopyPage, DesignCopyTop } from './shared/designVersion';
import { stripBareDomains } from './shared/designRedact';
import { sanitizeText } from './sitemapPayload';

export type DesignNoteCode = 'cut' | 'filled' | 'number-replaced' | 'dropped';
export interface DesignNote { code: DesignNoteCode; count: number }
export interface DesignCopyStats { fields: number; filled: number; cut: number; numberReplaced: number; dropped: number }
export interface DesignCopyFlags { unsupportedNumbers: number; sameAcrossVariants: boolean }

export type DesignPostprocessResult =
  | { ok: true; copy: DesignCopy; notes: DesignNote[]; flags: DesignCopyFlags; stats: DesignCopyStats }
  | { ok: false; code: 'schema'; stats: DesignCopyStats };

/** 英字の欄（大文字化してから判定） */
const EYEBROW_RE = /^[A-Z0-9 —&.'-]+$/;
const DISPLAY_RE = /^[A-Z0-9.!&'-]+$/;

export interface DesignPostprocessCtx {
  /** 規則の文言（ruleCopyFrom） */
  rule: DesignCopy;
  slots: DesignSlots;
  /** 入力（送った payload）の文字列。入力に無い数字の判定に使う */
  inputText: string;
}

export function postprocessDesignCopy(raw: RawDesignCopy, ctx: DesignPostprocessCtx): DesignPostprocessResult {
  const known = new Set(numbersIn(ctx.inputText));
  const stats: DesignCopyStats = { fields: 0, filled: 0, cut: 0, numberReplaced: 0, dropped: 0 };
  const unsupported = (s: string) => numbersIn(s).some((n) => !known.has(n));

  /** 1 欄の正規化（消毒 → 切る）。cut は切ったか */
  const clean = (s: string, max: number): { v: string; cut: boolean } => {
    const full = stripBareDomains(sanitizeText(String(s ?? ''), { singleLine: true })).trim();
    const v = cleanDesignText(s, max, true);
    return { v, cut: v.length < full.length };
  };
  /**
   * 欄の値を決める: value が空・不正 → 規則（filled）／ 入力に無い数字 → 規則（numberReplaced。filled にも数える）
   */
  const decide = <T>(value: T | null, text: string, rule: T): T => {
    stats.fields += 1;
    if (value === null) {
      stats.filled += 1;
      return rule;
    }
    if (unsupported(text)) {
      stats.numberReplaced += 1;
      stats.filled += 1;
      return rule;
    }
    return value;
  };
  const textField = (s: string, max: number, rule: string): string => {
    const c = clean(s, max);
    if (c.cut) stats.cut += 1;
    return decide(c.v ? c.v : null, c.v, cleanDesignText(rule, max, true));
  };
  /** 見出しの規則の値（1 行の上限・行数の上限） */
  const ruleHeadline = (lines: string[]): string[] => {
    const out = lines.map((x) => cleanDesignText(x, L.headlineLine, true)).filter((x) => x).slice(0, L.headlineLines);
    return out.length ? out : [''];
  };

  const copy = {} as DesignCopy;
  for (const id of OFFERED_DESIGN_IDS) {
    const r = ctx.rule[id];
    const t = raw[id].top;

    // eyebrow: 英数字・空白・—&.'- だけ（大文字化）
    const eb = clean(t.eyebrow, L.eyebrow);
    if (eb.cut) stats.cut += 1;
    const ebv = eb.v.toUpperCase();
    const eyebrow = decide(ebv && EYEBROW_RE.test(ebv) ? ebv : null, ebv, r.top.eyebrow);

    // headline: 1 行 16・1〜3 行
    const lines = t.headline.map((x) => clean(x, L.headlineLine)).filter((x) => x.v);
    if (lines.some((x) => x.cut) || lines.length > L.headlineLines) stats.cut += 1;
    const hl = lines.slice(0, L.headlineLines).map((x) => x.v);
    const headline = decide(hl.length ? hl : null, hl.join(' '), ruleHeadline(r.top.headline));

    const sub = textField(t.sub, L.sub, r.top.sub);
    const cta = textField(t.cta, L.cta, r.top.cta);
    const cta2 = textField(t.cta2, L.cta, r.top.cta2);

    // display: 1 語 10・ちょうど 3 語（そろわなければ規則の 3 語）
    const words = t.display.map((x) => clean(x, L.displayWord)).map((x) => ({ ...x, v: x.v.toUpperCase() })).filter((x) => x.v && DISPLAY_RE.test(x.v));
    if (words.some((x) => x.cut) || t.display.length > 3) stats.cut += 1;
    const dw = words.length >= 3 ? ([words[0].v, words[1].v, words[2].v] as [string, string, string]) : null;
    const display = decide(dw, dw ? dw.join(' ') : '', r.top.display);

    const strip = textField(t.strip, L.strip, r.top.strip);

    // highlights: slots の n 件（位置ごとに規則の値。多い分は捨てる）
    const n = ctx.slots.highlights;
    if (t.highlights.length > n) stats.dropped += t.highlights.length - n;
    const highlights: DesignCopyTop['highlights'] = [];
    for (let i = 0; i < n; i += 1) {
      const rh = r.top.highlights[i] ?? { title: '', text: '' };
      const h = t.highlights[i];
      highlights.push({ title: textField(h?.title ?? '', L.highlightTitle, rh.title), text: textField(h?.text ?? '', L.highlightText, rh.text) });
    }

    // itemNotes: slots の items 件数
    const m = ctx.slots.items.length;
    if (t.itemNotes.length > m) stats.dropped += t.itemNotes.length - m;
    const itemNotes: string[] = [];
    for (let i = 0; i < m; i += 1) itemNotes.push(textField(t.itemNotes[i] ?? '', L.itemNote, r.top.itemNotes[i] ?? ''));

    // 2 画面目: slots に無ければ null。AI が null なら全欄を規則で補う
    let page: DesignCopyPage | null = null;
    if (ctx.slots.page && r.page) {
      const rp = r.page;
      const ap = raw[id].page;
      const fromPages = ctx.slots.page.blockTitlesFromPages;
      if (ap && ap.blocks.length > rp.blocks.length) stats.dropped += ap.blocks.length - rp.blocks.length;
      const lead = textField(ap?.lead ?? '', L.pageLead, rp.lead);
      const blocks = rp.blocks.map((rb, i) => {
        const ab = ap?.blocks[i];
        const title = fromPages[i] != null ? rb.title : textField(ab?.title ?? '', L.blockTitle, rb.title);
        return { title, text: textField(ab?.text ?? '', L.blockText, rb.text) };
      });
      page = { lead, blocks };
    } else if (raw[id].page) {
      stats.dropped += 1;
    }

    copy[id] = { top: { eyebrow, headline, sub, cta, cta2, display, strip, highlights, itemNotes }, page };
  }

  // ④ 補った欄が 50% を超えたら AI の版と名乗らない
  if (stats.fields === 0 || stats.filled / stats.fields > L.maxRuleFillRatio) return { ok: false, code: 'schema', stats };

  // ⑥ 案の間で同じ見出し・リード
  const ids = OFFERED_DESIGN_IDS;
  let same = false;
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = copy[ids[i]].top;
      const b = copy[ids[j]].top;
      if (a.headline.join('\n') === b.headline.join('\n') || a.sub === b.sub) same = true;
    }
  }
  const notes: DesignNote[] = (
    [['cut', stats.cut], ['filled', stats.filled - stats.numberReplaced], ['number-replaced', stats.numberReplaced], ['dropped', stats.dropped]] as const
  ).filter(([, c]) => c > 0).map(([code, count]) => ({ code, count }));
  return { ok: true, copy, notes, flags: { unsupportedNumbers: stats.numberReplaced, sameAcrossVariants: same }, stats };
}

/**
 * 正へ書く前の形の再検査（AI 出力を検査なしで design/internal へ書かない。§3.3 の末尾）。
 * 3 案ちょうど・各欄が文字列・display 3 語・件数が slots と同じ・2 画面目の有無が slots と同じ
 */
export function isDesignCopyShape(copy: unknown, slots: DesignSlots): copy is DesignCopy {
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return false;
  const c = copy as Record<string, unknown>;
  if (Object.keys(c).length !== OFFERED_DESIGN_IDS.length) return false;
  const isStr = (v: unknown) => typeof v === 'string';
  const tt = (v: unknown) => !!v && typeof v === 'object' && isStr((v as { title?: unknown }).title) && isStr((v as { text?: unknown }).text);
  for (const id of OFFERED_DESIGN_IDS) {
    const v = c[id] as { top?: Record<string, unknown>; page?: unknown } | undefined;
    const t = v?.top;
    if (!t) return false;
    if (![t.eyebrow, t.sub, t.cta, t.cta2, t.strip].every(isStr)) return false;
    if (!Array.isArray(t.headline) || t.headline.length < 1 || !t.headline.every(isStr)) return false;
    if (!Array.isArray(t.display) || t.display.length !== 3 || !t.display.every(isStr)) return false;
    if (!Array.isArray(t.highlights) || t.highlights.length !== slots.highlights || !t.highlights.every(tt)) return false;
    if (!Array.isArray(t.itemNotes) || t.itemNotes.length !== slots.items.length || !t.itemNotes.every(isStr)) return false;
    if (slots.page === null) {
      if (v.page !== null) return false;
    } else {
      const p = v.page as { lead?: unknown; blocks?: unknown } | null;
      if (!p || !isStr(p.lead) || !Array.isArray(p.blocks) || !p.blocks.every(tt)) return false;
    }
  }
  return true;
}
