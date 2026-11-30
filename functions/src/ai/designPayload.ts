/**
 * デザインの AI 文言へ送るデータ（LIVE_DESIGN_AI.md §1）と、規則の文言・欄の形（slots）。純粋関数。
 * - 送るのは承認済み要件定義書の一部（v3 は t01-03・t01-04・t03-01・t03-02／v2 は summary・goal・target・contents）・ヒアリング 5 問・
 *   改善後サイトマップの第 1・第 2 階層（ページ名・種類・理由・親。**パスは送らない**）・案件の siteName・industry・accent・
 *   デザイン要件定義 5 問（**q-design-ref は送らない**）・欄の形（何個書けばよいか。規則の文言そのものは送らない）（§1.1）
 * - 送らない: §1.2（q-design-ref・q-url・案件の clientName・siteUrl・氏名・メール・承認記録の actor*・path・before ほか。スナップショットテストで固定）
 * - 全テキストに sanitizeText（redactText を含む）→ stripBareDomains → 既知名マスク（nameMatcher。AI_SEND_REDACTION_POLICY.md §5 U-2）→ cutUnits の順（UF2 notes 10）。
 *   上限は DESIGN_AI_LIMITS（[TARGET]）。規則の文言（rule）は送らないのでマスクしない
 * - 規則の文言は designContextFrom＋copyFor（submit の版と同じ組み方。UF2 notes 8）。AI の欠け・不正はこの値で補う
 */
import { DESIGN_AI_LIMITS as L } from './limits';
import { REQ_DOC_CATALOG } from './shared/reqDocCatalog';
import { stripBareDomains } from './shared/designRedact';
import { buildNameMatchers, maskKnownNames, type NameMatcher } from './shared/nameMask';
import { copyFor, designContextFrom, firstLevel, type DesignContext } from './shared/designRules';
import { OFFERED_DESIGN_IDS } from './shared/designVariants';
import type { DesignCopy, DesignCopyVariant } from './shared/designVersion';
import type { AnswerValue, DesignId, SitemapNode, SitemapState } from './shared/types';
import { cutUnits, sanitizeText } from './sitemapPayload';

/** ヒアリングから送る 5 問（PLAN §5.1 の許可リスト） */
export const DESIGN_SENT_HEARING_IDS = ['q-purpose', 'q-target', 'q-content', 'q-cv', 'q-strength'] as const;
/** デザイン要件定義から送る 5 問（q-design-ref は送らない＝P-3） */
export const DESIGN_SENT_ANSWER_IDS = ['q-design-dislike', 'q-image', 'q-design-sp', 'q-brand', 'q-design-media'] as const;
/** v3 の要件定義書から送る項目（目的・ターゲット。UF2 notes 11） */
export const DESIGN_REQ_V3_ITEMS = ['t01-03', 't01-04', 't03-01', 't03-02'] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const HEX = /^#[0-9A-Fa-f]{6}$/;

/** デザインの経路の消毒（sanitizeText → 裸のドメインの除去 → UTF-16 で切る）。singleLine は改行も空白にする */
export function cleanDesignText(s: unknown, max: number, singleLine = false): string {
  const t = stripBareDomains(sanitizeText(String(s ?? ''), { singleLine }));
  return cutUnits(t, max).trim();
}

/** 送る文の消毒（cleanDesignText の切る前に既知名マスク。出力の後処理は cleanDesignText のまま＝出力は置き換えない §5 U-2） */
type SendText = (s: unknown, max: number, singleLine?: boolean) => string;
function sendTextFor(nameMatcher: NameMatcher): SendText {
  return (s, max, singleLine = false) => cutUnits(maskKnownNames(stripBareDomains(sanitizeText(String(s ?? ''), { singleLine })), nameMatcher), max).trim();
}
/** 名前 0 件（部品を単独で呼ぶとき。buildDesignPayload は省略させない） */
const NO_NAMES = buildNameMatchers([], []);

/** 合計の上限の中で順に切る */
function budget(total: number, send: SendText) {
  let left = total;
  return (s: unknown) => {
    const t = send(s, Math.max(0, left));
    left -= t.length;
    return t;
  };
}

export interface DesignRequirementsV2 { version: 2; summary: string; goal: string; target: string; contents: string }
export interface DesignRequirementsV3 { version: 3; items: { id: string; label: string; text: string }[] }
export type DesignRequirements = DesignRequirementsV2 | DesignRequirementsV3 | null;

