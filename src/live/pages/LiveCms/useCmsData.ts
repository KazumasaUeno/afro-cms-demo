import { collection, doc, limit, onSnapshot, orderBy, query, where, type DocumentData } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CmsPage, PageStatus, PageVersion, PageVersionKind } from '@/types';
import type { ApprovalLogRow } from '@/features/portal/PublishApprovalsView';
import { db, getStorageLazy } from '../../firebase';
import { docToHtml, placeholderSrc, registerAssetSrc, unregisterAssetSrc } from './cmsDoc';
import { viewSlug } from './slug';

export { serverSlug, viewSlug } from './slug';

/**
 * live の CMS の読み取り（projects/{pid}/cmsPages・body・versions・cmsAssets・cmsEvents。Rules は canRead）。
 * 書き込みはすべて callable（cmsActions.ts）。画像は ダウンロード URL（トークン付き） を使わず、Storage から読んだ bytes を data URL にして表示する（ST-07）。
 * View（demo と同じ部品）が持つ CmsPage に直す。slug は View では「/」つき（サーバーは「/」なし）
 */

export interface PageMeta {
  pageId: string; type: 'page' | 'news'; title: string; slug: string; status: PageStatus; editSeq: number; reviewSeq: number; draftHash: string;
  hasPublished: boolean; isTop: boolean; publishedAt?: string; scheduledAt?: string; updatedAt: string; updatedByName?: string; newsCategory?: string;
  coverAssetId?: string; assetIds: string[];
}
interface Body { doc: unknown; title?: string; seoTitle?: string; seoDescription?: string; coverAssetId?: string | null }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOpt = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
function toMeta(id: string, d: DocumentData): PageMeta {
  return {
    pageId: id, type: d.type === 'news' ? 'news' : 'page', title: str(d.title), slug: str(d.slug), status: (['draft', 'review', 'scheduled', 'published'].includes(d.status) ? d.status : 'draft') as PageStatus,
    editSeq: Number(d.editSeq ?? 0), reviewSeq: Number(d.reviewSeq ?? 0), draftHash: str(d.draftHash), hasPublished: d.hasPublished === true, isTop: d.isTop === true,
    publishedAt: strOpt(d.publishedAt), scheduledAt: strOpt(d.scheduledAt), updatedAt: str(d.updatedAt), updatedByName: strOpt(d.updatedByName), newsCategory: strOpt(d.newsCategory),
    coverAssetId: strOpt(d.coverAssetId), assetIds: Array.isArray(d.assetIds) ? d.assetIds.filter((x: unknown): x is string => typeof x === 'string') : [],
  };
}
const toBody = (d: DocumentData | undefined): Body | undefined => (d && d.doc ? { doc: d.doc, title: strOpt(d.title), seoTitle: str(d.seoTitle), seoDescription: str(d.seoDescription), coverAssetId: strOpt(d.coverAssetId) ?? null } : undefined);

/** 一度に読む件数の上限（全件取得をしない。PROHIBITIONS 9.6）。超えた分は画面に出ない（運用の上限として扱う） */
export const MAX_CMS_PAGES = 200;
export const MAX_CMS_ASSETS = 300;

/**
 * 処理済みの画像（cms/{pid}/assets/{id}/main.webp）を Storage から読んで data URL にする。失敗は ''（placeholder）。
 * cache は呼び出し側（hook）が持つ: 案件を離れたら捨てる。失敗は cache に残さない（次の機会に読み直す）
 */
function loadAssetUrl(cache: Map<string, Promise<string>>, pid: string, assetId: string): Promise<string> {
  let p = cache.get(assetId);
  if (!p) {
    p = (async () => {
      try {
        const [{ ref, getBytes }, st] = await Promise.all([import('firebase/storage'), getStorageLazy()]);
        const bytes = await getBytes(ref(st, `cms/${pid}/assets/${assetId}/main.webp`));
        return await new Promise<string>((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result));
          r.onerror = () => rej(r.error);
          r.readAsDataURL(new Blob([bytes], { type: 'image/webp' }));
        });
      } catch { return ''; }
    })();
    cache.set(assetId, p);
    void p.then((u) => { if (!u && cache.get(assetId) === p) cache.delete(assetId); });
  }
  return p;
}

const VERSION_KINDS: PageVersionKind[] = ['create', 'save', 'restore', 'review', 'schedule', 'publish', 'unpublish'];

export interface CmsData {
  loading: boolean;
  error: boolean;
  pages: CmsPage[];
  meta: Record<string, PageMeta>;
  /** 画面に出せる（本文と画像が読めた）ページの editSeq */
  readyEditSeq: Record<string, number>;
  docs: Record<string, unknown>;
  versions: Record<string, PageVersion[]>;
  images: { id: string; label: string; src: string; folder: string }[];
  assetUrl: (assetId: string) => string;
  addAsset: (assetId: string, label: string) => Promise<string>;
  /** 画像の選択を開いたときだけ呼ぶ: ページが使っていない画像も読む（開くまでは、ページが使う画像だけを読む） */
  loadAllImages: () => void;
}

