import { Box, CircularProgress } from '@mui/material';
import { Stamp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CmsPage } from '@/types';
import { isSiteLive } from '@/data/projectContent';
import { NotYetPanel, PageHeader } from '@/components/ui';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { useToast } from '@/hooks/useToast';
import { useRepositories } from '@/repositories';
import { CompareDialog } from '@/features/cms/CompareDialog';
import { ConfirmDialog } from '@/features/portal/PortalApprovalParts';
import { PreviewDialogView } from '@/features/cms/PreviewDialogView';
import { SitePreviewView } from '@/features/cms/SitePreviewView';
import { HEADER, PublishApprovalsView } from '@/features/portal/PublishApprovalsView';
import { renderCmsHtml } from '../../shared/cms/doc';
import { allowedCmsActions, approveArgs, proxyArgs, reviewWaiting } from '../cms';
import { transitionCmsPage } from '../cmsActions';
import { toProject, type ProjectDoc } from '../model';
import { useLiveProjects } from '../repositories';
import { useLiveSession } from '../session';
import { LoadError } from './shared';
import { cmsErrorText, isConflict } from './LiveCms/cmsErrors';
import { NoteDialog } from './LiveCms/NoteDialog';
import { useLiveCmsData, useLiveCmsEvents } from './LiveCms/useCmsData';

/** 承認の画面で見た版と、いまの版が違うとき（AC-O06）。承認も差し戻しも送らない */
const CHANGED_TEXT = '内容が変わりました。画面の「承認待ち」を確かめ直してから、もう一度承認してください（見た版とは違うため、承認していません）';

/**
 * live の公開承認（/portal/approvals の CMS 分・管理者の代理承認）。見た目は demo と同じ PublishApprovalsView。
 * 承認はお客様が「画面で見た版」（editSeq・draftHash）だけに対して送る（approveArgs。サーバーが現在の版と照合し、違えば aborted）。
 * 管理者は理由つきの代理（proxyArgs）。プレビューと比較はサーバーが公開に使うのと同じ renderCmsHtml の出力だけを使う
 */
export default function LivePublishApprovalsPage() {
  const currentId = useRepositories().projects.useCurrentId();
  const { data: list, loading, error } = useLiveProjects();
  const doc = list.find((p) => p.id === currentId);
  if (loading) return <RouteLoader />;
  if (error) return <LoadError what="案件" />;
  if (!doc) return null;
  const stage = toProject(doc).stage;
  if (!isSiteLive(stage)) {
    return (
      <>
        <PageHeader {...HEADER} icon={<Stamp size={15} />} />
        <NotYetPanel icon={<Stamp size={26} />} title={`${doc.siteName} の公開承認はまだ使えません`} description="サイトの公開後（運用の段階）から使えます。" actionLabel="戻る" onAction={() => window.history.back()} />
      </>
    );
  }
  return <LiveApprovals key={doc.id} doc={doc} stage={stage} />;
}

type Pending = { page: CmsPage; action: 'approvePublish' | 'reject'; comment?: string };

