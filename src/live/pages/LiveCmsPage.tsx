import { CircularProgress, Box } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import type { CmsPage, PageType } from '@/types';
import { isSiteLive } from '@/data/projectContent';
import { NotYetPanel, PageHeader } from '@/components/ui';
import { useToast } from '@/hooks/useToast';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { CmsEditorView, KIND_META } from '@/features/cms/CmsEditorView';
import { InspectorView } from '@/features/cms/InspectorView';
import { ImagePickerDialogView } from '@/features/cms/ImagePickerDialogView';
import { PreviewDialogView } from '@/features/cms/PreviewDialogView';
import { SitePreviewView } from '@/features/cms/SitePreviewView';
import { renderCmsHtml } from '../../shared/cms/doc';
import { allowedCmsActions, isPublicAction, newRequestId, proxyArgs } from '../cms';
import { finalizeCmsAsset, saveCmsPage, transitionCmsPage } from '../cmsActions';
import { getStorageLazy } from '../firebase';
import { toProject, type ProjectDoc } from '../model';
import { useLiveProjects } from '../repositories';
import { useRepositories } from '@/repositories';
import { useLiveSession } from '../session';
import { LoadError } from './shared';
import { assetIdOfSrc, htmlToDoc } from './LiveCms/cmsDoc';
import { cmsErrorText, isConflict } from './LiveCms/cmsErrors';
import { LiveRichEditor } from './LiveCms/LiveRichEditor';
import { NoteDialog } from './LiveCms/NoteDialog';
import { serverSlug, useLiveCmsData } from './LiveCms/useCmsData';

/** ほかの人（別のタブ・端末）が先に更新したとき。上書きせず、開き直して確かめてもらう（AC-O12） */
const CONFLICT_TEXT = '他の端末（別のタブ）でこのページが更新されました。内容が変わりました。ページを開き直して最新の内容を確かめてから、もう一度操作してください（この操作では上書きしていません）';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const SITE_PATHS: string[] = [];
const NO_ASSETS: never[] = [];

/** 開く種類: 指定が無ければ URL の最後が news ならお知らせ（W2-Q の route が kind を渡さなくても動く） */
function useKind(prop?: PageType): PageType {
  const { pathname } = useLocation();
  return prop ?? (/\/news\/?$/.test(pathname) ? 'news' : 'page');
}

/**
 * live のページ・お知らせ編集（/portal/pages・/portal/news・/dev/cms・/dev/news・管理者）。
 * 見た目・操作は demo と同じ部品（CmsEditorView・InspectorView・ImagePickerDialogView・PreviewDialogView）に、Firestore の読み取り（useLiveCmsData）と
 * callable の書き込み（saveCmsPage・transitionCmsPage・finalizeCmsAsset）を渡す。画面の出し分けは allowedCmsActions で、権限の実体はサーバー（transition.ts・Rules）。
 * 運用・改善の段階より前の案件は、編集の代わりに案内（SiteNotLive と同じ）を出す
 */
export default function LiveCmsPage({ kind }: { kind?: PageType }) {
  const k = useKind(kind);
  const currentId = useRepositories().projects.useCurrentId();
  const doc = useLiveProjects().data.find((p) => p.id === currentId);
  if (!doc) return null;
  const stage = toProject(doc).stage;
  if (!isSiteLive(stage)) return <SiteNotLive doc={doc} kind={k} />;
  return <LiveCms key={`${doc.id}-${k}`} doc={doc} kind={k} stage={stage} />;
}

function SiteNotLive({ doc, kind }: { doc: ProjectDoc; kind: PageType }) {
  const routes = useProjectRoutes();
  const { account } = useLiveSession();
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  const portal = account.role === 'client';
  return (
    <>
      <PageHeader eyebrow={routes.dev ? '⑦ 運用' : 'お客様ポータル'} icon={<Icon size={15} />} title={meta.title} description={routes.dev ? meta.dev : meta.portal} />
      <NotYetPanel
        icon={<Icon size={26} />}
        title={`${doc.siteName} の${meta.feature}はまだ使えません`}
        description="サイトの公開後（運用の段階）から使えます。"
        actionLabel={portal ? 'ホームへ' : 'プロジェクト詳細を開く'}
        onAction={() => window.location.assign(portal ? '/portal' : routes.detail(doc.id))}
      />
    </>
  );
}

type Ask = { id: string; action: string; extra: Record<string, unknown> };