/** 承認済みの提案（approvals の approve の写し）→ 送る部分（v1・不明は送らない＝null） */
export function requirementsForDesign(proposal: unknown, nameMatcher: NameMatcher = NO_NAMES): DesignRequirements {
  if (!isObj(proposal)) return null;
  const take = budget(L.requirementsChars, sendTextFor(nameMatcher));
  if (proposal.version === 3) {
    const doc = isObj(proposal.doc) ? proposal.doc : {};
    const items = isObj(doc.items) ? doc.items : {};
    const tpl = isObj(proposal.template) ? str(proposal.template.version) : '';
    const catalog = REQ_DOC_CATALOG[tpl] ?? Object.values(REQ_DOC_CATALOG)[0];
    const labelOf = (id: string) => catalog?.items.find((i) => i.id === id)?.label ?? '';
    const out: DesignRequirementsV3['items'] = [];
    for (const id of DESIGN_REQ_V3_ITEMS) {
      const it = items[id];
      if (!isObj(it) || it.status === 'na' || it.status === 'std_pending') continue;
      const text = take(it.text);
      if (text) out.push({ id, label: labelOf(id), text });
    }
    return { version: 3, items: out };
  }
  if (proposal.version === 2) {
    const d = isObj(proposal.draft) ? proposal.draft : {};
    return { version: 2, summary: take(proposal.summary), goal: take(d.goal), target: take(d.target), contents: take(d.contents) };
  }
  return null;
}

/** 回答 → 送る回答（許可リストだけ・各 600。配列は「・」でつなぐ。空はキーを省く） */
function answersFor(answers: unknown, ids: readonly string[], send: SendText): Record<string, string> {
  const a = isObj(answers) ? answers : {};
  const out: Record<string, string> = {};
  for (const id of ids) {
    const v = a[id];
    const raw = Array.isArray(v) ? v.map((x) => String(x ?? '')).join('・') : typeof v === 'string' ? v : '';
    const t = send(raw, L.answerChars);
    if (t) out[id] = t;
  }
  return out;
}

export interface DesignSitemapPage { key: string; label: string; kind: SitemapNode['data']['kind']; reason?: string; parentKey: string | null }

/** 改善後サイトマップ → 第 1・第 2 階層（key はサーバーが p1… を振り直す＝ノード ID を送らない。パスは送らない） */
export function sitemapForDesign(after: SitemapState['after'], nameMatcher: NameMatcher = NO_NAMES): DesignSitemapPage[] {
  const send = sendTextFor(nameMatcher);
  const nodes = Array.isArray(after?.nodes) ? after.nodes : [];
  const edges = Array.isArray(after?.edges) ? after.edges : [];
  const safe = { nodes, edges } as SitemapState['after'];
  const out: DesignSitemapPage[] = [];
  const keyOf = new Map<string, string>();
  const push = (n: SitemapNode, parent: string | null) => {
    if (out.length >= L.sitemapPages || keyOf.has(n.id)) return;
    const label = send(n.data?.label, L.label, true);
    if (!label) return;
    const key = `p${out.length + 1}`;
    keyOf.set(n.id, key);
    const reason = send(n.data?.reason, L.reason, true);
    out.push({ key, label, kind: n.data.kind, ...(reason ? { reason } : {}), parentKey: parent });
  };
  const top = firstLevel({ after: safe });
  for (const n of top) push(n, null);
  for (const n of top) {
    const parent = keyOf.get(n.id);
    if (!parent) continue;
    const kids = edges.filter((e) => e.source === n.id).map((e) => nodes.find((x) => x.id === e.target)).filter((x): x is SitemapNode => !!x);
    for (const k of kids) push(k, parent);
  }
  return out;
}

/** 欄の形（何個書けばよいか）。blockTitlesFromPages[i] が null でない枠は子ページ由来（title は規則のページ名で上書き） */
export interface DesignSlots {
  highlights: number;
  items: string[];
  page: { label: string; kind: SitemapNode['data']['kind']; blockTitlesFromPages: (string | null)[] } | null;
}

export interface DesignPayload {
  requirements: DesignRequirements;
  hearing: Record<string, string>;
  sitemap: { pages: DesignSitemapPage[] };
  site: { siteName: string; industry: string; accent?: string };
  designAnswers: Record<string, string>;
  slots: DesignSlots;
}

export interface DesignSource {
  projectId: string;
  project: { clientName?: unknown; siteName?: unknown; siteUrl?: unknown; industry?: unknown; accent?: unknown };
  /** 要件定義書の承認の写しの proposal */
  proposal: unknown;
  /** 同じ承認の写しの answers（ヒアリング） */
  hearing: unknown;
  /** design/requirements.answers */
  designAnswers: unknown;
  /** sitemapVersions/r{approvedRevision}.after */
  sitemapAfter: unknown;
  /** collectKnownNames から作る既知名（**省略不可**。AI_SEND_REDACTION_POLICY.md §5 U-2） */
  nameMatcher: NameMatcher;
}

