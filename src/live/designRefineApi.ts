import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, db, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';
import { fetchAiImageFor } from './aiVersionApi';
import { BACKEND_AWS } from '@/aws/config';
import { awsRefineHtmlFetcher, awsRefineImport, awsRefineRevDocs, awsRefineRevert, awsRefineStatus, awsRefineSubmit, awsRefineTransition } from '@/aws/data/refine';
import {
  createRefineHtmlReader, refineImportInput, refineKnownImgHashes, refineRevertInput, refineRevsOf, refineStatusInput, refineStatusOf, submitRefineInput, transitionRefineInput,
  type RefineHtmlDoc, type RefineHtmlReader, type RefineRevView, type RefineStatusView, type RefineTransitionAction,
} from './designRefineRead';
import { REFINE_LIMITS } from '@/shared/ai/studioRefine';
import type { FetchStudioImage } from '@/features/studioAi/studioImages';

/**
 * 手直し（HTML 書き出し → 取り込み → 再承認）の live 側の入り口（IMPL_PLAN_STUDIO_HTML_IO U8。入出力の正は functions/src/design/{refine,submitRefine,transitionRefine}.ts）。
 * 書き込みはすべて callable（Rules はクライアントの書き込みを全拒否）。系列の読み取りは社内（admin・担当）だけ（Rules）。
 * 読んだ HTML は表示・書き出しの前に designRefineRead の読み口が sha の再計算と保存の関所を通す＝ここは取得だけ。購読（Listener）は張らない。
 * 失敗は FirebaseError のまま投げる（分類は designRefineRead の refineCallFailure。reason は error.details.reason）。
 * 純関数・入力の組み立て・読み口は designRefineRead.ts（単体テストが直接読む）
 */

const CALL_TIMEOUT_MS = 120_000;
const SUBMIT_TIMEOUT_MS = 300_000; // サーバー側の timeout（300 秒）に合わせる

let fnsInstance: Functions | null = null;
function fns(): Functions {
  if (!fnsInstance) {
    fnsInstance = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(fnsInstance, '127.0.0.1', 5001);
  }
  return fnsInstance;
}

/* ---------- callable ---------- */

/** 状態（mode・今できるか・理由・残りの版・系列のページ）。形が違えば null（画面は区画を出さない） */
export async function fetchRefineStatus(projectId: string): Promise<RefineStatusView | null> {
  if (BACKEND_AWS) return refineStatusOf(await awsRefineStatus(projectId));
  const { data } = await httpsCallable<unknown, unknown>(fns(), 'designRefine', { timeout: CALL_TIMEOUT_MS })(refineStatusInput(projectId));
  return refineStatusOf(data);
}

export interface RefineWriteResult { k: number; sha: string; bytes: number; unchanged: boolean; replayed: boolean; fixed: string[]; contacts: number; refs: number; rootRevision: number }
const writeResultOf = (d: unknown): RefineWriteResult => {
  const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
  return {
    k: Number(o.k), sha: String(o.sha), bytes: Number(o.bytes), unchanged: o.unchanged === true, replayed: o.replayed === true,
    fixed: Array.isArray(o.fixed) ? o.fixed.filter((x): x is string => typeof x === 'string') : [], contacts: Number(o.contacts) || 0, refs: Number(o.refs) || 0, rootRevision: Number(o.rootRevision),
  };
};

export async function importRefine(projectId: string, a: Parameters<typeof refineImportInput>[1]): Promise<RefineWriteResult> {
  if (BACKEND_AWS) return writeResultOf(await awsRefineImport(refineImportInput(projectId, a)));
  const { data } = await httpsCallable<unknown, unknown>(fns(), 'designRefine', { timeout: CALL_TIMEOUT_MS })(refineImportInput(projectId, a));
  return writeResultOf(data);
}

export async function revertRefine(projectId: string, a: Parameters<typeof refineRevertInput>[1]): Promise<RefineWriteResult> {
  if (BACKEND_AWS) return writeResultOf(await awsRefineRevert(refineRevertInput(projectId, a)));
  const { data } = await httpsCallable<unknown, unknown>(fns(), 'designRefine', { timeout: CALL_TIMEOUT_MS })(refineRevertInput(projectId, a));
  return writeResultOf(data);
}