/**
 * opts.versions: 履歴を読むか（承認の画面は読まない）。opts.reviewOnly: 承認待ちのページだけを読む（承認の画面）
 */
export function useLiveCmsData(pid: string, opts: { versions?: boolean; reviewOnly?: boolean } = {}): CmsData {
  const withVersions = opts.versions !== false;
  const reviewOnly = opts.reviewOnly === true;
  const [metas, setMetas] = useState<Record<string, PageMeta> | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Body>>({});
  const [published, setPublished] = useState<Record<string, Body>>({});
  const [vers, setVers] = useState<Record<string, DocumentData[]>>({});
  const [assetDocs, setAssetDocs] = useState<Record<string, string> | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState(false);
  const [wantAll, setWantAll] = useState(false);
  const requested = useRef(new Set<string>());
  // 画像の data URL と、data URL → assetId の登録はこの hook（＝開いている案件）の間だけ持つ。離れたら捨てる（ログアウト・案件の切り替えで残さない）
  const cache = useRef(new Map<string, Promise<string>>());
  const registered = useRef<{ src: string; id: string }[]>([]);
  const register = useCallback((src: string, id: string) => { registerAssetSrc(src, id); registered.current.push({ src, id }); }, []);
  useEffect(() => {
    const c = cache.current;
    const req = requested.current;
    return () => {
      for (const r of registered.current) unregisterAssetSrc(r.src, r.id);
      registered.current = [];
      c.clear();
      req.clear();
    };
  }, [pid]);

  useEffect(() => {
    const fail = () => setError(true);
    const pagesCol = collection(db, `projects/${pid}/cmsPages`);
    const pagesQ = reviewOnly ? query(pagesCol, where('status', '==', 'review'), limit(MAX_CMS_PAGES)) : query(pagesCol, limit(MAX_CMS_PAGES));
    const u1 = onSnapshot(pagesQ, (s) => setMetas(Object.fromEntries(s.docs.map((d) => [d.id, toMeta(d.id, d.data())]))), fail);
    const u2 = onSnapshot(query(collection(db, `projects/${pid}/cmsAssets`), limit(MAX_CMS_ASSETS)), (s) => setAssetDocs(Object.fromEntries(s.docs.map((d) => [d.id, str(d.data().name)]))), fail);
    return () => { u1(); u2(); };
  }, [pid, reviewOnly]);

  // ページごとの本文・公開版・履歴（ページが増減したら差分だけ購読・解除）
  const subs = useRef(new Map<string, () => void>());
  const keyOf = metas ? Object.values(metas).map((m) => `${m.pageId}:${m.hasPublished ? 1 : 0}`).sort().join(',') : '';
  useEffect(() => {
    if (!metas) return;
    const want = new Map<string, () => () => void>();
    for (const m of Object.values(metas)) {
      const base = `projects/${pid}/cmsPages/${m.pageId}`;
      want.set(`d:${m.pageId}`, () => onSnapshot(doc(db, `${base}/body/draft`), (s) => setDrafts((o) => { const b = toBody(s.data()); return b ? { ...o, [m.pageId]: b } : o; }), () => setError(true)));
      if (m.hasPublished) want.set(`p:${m.pageId}`, () => onSnapshot(doc(db, `${base}/body/published`), (s) => setPublished((o) => { const b = toBody(s.data()); return b ? { ...o, [m.pageId]: b } : o; }), () => setError(true)));
      if (withVersions) want.set(`v:${m.pageId}`, () => onSnapshot(query(collection(db, `${base}/versions`), orderBy('seq', 'desc'), limit(30)), (s) => setVers((o) => ({ ...o, [m.pageId]: s.docs.map((d) => d.data()) })), () => setError(true)));
    }
    for (const [k, un] of subs.current) if (!want.has(k)) { un(); subs.current.delete(k); }
    for (const [k, make] of want) if (!subs.current.has(k)) subs.current.set(k, make());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyOf, pid, withVersions]);
  useEffect(() => () => { for (const un of subs.current.values()) un(); subs.current.clear(); }, []);

  // 画像: ページ（本文・表紙）が使うものだけを読む。画像の選択を開いたら（wantAll）残りも読む。読めたものから表示。失敗は '' ＝ placeholder のまま（次に必要になったとき読み直す）
  const usedKey = metas ? [...new Set(Object.values(metas).flatMap((m) => (m.coverAssetId ? [...m.assetIds, m.coverAssetId] : m.assetIds)))].sort().join(',') : '';
  useEffect(() => {
    if (!assetDocs) return;
    const ids = new Set(usedKey.split(',').filter(Boolean));
    if (wantAll) for (const id of Object.keys(assetDocs)) ids.add(id);
    for (const id of ids) {
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      void loadAssetUrl(cache.current, pid, id).then((u) => {
        if (u) register(u, id);
        else requested.current.delete(id);
        setUrls((o) => ({ ...o, [id]: u }));
      });
    }
  }, [assetDocs, pid, usedKey, wantAll, register]);

  const assetUrl = useCallback((id: string) => urls[id] || placeholderSrc(id), [urls]);
  const addAsset = useCallback(async (id: string, label: string) => {
    const u = await loadAssetUrl(cache.current, pid, id);
    if (u) { register(u, id); requested.current.add(id); }
    setUrls((o) => ({ ...o, [id]: u }));
    setAssetDocs((o) => ({ ...(o ?? {}), [id]: label }));
    return u;
  }, [pid, register]);
  const loadAllImages = useCallback(() => setWantAll(true), []);

  const result = useMemo(() => {
    const pages: CmsPage[] = [];
    const readyEditSeq: Record<string, number> = {};
    const docs: Record<string, unknown> = {};
    const versions: Record<string, PageVersion[]> = {};
    for (const m of Object.values(metas ?? {})) {
      const d = drafts[m.pageId];
      // 本文と、本文が使う画像が揃ってから出す（画像が後から届いて HTML が変わり、保存前の変更と誤判定されるのを防ぐ）
      if (!d || !m.assetIds.every((a) => a in urls || !assetDocs || !(a in assetDocs))) continue;
      const html = docToHtml(d.doc, assetUrl);
      const pub = published[m.pageId];
      const cover = m.coverAssetId ? urls[m.coverAssetId] || undefined : undefined;
      pages.push({
        id: m.pageId, type: m.type, title: m.title, slug: viewSlug(m), content: html, ...(m.hasPublished && pub ? { publishedContent: docToHtml(pub.doc, assetUrl) } : {}),
        ...(cover ? { coverImage: cover } : {}), seoTitle: d.seoTitle ?? '', seoDescription: d.seoDescription ?? '', status: m.status, updatedAt: m.updatedAt,
        ...(m.publishedAt ? { publishedAt: m.publishedAt } : {}), ...(m.scheduledAt ? { scheduledAt: m.scheduledAt } : {}), authorId: 'm1',
        ...(m.updatedByName ? { updatedBy: m.updatedByName } : {}), ...(m.newsCategory ? { newsCategory: m.newsCategory } : {}),
      });
      readyEditSeq[m.pageId] = m.editSeq;
      docs[m.pageId] = d.doc;
      versions[m.pageId] = (vers[m.pageId] ?? []).map((v): PageVersion => {
        const snap = toBody(v.snap as DocumentData | undefined);
        const kind = VERSION_KINDS.includes(v.kind) ? (v.kind as PageVersionKind) : 'save';
        return {
          id: String(v.seq), at: str(v.at), by: str(v.byName), kind,
          ...(snap ? { snap: { title: snap.title ?? '', content: docToHtml(snap.doc, assetUrl), seoTitle: snap.seoTitle ?? '', seoDescription: snap.seoDescription ?? '', ...(snap.coverAssetId && urls[snap.coverAssetId] ? { coverImage: urls[snap.coverAssetId] } : {}) } } : {}),
        };
      });
    }
    pages.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { pages, readyEditSeq, docs, versions };
  }, [metas, drafts, published, vers, urls, assetDocs, assetUrl]);

  const images = useMemo(
    () => Object.entries(assetDocs ?? {}).flatMap(([id, name]) => (urls[id] ? [{ id, label: name || '画像', src: urls[id], folder: '' }] : [])),
    [assetDocs, urls],
  );
  return { loading: metas === null || assetDocs === null, error, ...result, meta: metas ?? {}, images, assetUrl, addAsset, loadAllImages };
}

const EVENT_LABEL: Record<string, string> = { approve: '承認して公開', reject: '差し戻し', submit: '承認を依頼', publish: '公開', unpublish: '公開を取り消し', withdraw: '取り下げ', schedule: '予約公開に設定', cancelSchedule: '予約公開を取り消し', restore: '版を復元' };

/** 承認の履歴（cmsEvents。追記のみ。新しい順に 8 件） */
export function useLiveCmsEvents(pid: string): ApprovalLogRow[] {
  const [rows, setRows] = useState<ApprovalLogRow[]>([]);
  useEffect(() => onSnapshot(query(collection(db, `projects/${pid}/cmsEvents`), orderBy('at', 'desc'), limit(8)), (s) => setRows(s.docs.map((d) => {
    const e = d.data();
    return { id: d.id, at: str(e.at), target: `CMS / ${str(e.pageTitle)}`, action: EVENT_LABEL[str(e.action)] ?? str(e.action), actor: `${str(e.actorName) || '不明'}${e.proxy === true ? '・管理者が代理' : ''}` };
  })), () => setRows([])), [pid]);
  return rows;
}