/** 規則の DesignContext（submit の buildDesignVersion と同じ入力の読み方） */
export function designRuleContext(src: DesignSource): DesignContext {
  const siteName = str(src.project.siteName);
  return designContextFrom({
    project: {
      id: src.projectId,
      siteName,
      clientName: str(src.project.clientName) || siteName,
      siteUrl: str(src.project.siteUrl) || null,
      industry: str(src.project.industry),
      accent: typeof src.project.accent === 'string' ? src.project.accent : null,
    },
    hearing: (isObj(src.hearing) ? src.hearing : {}) as Record<string, AnswerValue>,
    designAnswers: (isObj(src.designAnswers) ? src.designAnswers : {}) as Record<string, AnswerValue>,
    sitemapAfter: src.sitemapAfter as SitemapState['after'],
  });
}

/** 案ごとの規則の文言（copyFor ＋ ctx の欄。AI の欠け・不正・入力に無い数字はこの値に置き換える） */
export function ruleCopyFrom(ctx: DesignContext): DesignCopy {
  const out = {} as DesignCopy;
  for (const id of OFFERED_DESIGN_IDS) {
    const c = copyFor(ctx, id);
    const p0 = ctx.pages[0];
    const v: DesignCopyVariant = {
      top: {
        eyebrow: c.eyebrow,
        headline: [...c.headline],
        sub: c.sub,
        cta: c.cta,
        cta2: c.cta2,
        display: [ctx.display[0], ctx.display[1], ctx.display[2]],
        strip: ctx.strip,
        highlights: ctx.highlights.slice(0, L.highlights).map((h) => ({ title: h.title, text: h.text })),
        itemNotes: ctx.items.slice(0, L.items).map((i) => i.note),
      },
      page: p0 ? { lead: p0.lead, blocks: p0.blocks.slice(0, L.blocks).map((b) => ({ title: b.title, text: b.text })) } : null,
    };
    out[id as DesignId] = v;
  }
  return out;
}

/** 欄の形（ページ名は消毒して送る。子ページ由来の枠はサイトマップの辺から数える＝UF2 notes 9） */
export function slotsFrom(ctx: DesignContext, sitemapAfter: unknown, nameMatcher: NameMatcher = NO_NAMES): DesignSlots {
  const send = sendTextFor(nameMatcher);
  const after = (isObj(sitemapAfter) ? sitemapAfter : {}) as Partial<SitemapState['after']>;
  const edges = Array.isArray(after.edges) ? after.edges : [];
  const nodes = Array.isArray(after.nodes) ? after.nodes : [];
  const p0 = ctx.pages[0];
  let page: DesignSlots['page'] = null;
  if (p0) {
    const kids = edges.filter((e) => e.source === p0.key).filter((e) => nodes.some((n) => n.id === e.target)).length;
    const blocks = p0.blocks.slice(0, L.blocks);
    page = {
      label: send(p0.label, L.label, true),
      kind: p0.cta ? 'cta' : (nodes.find((n) => n.id === p0.key)?.data.kind ?? 'section'),
      blockTitlesFromPages: blocks.map((b, i) => (i < kids ? send(b.title, L.label, true) : null)),
    };
  }
  return {
    highlights: Math.min(ctx.highlights.length, L.highlights),
    items: ctx.items.slice(0, L.items).map((i) => send(i.name, L.label, true)),
    page,
  };
}

/**
 * 送る payload・規則の文言・欄の形を一度に作る（送信 payload のスナップショットテストの対象＝AC-21）。
 * 入力はすべてサーバーが Firestore から読んだもの（クライアントの本文は使わない＝AC-20）
 */
export function buildDesignPayload(src: DesignSource): { payload: DesignPayload; rule: DesignCopy; slots: DesignSlots } {
  const m = src.nameMatcher;
  if (!m || typeof m !== 'object' || !('re' in m)) throw new TypeError('buildDesignPayload: nameMatcher is required');
  const send = sendTextFor(m);
  const ctx = designRuleContext(src);
  const slots = slotsFrom(ctx, src.sitemapAfter, m);
  const accent = typeof src.project.accent === 'string' && HEX.test(src.project.accent) ? src.project.accent : undefined;
  const payload: DesignPayload = {
    requirements: requirementsForDesign(src.proposal, m),
    hearing: answersFor(src.hearing, DESIGN_SENT_HEARING_IDS, send),
    sitemap: { pages: sitemapForDesign(src.sitemapAfter as SitemapState['after'], m) },
    site: {
      siteName: send(src.project.siteName, L.siteName, true),
      industry: send(src.project.industry, L.industry, true),
      ...(accent ? { accent } : {}),
    },
    designAnswers: answersFor(src.designAnswers, DESIGN_SENT_ANSWER_IDS, send),
    slots,
  };
  return { payload, rule: ruleCopyFrom(ctx), slots };
}
