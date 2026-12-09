/**
 * 診断の AI へ送る内容（docs/design/LIVE_DIAGNOSIS_AI.md §2。AC-I05・I06）。純粋関数・ネットワークなし。
 * - 送るのは pages（pageKey p0..p4・相対パス・title・description・見出し・ナビの文字・本文）と ruleResults（id・ok・display）だけ。
 *   ホスト名・画像（URL も alt も）・ヒアリング回答・要件定義書・アカウント・案件名は欄を持たない（§2.2）
 * - 全テキストの除去は redactText → stripBareDomains → 既知名マスク の順（§2.3）。パスは sitemap と同じ redactPathForAi
 * - 既知名の一覧が無い・読めなかった出所がある → AI を呼ばない（ai-names-unavailable。fail-closed）
 * - 字数: トップ 6,000・下層 各 3,000・合計 15,000、ページはトップ＋最大 4（[TARGET]。DIAGNOSIS_AI_LIMITS）
 * - precheckDiagnosisInput（I06）: トップが取れない・robots で禁止・本文 < 200 字 → AI を呼ばず上限を戻す。記録は種別の code だけ
 */
import type { DiagRuleResult } from './diagnosisCatalog';
import { DIAGNOSIS_AI_LIMITS as L, DIAG_PAGE_KEYS } from './diagnosisSchema';
import { NAMES_UNAVAILABLE } from './knownNames';
import { canonicalJson, sha256Hex } from './shared/answersHash';
import { stripBareDomains } from './shared/designRedact';
import { buildNameMatchers, maskKnownNames, type NameMatcher } from './shared/nameMask';
import { redactText } from './shared/redact';
import { redactPathForAi } from './sitemapPayload';

/** 取得・抽出したページ（呼び出し側が extract の結果から作る。headings は文字列か {level,text}） */
export interface DiagnosisSourcePage {
  path: string;
  title: string;
  description: string;
  headings: (string | { level: number; text: string })[];
  nav: string[];
  text: string;
}

export interface DiagnosisPayloadPage {
  pageKey: string;
  path: string;
  title: string;
  description: string;
  headings: string[];
  nav: string[];
  text: string;
}

export interface DiagnosisPayload {
  pages: DiagnosisPayloadPage[];
  ruleResults: DiagRuleResult[];
}

export interface DiagnosisNames {
  names: readonly string[];
  keep: readonly string[];
  unreadable: number;
}

export type BuildDiagnosisPayloadResult =
  | { ok: true; payload: DiagnosisPayload; nameMatcher: NameMatcher }
  | { ok: false; code: typeof NAMES_UNAVAILABLE };

const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g;
const cut = (s: string, n: number) => [...s].slice(0, n).join('');
const listOf = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** §2.3 の順（連絡先 → 裸のドメイン → 既知名）。制御文字も除く */
function cleanText(s: unknown, m: NameMatcher): string {
  const t = typeof s === 'string' ? s : '';
  return maskKnownNames(stripBareDomains(redactText(t)), m).replace(CONTROL, '').trim();
}

function headingText(h: unknown): string {
  if (typeof h === 'string') return h;
  if (h && typeof h === 'object' && typeof (h as { text?: unknown }).text === 'string') {
    const lv = (h as { level?: unknown }).level;
    const t = (h as { text: string }).text;
    return typeof lv === 'number' ? `h${lv}: ${t}` : t;
  }
  return '';
}

function namesOk(n: unknown): n is DiagnosisNames {
  if (!n || typeof n !== 'object') return false;
  const x = n as Partial<DiagnosisNames>;
  // 既知名が 0 件は「取れていない」と同じ扱い（fail-closed。案件名・氏名が 1 件も無いことは通常無い。LIVE_DIAGNOSIS_AI §2.3）
  return Array.isArray(x.names) && x.names.length > 0 && Array.isArray(x.keep) && typeof x.unreadable === 'number' && x.unreadable === 0;
}

export function buildDiagnosisPayload(input: { pages: readonly DiagnosisSourcePage[]; ruleResults: readonly DiagRuleResult[]; names: DiagnosisNames | undefined | null }): BuildDiagnosisPayloadResult {
  if (!namesOk(input.names)) return { ok: false, code: NAMES_UNAVAILABLE };
  const m = buildNameMatchers(input.names.names, input.names.keep);
  const src = (Array.isArray(input.pages) ? input.pages : []).slice(0, Math.min(L.pages, DIAG_PAGE_KEYS.length));
  let budget: number = L.totalTextChars;
  const pages: DiagnosisPayloadPage[] = src.map((p, i) => {
    const perPage = i === 0 ? L.topTextChars : L.subTextChars;
    const text = cut(cleanText(p.text, m), Math.max(0, Math.min(perPage, budget)));
    budget -= [...text].length;
    const path = cut(redactPathForAi(typeof p.path === 'string' && p.path ? p.path : '/', m), L.pathChars);
    return {
      pageKey: DIAG_PAGE_KEYS[i],
      path,
      title: cut(cleanText(p.title, m), L.titleChars),
      description: cut(cleanText(p.description, m), L.descriptionChars),
      headings: listOf<unknown>(p.headings).map((h) => cut(cleanText(headingText(h), m), L.headingChars)).filter(Boolean).slice(0, L.headings),
      nav: listOf<unknown>(p.nav).map((n) => cut(cleanText(n, m), L.navChars)).filter(Boolean).slice(0, L.nav),
      text,
    };
  });
  const ruleResults: DiagRuleResult[] = (Array.isArray(input.ruleResults) ? input.ruleResults : []).map((r) => ({
    id: String(r.id),
    ok: r.ok === true ? true : r.ok === false ? false : null,
    display: cut(cleanText(r.display, m), 60),
  }));
  return { ok: true, payload: { pages, ruleResults }, nameMatcher: m };
}

/** 送る内容の SHA-256（同じ回の再利用の判定。§9.1） */
export function diagnosisInputHash(payload: DiagnosisPayload): Promise<string> {
  return sha256Hex(canonicalJson({ v: 1, payload }));
}

export interface DiagnosisPrecheckInput {
  top: { fetched: boolean; errorCode?: string; text: string; url?: string };
  robotsDisallowed: boolean;
}

export type DiagnosisPrecheck =
  | { ok: true }
  | { ok: false; code: string; callAi: false; refundQuota: true };

export const SITE_TOO_LITTLE_TEXT = 'site-too-little-text';

/** 失敗の種別だけを残す（'timeout' → 'site-timeout'。URL・本文・メッセージは入れない） */
function siteCodeOf(errorCode: unknown): string {
  const c = typeof errorCode === 'string' ? errorCode.toLowerCase() : '';
  if (!/^[a-z0-9-]{1,40}$/.test(c)) return 'site-error';
  return c.startsWith('site-') ? c : `site-${c}`;
}

/** AI を呼ぶ前の関門（I06）。駄目なら AI を呼ばない・上限を戻す */
export function precheckDiagnosisInput(x: DiagnosisPrecheckInput): DiagnosisPrecheck {
  const stop = (code: string): DiagnosisPrecheck => ({ ok: false, code, callAi: false, refundQuota: true });
  if (x.robotsDisallowed) return stop('site-robots-disallow');
  if (!x.top || !x.top.fetched) return stop(siteCodeOf(x.top?.errorCode));
  const chars = [...String(x.top.text ?? '').replace(/\s+/g, '')].length;
  if (chars < L.minTopTextChars) return stop(SITE_TOO_LITTLE_TEXT);
  return { ok: true };
}
