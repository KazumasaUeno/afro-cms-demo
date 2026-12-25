import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, onSnapshot } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, db, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';
import { useSnapshot } from './useSnapshot';
import { BACKEND_AWS } from '@/aws/config';
import { awsDeletePage, awsPurge, awsReadPageVariants, awsReadVariant, awsReadWorkImage, awsResetStyle, awsSaveTargets, awsStartRun, readStudio, studioTag } from '@/aws/data/studio';
import { useApiQuery } from '@/aws/data/useApiQuery';
import { STUDIO_AI_VARIANT_IDS } from '@/shared/ai/studioAiVariants';
import {
  parseStudioAiUsage, parseStudioAiLock, parseStudioAiPage, parseStudioAiStyle, parseStudioAiTargets, parseStudioAiVariant,
  type StudioAiUsage, type StudioAiLockDoc, type StudioAiPageDoc, type StudioAiStyleDoc, type StudioAiTargetsDoc, type StudioAiVariantDoc,
} from '@/features/studioAi/studioAiUi';
import { loadStudioImagesDetailed, refsOfStudioHtml, type FetchStudioImage, type LoadedStudioImage } from '@/features/studioAi/studioImages';

/**
 * デザインスタジオのページごと AI 3 案（段階 1）の live 側の入り口（U6）。callable の呼び出しと Firestore の購読を 1 か所にまとめる
 * （callable の入出力の形は docs/design/DATA_STUDIO_AI_DESIGN.md §9。サーバー側と食い違ったらこのファイルだけ直す）。
 * 書き込みはすべて callable（studioAi* は Rules でクライアント全拒否）。**サイトマップの文書・版・hash には書かない**
 * （saveSitemapEdits・setSitemap は使わない＝A1。tests/unit/studioAiUi.test.mjs が import を検査する）
 */

const CALL_TIMEOUT_MS = 60_000;

let fnsInstance: Functions | null = null;
function fns(): Functions {
  if (!fnsInstance) {
    fnsInstance = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(fnsInstance, '127.0.0.1', 5001);
  }
  return fnsInstance;
}

async function call<O>(name: string, input: Record<string, unknown>): Promise<O> {
  const { data } = await httpsCallable<Record<string, unknown>, O>(fns(), name, { timeout: CALL_TIMEOUT_MS })(input);
  return data;
}

/** getStudioAiStatus の応答（画面の出し分けの正。フラグは画面に持たせない） */
export interface StudioAiStatus { enabled: boolean; canGenerate: boolean; canEditTargets: boolean; monthJpy: number | null; stitch: StudioAiUsage['stitch'] }

const DISABLED: StudioAiStatus = { enabled: false, canGenerate: false, canEditTargets: false, monthJpy: null, stitch: null };

export function parseStatus(d: unknown): StudioAiStatus {
  if (!d || typeof d !== 'object') return DISABLED;
  const o = d as Record<string, unknown>;
  return {
    enabled: o.enabled === true, canGenerate: o.canGenerate === true, canEditTargets: o.canEditTargets === true,
    ...parseStudioAiUsage(d),
  };
}

export const getStudioAiStatus = async (projectId: string): Promise<StudioAiStatus> => parseStatus(BACKEND_AWS ? await readStudio(projectId) : await call('getStudioAiStatus', { projectId }));
export const saveStudioAiTargets = (input: { projectId: string; expectSeq: number; changes: { pageKey: string; on: boolean | null }[] }) =>
  (BACKEND_AWS ? awsSaveTargets(input) : call<unknown>('saveStudioAiTargets', input));
export const startStudioAiRun = (input: Record<string, unknown>) => (BACKEND_AWS ? awsStartRun(input) : call<{ runId?: string; reused?: boolean }>('startStudioAiRun', input));
export const deleteStudioAiPage = (projectId: string, pageKey: string) => (BACKEND_AWS ? awsDeletePage(projectId, pageKey) : call<unknown>('deleteStudioAiPage', { projectId, pageKey }));
export const purgeStudioAiProject = (projectId: string, confirm: string) => (BACKEND_AWS ? awsPurge(projectId, confirm) : call<unknown>('purgeStudioAiProject', { projectId, confirm }));
export const resetStudioAiStyle = (projectId: string, expectVersion: number) => (BACKEND_AWS ? awsResetStyle(projectId, expectVersion) : call<unknown>('resetStudioAiStyle', { projectId, expectVersion }));

/**
 * 案件の AI の状態（getStudioAiStatus を開いたとき 1 回＋ refreshKey が変わるたび 1 回。作成の終了・月の変わり目。ポーリングしない）。取り直しの失敗は前の値を残す。呼べない（未デプロイ・権限なし・通信失敗）ときは無効として扱い、区画を出さない
 * （画面を Functions より先に出さない運用でも、新しい画面が壊れない）
 */
