import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/hooks/useToast';
import { studioImageRefs } from '@/shared/ai/studioAiImages';
import { countContacts } from '@/shared/ai/studioRefineHtml';
import { RefineImportDialog, type RefineImportOutcome } from '@/features/studioAi/refine/RefineImportDialog';
import { RefinePanel } from '@/features/studioAi/refine/RefinePanel';
import { useRefineHtml } from '@/features/studioAi/refine/useRefineHtml';
import {
  REFINE_TEXT as T, refineAckList, refineAreaOn, refineFailureLines, refineViewerOf, type RefineAcks,
} from '@/features/studioAi/refine/refineUi';
import {
  buildRefineExport, refineCallFailure, refineChangedPageKeys, refineWorkHashOfStatus,
} from './designRefineRead';
import {
  downloadRefineFile, importRefine, refineImageFetcher, revertRefine, submitDesignRefine, transitionDesignRefine, useRefineHtmlReader, useRefineRevs, useRefineStatus,
} from './designRefineApi';
import { newRequestId } from './cms';
import type { DesignSummary } from './design';
import { ReasonDialog } from './pages/LiveBuildPanel';

/**
 * デザインスタジオの「採用したデザインの手直し」の配線（IMPL_PLAN_STUDIO_HTML_IO U10。承認済みの AI 版のときだけ、承認の区画の中に置く）。
 * 区画を出さない: 役割が無い（お客様）・承認済みの AI 版でない・状態の取得に失敗・STUDIO_HTML_IO が off（承認の区画は今どおり出る）。
 * 書き込みはすべて callable（取り込み・戻す・依頼・取り下げ・代理承認）。画面は表示の出し分けで、権限・状態の判定の正はサーバー
 */
export interface LiveRefineSectionProps {
  pid: string;
  role: string;
  affiliation: unknown;
  /** 要約が approved で、承認版が AI 版（承認の区画の aiView がある）*/
  approved: boolean;
  summary: DesignSummary | null;
  pageLabelOf: (pageKey: string) => string;
}

export function LiveRefineSection(p: LiveRefineSectionProps) {
  const viewer = refineViewerOf(p.role, p.affiliation);
  const { status, reload } = useRefineStatus(p.pid, viewer !== 'none' && p.approved);
  if (!status || status.rootRevision === null || !refineAreaOn({ viewer, approved: p.approved, aiVersion: true, mode: status.mode })) return null;
  return <Inner {...p} viewer={viewer} status={status} root={status.rootRevision} reload={reload} />;
}

type Pending = { kind: 'withdraw' | 'proxy' } | null;

