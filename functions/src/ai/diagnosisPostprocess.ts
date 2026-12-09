/**
 * 診断の AI 出力の後処理（docs/design/LIVE_DIAGNOSIS_AI.md §6。G-1〜G-10）。純粋関数・ネットワークなし。
 * 順序: G-1 形 → G-2 項目の過不足 → 文字の消毒（ST-16）・G-3 字数 → G-4 連絡先・ドメイン → 既知名マスク
 *       → G-5 引用の照合 → G-6 照合の失敗率 → G-7 数字 → 所見の根拠 → G-8 提案の根拠 → G-9 優先度 → G-10 空の結果 → G-3 件数
 * - 出力に点数・カテゴリ点・総合・モデル・promptVersion の欄は無い（サーバーが diagnosisScore で付ける。AC-I07）
 * - 文字列はすべて画面が**文字ノードとして**描くプレーンテキスト。制御文字・向きの制御・タグの形・`javascript:` 等は除く（ST-16/17 の二重の守り）
 * - 全体の失敗（ok:false）でも G-1 を通った後なら途中の items・findings・proposals・flags を返す（開発者向けの記録用。保存・表示はしない）
 */
import { DIAG_AI_ITEM_IDS, DIAG_GUIDANCE_NUMBERS, DIAG_ITEMS } from './diagnosisCatalog';
import {
  DIAGNOSIS_AI_LIMITS as L, DIAG_PAGE_KEYS, validateDiagnosisOutput, type DiagEffort, type DiagPriority, type DiagVerdict, type RawDiagItem,
} from './diagnosisSchema';
import { stripBareDomains } from './shared/designRedact';
import { maskKnownNames, type NameMatcher } from './shared/nameMask';
import { numbersIn } from './shared/numbersIn';
import { redactText } from './shared/redact';
import type { DiagCategoryId } from './diagnosisCatalog';

/** 照合の相手（送った内容）。pages の text 以外の欄（title 等）があれば照合の対象に含める */
export interface DiagnosisContext {
  pages: readonly { pageKey: string; text: string; title?: string; description?: string; headings?: readonly string[]; nav?: readonly string[]; path?: string }[];
  ruleResults: readonly { id: string; ok: boolean | null; display: string; value?: unknown }[];
  /** 出力にも既知名マスクを掛ける（送る側と同じ matcher） */
  nameMatcher?: NameMatcher;
}

export interface DiagEvidence { pageKey: string; quote: string }
export interface DiagItemOut { id: string; verdict: DiagVerdict; evidence: DiagEvidence[]; note: string }
export interface DiagFindingOut { categoryId: DiagCategoryId; title: string; detail: string; basedOn: string[] }
export interface DiagProposalOut { categoryId: DiagCategoryId; title: string; detail: string; priority: DiagPriority; effort: DiagEffort; basedOn: string[] }

export interface DiagnosisFlags {
  /** G-5 で捨てた引用の数 */
  unverifiedEvidence: number;
  /** 判定（good/partial/poor）なのに引用が無かった項目の数（unknown に落とした） */
  missingEvidence: number;
  /** G-7 で捨てた・空にした文の数（summary・所見・提案・note） */
  unsupportedNumbers: number;
  /** G-4 で捨てた所見・提案の数 */
  redactedDropped: number;
  /** G-8 で捨てた提案・根拠の無い所見の数 */
  ungroundedDropped: number;
  /** G-9 で medium に下げた提案の数 */
  priorityLowered: number;
  /** G-2 で補った（欠け）・捨てた（未知）・重複の数 */
  itemsMissing: number;
  itemsUnknownId: number;
  itemsDuplicate: number;
}

export type DiagnosisFailCode = 'diag-schema' | 'diag-items' | 'diag-evidence-rate' | 'diag-empty';

export interface DiagnosisPostprocessed {
  summary: string;
  items: DiagItemOut[];
  findings: DiagFindingOut[];
  proposals: DiagProposalOut[];
  flags: DiagnosisFlags;
}

export type DiagnosisPostprocessResult =
  | ({ ok: true } & DiagnosisPostprocessed)
  | ({ ok: false; code: DiagnosisFailCode } & Partial<DiagnosisPostprocessed>);

// 制御文字・向きの制御（改行は multi のときだけ残す）
const CONTROL_MULTI = /[\u0000-\u0009\u000B-\u001F\u007F‪-‮⁦-⁩]/g;
const CONTROL_SINGLE = /[\u0000-\u001F\u007F‪-‮⁦-⁩]/g;
const TAG_LIKE = /<\/?[A-Za-z!][^<>]*>/g;
const SCHEME = /(?:java|vb)\s*script\s*:|data\s*:/gi;
const cut = (s: string, n: number) => [...s].slice(0, n).join('');
/**
 * 「英字＋数字」の語の形（h1・R-S2・p1・Top10・CVR5 など）。数として数えない（＝量ではない識別子）のは**許可リストの語だけ**（G-7/AC-I08）。
 * 許可リスト以外（Top10・CVR5%・PV3000・LCP4・No1 など、AI が作った数字）は数として検査する
 */
