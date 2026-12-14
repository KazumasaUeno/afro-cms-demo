import { sha256Hex } from '@/shared/ai/answersHash';
import { isStudioAiPageKey } from '@/shared/ai/studioAiPage';
import { studioImageRefs } from '@/shared/ai/studioAiImages';
import {
  REFINE_LIMITS, buildExportMark, isRefineReason, refineExportFileName,
  type ExportMark, type RefineMode, type RefineReason,
} from '@/shared/ai/studioRefine';
import { buildExportFile, refineStoreGate, type ExportImage, type ExportImageMime } from '@/shared/ai/studioRefineHtml';
import { refineWorkHashOf } from '@/shared/ai/refineWorkHash';
import { neutralizeLinks } from '@/shared/ai/studioNeutralize';
import { replaceContactsInHtml } from '@/shared/ai/studioDesignVersion';
import type { StudioSavedCode } from '@/shared/ai/studioAiSaved';
import { studioAiHtmlRenderable } from '@/features/studioAi/studioAiUi';
import { loadStudioImagesDetailed, type FetchStudioImage } from '@/features/studioAi/studioImages';
import { toIso } from './model';

/**
 * 採用デザインの手直し（HTML 書き出し → 取り込み）の画面側の読み口と入力の組み立て（IMPL_PLAN_STUDIO_HTML_IO U8。純関数。React・Firebase を import しない）。
 * - 系列（designRefine/r{N}）は社内（admin・担当）だけが読める。表示・書き出しの前に必ず sha を再計算し、保存の関所（refineStoreGate＝安全検査＋CSP の不変条件）を通す（SO-SEC-HIO-02）
 * - 検査に落ちた・sha が合わない HTML は html を返さない（表示にも書き出しにも使わせない＝SO-SEC-HIO-17）
 * - 書き出しのファイルは pid・会社名・uid を持たない（引数に取らない＝SO-SEC-HIO-16）
 * - callable の入力はサーバーの許可キーだけを組む（余計なキーを足さない）。文言は持たない（画面 U9 の refineUi が reason から作る）
 */

const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;

/* ---------- status（callable designRefine の出力。サーバーの形を検査して使う） ---------- */

/** prevSha = 今の承認版（根の版または再承認の版）のページの sha。「変わったページ」・比較表示の基準（サーバーの submitRefine と同じ）。rootSha は根の版（履歴の第 0 版） */
export interface RefineStatusPageView { pageKey: string; cur: number; curSha: string; rootSha: string; prevSha: string }
export interface RefineStatusView {
  mode: RefineMode;
  /** 取り込み・戻すが今できるか（できない理由は reason） */
  usable: boolean;
  reason: RefineReason | null;
  /** 再承認の版をお客様に見せる見込み（社内確認用なら false） */
  customerVisible: boolean;
  revisionsLeft: number;
  rootRevision: number | null;
  /** 今の承認版の番号（比較表示が承認版の HTML を読む） */
  approvedRevision: number | null;
  pages: RefineStatusPageView[];
}

const MODES: readonly string[] = ['off', 'internal', 'on'];

/** 形が違えば null（画面は区画を出さない＝fail-closed）。cur=0 は curSha=rootSha でなければ壊れた系列として全体を null にする */
export function refineStatusOf(raw: unknown): RefineStatusView | null {
  if (!isObj(raw) || typeof raw.mode !== 'string' || !MODES.includes(raw.mode) || typeof raw.usable !== 'boolean' || typeof raw.customerVisible !== 'boolean') return null;
  if (!(raw.reason === null || isRefineReason(raw.reason)) || !isInt(raw.revisionsLeft, -1000) || !(raw.rootRevision === null || isInt(raw.rootRevision, 1)) || !(raw.approvedRevision === null || isInt(raw.approvedRevision, 1))) return null;
  if (!Array.isArray(raw.pages) || raw.pages.length > 60) return null;
  const pages: RefineStatusPageView[] = [];
  const seen = new Set<string>();
  for (const p of raw.pages) {
    if (!isObj(p) || !isStudioAiPageKey(p.pageKey) || seen.has(p.pageKey) || !isInt(p.cur, 0) || p.cur > REFINE_LIMITS.maxHistory) return null;
    if (typeof p.curSha !== 'string' || !HEX64.test(p.curSha) || typeof p.rootSha !== 'string' || !HEX64.test(p.rootSha) || typeof p.prevSha !== 'string' || !HEX64.test(p.prevSha)) return null;
    if (p.cur === 0 && p.curSha !== p.rootSha) return null;
    seen.add(p.pageKey);
    pages.push({ pageKey: p.pageKey, cur: p.cur, curSha: p.curSha, rootSha: p.rootSha, prevSha: p.prevSha });
  }
  return { mode: raw.mode as RefineMode, usable: raw.usable, reason: raw.reason as RefineReason | null, customerVisible: raw.customerVisible, revisionsLeft: raw.revisionsLeft, rootRevision: raw.rootRevision as number | null, approvedRevision: raw.approvedRevision as number | null, pages };
}