function Inner(p: LiveRefineSectionProps & { viewer: ReturnType<typeof refineViewerOf>; status: NonNullable<ReturnType<typeof useRefineStatus>['status']>; root: number; reload: () => void }) {
  const toast = useToast();
  const { pid, status, root, reload, summary } = p;
  const reader = useRefineHtmlReader(pid, root);
  const fetchImage = useMemo(() => refineImageFetcher(pid, root), [pid, root]);
  const [picked, setPicked] = useState<string | null>(null);
  const selectedKey = picked && status.pages.some((x) => x.pageKey === picked) ? picked : status.pages[0]?.pageKey ?? null;
  const revs = useRefineRevs(pid, root, selectedKey);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [acks, setAcks] = useState<RefineAcks>({});
  const [importKey, setImportKey] = useState<string | null>(null);
  const [ask, setAsk] = useState<Pending>(null);

  const guard = useCallback(async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await fn(); } finally { busyRef.current = false; setBusy(false); }
  }, []);
  const fail = (e: unknown) => {
    const f = refineCallFailure(e);
    toast(refineFailureLines(f, '操作できませんでした。接続を確かめて、もう一度お試しください')[0], 'error');
    if (f.conflict || f.reason === 'state-moved' || f.reason === 'state') reload();
  };

  /* 変わったページ・連絡先の件数・表示できないページ */
  const changedKeys = useMemo(() => refineChangedPageKeys(status.pages), [status.pages]);
  const changed = useMemo(() => status.pages.filter((x) => changedKeys.includes(x.pageKey)).map((x) => ({ pageKey: x.pageKey, label: p.pageLabelOf(x.pageKey), curSha: x.curSha, cur: x.cur })), [status.pages, changedKeys, p.pageLabelOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const [info, setInfo] = useState<{ key: string; contacts: number | null; unreadable: string[] } | null>(null);
  const infoKey = changed.map((c) => c.curSha).join(',');
  useEffect(() => {
    if (!reader) return undefined;
    let alive = true;
    void Promise.all(changed.map(async (c) => ({ c, r: await reader.read(c.curSha).catch(() => null) }))).then((rs) => {
      if (!alive) return;
      const unreadable = rs.filter((x) => !x.r || !x.r.ok).map((x) => x.c.label);
      const ok = rs.flatMap((x) => (x.r && x.r.ok ? [x.r.html] : []));
      setInfo({ key: infoKey, contacts: unreadable.length > 0 ? null : ok.reduce((n, h) => n + countContacts(h), 0), unreadable });
    });
    return () => { alive = false; };
    // changed は infoKey（sha の並び）と同じ値で決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reader, infoKey]);
  const infoNow = info && info.key === infoKey ? info : null;

  /* 書き出し */
  const doExport = (pageKey: string, k: number, sha: string) => guard(async () => {
    if (!reader) return;
    const r = await buildRefineExport(await reader.read(sha), { rootRevision: root, pageKey, pageLabel: p.pageLabelOf(pageKey), k, date: new Date(), fetchImage });
    if (!r.ok) { toast(T.exportFailed, 'error'); return; }
    downloadRefineFile(r.fileName, r.text);
    setNotice(r.missing.length > 0 ? `${T.exportDone(r.fileName)}。${T.exportImagesMissing(r.missing.length)}` : T.exportDone(r.fileName));
  });

  /* 戻す */
  const doRevert = (pageKey: string, toRev: number) => guard(async () => {
    const page = status.pages.find((x) => x.pageKey === pageKey);
    if (!page) return;
    try {
      await revertRefine(pid, { pageKey, toRev, expectCurSha: page.curSha, requestId: newRequestId() });
      setNotice(T.revertDone);
      reload();
      revs.reload();
    } catch (e) { fail(e); }
  });

  /* 取り込み */
  const importPage = importKey ? status.pages.find((x) => x.pageKey === importKey) ?? null : null;
  const importCur = useRefineHtml(reader, importPage?.curSha ?? null);
  const loadKnownImages = async (): Promise<string[]> => {
    if (!reader) return [];
    const shas = [...new Set(status.pages.flatMap((x) => [x.rootSha, x.curSha]))];
    const rs = await Promise.all(shas.map((s) => reader.read(s).catch(() => null)));
    return [...new Set(rs.flatMap((r) => (r && r.ok ? studioImageRefs(r.html) : [])))];
  };
  const submitImport = async (a: { html: string; confirmReviewed: true }): Promise<RefineImportOutcome> => {
    if (!importPage) return { ok: false, reason: 'state-moved', codes: [], network: false };
    try {
      const r = await importRefine(pid, { pageKey: importPage.pageKey, html: a.html, expectCurSha: importPage.curSha, requestId: newRequestId(), confirmReviewed: a.confirmReviewed });
      reload();
      revs.reload();
      setNotice(r.unchanged ? T.importDoneSame : T.importDone(r.k));
      return { ok: true, k: r.k, unchanged: r.unchanged };
    } catch (e) {
      const f = refineCallFailure(e);
      if (f.conflict || f.reason === 'state-moved') reload();
      return { ok: false, reason: f.reason, codes: f.codes, network: f.network };
    }
  };

  /* 再承認の依頼・取り下げ・代理承認 */
  const request = () => guard(async () => {
    const acked = refineAckList(changed, acks);
    if (!acked) return;
    try {
      const r = await submitDesignRefine(pid, await refineWorkHashOfStatus(status.pages), acked);
      setNotice(r.duplicate ? T.requestDoneSame : T.requestDone);
      setAcks({});
      reload();
    } catch (e) { fail(e); }
  });
  const pendingRefine = summary?.refine?.status === 'requested' ? summary.refine : null;
  const shown = pendingRefine && summary?.selected ? { revision: pendingRefine.revision, contentHash: pendingRefine.contentHash, variant: summary.selected } : null;
  const transition = (action: 'withdraw' | 'proxyApprove', done: string) => async (note: string) => {
    if (!shown) return;
    try {
      await transitionDesignRefine(pid, action, shown, note);
      setNotice(done);
      reload();
    } catch (e) { fail(e); throw e; }
  };

  const revsOfPage = revs.revs;
  return (
    <>
      <RefinePanel
        viewer={p.viewer} admin={p.role === 'admin'} status={status} pageLabelOf={p.pageLabelOf}
        selectedKey={selectedKey} onSelect={setPicked} reader={reader} fetchImage={fetchImage} imageScope={`${pid}:r${root}`}
        busy={busy} revs={revsOfPage} revsBad={revs.bad} revsLoading={revs.loading} revsError={!!revs.error}
        pending={pendingRefine ? { changedCount: pendingRefine.changedPages.length, customerVisible: status.customerVisible } : null}
        request={{
          changed, contacts: infoNow?.contacts ?? null, unreadable: infoNow?.unreadable ?? [], acks,
          onAck: (pageKey, sha, on) => setAcks((a) => { const n = { ...a }; if (on) n[pageKey] = sha; else delete n[pageKey]; return n; }),
          onCompare: (pageKey) => { setPicked(pageKey); },
          onSubmit: () => { void request(); },
          onWithdraw: () => setAsk({ kind: 'withdraw' }), onProxy: () => setAsk({ kind: 'proxy' }),
        }}
        onExport={(pageKey, k, sha) => { void doExport(pageKey, k, sha); }}
        onImport={setImportKey}
        onRevert={async (pageKey, to) => { await doRevert(pageKey, to); }}
        notice={notice}
      />
      {importPage && (
        <RefineImportDialog
          key={importPage.pageKey} label={p.pageLabelOf(importPage.pageKey)} pageKey={importPage.pageKey} curSha={importPage.curSha} rootRevision={root}
          curHtml={importCur.state === 'done' && importCur.read.ok ? importCur.read.html : null} fetchImage={fetchImage} imageScope={`${pid}:r${root}:imp`}
          loadKnownImages={loadKnownImages} onSubmit={submitImport}
          onClose={() => setImportKey(null)}
        />
      )}
      {ask?.kind === 'withdraw' && (
        <ReasonDialog title={T.withdrawTitle} body={T.withdrawBody} label={T.withdrawLabel} confirmLabel={T.withdrawGo} onClose={() => setAsk(null)} onConfirm={transition('withdraw', T.withdrawDone)} />
      )}
      {ask?.kind === 'proxy' && (
        <ReasonDialog title={T.proxyTitle} body={T.proxyBody} label={T.proxyLabel} confirmLabel={T.proxyGo} onClose={() => setAsk(null)} onConfirm={transition('proxyApprove', T.proxyDone)} />
      )}
    </>
  );
}
