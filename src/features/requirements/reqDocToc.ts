/**
 * 要件定義書の画面の「目次」と「全体像」の純粋関数（2026-12-08 会議。2026-11-26 の「目次は作らない」を取り消した）。
 * 純粋関数だけ（React を import しない。tests/unit/reqDocToc.test.mjs が Node で直接読む）。新しいデータ・項目は持たない（既存の 01・02 章の行を並べ直すだけ）
 */
import { reqDocCatalogOf, reqDocChapterHeading, reqDocTextOf } from '@/shared/ai/reqDocCatalog';
import { bucketOf } from '@/features/requirements/aiDraft/reqDocView';
import type { ProposalV3Doc } from '@/types/aiDraft';

/** 画面の節（RequirementsDocSections の REQ_DOC_SECTIONS の id。循環 import を避けて文字列で持つ） */
export type TocTab = 'proposal' | 'answers';

export const TOC_ANCHOR = {
  content: 'reqdoc-content',
  overview: 'reqdoc-overview',
  hearing: 'reqdoc-hearing',
  cover: 'reqdoc-cover',
  purpose: 'reqdoc-purpose',
  closing: 'reqdoc-closing',
} as const;
/** 章の見出しの id（c01 → reqdoc-c01） */
export const chapterAnchor = (chapterId: string): string => `reqdoc-${chapterId}`;

export interface TocEntry { key: string; label: string; tab: TocTab; anchor: string; group: 'top' | 'chapter' }

/** ひな型から出す目次の元（ReqDocChapters が出す。章が無い版・旧版の提案では null） */
export interface ReqDocTocSource { chapters: { id: string; heading: string }[]; closingHeading: string; coverTitle: string; purposeTitle: string }

export function buildTocSource(version: string): ReqDocTocSource | null {
  const catalog = reqDocCatalogOf(version);
  const text = reqDocTextOf(version);
  if (!catalog || !text) return null;
  return {
    chapters: catalog.chapters.map((c) => ({ id: c.id, heading: reqDocChapterHeading(c.no, c.title) })),
    closingHeading: reqDocChapterHeading(text.closing.no, text.closing.title),
    coverTitle: text.title, purposeTitle: text.purpose.title,
  };
}

/** 目次の並び: 全体像 → ヒアリング項目 →（ひな型があれば）表紙・本書の目的 → 01〜22 章 → 23 章 */
export function buildTocEntries(source: ReqDocTocSource | null): TocEntry[] {
  const out: TocEntry[] = [
    { key: 'overview', label: '全体像', tab: 'proposal', anchor: TOC_ANCHOR.overview, group: 'top' },
    { key: 'hearing', label: 'ヒアリング項目', tab: 'answers', anchor: TOC_ANCHOR.hearing, group: 'top' },
  ];
  if (!source) return out;
  out.push({ key: 'cover', label: '表紙・本書の目的', tab: 'proposal', anchor: TOC_ANCHOR.cover, group: 'top' });
  for (const c of source.chapters) out.push({ key: c.id, label: c.heading, tab: 'proposal', anchor: chapterAnchor(c.id), group: 'chapter' });
  out.push({ key: 'closing', label: source.closingHeading, tab: 'proposal', anchor: TOC_ANCHOR.closing, group: 'chapter' });
  return out;
}

export interface OverviewLine { label: string; value: string }
export interface ReqDocOverviewData { scope: OverviewLine[]; team: OverviewLine[] }

/** 全体像に出す項目（01・02 章の既存の行）。scope＝範囲、team＝体制 */
const SCOPE_IDS = ['t01-01', 't01-02', 't01-03', 't01-04', 't02-01', 't02-02', 't02-03', 't02-04'] as const;
const TEAM_IDS = ['t01-05', 't01-06', 't01-07'] as const;

/** 行の値（確定内容の文だけ。ひな型の文型は付けない）。対象外・確認中・未記入は短い語にする */
function valueOf(doc: ProposalV3Doc | undefined, id: string, fixed: boolean): string {
  const it = doc?.items && Object.prototype.hasOwnProperty.call(doc.items, id) ? doc.items[id] : undefined;
  if (!it) return '未記入';
  const b = bucketOf(it, fixed);
  if (b === 'na') return '対象外';
  if (b === 'pending') return '確認中';
  if (b === 'open') return '未確定';
  return it.text.trim() || '未記入';
}

export function buildOverview(doc: ProposalV3Doc | undefined, version: string): ReqDocOverviewData | null {
  const catalog = reqDocCatalogOf(version);
  if (!catalog) return null;
  const line = (id: string): OverviewLine | null => {
    const cat = catalog.items.find((i) => i.id === id);
    return cat ? { label: cat.label, value: valueOf(doc, id, cat.kubun === 'fixed') } : null;
  };
  const pick = (ids: readonly string[]) => ids.map(line).filter((l): l is OverviewLine => !!l);
  return { scope: pick(SCOPE_IDS), team: pick(TEAM_IDS) };
}