/**
 * 手直しがあるページ候補（今の手直しが**今の承認版**のページと違う＝curSha ≠ prevSha）。根の版（rootSha）とは比べない:
 * 再承認の版 B が承認された後に根の版 A へ戻したページは、curSha=rootSha でも承認版（B）と違う＝変わったページ（サーバーの submitRefine と同じ基準）。
 * 連絡先の置き換えで承認版と同じになるページは refineSameAfterCopy で外す（サーバーは写した後の sha で比べる）
 */
export const refineChangedPageKeys = (pages: readonly Pick<RefineStatusPageView, 'pageKey' | 'curSha' | 'prevSha'>[]): string[] => pages.filter((p) => p.curSha !== p.prevSha).map((p) => p.pageKey);

/** サーバーが版へ写すときと同じ変換（neutralizeLinks → 連絡先の置き換え）をした後の sha が、承認版のページの sha と同じか（同じなら「変わっていない」） */
export async function refineSameAfterCopy(html: string, prevSha: string): Promise<boolean> {
  return (await sha256Hex(replaceContactsInHtml(neutralizeLinks(html)).html)) === prevSha;
}

/** 根の版の目録の imgHashes（取り込みで埋め込み画像を元に戻してよい sha の目録。B-5）。形が違う値は除く */
export function refineKnownImgHashes(manifest: unknown): string[] {
  const h = isObj(manifest) ? manifest.imgHashes : undefined;
  return Array.isArray(h) ? [...new Set(h.filter((x): x is string => typeof x === 'string' && HEX64.test(x)))] : [];
}

/* ---------- 履歴（designRefine/r{N}/pages/{pageKey}/revs/{k}。社内だけ読める） ---------- */

export interface RefineRevView { k: number; htmlSha: string; bytes: number; origin: 'import' | 'revert'; revertTo?: number; at?: string }

/** revs の 1 文書 → 表示用。文書 ID（10 進の k）と中身の k が違う・sha の形が違う・origin が未知なら null（出さない）。uid は持たない */
export function refineRevOf(id: string, d: unknown): RefineRevView | null {
  if (!isObj(d) || !/^[1-9]\d{0,2}$/.test(id) || d.k !== Number(id) || d.k > REFINE_LIMITS.maxHistory) return null;
  if (typeof d.htmlSha !== 'string' || !HEX64.test(d.htmlSha) || !isInt(d.bytes, 0) || (d.origin !== 'import' && d.origin !== 'revert')) return null;
  const at = toIso(d.at) ?? (typeof d.at === 'string' ? d.at : undefined);
  return {
    k: d.k, htmlSha: d.htmlSha, bytes: d.bytes, origin: d.origin,
    ...(d.origin === 'revert' && isInt(d.revertTo, 0) ? { revertTo: d.revertTo } : {}),
    ...(at ? { at } : {}),
  };
}

/** 履歴の一覧（k の昇順・壊れた文書は数えて除く。bad > 0 は画面が「履歴の一部を表示できません」を出す材料） */
export function refineRevsOf(docs: readonly { id: string; data: unknown }[]): { revs: RefineRevView[]; bad: number } {
  const revs: RefineRevView[] = [];
  let bad = 0;
  for (const d of docs) {
    const r = refineRevOf(d.id, d.data);
    if (r) revs.push(r); else bad++;
  }
  return { revs: revs.sort((a, b) => a.k - b.k), bad };
}

/* ---------- HTML の読み口（表示・書き出しの前に sha の再計算と保存の関所） ---------- */

export type RefineHtmlReason = 'missing' | 'fetch-failed' | 'hash-mismatch' | 'invalid' | 'unrenderable';
export type RefineHtmlRead = { ok: true; html: string; sha: string } | { ok: false; reason: RefineHtmlReason; gate?: RefineReason; codes?: StudioSavedCode[] };

/** html 文書（designRefine/r{N}/html/{sha}・designVersions/r{M}/aiHtml/{sha}）の形。形の検査は読み口が行う */
export interface RefineHtmlDoc { html?: unknown; bytes?: unknown; htmlSha256?: unknown }
export type FetchRefineHtml = (sha: string) => Promise<RefineHtmlDoc | null | undefined>;

const utf8Len = (s: string): number => new TextEncoder().encode(s).length;