const IDENT_RE = /(?<![A-Za-z0-9])[A-Za-z]+(?:[-_][A-Za-z]+)*[-_]?[0-9]+(?![0-9.,])/g;
const HEADING_TAG = /^h[1-6]$/i;
const FIXED_IDENTS: ReadonlySet<string> = new Set([...DIAG_ITEMS.map((i) => i.id), 'R-C2', ...DIAG_PAGE_KEYS]);

/** 表示する文の消毒（ST-16）。画面は文字ノードで描く。ここは二重の守り */
export function sanitizeDiagText(s: unknown, opts: { multiline?: boolean } = {}): string {
  let t = typeof s === 'string' ? s : '';
  t = t.replace(opts.multiline ? CONTROL_MULTI : CONTROL_SINGLE, opts.multiline ? '' : ' ');
  t = t.replace(TAG_LIKE, '').replace(/[<>＜＞]/g, '');
  for (let i = 0; i < 5; i += 1) {
    const next = t.replace(SCHEME, '');
    if (next === t) break;
    t = next;
  }
  return t.replace(/[ \t]{2,}/g, ' ').trim();
}

/** G-4: 連絡先・裸のドメインが出力にあるか（stripBareDomains は NFKC するので比べる側も NFKC） */
const hasContactOrDomain1 = (s: string) => stripBareDomains(redactText(s)) !== s.normalize('NFKC');
const hasContactOrDomain = (s: string) => hasContactOrDomain1(s) || hasContactOrDomain1(s.replace(/\s+/g, ''));
/** G-4 の置き換え（summary・note は捨てずに置き換える） */
const scrub = (s: string) => stripBareDomains(redactText(s));

/** G-5 の正規化: NFKC・空白をすべて除く（改行・全角空白の差を吸収） */
const normQuote = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');

const emptyFlags = (): DiagnosisFlags => ({
  unverifiedEvidence: 0, missingEvidence: 0, unsupportedNumbers: 0, redactedDropped: 0, ungroundedDropped: 0, priorityLowered: 0,
  itemsMissing: 0, itemsUnknownId: 0, itemsDuplicate: 0,
});

