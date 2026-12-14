import { sha256Hex } from '@/shared/ai/answersHash';
import { REFINE_LIMITS, type RefineReason } from '@/shared/ai/studioRefine';
import { injectRefineCsp, normalizeRefineImport } from '@/shared/ai/studioRefineHtml';
import type { StudioSavedCode } from '@/shared/ai/studioAiSaved';
import type { FetchRefineHtml, RefineRevView, RefineStatusView } from '@/live/designRefineRead';

/**
 * デモ（GitHub Pages）の「採用したデザインの手直し」の見本（IMPL_PLAN_STUDIO_HTML_IO U12・A-HIO-10・NC-HIO-8）。純関数。React・Firebase を import しない。
 * 取り込み・戻すは本番と同じ共有の検査（normalizeRefineImport）を通す（デモでも検査は同じ）。結果はメモリの中だけで、どこにも保存しない（ページを読み直せば元に戻る）。
 * 画面の部品（RefinePanel など）は本番と同じ物を使う。ここは本番の callable の代わりに「手直しの系列の写し」を持つだけ
 */

export interface DemoRefineEntry { k: number; sha: string; origin: 'import' | 'revert'; revertTo?: number; at: string }
export interface DemoRefinePage { pageKey: string; rootSha: string; entries: DemoRefineEntry[] }
export interface DemoRefineStore {
  pages: DemoRefinePage[];
  /** sha → HTML（検査を通った物だけ） */
  docs: Readonly<Record<string, string>>;
}

const utf8Len = (s: string): number => new TextEncoder().encode(s).length;
const curOf = (p: DemoRefinePage): { cur: number; sha: string } => {
  const last = p.entries[p.entries.length - 1];
  return last ? { cur: last.k, sha: last.sha } : { cur: 0, sha: p.rootSha };
};

/** 承認済みの見本（ページごとの HTML）から第 0 版を作る。CSP を入れて sha を付ける（本番の根の版と同じ形） */
export async function demoRefineSeed(pages: readonly { pageKey: string; html: string }[]): Promise<DemoRefineStore> {
  const docs: Record<string, string> = {};
  const out: DemoRefinePage[] = [];
  for (const p of pages) {
    const html = injectRefineCsp(p.html) ?? p.html;
    const sha = await sha256Hex(html);
    docs[sha] = html;
    out.push({ pageKey: p.pageKey, rootSha: sha, entries: [] });
  }
  return { pages: out, docs };
}

/** 本番の status の代わり（デモは mode on・いつでも使える） */
export function demoRefineStatus(store: DemoRefineStore): RefineStatusView {
  const used = store.pages.reduce((n, p) => n + p.entries.length, 0);
  return {
    mode: 'on', usable: true, reason: null, customerVisible: true, revisionsLeft: Math.max(0, REFINE_LIMITS.maxRevision - 1 - used), rootRevision: 1, approvedRevision: 1,
    pages: store.pages.map((p) => ({ pageKey: p.pageKey, cur: curOf(p).cur, curSha: curOf(p).sha, rootSha: p.rootSha, prevSha: p.rootSha })), // デモは再承認が通らない＝承認版は第 0 版のまま
  };
}

/** 読み口へ渡す取得関数（本番の html 文書と同じ形。読み口が sha を再計算して検査する） */
export const demoRefineFetch = (store: DemoRefineStore): FetchRefineHtml => async (sha) => {
  const html = store.docs[sha];
  return html === undefined ? null : { html, bytes: utf8Len(html), htmlSha256: sha };
};

/** ページの履歴（k の昇順） */
export function demoRefineRevs(store: DemoRefineStore, pageKey: string): RefineRevView[] {
  const p = store.pages.find((x) => x.pageKey === pageKey);
  return (p?.entries ?? []).map((e) => ({
    k: e.k, htmlSha: e.sha, bytes: utf8Len(store.docs[e.sha] ?? ''), origin: e.origin, ...(e.origin === 'revert' && e.revertTo !== undefined ? { revertTo: e.revertTo } : {}), at: e.at,
  }));
}

export type DemoRefineResult =
  | { ok: true; store: DemoRefineStore; k: number; unchanged: boolean; fixed: string[]; contacts: number }
  | { ok: false; reason: RefineReason; codes: StudioSavedCode[] };

const withEntry = (store: DemoRefineStore, pageKey: string, entry: DemoRefineEntry, doc?: { sha: string; html: string }): DemoRefineStore => ({
  pages: store.pages.map((p) => (p.pageKey === pageKey ? { ...p, entries: [...p.entries, entry] } : p)),
  docs: doc ? { ...store.docs, [doc.sha]: doc.html } : store.docs,
});

/** 取り込み。共有の normalizeRefineImport を通った物だけを積む。画面が見ていた今の sha（expectCurSha）と違えば state-moved */
export async function demoRefineImport(store: DemoRefineStore, a: { pageKey: string; html: string; expectCurSha: string; at: string }): Promise<DemoRefineResult> {
  const p = store.pages.find((x) => x.pageKey === a.pageKey);
  if (!p) return { ok: false, reason: 'permission-denied', codes: [] };
  const cur = curOf(p);
  if (cur.sha !== a.expectCurSha) return { ok: false, reason: 'state-moved', codes: [] };
  const n = await normalizeRefineImport(a.html);
  if (!n.ok) return { ok: false, reason: n.reason, codes: n.codes };
  // デモには画像の根の版が無い（画像の参照を含む手直しは取り込めない）
  if (n.refs.length > 0) return { ok: false, reason: 'image-missing', codes: [] };
  if (n.sha === cur.sha) return { ok: true, store, k: cur.cur, unchanged: true, fixed: n.fixed, contacts: n.contacts };
  if (cur.cur >= REFINE_LIMITS.maxHistory) return { ok: false, reason: 'history-full', codes: [] };
  const k = cur.cur + 1;
  return { ok: true, store: withEntry(store, a.pageKey, { k, sha: n.sha, origin: 'import', at: a.at }, { sha: n.sha, html: n.html }), k, unchanged: false, fixed: n.fixed, contacts: n.contacts };
}

/** 戻す（過去の版 toRev の中身を新しい版として積む。0 は承認版）。今と同じ中身なら積まない */
export function demoRefineRevert(store: DemoRefineStore, a: { pageKey: string; toRev: number; expectCurSha: string; at: string }): DemoRefineResult {
  const p = store.pages.find((x) => x.pageKey === a.pageKey);
  if (!p) return { ok: false, reason: 'permission-denied', codes: [] };
  const cur = curOf(p);
  if (cur.sha !== a.expectCurSha) return { ok: false, reason: 'state-moved', codes: [] };
  const sha = a.toRev === 0 ? p.rootSha : p.entries.find((e) => e.k === a.toRev)?.sha;
  if (!sha || store.docs[sha] === undefined) return { ok: false, reason: 'state-moved', codes: [] };
  if (sha === cur.sha) return { ok: true, store, k: cur.cur, unchanged: true, fixed: [], contacts: 0 };
  if (cur.cur >= REFINE_LIMITS.maxHistory) return { ok: false, reason: 'history-full', codes: [] };
  const k = cur.cur + 1;
  return { ok: true, store: withEntry(store, a.pageKey, { k, sha, origin: 'revert', revertTo: a.toRev, at: a.at }), k, unchanged: false, fixed: [], contacts: 0 };
}