async function readOne(sha: string, fetches: readonly FetchRefineHtml[]): Promise<RefineHtmlRead> {
  if (!HEX64.test(sha)) return { ok: false, reason: 'missing' };
  let doc: RefineHtmlDoc | null | undefined = null;
  // 系列の html を先に、無ければ根の版の aiHtml（第 0 版）から（サーバーの revert と同じ順）。在るのに壊れている文書は次へ落とさない（改ざんを隠さない）
  for (const f of fetches) {
    try { doc = await f(sha); } catch { return { ok: false, reason: 'fetch-failed' }; }
    if (doc) break;
  }
  if (!doc || typeof doc.html !== 'string') return { ok: false, reason: 'missing' };
  // 求めた sha（系列・目録の値）・本文から再計算した sha・文書の申告・bytes がすべて一致すること
  if (doc.htmlSha256 !== sha || (await sha256Hex(doc.html)) !== sha || doc.bytes !== utf8Len(doc.html)) return { ok: false, reason: 'hash-mismatch' };
  const gate = refineStoreGate(doc.html);
  if (!gate.ok) return { ok: false, reason: 'invalid', gate: gate.reason, codes: gate.codes };
  if (!studioAiHtmlRenderable(doc.html)) return { ok: false, reason: 'unrenderable' };
  return { ok: true, html: doc.html, sha };
}

/** 系列ごとの読み口（検査を通った sha だけをメモリに持つ。読めなかった結果は覚えない＝次の読み込みで取り直す） */
export function createRefineHtmlReader(fetches: readonly FetchRefineHtml[]) {
  const cache = new Map<string, Promise<RefineHtmlRead>>();
  return {
    read(sha: string): Promise<RefineHtmlRead> {
      const hit = cache.get(sha);
      if (hit) return hit;
      const p = readOne(sha, fetches);
      cache.set(sha, p);
      void p.then((r) => { if (!r.ok && cache.get(sha) === p) cache.delete(sha); });
      return p;
    },
    cache,
  };
}
export type RefineHtmlReader = ReturnType<typeof createRefineHtmlReader>;

/* ---------- 書き出しのファイル ---------- */

export type RefineExportFail = { ok: false; reason: RefineReason | 'not-readable'; codes: StudioSavedCode[] };
export interface RefineExportOk {
  ok: true;
  fileName: string;
  text: string;
  bytes: number;
  /** 画像を埋め込んだ数 */
  embedded: number;
  /** 読めなかった・検査に落ちた画像の sha（その枠は空のまま書き出す。画面が注意を出す材料。件数だけ見せる） */
  missing: string[];
}

function dataUrlToImage(dataUrl: string): ExportImage | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    return { mime: m[1] as ExportImageMime, data };
  } catch { return null; }
}

/**
 * 読み口を通った HTML → 書き出すファイル。読み口が ok でなければ作らない（検査に落ちる物は書き出さない＝HIO-TEST-17）。
 * 画像は fetchImage（根の版の aiImg）で読んで sha・型・画素を検査してから埋め込む（P-6）。fetchImage が無い・参照が無いときは埋め込まない。
 * pageLabel はページ名だけ（会社名・サイト名を入れない）。印は根の版の番号・pageKey・k・sha だけ
 */
export async function buildRefineExport(read: RefineHtmlRead, o: { rootRevision: number; pageKey: string; pageLabel: string; k: number; date: Date; fetchImage?: FetchStudioImage | null }): Promise<RefineExportOk | RefineExportFail> {
  if (!read.ok) return { ok: false, reason: 'not-readable', codes: [] };
  let images: Map<string, ExportImage> | undefined;
  const refs = studioImageRefs(read.html);
  if (o.fetchImage && refs.length > 0) {
    const { loaded } = await loadStudioImagesDetailed(refs, o.fetchImage, { retryDelaysMs: [] });
    images = new Map();
    for (const [sha, img] of loaded) { const e = dataUrlToImage(img.dataUrl); if (e) images.set(sha, e); }
  }
  const mark: ExportMark = { rootRevision: o.rootRevision, pageKey: o.pageKey, k: o.k, sha: read.sha };
  buildExportMark(mark); // 形が違えば throw（組み立てる側の誤り。ファイルを作る前に落とす）
  const f = buildExportFile(read.html, mark, images);
  if (!f.ok) return { ok: false, reason: f.reason, codes: f.codes };
  return { ok: true, fileName: refineExportFileName(o.pageLabel, o.k, o.date), text: f.text, bytes: f.bytes, embedded: f.embedded, missing: refs.filter((s) => !images?.has(s)) };
}

/* ---------- callable の入力（サーバーの許可キーだけ。strictInput が余分なキーを拒否する） ---------- */