export interface SubmitRefineResult { revision: number; contentHash: string; changedPageCount: number; contactsReplaced: number; duplicate: boolean }
/** 再承認の依頼（お客様の確認待ちにする）。acked は確認したページ（変わったページ全部。{pageKey, curSha}） */
export async function submitDesignRefine(projectId: string, expectRefineHash: string, acked: Parameters<typeof submitRefineInput>[2]): Promise<SubmitRefineResult> {
  const data: Record<string, unknown> = BACKEND_AWS
    ? await awsRefineSubmit(submitRefineInput(projectId, expectRefineHash, acked))
    : (await httpsCallable<unknown, Record<string, unknown>>(fns(), 'submitDesignRefine', { timeout: SUBMIT_TIMEOUT_MS })(submitRefineInput(projectId, expectRefineHash, acked))).data;
  return { revision: Number(data.revision), contentHash: String(data.contentHash), changedPageCount: Number(data.changedPageCount) || 0, contactsReplaced: Number(data.contactsReplaced) || 0, duplicate: data.duplicate === true };
}

export interface TransitionRefineResult { revision: number; duplicate: boolean }
/** 取り下げ（社内・理由必須）・承認（お客様）・代理承認（admin・理由必須） */
export async function transitionDesignRefine(projectId: string, action: RefineTransitionAction, shown: { revision: number; contentHash: string; variant: string }, note: string | null): Promise<TransitionRefineResult> {
  const data: Record<string, unknown> = BACKEND_AWS
    ? await awsRefineTransition(transitionRefineInput(projectId, action, shown, note))
    : (await httpsCallable<unknown, Record<string, unknown>>(fns(), 'transitionDesignRefine', { timeout: CALL_TIMEOUT_MS })(transitionRefineInput(projectId, action, shown, note))).data;
  return { revision: Number(data.revision), duplicate: data.duplicate === true };
}

/* ---------- 系列の読み取り（社内だけ。取得だけで検査は読み口） ---------- */

const seriesHtmlDoc = (projectId: string, root: number) => async (sha: string): Promise<RefineHtmlDoc | null> => {
  const s = await getDoc(doc(db, 'projects', projectId, 'designRefine', `r${root}`, 'html', sha));
  return s.exists() ? (s.data() as RefineHtmlDoc) : null;
};
const versionHtmlDoc = (projectId: string, rev: number) => async (sha: string): Promise<RefineHtmlDoc | null> => {
  const s = await getDoc(doc(db, 'projects', projectId, 'designVersions', `r${rev}`, 'aiHtml', sha));
  return s.exists() ? (s.data() as RefineHtmlDoc) : null;
};

/**
 * 系列 r{root} の HTML の読み口（系列の html → 根の版の aiHtml → 今の承認版の aiHtml の順。案件・根の版・承認版が変わったら作り直す＝キャッシュを捨てる）。
 * 承認版が再承認の版（根の版と別）のとき、比較表示が読む「承認版のページ」はその版の aiHtml にある
 */
export function useRefineHtmlReader(projectId: string | null, root: number | null, approvedRevision: number | null = null): RefineHtmlReader | null {
  return useMemo(() => {
    if (!projectId || root === null) return null;
    if (BACKEND_AWS) return createRefineHtmlReader([awsRefineHtmlFetcher(projectId)]); // the server resolves series copy -> root version itself
    const fetches = [seriesHtmlDoc(projectId, root), versionHtmlDoc(projectId, root)];
    if (approvedRevision !== null && approvedRevision !== root) fetches.push(versionHtmlDoc(projectId, approvedRevision));
    return createRefineHtmlReader(fetches);
  }, [projectId, root, approvedRevision]);
}

/** 根の版の目録の imgHashes（取り込みで埋め込み画像を元に戻してよい sha。B-5）。読めなければ空（呼び出し側は HTML の参照からも集める） */
export async function fetchRefineKnownImgHashes(projectId: string, root: number): Promise<string[]> {
  if (BACKEND_AWS) return []; // no catalogue read route: the caller also collects them from the HTML refs (the server re-checks R-3)
  const s = await getDoc(doc(db, 'projects', projectId, 'designVersions', `r${root}`));
  return s.exists() ? refineKnownImgHashes(s.data()) : [];
}

/** 画像の読み口（根の版の aiImg。書き出し・プレビューの画像。検査は studioImages が行う） */
export const refineImageFetcher = (projectId: string, root: number): FetchStudioImage => (BACKEND_AWS ? async () => null : fetchAiImageFor(projectId, root)); // AWS: no version image route yet = placeholder frames