export function postprocessDiagnosis(rawInput: unknown, ctx: DiagnosisContext): DiagnosisPostprocessResult {
  // G-1 形
  const raw = validateDiagnosisOutput(rawInput);
  if (!raw) return { ok: false, code: 'diag-schema' };
  const flags = emptyFlags();
  const mask = (s: string) => (ctx.nameMatcher ? maskKnownNames(s, ctx.nameMatcher) : s);

  // G-2 項目の過不足（重複は先頭だけ・未知は捨てる・欠けは unknown で補う）
  const byId = new Map<string, RawDiagItem>();
  for (const it of raw.items) {
    if (!DIAG_AI_ITEM_IDS.includes(it.id)) {
      flags.itemsUnknownId += 1;
      continue;
    }
    if (byId.has(it.id)) {
      flags.itemsDuplicate += 1;
      continue;
    }
    byId.set(it.id, it);
  }
  flags.itemsMissing = DIAG_AI_ITEM_IDS.filter((id) => !byId.has(id)).length;
  if (flags.itemsMissing + flags.itemsUnknownId >= L.itemsBrokenMax) return { ok: false, code: 'diag-items', flags };

  // 照合の相手（送ったページごとの文。NFKC・空白なし）と、数字の出所
  const pageCorpus = new Map<string, string>();
  const allowedNumbers = new Set<string>();
  for (const p of ctx.pages) {
    const parts = [p.title ?? '', p.description ?? '', ...(p.headings ?? []), ...(p.nav ?? []), p.text ?? ''];
    pageCorpus.set(p.pageKey, normQuote(parts.join('\n')));
    for (const s of [...parts, p.path ?? '']) for (const n of numbersIn(String(s))) allowedNumbers.add(n);
  }
  for (const n of DIAG_GUIDANCE_NUMBERS) allowedNumbers.add(n);
  const rules = new Map(ctx.ruleResults.map((r) => [r.id, r]));
  for (const r of ctx.ruleResults) {
    for (const n of numbersIn(String(r.display ?? ''))) allowedNumbers.add(n);
    if (typeof r.value === 'number' || typeof r.value === 'string') for (const n of numbersIn(String(r.value))) allowedNumbers.add(n);
  }
  const identOk = new Set<string>([...FIXED_IDENTS, ...ctx.pages.map((p) => p.pageKey)]);
  const numbersOk = (s: string) => numbersIn(s.replace(IDENT_RE, (t) => (HEADING_TAG.test(t) || identOk.has(t) ? ' ' : t))).every((n) => allowedNumbers.has(n));

  // 消毒・G-3 字数・G-5 引用の照合
  let judged = 0;
  let judgedFailed = 0;
  const items: DiagItemOut[] = DIAG_AI_ITEM_IDS.map((id) => {
    const it = byId.get(id);
    if (!it) return { id, verdict: 'unknown', evidence: [], note: '' };
    let note = mask(scrub(cut(sanitizeDiagText(it.note), L.note)));
    if (!numbersOk(note)) {
      note = '';
      flags.unsupportedNumbers += 1;
    }
    if (it.verdict === 'unknown') return { id, verdict: 'unknown', evidence: [], note };
    judged += 1;
    const evidence: DiagEvidence[] = [];
    const candidates = it.evidence.slice(0, L.evidencePerItem);
    for (const e of candidates) {
      const quote = cut(sanitizeDiagText(e.quote), L.quote);
      const q = normQuote(quote);
      if (hasContactOrDomain(quote)) {
        flags.redactedDropped += 1;
        continue;
      }
      const corpus = pageCorpus.get(e.pageKey);
      if (corpus !== undefined && [...q].length >= L.quoteMin && corpus.includes(q)) evidence.push({ pageKey: e.pageKey, quote: mask(quote) });
      else flags.unverifiedEvidence += 1;
    }
    if (evidence.length === 0) {
      judgedFailed += 1;
      if (candidates.length === 0) flags.missingEvidence += 1;
      return { id, verdict: 'unknown', evidence: [], note };
    }
    return { id, verdict: it.verdict, evidence, note };
  });

  // summary（G-3・G-4 は置き換え・G-7 は空にする）
  let summary = mask(scrub(cut(sanitizeDiagText(raw.summary, { multiline: true }), L.summary)));
  if (!numbersOk(summary)) {
    summary = '';
    flags.unsupportedNumbers += 1;
  }

  const partial = (): Omit<DiagnosisPostprocessed, 'findings' | 'proposals'> => ({ summary, items, flags });

  // G-6 照合の失敗率
  if (judged > 0 && judgedFailed / judged > L.evidenceFailRateMax) {
    return { ok: false, code: 'diag-evidence-rate', ...partial(), findings: [], proposals: [] };
  }

  const verdictOf = new Map(items.map((i) => [i.id, i.verdict]));
  const exists = (id: string) => rules.has(id) || verdictOf.has(id);
  const isFailing = (id: string) => rules.get(id)?.ok === false || verdictOf.get(id) === 'partial' || verdictOf.get(id) === 'poor';
  const isSevere = (id: string) => rules.get(id)?.ok === false || verdictOf.get(id) === 'poor';

  /** 所見・提案の共通: 消毒・字数 → G-4（置き換えが起きたら捨てる）→ 既知名 → G-7（根拠の無い数字なら捨てる） */
  const cleanEntry = (title: string, detail: string): { title: string; detail: string } | null => {
    const t = cut(sanitizeDiagText(title), L.title);
    const d = cut(sanitizeDiagText(detail, { multiline: true }), L.detail);
    if (hasContactOrDomain(t) || hasContactOrDomain(d)) {
      flags.redactedDropped += 1;
      return null;
    }
    const out = { title: mask(t.normalize('NFKC')), detail: mask(d.normalize('NFKC')) };
    if (!numbersOk(out.title) || !numbersOk(out.detail)) {
      flags.unsupportedNumbers += 1;
      return null;
    }
    if (!out.title || !out.detail) return null;
    return out;
  };

  const findings: DiagFindingOut[] = [];
  for (const f of raw.findings) {
    const c = cleanEntry(f.title, f.detail);
    if (!c) continue;
    const basedOn = [...new Set(f.basedOn)].filter(exists);
    if (basedOn.length === 0) {
      flags.ungroundedDropped += 1;
      continue;
    }
    findings.push({ categoryId: f.categoryId, ...c, basedOn });
  }

  const proposals: DiagProposalOut[] = [];
  for (const p of raw.proposals) {
    const c = cleanEntry(p.title, p.detail);
    if (!c) continue;
    const basedOn = [...new Set(p.basedOn)];
    // G-8: 全 id が実在し、少なくとも 1 つが不合格のルールか partial/poor（G-5 の後も有効）の AI 項目
    if (basedOn.length === 0 || !basedOn.every(exists) || !basedOn.some(isFailing)) {
      flags.ungroundedDropped += 1;
      continue;
    }
    // G-9: high は不合格のルールか poor を根拠に含むときだけ
    let priority = p.priority;
    if (priority === 'high' && !basedOn.some(isSevere)) {
      priority = 'medium';
      flags.priorityLowered += 1;
    }
    proposals.push({ categoryId: p.categoryId, ...c, priority, effort: p.effort, basedOn });
  }

  // G-3 件数
  const out: DiagnosisPostprocessed = { summary, items, findings: findings.slice(0, L.findings), proposals: proposals.slice(0, L.proposals), flags };

  // G-10 空の結果（「改善点なし」と誤って出さない）。有効な AI 項目 0 は不合格の有無によらず失敗にする（AI が本文を判定できていない）
  const validAi = items.filter((i) => i.verdict !== 'unknown').length;
  const failingRules = ctx.ruleResults.some((r) => r.ok === false);
  if (validAi === 0 || (out.proposals.length === 0 && failingRules)) return { ok: false, code: 'diag-empty', ...out };

  return { ok: true, ...out };
}