export function useStudioAiStatus(projectId: string, wanted: boolean, refreshKey = ''): { status: StudioAiStatus; loading: boolean } {
  const [state, setState] = useState<{ pid: string; status: StudioAiStatus } | null>(null);
  // 共有の Stitch 使用量は他の案件・他の人の作成でも変わる。タブが見える状態に戻ったとき・窓にフォーカスが戻ったときだけ取り直す（間引き 1 秒・定期の取得はしない。上限の判定はサーバー）
  const [visitKey, setVisitKey] = useState(0);
  useEffect(() => {
    if (!wanted) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bumpSoon = () => { if (timer === null) timer = setTimeout(() => { timer = null; setVisitKey((n) => n + 1); }, 1_000); };
    const onVisible = () => { if (document.visibilityState === 'visible') bumpSoon(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', bumpSoon);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', bumpSoon); if (timer !== null) clearTimeout(timer); };
  }, [wanted]);
  useEffect(() => {
    if (!wanted) return undefined;
    let alive = true;
    getStudioAiStatus(projectId).then(
      (status) => { if (alive) setState({ pid: projectId, status }); },
      () => { if (alive) setState((prev) => (prev && prev.pid === projectId ? prev : { pid: projectId, status: DISABLED })); },
    );
    return () => { alive = false; };
  }, [projectId, wanted, refreshKey, visitKey]);
  const settled = state && state.pid === projectId ? state.status : null;
  return { status: settled ?? DISABLED, loading: wanted && !settled };
}

const EMPTY_TARGETS: StudioAiTargetsDoc = { overrides: {}, seq: 0 };

/** 印（studioAi/targets）。文書が無い＝全ページ既定（seq 0） */
export function useStudioAiTargets(projectId: string, enabled: boolean) {
  if (BACKEND_AWS) return useAwsStudio(projectId, enabled, (b) => parseStudioAiTargets(b.targets), EMPTY_TARGETS); // eslint-disable-line react-hooks/rules-of-hooks
  return useSnapshot<StudioAiTargetsDoc>(enabled ? `sat:${projectId}` : null, (next, fail) =>
    onSnapshot(doc(db, 'projects', projectId, 'studioAi', 'targets'), (s) => next(s.exists() ? parseStudioAiTargets(s.data()) : EMPTY_TARGETS), fail), EMPTY_TARGETS);
}