function LiveApprovals({ doc, stage }: { doc: ProjectDoc; stage: string }) {
  const { account } = useLiveSession();
  const toast = useToast();
  const pid = doc.id;
  // 承認待ちのページだけを読む（画像もそのページが使うものだけ）
  const data = useLiveCmsData(pid, { versions: false, reviewOnly: true });
  const history = useLiveCmsEvents(pid);
  const role = account.role;
  const assigned = doc.memberUids.includes(account.uid);
  const [ask, setAsk] = useState<Pending | null>(null);
  // お客様本人の「承認して公開」は、公開は取り消しにくいので確認を挟む（管理者の代理は理由の入力が確認を兼ねる）
  const [confirm, setConfirm] = useState<CmsPage | null>(null);
  const [busy, setBusy] = useState(false);

  const waiting = useMemo(() => reviewWaiting(data.pages), [data.pages]);

  // 承認待ちに最初に載った版（editSeq・draftHash）。承認はこの版に対してだけ送る
  const seen = useRef<Record<string, { editSeq: number; draftHash: string; reviewSeq: number }>>({});
  useEffect(() => {
    const ids = new Set(waiting.map((p) => p.id));
    for (const id of Object.keys(seen.current)) if (!ids.has(id)) delete seen.current[id];
    for (const p of waiting) {
      const m = data.meta[p.id];
      if (m && !seen.current[p.id]) seen.current[p.id] = { editSeq: m.editSeq, draftHash: m.draftHash, reviewSeq: m.reviewSeq };
    }
  }, [waiting, data.meta]);

  const ctxOf = (id: string) => {
    const m = data.meta[id];
    return { role, assigned, stage, archived: doc.archived, status: m?.status ?? 'review', hasPublished: m?.hasPublished ?? false, isTop: m?.isTop ?? false };
  };

  const send = async (p: CmsPage, action: 'approvePublish' | 'reject', comment: string | undefined, proxyNote?: string) => {
    const m = data.meta[p.id];
    const s = seen.current[p.id];
    if (!m || !s) return;
    // 見た版といまの版が違えば送らない（確かめ直せるよう、見た版を新しくする）
    if (m.draftHash !== s.draftHash || m.editSeq !== s.editSeq || m.reviewSeq !== s.reviewSeq) {
      seen.current[p.id] = { editSeq: m.editSeq, draftHash: m.draftHash, reviewSeq: m.reviewSeq };
      toast(CHANGED_TEXT, 'info');
      return;
    }
    setBusy(true);
    try {
      const proxy = proxyNote === undefined ? {} : proxyArgs(proxyNote);
      const args = action === 'approvePublish' ? approveArgs({ editSeq: s.editSeq }, s.draftHash) : { editSeq: s.editSeq, ...(comment ? { comment } : {}) };
      await transitionCmsPage({ projectId: pid, pageId: p.id, action, ...args, ...proxy });
      toast(action === 'approvePublish' ? `「${p.title}」を承認して公開しました` : `「${p.title}」を差し戻しました`, action === 'approvePublish' ? 'success' : 'info');
    } catch (e) {
      // 承認の最中にほかで更新された（aborted）。上書きして承認しない
      const conflict = isConflict(e);
      if (conflict) seen.current[p.id] = { editSeq: m.editSeq, draftHash: m.draftHash, reviewSeq: m.reviewSeq };
      toast(conflict ? CHANGED_TEXT : e instanceof Error && !('code' in e) ? e.message : cmsErrorText(e), 'info');
    } finally { setBusy(false); }
  };

  const start = (page: CmsPage, action: 'approvePublish' | 'reject', comment?: string) => {
    if (busy) return;
    if (!allowedCmsActions(ctxOf(page.id)).includes(action)) { toast('承認できるのはお客様です（管理者は理由つきの代理）', 'info'); return; }
    if (role === 'admin') { setAsk({ page, action, comment }); return; }
    if (action === 'approvePublish') { setConfirm(page); return; }
    void send(page, action, comment);
  };

  // プレビュー: 承認待ちの版（サーバーの本文）を、公開と同じ renderCmsHtml で HTML にした出力だけを見せる
  const renderPreview = (p: CmsPage, onClose: () => void) => {
    let html = p.content;
    try { html = renderCmsHtml(data.docs[p.id], { assetUrl: data.assetUrl }); } catch { /* 本文が不正なら承認できない（requestReview が拒否済み） */ }
    const shown = { ...p, content: html };
    return (
      <PreviewDialogView
        live page={shown} open onClose={onClose} siteUrl={doc.siteUrl}
        preview={(compact) => <SitePreviewView page={shown} compact={compact} project={{ accent: doc.accent, siteName: doc.siteName, clientName: doc.clientName }} nav={[]} />}
      />
    );
  };

  if (data.error) return <LoadError what="承認待ちのページ" />;
  if (data.loading) return <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }} role="status" aria-label="読み込み中"><CircularProgress /></Box>;

  return (
    <>
      <PublishApprovalsView
        waiting={waiting}
        history={history}
        onApprove={(p) => start(p, 'approvePublish')}
        onReject={(p, comment) => start(p, 'reject', comment.trim())}
        renderPreview={renderPreview}
        renderCompare={(p, onClose) => <CompareDialog page={p} open onClose={onClose} />}
      />
      <ConfirmDialog
        open={!!confirm}
        title={`「${confirm?.title ?? ''}」を承認して公開しますか？`}
        body="承認すると、このページがサイトに公開されます。承認した日時が記録されます。"
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          const page = confirm;
          setConfirm(null);
          void send(page, 'approvePublish', undefined);
        }}
      />
      <NoteDialog
        open={!!ask}
        title={ask?.action === 'reject' ? 'お客様の代わりに差し戻しますか？' : 'お客様の代わりに承認して公開しますか？'}
        body="管理者が代理で行った操作として、理由と日時が履歴に残り、お客様にも表示されます。"
        goLabel="代理で実行する"
        onClose={() => setAsk(null)}
        onConfirm={(note) => {
          if (!ask) return;
          const a = ask;
          setAsk(null);
          void send(a.page, a.action, a.comment, note);
        }}
      />
    </>
  );
}
