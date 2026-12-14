import { useEffect, useMemo, useState } from 'react';
import { studioImageRefs } from '@/shared/ai/studioAiImages';
import { loadStudioImagesDetailed, type FetchStudioImage, type LoadedStudioImage } from '../studioImages';
import type { RefineHtmlRead, RefineHtmlReader } from '@/live/designRefineRead';

/**
 * 手直しの画面が使う読み込みの hook（IMPL_PLAN_STUDIO_HTML_IO U9）。HTML は読み口（sha の再計算＋保存の関所を通った物だけ）、画像は studioImages の検査を通った物だけ。
 * 読み口が ok を返さない HTML は html を持たない＝表示にも書き出しにも使わせない（SO-SEC-HIO-02）
 */

export type RefineHtmlState = { state: 'idle' } | { state: 'loading' } | { state: 'done'; read: RefineHtmlRead };

/** sha 1 つの HTML を読む（sha が変わったら読み直す。古い結果は捨てる） */
export function useRefineHtml(reader: RefineHtmlReader | null, sha: string | null): RefineHtmlState {
  const key = reader && sha ? sha : null;
  const [res, setRes] = useState<{ reader: RefineHtmlReader; sha: string; read: RefineHtmlRead } | null>(null);
  useEffect(() => {
    if (!reader || !sha) return undefined;
    let alive = true;
    void reader.read(sha).then((read) => { if (alive) setRes({ reader, sha, read }); }, () => { if (alive) setRes({ reader, sha, read: { ok: false, reason: 'fetch-failed' } }); });
    return () => { alive = false; };
  }, [reader, sha]);
  if (key === null) return { state: 'idle' };
  return res && res.reader === reader && res.sha === sha ? { state: 'done', read: res.read } : { state: 'loading' };
}

const NO_IMAGES: ReadonlyMap<string, LoadedStudioImage> = new Map();

/** HTML の画像（data-pimg / data-pbg の sha）を読み、検査を通った物を返す。htmls は useMemo で安定させて渡す */
export function useRefineImages(htmls: readonly (string | null | undefined)[], fetchImage: FetchStudioImage | null, scopeKey: string): ReadonlyMap<string, LoadedStudioImage> {
  const shas = useMemo(() => [...new Set(htmls.flatMap((h) => (typeof h === 'string' ? studioImageRefs(h) : [])))].sort(), [htmls]);
  const key = fetchImage && shas.length > 0 ? `${scopeKey}|${shas.join(',')}` : null;
  const [res, setRes] = useState<{ key: string; map: ReadonlyMap<string, LoadedStudioImage> } | null>(null);
  useEffect(() => {
    if (!key || !fetchImage) return undefined;
    let alive = true;
    void loadStudioImagesDetailed(shas, fetchImage, { retryDelaysMs: [] }).then((r) => { if (alive) setRes({ key, map: r.loaded }); }, () => { if (alive) setRes({ key, map: NO_IMAGES }); });
    return () => { alive = false; };
    // fetchImage は scopeKey に対応する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key && res && res.key === key ? res.map : NO_IMAGES;
}
