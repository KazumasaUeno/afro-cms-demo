import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import { useSnapshot } from './useSnapshot';
import type { FetchStudioImage } from '@/features/studioAi/studioImages';
import { createAiVersionReader, type AiHtmlDoc, type AiVersionPageRead, type FetchAiHtml } from '@/features/design/aiVersionRead';

/**
 * AI 版（designVersions/r{N} の目録＋aiHtml/{sha}）の live 側の入り口（IMPL_PLAN_STUDIO_AI_ONLY U8・U9。DATA §2.2）。
 * 目録は購読（1 文書）、HTML は読み口（aiVersionRead）が必要なページ・案だけ get する。HTML の文書に購読（Listener）は張らない。
 * 読むだけ（書き込みなし）。目録の形の検査・sha の再計算・保存形の検査は aiVersionRead が行う（ここは取得だけ）
 */

/** 目録 1 件の購読（生の data。形は aiVersionRead / portalDesign が検査する）。rev が null なら購読しない */
export function useAiVersionManifest(projectId: string | null, rev: number | null): { manifest: unknown; loading: boolean; error: Error | null } {
  const q = useSnapshot<unknown>(projectId && rev !== null ? `aiv:${projectId}:${rev}` : null, (next, fail) =>
    onSnapshot(doc(db, 'projects', projectId!, 'designVersions', `r${rev}`), (s) => next(s.exists() ? s.data() : null), fail), null);
  return useMemo(() => ({ manifest: q.data, loading: q.loading, error: q.error }), [q.data, q.loading, q.error]);
}

/** aiHtml/{sha} を get する関数（版ごと） */
export const fetchAiHtmlFor = (projectId: string, rev: number): FetchAiHtml => async (sha: string) => {
  const s = await getDoc(doc(db, 'projects', projectId, 'designVersions', `r${rev}`, 'aiHtml', sha));
  return s.exists() ? (s.data() as AiHtmlDoc) : null;
};

/** aiImg/{sha}（版の画像の写し。U7）を get する関数（版ごと）。お客様は目録の imgHashes に載った sha だけ読める（Rules）。無い・読めないは null */
export const fetchAiImageFor = (projectId: string, rev: number): FetchStudioImage => async (sha: string) => {
  const s = await getDoc(doc(db, 'projects', projectId, 'designVersions', `r${rev}`, 'aiImg', sha));
  return s.exists() ? s.data() : null;
};

/** 版ごとの読み口（版が変わったら作り直す＝キャッシュを捨てる） */
export function useAiVersionReader(projectId: string | null, rev: number | null) {
  return useMemo(() => (projectId && rev !== null ? createAiVersionReader(fetchAiHtmlFor(projectId, rev)) : null), [projectId, rev]);
}

type Reader = ReturnType<typeof createAiVersionReader>;
/** 版の同一性（revision＋contentHash）。読み口は案件・版ごとに作るので、読み口の同一性と合わせて「どの案件のどの版か」を表す */
function manifestKey(manifest: unknown): string {
  const m = manifest && typeof manifest === 'object' ? (manifest as Record<string, unknown>) : {};
  return `${String(m.revision)}:${String(m.contentHash)}`;
}

export type AiPageReadState = { loading: true; read: null } | { loading: false; read: AiVersionPageRead };

/** 今見ているページの 3 案（遅延読み込み。ページを切り替えたときだけ get する） */
export function useAiVersionPage(reader: ReturnType<typeof createAiVersionReader> | null, manifest: unknown, pageKey: string | null): AiPageReadState {
  const [state, setState] = useState<{ reader: Reader; mk: string; key: string; read: AiVersionPageRead } | null>(null);
  const mk = manifestKey(manifest);
  const key = reader && pageKey ? `${pageKey}` : null;
  useEffect(() => {
    if (!reader || !pageKey) return undefined;
    let alive = true;
    void reader.loadPage(manifest, pageKey).then((read) => { if (alive) setState({ reader, mk, key: pageKey, read }); });
    return () => { alive = false; };
    // manifest の中身の同一性は mk（revision＋contentHash）で見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reader, mk, pageKey]);
  // 案件・版（reader）・目録の内容・ページが全部同じ結果だけを返す（古い版の ok を新しい版へ持ち越さない）
  if (!key || !state || state.key !== key || state.reader !== reader || state.mk !== mk || !reader) return { loading: true, read: null };
  return { loading: false, read: state.read };
}

export type AiAllReadState = { state: 'idle' } | { state: 'loading' } | { state: 'ok' } | { state: 'failed'; bad: string[] };

/**
 * 選んだ案の全ページを読めたか（承認ボタンを有効にしてよい条件。SO-D2・AC-SO-07）。variant が null なら idle。
 * 1 ページずつ・その案だけを読む（他の案は読まない）。1 ページでも読めない・sha 不一致・検査不通過なら failed（読めなかったページの pageKey を持つ）
 */
export function useAiVariantAllPages(reader: ReturnType<typeof createAiVersionReader> | null, manifest: unknown, pageKeys: readonly string[], variant: string | null): AiAllReadState {
  const [res, setRes] = useState<{ reader: Reader; key: string; out: AiAllReadState } | null>(null);
  const mk = manifestKey(manifest);
  const key = reader && variant ? `${mk}|${variant}|${pageKeys.join(',')}` : null;
  useEffect(() => {
    if (!reader || !variant) return undefined;
    let alive = true;
    const k = `${mk}|${variant}|${pageKeys.join(',')}`;
    void (async () => {
      const bad: string[] = [];
      for (const pk of pageKeys) {
        const r = await reader.loadPage(manifest, pk, [variant]);
        if (!alive) return;
        if (r.variants[variant]?.ok !== true) bad.push(pk);
      }
      if (alive) setRes({ reader, key: k, out: bad.length === 0 ? { state: 'ok' } : { state: 'failed', bad } });
    })();
    return () => { alive = false; };
    // pageKeys は join した key と一緒に決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reader, mk, variant, pageKeys.join(',')]);
  if (!key) return { state: 'idle' };
  return res && res.key === key && res.reader === reader ? res.out : { state: 'loading' };
}