export const refineStatusInput = (projectId: string) => ({ op: 'status' as const, projectId });

export const refineImportInput = (projectId: string, a: { pageKey: string; html: string; expectCurSha: string; requestId: string; confirmReviewed: boolean }) => ({
  op: 'import' as const, projectId, pageKey: a.pageKey, html: a.html, expectCurSha: a.expectCurSha, requestId: a.requestId, confirmReviewed: a.confirmReviewed,
});

export const refineRevertInput = (projectId: string, a: { pageKey: string; toRev: number; expectCurSha: string; requestId: string }) => ({
  op: 'revert' as const, projectId, pageKey: a.pageKey, toRev: a.toRev, expectCurSha: a.expectCurSha, requestId: a.requestId,
});

/** 依頼の入力。expectRefineHash は画面が見ていた系列の組（refineWorkHashOf）・acks は変わったページの {pageKey, sha=今の sha}（確認したページ） */
export const submitRefineInput = (projectId: string, expectRefineHash: string, acked: readonly { pageKey: string; curSha: string }[]) => ({
  projectId, expectRefineHash, acks: acked.map((p) => ({ pageKey: p.pageKey, sha: p.curSha })),
});
/** 画面が見ている系列の組の hash（status の pages から。サーバーの workHash と同じ式） */
export const refineWorkHashOfStatus = (pages: readonly RefineStatusPageView[]): Promise<string> => refineWorkHashOf(pages);

export type RefineTransitionAction = 'withdraw' | 'approve' | 'proxyApprove';
/** transitionDesignRefine の入力（action ごとの許可キーだけ。withdraw は contentHash・variant を送らない・approve は note を送らない） */
export function transitionRefineInput(projectId: string, action: RefineTransitionAction, shown: { revision: number; contentHash: string; variant: string }, note: string | null) {
  if (action === 'withdraw') return { projectId, action, revision: shown.revision, note: note ?? '' };
  if (action === 'approve') return { projectId, action, revision: shown.revision, contentHash: shown.contentHash, variant: shown.variant };
  return { projectId, action, revision: shown.revision, contentHash: shown.contentHash, variant: shown.variant, note: note ?? '' };
}

/**
 * 書き込みの requestId を「同じ操作の入力」ごとに保つ（M）。応答が届かなかった押し直しが毎回別の鍵になると、サーバーの冪等（requestId）が効かず二重に書かれうる。
 * 呼び出し側は操作の入力から opKey を作り、idFor(opKey) を送り、結果が出たら done(opKey)（通信の失敗のときは残す＝同じ操作の再試行は同じ鍵）
 */
export function createRequestIdKeeper(make: () => string, max = 64) {
  const ids = new Map<string, string>();
  return {
    idFor(opKey: string): string {
      let id = ids.get(opKey);
      if (!id) {
        if (ids.size >= max) ids.delete(ids.keys().next().value as string);
        id = make();
        ids.set(opKey, id);
      }
      return id;
    },
    done(opKey: string): void { ids.delete(opKey); },
    size: () => ids.size,
  };
}

/* ---------- 失敗の分類（文言は持たない。画面 U9 が reason から作る） ---------- */

export interface RefineCallFailure {
  code: string;
  /** サーバーが返した reason（語彙に無ければ null）。permission-denied は 'permission-denied'・resource-exhausted（rate）は 'rate-limited' */
  reason: RefineReason | null;
  /** 取り込みの検査の詳細コード（件数が多くても先頭 20 件まで。文字列のみ） */
  codes: string[];
  /** 通信の失敗（再試行してよい）か */
  network: boolean;
  /** aborted（別の操作が先に入った。読み直して再操作） */
  conflict: boolean;
}

const NETWORK_CODES = new Set(['unavailable', 'deadline-exceeded', 'internal', 'cancelled', 'unknown']);

export function refineCallFailure(e: unknown): RefineCallFailure {
  const code = String((e as { code?: unknown })?.code ?? '').replace(/^functions\//, '');
  const details = (e as { details?: unknown })?.details;
  const d = isObj(details) ? details : {};
  const rawReason = typeof details === 'string' ? details : d.reason;
  let reason: RefineReason | null = isRefineReason(rawReason) ? rawReason : null;
  if (!reason && code === 'permission-denied') reason = 'permission-denied';
  if (!reason && code === 'resource-exhausted') reason = 'rate-limited';
  const codes = Array.isArray(d.codes) ? d.codes.filter((c): c is string => typeof c === 'string').slice(0, 20) : [];
  return { code, reason, codes, network: NETWORK_CODES.has(code), conflict: code === 'aborted' };
}