const EMPTY_PAGES: StudioAiPageDoc[] = [];
type AwsSection = { pages: StudioAiPageDoc[]; style: StudioAiStyleDoc | null; lockUntil: number | null };
const NO_SECTION: AwsSection = { pages: EMPTY_PAGES, style: null, lockUntil: null };
/** The one `GET /studio-ai` read, mapped. Re-read at once on a bus tag (own writes) and every 5 s while a page is running (P0-8: <= 5 s). */
function useAwsStudio<T>(projectId: string, enabled: boolean, pick: (b: Record<string, unknown>) => T, empty: T) {
  const q = useApiQuery<{ v: T; running: boolean }>(enabled ? `sai:${projectId}` : null, async () => {
    const b = await readStudio(projectId);
    const pages = Array.isArray(b.pages) ? (b.pages as Record<string, unknown>[]) : [];
    return { v: pick(b), running: pages.some((p) => p.status === 'running') || (b.lock as { active?: boolean } | undefined)?.active === true };
  }, { v: empty, running: false }, [studioTag(projectId)]);
  const running = q.data.running;
  useEffect(() => {
    if (!enabled || !running) return undefined;
    const t = window.setInterval(() => { void q.reload(); }, 5_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, running]);
  return useMemo(() => ({ data: q.data.v, loading: q.loading, error: q.error }), [q.data.v, q.loading, q.error]);
}
export const sectionFromAws = (b: Record<string, unknown>): AwsSection => ({
  pages: (Array.isArray(b.pages) ? (b.pages as Record<string, unknown>[]) : []).map((p) => parseStudioAiPage(String(p.pageKey ?? ''), p)).filter((p): p is StudioAiPageDoc => !!p),
  style: parseStudioAiStyle(b.style),
  lockUntil: (b.lock as { active?: boolean; until?: string } | undefined)?.active ? (Date.parse(String((b.lock as { until?: string }).until)) || null) : null,
});
function useAwsStudioSection(projectId: string, enabled: boolean, selectedKey: string | null) {
  const q = useAwsStudio<AwsSection>(projectId, enabled, sectionFromAws, NO_SECTION);
  // variant HTML: presigned read of the CURRENT slot per variant (amend-6). Re-read when the page's current slot / sha changes (a new run); the URL itself is never kept.
  const page = selectedKey ? q.data.pages.find((p) => p.pageKey === selectedKey) : undefined;
  const stamp = page ? STUDIO_AI_VARIANT_IDS.map((id) => `${page.variants[id]?.cur ?? '-'}${page.variants[id]?.curSha ?? ''}`).join('|') : '';
  const v = useApiQuery<Record<string, StudioAiVariantDoc>>(enabled && selectedKey && page ? `savv:${projectId}:${selectedKey}:${stamp}` : null, async () => {
    const raw = await awsReadPageVariants(projectId, selectedKey!, STUDIO_AI_VARIANT_IDS);
    const out: Record<string, StudioAiVariantDoc> = {};
    for (const [k, d] of Object.entries(raw)) { const parsed = parseStudioAiVariant(d); if (parsed) out[k] = parsed; }
    return out;
  }, EMPTY_VARIANTS);
  return useMemo(() => ({ pages: q.data.pages, style: q.data.style, lockUntil: q.data.lockUntil, variants: v.data, loading: q.loading, variantsLoading: v.loading, error: q.error ?? v.error }), [q.data, q.loading, q.error, v.data, v.loading, v.error]);
}
/** useSnapshot の empty は読み込み中に毎回返る。リテラルを渡すと描画のたびに新しい参照になり、依存に入れた effect が回り続ける（画面が固まる）ため、必ず定数にする */
const EMPTY_VARIANTS: Record<string, StudioAiVariantDoc> = {};
const EMPTY_LOCK: StudioAiLockDoc = { lockUntil: null };

/** スタジオの AI 区画の購読: ページの状態（全ページ）・案の型・案件の lock・選んだページの案（a / b の 2 スロット） */
export function useStudioAiSection(projectId: string, enabled: boolean, selectedKey: string | null) {
  if (BACKEND_AWS) return useAwsStudioSection(projectId, enabled, selectedKey); // eslint-disable-line react-hooks/rules-of-hooks
  const pages = useSnapshot<StudioAiPageDoc[]>(enabled ? `sap:${projectId}` : null, (next, fail) =>
    onSnapshot(collection(db, 'projects', projectId, 'studioAiPages'), (s) => next(s.docs.map((d) => parseStudioAiPage(d.id, d.data())).filter((p): p is StudioAiPageDoc => !!p)), fail), EMPTY_PAGES);
  const style = useSnapshot<StudioAiStyleDoc | null>(enabled ? `sas:${projectId}` : null, (next, fail) =>
    onSnapshot(doc(db, 'projects', projectId, 'studioAi', 'style'), (s) => next(s.exists() ? parseStudioAiStyle(s.data()) : null), fail), null);
  const lock = useSnapshot<StudioAiLockDoc>(enabled ? `sal:${projectId}` : null, (next, fail) =>
    onSnapshot(doc(db, 'projects', projectId, 'studioAi', 'lock'), (s) => next(parseStudioAiLock(s.exists() ? s.data() : null)), fail), EMPTY_LOCK);
  const variants = useSnapshot<Record<string, StudioAiVariantDoc>>(enabled && selectedKey ? `sav:${projectId}:${selectedKey}` : null, (next, fail) =>
    onSnapshot(collection(db, 'projects', projectId, 'studioAiPages', selectedKey!, 'studioAiVariants'), (s) => {
      const out: Record<string, StudioAiVariantDoc> = {};
      for (const d of s.docs) { const v = parseStudioAiVariant(d.data()); if (v) out[d.id] = v; }
      next(out);
    }, fail), EMPTY_VARIANTS);
  return useMemo(() => ({
    pages: pages.data, style: style.data, lockUntil: lock.data.lockUntil, variants: variants.data,
    loading: pages.loading || style.loading, variantsLoading: variants.loading,
    error: pages.error ?? style.error ?? lock.error ?? variants.error,
  }), [pages.data, style.data, lock.data, variants.data, pages.loading, style.loading, variants.loading, pages.error, style.error, lock.error, variants.error]);
}

/** 作成中の lease が切れたとき、文書が変わらなくても描き直す（AC-21）。次の期限まで待つタイマー */
export function useNow(deadlines: readonly (number | null)[]): number {
  const [now, setNow] = useState(() => Date.now());
  const key = deadlines.filter((d): d is number => d !== null).sort((a, b) => a - b).join(',');
  const tick = useCallback(() => setNow(Date.now()), []);
  useEffect(() => {
    const next = key.split(',').filter(Boolean).map(Number).find((d) => d > Date.now());
    if (next === undefined) return undefined;
    const t = window.setTimeout(tick, Math.min(next - Date.now() + 50, 2_147_000_000));
    return () => window.clearTimeout(t);
  }, [key, tick, now]);
  return now;
}

/** 案のスロット文書（studioAiVariants/{variant}-{slot}）の HTML を 1 回読む（curSha が無い古いページの sha256 を作るため。購読は張らない） */
export const fetchSlotHtml = (projectId: string) => async (pageKey: string, slotDocId: string): Promise<string | null> => {
  if (BACKEND_AWS) { const v = slotDocId.split('-')[0]!; const d = await awsReadVariant(projectId, pageKey, v); return d && `${v}-${String(d.slot)}` === slotDocId && typeof d.html === 'string' ? d.html : null; }
  const s = await getDoc(doc(db, 'projects', projectId, 'studioAiPages', pageKey, 'studioAiVariants', slotDocId));
  const h = s.exists() ? s.data().html : null;
  return typeof h === 'string' ? h : null;
};

/** 作業中の案の画像（studioAiPages/{pageKey}/studioAiImages/{sha}。U7）を 1 件 get する。社内（admin・担当）だけ読める。無い・読めないは null（その枠はプレースホルダー）。購読は張らない */
export const fetchWorkImage = (projectId: string, pageKey: string): FetchStudioImage => async (sha) => {
  if (BACKEND_AWS) return awsReadWorkImage(projectId, pageKey, sha);
  const s = await getDoc(doc(db, 'projects', projectId, 'studioAiPages', pageKey, 'studioAiImages', sha));
  return s.exists() ? s.data() : null;
};

const NO_LOADED: ReadonlyMap<string, LoadedStudioImage> = new Map();

/**
 * 案の HTML が参照する画像（data-pimg / data-pbg の sha）を読み、sha・型・画素を再検査して通ったものを返す（U6 の loadStudioImages。作業中・版・ポータルで共通）。
 * fetchImage が null（読めない状況）・参照 0 件なら何も読まない。読み込み中は loading=true（枠はプレースホルダーのまま描ける）。
 * scopeKey は「どの案件・ページ・版か」（変わったら読み直す。同じ sha はセッション中キャッシュ＝中身が同じなら検査済み）。htmls は useMemo で安定させて渡す
 */
export function useLoadedStudioImages(htmls: readonly (string | null | undefined)[], fetchImage: FetchStudioImage | null, scopeKey: string): { loaded: ReadonlyMap<string, LoadedStudioImage>; loading: boolean } {
  const shas = useMemo(() => [...new Set(htmls.flatMap((h) => (typeof h === 'string' ? refsOfStudioHtml(h) : [])))].sort(), [htmls]);
  const key = fetchImage && shas.length > 0 ? `${scopeKey}|${shas.join(',')}` : null;
  const [res, setRes] = useState<{ key: string; map: ReadonlyMap<string, LoadedStudioImage> } | null>(null);
  useEffect(() => {
    if (!key || !fetchImage) return undefined;
    let alive = true;
    let running = false;
    let failed: string[] = [];
    const publish = (loaded: ReadonlyMap<string, LoadedStudioImage>) => {
      if (!alive) return;
      setRes((prev) => {
        const merged = new Map(prev && prev.key === key ? prev.map : []);
        for (const [k, v] of loaded) merged.set(k, v);
        return { key, map: merged };
      });
    };
    // 1 回目は待たずに公開（失敗した枠はプレースホルダーのまま loading=false）。失敗分は裏で間隔を空けて再試行し、同じ key の map へ足す
    const run = (want: readonly string[], background: boolean) => {
      if (running) return;
      running = true;
      void loadStudioImagesDetailed(want, fetchImage, background ? {} : { retryDelaysMs: [] }).then((r) => {
        running = false;
        failed = r.failed;
        publish(r.loaded);
        if (!background && r.failed.length > 0) run(r.failed, true);
      }, () => { running = false; publish(new Map()); });
    };
    const retry = () => { if (alive && failed.length > 0 && document.visibilityState === 'visible') run(failed, false); };
    run(shas, false);
    document.addEventListener('visibilitychange', retry);
    window.addEventListener('focus', retry);
    return () => { alive = false; document.removeEventListener('visibilitychange', retry); window.removeEventListener('focus', retry); };
    // fetchImage は scopeKey に対応する（呼び出し側が毎回作り直すため依存に入れない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!key) return { loaded: NO_LOADED, loading: false };
  return res && res.key === key ? { loaded: res.map, loading: false } : { loaded: NO_LOADED, loading: true };
}