function LiveCms({ doc, kind, stage }: { doc: ProjectDoc; kind: PageType; stage: string }) {
  const { account } = useLiveSession();
  const toast = useToast();
  const routes = useProjectRoutes();
  const pid = doc.id;
  const data = useLiveCmsData(pid);
  const role = account.role;
  const assigned = doc.memberUids.includes(account.uid);
  const dev = role === 'developer';
  const back = role === 'client' ? { to: '/portal', label: 'ホーム' } : { to: routes.detail(pid), label: 'プロジェクト詳細' };

  // 最新の値を非同期の処理から読む（送る直前に editSeq を読み直す）
  const dataRef = useRef(data);
  dataRef.current = data;
  const seqRef = useRef<Record<string, number>>({});
  useEffect(() => { for (const m of Object.values(data.meta)) seqRef.current[m.pageId] = Math.max(seqRef.current[m.pageId] ?? 0, m.editSeq); }, [data.meta]);
  // 書き込みは 1 本ずつ順に送る（保存 → 承認依頼のように、前の結果の editSeq を使うため）
  const chain = useRef<Promise<void>>(Promise.resolve());
  const enqueue = (fn: () => Promise<void>) => { chain.current = chain.current.then(fn, fn); };

  // 保存直後の見え方（snapshot が届くまで。届く前に一覧から消えて別のページへ飛ばないように）
  const [overlay, setOverlay] = useState<Record<string, { page: CmsPage; base: number }>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const savedNow = useRef(new Map<string, CmsPage['status']>());

  const pages = useMemo(() => {
    const out = data.pages.filter((p) => !(overlay[p.id] && (data.readyEditSeq[p.id] ?? 0) <= overlay[p.id].base));
    const mine = Object.entries(overlay).filter(([id, o]) => (data.readyEditSeq[id] ?? 0) <= o.base).map(([, o]) => o.page);
    return [...mine, ...out];
  }, [data.pages, data.readyEditSeq, overlay]);
  useEffect(() => {
    setOverlay((o) => {
      const keep = Object.fromEntries(Object.entries(o).filter(([id, v]) => (data.readyEditSeq[id] ?? 0) <= v.base));
      return Object.keys(keep).length === Object.keys(o).length ? o : keep;
    });
  }, [data.readyEditSeq]);

  const fail = useCallback((e: unknown) => {
    const conflict = isConflict(e);
    toast(conflict ? CONFLICT_TEXT : cmsErrorText(e), 'info');
  }, [toast]);

  const ctxOf = (id: string, status?: CmsPage['status']) => {
    const m = dataRef.current.meta[id];
    return { role, assigned, stage, archived: doc.archived, status: status ?? m?.status ?? 'draft', hasPublished: m?.hasPublished ?? false, isTop: m?.isTop ?? false };
  };

  /** 保存用の本文: 変更が無ければサーバーの本文、あれば画面の HTML から（許可リストだけ残す） */
  const docFor = (page: CmsPage): unknown => {
    const stored = dataRef.current.pages.find((p) => p.id === page.id);
    return stored && stored.content === page.content ? dataRef.current.docs[page.id] : htmlToDoc(page.content);
  };

  const send = (id: string, action: string, extra: Record<string, unknown> = {}) => {
    enqueue(async () => {
      const editSeq = seqRef.current[id] ?? dataRef.current.meta[id]?.editSeq;
      try {
        await transitionCmsPage({ projectId: pid, pageId: id, action, editSeq, ...extra });
      } catch (e) { fail(e); }
    });
  };

  const onSavePage = (page: CmsPage, restoredFrom?: string) => {
    const id = page.id;
    const m = dataRef.current.meta[id];
    savedNow.current.set(id, m?.status ?? 'draft');
    setTimeout(() => savedNow.current.delete(id), 0);
    if (restoredFrom !== undefined) {
      // 履歴の版に戻す（サーバーがその版の内容へ戻す。画面の編集内容ではなく版そのもの）
      const versionSeq = Number(restoredFrom);
      if (!Number.isInteger(versionSeq)) { toast('この版は復元できません', 'info'); return; }
      send(id, 'restore', { versionSeq });
      return;
    }
    const base = m ? seqRef.current[id] ?? m.editSeq : 0;
    setOverlay((o) => ({ ...o, [id]: { page: { ...page, status: 'draft', updatedAt: new Date().toISOString(), updatedBy: account.name }, base } }));
    enqueue(async () => {
      try {
        const res = await saveCmsPage({
          projectId: pid, pageId: id, type: page.type, title: page.title, slug: m?.isTop ? m.slug : serverSlug(page.slug, page.type), seoTitle: page.seoTitle, seoDescription: page.seoDescription,
          ...(page.type === 'news' && page.newsCategory ? { newsCategory: page.newsCategory } : {}),
          doc: docFor(page), coverAssetId: assetIdOfSrc(page.coverImage), requestId: newRequestId(), baseEditSeq: base,
        });
        if (typeof res.editSeq === 'number') seqRef.current[id] = res.editSeq;
      } catch (e) {
        setOverlay((o) => { const n = { ...o }; delete n[id]; return n; });
        fail(e);
      }
    });
  };

  /** 公開系の操作は管理者なら代理（理由つき）。それ以外はそのまま送る */
  const run = (id: string, action: string, extra: Record<string, unknown> = {}) => {
    if (!allowedCmsActions(ctxOf(id)).includes(action) && !(savedNow.current.has(id) && action === 'requestReview')) {
      toast('いまの状態・権限ではこの操作はできません', 'info');
      return;
    }
    if (role === 'admin' && isPublicAction(action)) { setAsk({ id, action, extra }); return; }
    send(id, action, extra);
  };

  const onSetStatus = (id: string, status: CmsPage['status'], scheduledAt?: string) => {
    const m = dataRef.current.meta[id];
    const before = savedNow.current.get(id) ?? m?.status ?? 'draft';
    if (status === 'review') return run(id, 'requestReview');
    if (status === 'published') return run(id, 'publish');
    if (status === 'scheduled') return run(id, 'schedule', { scheduledAt });
    // draft に戻す: 予約なら cancelSchedule、承認待ちなら withdrawReview、公開中なら unpublish
    if (before === 'scheduled' && savedNow.current.has(id)) return; // 保存が予約を取り消し済み
    if (before === 'scheduled') return run(id, 'cancelSchedule');
    if (before === 'review') return run(id, 'withdrawReview');
    if (m?.hasPublished) return run(id, 'unpublish');
  };
  const onDeletePage = (id: string) => { if (dataRef.current.meta[id]) run(id, 'delete'); };

  const confirmProxy = (note: string) => {
    if (!ask) return;
    try {
      send(ask.id, ask.action, { ...ask.extra, ...proxyArgs(note) });
      setAsk(null);
    } catch (e) { toast(e instanceof Error ? e.message : '理由を確かめてください', 'info'); }
  };

  // 画像: 5MB 以下の jpeg/png/webp を cms-uploads へ置き、callable（finalizeCmsAsset）が検査・変換して確定する。表示の URL は getDownloadURL を使わない
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File): Promise<{ src: string; label: string } | undefined> => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { toast('JPEG・PNG・WebP の画像を選んでください', 'info'); return undefined; }
    if (file.size > MAX_UPLOAD_BYTES) { toast('画像は 5MB 以下にしてください', 'info'); return undefined; }
    setUploading(true);
    try {
      const uploadId = newRequestId();
      const [{ ref, uploadBytes }, st] = await Promise.all([import('firebase/storage'), getStorageLazy()]);
      await uploadBytes(ref(st, `cms-uploads/${pid}/${account.uid}/${uploadId}`), file, { contentType: file.type });
      const label = file.name.replace(/\.[^.]+$/, '').slice(0, 200) || '画像';
      const r = await finalizeCmsAsset({ projectId: pid, uploadId, alt: label });
      const assetId = String(r.assetId ?? '');
      const src = await dataRef.current.addAsset(assetId, label);
      if (!src) { toast('画像を表示できませんでした。開き直してください', 'info'); return undefined; }
      return { src, label };
    } catch (e) { fail(e); return undefined; } finally { setUploading(false); }
  };
  const renderPicker = (p: { open: boolean; title?: string; selected?: string; pageType?: PageType; onClose: () => void; onPick: (img: { src: string; label: string }) => void }): ReactNode => (
    <ImagePickerDialogView {...p} images={data.images} folders={[]} canUpload={!doc.archived} busy={uploading} upload={(file) => upload(file)} />
  );

  const projectView = { accent: doc.accent, siteName: doc.siteName, clientName: doc.clientName };
  const renderPreview = ({ page, open, onClose }: { page: CmsPage; open: boolean; onClose: () => void }) => {
    if (!open) return null;
    // 画面の編集内容を、サーバーが公開に使うのと同じ renderCmsHtml で HTML にしたものだけを見せる
    let html = '<p></p>';
    try { html = renderCmsHtml(docFor(page), { assetUrl: data.assetUrl }); } catch { /* 本文が不正なら空の段落（保存も拒否される） */ }
    const shown = { ...page, content: html };
    return <PreviewDialogView live page={shown} open onClose={onClose} siteUrl={doc.siteUrl} preview={(compact) => <SitePreviewView page={shown} compact={compact} project={projectView} nav={[]} />} />;
  };

  if (data.error) return <LoadError what="ページ" />;
  if (data.loading) return <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }} role="status" aria-label="読み込み中"><CircularProgress /></Box>;

  return (
    <>
      <CmsEditorView
        live
        kind={kind}
        dev={dev}
        allPages={pages}
        sitemapPaths={SITE_PATHS}
        versionsOf={(id) => data.versions[id] ?? []}
        assets={NO_ASSETS}
        back={back}
        toast={toast}
        onSavePage={onSavePage}
        onSetStatus={onSetStatus}
        onDeletePage={onDeletePage}
        renderEditor={(p) => <LiveRichEditor content={p.content} onChange={p.onChange} pageType={p.pageType} assetUrl={data.assetUrl} renderPicker={renderPicker} />}
        renderInspector={(p) => (
          <InspectorView
            draft={p.draft} onChange={p.onChange} slugError={p.slugError} project={{ siteName: doc.siteName, siteUrl: doc.siteUrl, accent: doc.accent }}
            sitemapPaths={SITE_PATHS} pages={pages} toast={toast} renderImagePicker={renderPicker as never}
          />
        )}
        renderPreview={renderPreview}
      />
      <NoteDialog
        open={!!ask}
        title="お客様の代わりに操作しますか？"
        body="管理者が代理で行った操作として、理由と日時が履歴に残り、お客様にも表示されます。"
        goLabel="代理で実行する"
        onClose={() => setAsk(null)}
        onConfirm={confirmProxy}
      />
    </>
  );
}