/** ページの履歴（k の昇順・最大 50 件）。壊れた文書は除いて bad に数える。1 回の getDocs（購読しない。取り込み・戻すの後は reload） */
export async function fetchRefineRevs(projectId: string, root: number, pageKey: string): Promise<{ revs: RefineRevView[]; bad: number }> {
  if (BACKEND_AWS) return refineRevsOf(await awsRefineRevDocs(projectId, pageKey));
  const snap = await getDocs(query(collection(db, 'projects', projectId, 'designRefine', `r${root}`, 'pages', pageKey, 'revs'), orderBy('k', 'asc'), limit(REFINE_LIMITS.maxHistory)));
  return refineRevsOf(snap.docs.map((d) => ({ id: d.id, data: d.data() })));
}

/* ---------- hooks ---------- */

interface Loaded<T> { data: T; loading: boolean; error: Error | null; reload: () => void }

function useLoaded<T>(key: string | null, load: () => Promise<T>, empty: T): Loaded<T> {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; data: T; error: Error | null } | null>(null);
  useEffect(() => {
    if (key === null) return undefined;
    let alive = true;
    const k = `${key}#${tick}`;
    load().then((data) => { if (alive) setState({ key: k, data, error: null }); }, (e: unknown) => {
      console.warn('design.refine load failed', { key });
      if (alive) setState({ key: k, data: empty, error: e instanceof Error ? e : new Error(String(e)) });
    });
    return () => { alive = false; };
    // load・empty は key と一緒に決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const current = key !== null && state !== null && state.key === `${key}#${tick}`;
  return { data: current ? state.data : empty, loading: key !== null && !current, error: current ? state.error : null, reload };
}

/**
 * designRefine の状態（enabled=false なら呼ばない＝区画を出さない役割・承認前）。取り込み・依頼・取り下げの後は reload。失敗・形が違うときは status=null（区画を出さない）。
 * stamp は状態を変える外の値（要約の再承認の状態・承認版の番号・制作の状態）をつないだ文字列: 変わったら取り直す（古い usable・pages を出し続けない。D）。
 * 取り直している間は直前の状態を出したまま（区画が消えて開いたダイアログが閉じない）。案件が変わったら捨てる
 */
export function useRefineStatus(projectId: string | null, enabled: boolean, stamp = ''): { status: RefineStatusView | null; loading: boolean; error: Error | null; reload: () => void } {
  const pid = enabled && projectId ? projectId : null;
  const [tick, setTick] = useState(0);
  const [st, setSt] = useState<{ pid: string; data: RefineStatusView | null; error: Error | null } | null>(null);
  useEffect(() => {
    if (pid === null) return undefined;
    let alive = true;
    fetchRefineStatus(pid).then((data) => { if (alive) setSt({ pid, data, error: null }); }, (e: unknown) => {
      console.warn('design.refine load failed', { key: 'status' });
      if (alive) setSt({ pid, data: null, error: e instanceof Error ? e : new Error(String(e)) });
    });
    return () => { alive = false; };
  }, [pid, stamp, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const cur = pid !== null && st !== null && st.pid === pid ? st : null;
  return useMemo(() => ({ status: cur?.data ?? null, loading: pid !== null && cur === null, error: cur?.error ?? null, reload }), [cur, pid, reload]);
}

/** ページの履歴（root・pageKey が決まっているときだけ読む） */
export function useRefineRevs(projectId: string | null, root: number | null, pageKey: string | null): { revs: RefineRevView[]; bad: number; loading: boolean; error: Error | null; reload: () => void } {
  const q = useLoaded<{ revs: RefineRevView[]; bad: number }>(projectId && root !== null && pageKey ? `rrv:${projectId}:${root}:${pageKey}` : null, () => fetchRefineRevs(projectId!, root!, pageKey!), { revs: [], bad: 0 });
  return useMemo(() => ({ revs: q.data.revs, bad: q.data.bad, loading: q.loading, error: q.error, reload: q.reload }), [q.data, q.loading, q.error, q.reload]);
}

/* ---------- ダウンロード（書き出しのファイルを端末へ保存する。表示には使わない） ---------- */

/** UTF-8（BOM なし）の HTML を端末へ保存する。ブラウザの外では何もしない */
export function downloadRefineFile(fileName: string, text: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([text], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
