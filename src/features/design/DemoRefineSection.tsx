import { Button, Dialog, DialogActions, DialogContent, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/hooks/useToast';
import { countContacts } from '@/shared/ai/studioRefineHtml';
import { studioImageRefs } from '@/shared/ai/studioAiImages';
import { buildRefineExport, createRefineHtmlReader, refineChangedPageKeys } from '@/live/designRefineRead';
import { RefineImportDialog, type RefineImportOutcome } from '@/features/studioAi/refine/RefineImportDialog';
import { RefinePanel } from '@/features/studioAi/refine/RefinePanel';
import { useRefineHtml } from '@/features/studioAi/refine/useRefineHtml';
import { REFINE_TEXT as T, refineAckList, type RefineAcks } from '@/features/studioAi/refine/refineUi';
import { demoRefineFetch, demoRefineImport, demoRefineRevert, demoRefineRevs, demoRefineSeed, demoRefineStatus, type DemoRefineStore } from './demoRefine';

/**
 * デモのスタジオの「採用したデザインの手直し」（IMPL_PLAN_STUDIO_HTML_IO U12・A-HIO-10・NC-HIO-8）。承認済みのときだけ、承認の区画の中に出す。
 * 本番と同じ部品（RefinePanel・RefineImportDialog）と同じ検査（normalizeRefineImport）を使う。書き出し・取り込み・戻す・依頼・取り下げ・代理承認は
 * この画面の表示だけで、どこにも保存しない（ページを読み直せば元に戻る）。通信しない
 */

export interface DemoRefineSectionProps {
  /** 承認済みの案の見本 HTML（ページごと）。変わったら手直しの表示も作り直す */
  pages: readonly { pageKey: string; label: string; html: string }[];
}

const DEMO_NOTE = 'デモの表示です。取り込んだ内容・依頼・承認はこの画面の中だけで、保存されません（読み直すと元に戻ります）。';

type Ask = 'withdraw' | 'proxy' | null;

function DemoReasonDialog({ title, body, label, go, onClose, onConfirm }: { title: string; body: string; label: string; go: string; onClose: () => void; onConfirm: () => void }) {
  const [raw, setRaw] = useState('');
  const note = raw.trim();
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="demo-refine-reason-title">
      <DialogContent sx={{ pt: 3 }}>
        <Typography id="demo-refine-reason-title" variant="h3" sx={{ mb: 1 }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{body}</Typography>
        <TextField label={label} required fullWidth size="small" autoFocus value={raw} onChange={(e) => setRaw(e.target.value)} inputProps={{ maxLength: 200 }} helperText={`${note.length}/200字`} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button variant="outlined" onClick={onClose}>キャンセル</Button>
        <Button variant="contained" disabled={!note} onClick={onConfirm}>{go}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function DemoRefineSection({ pages }: DemoRefineSectionProps) {
  const toast = useToast();
  const [store, setStore] = useState<DemoRefineStore | null>(null);
  const storeRef = useRef<DemoRefineStore | null>(null);
  storeRef.current = store;
  // 承認済みの見本（ページ・中身）が変わったら、手直しの表示を作り直す（その場の表示だけなので、積んだ版は捨てる）
  const seedKey = pages.map((p) => `${p.pageKey}:${p.html.length}:${p.html.slice(0, 80)}`).join('|');
  useEffect(() => {
    let alive = true;
    void demoRefineSeed(pages).then((s) => { if (alive) setStore(s); });
    return () => { alive = false; };
    // pages の中身は seedKey で見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey]);

  const labelOf = useCallback((k: string) => pages.find((p) => p.pageKey === k)?.label ?? k, [pages]);
  const status = useMemo(() => (store ? demoRefineStatus(store) : null), [store]);
  const reader = useMemo(() => (store ? createRefineHtmlReader([demoRefineFetch(store)]) : null), [store]);
  const [picked, setPicked] = useState<string | null>(null);
  const selectedKey = status && picked && status.pages.some((x) => x.pageKey === picked) ? picked : status?.pages[0]?.pageKey ?? null;
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [acks, setAcks] = useState<RefineAcks>({});
  const [importKey, setImportKey] = useState<string | null>(null);
  const [pending, setPending] = useState<{ changedCount: number } | null>(null);
  const [ask, setAsk] = useState<Ask>(null);

  const importPage = importKey && status ? status.pages.find((x) => x.pageKey === importKey) ?? null : null;
  const importCur = useRefineHtml(reader, importPage?.curSha ?? null);

  const changedKeys = useMemo(() => (status ? refineChangedPageKeys(status.pages) : []), [status]);
  const changed = useMemo(
    () => (status ? status.pages.filter((x) => changedKeys.includes(x.pageKey)).map((x) => ({ pageKey: x.pageKey, label: labelOf(x.pageKey), curSha: x.curSha, cur: x.cur })) : []),
    [status, changedKeys, labelOf],
  );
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

  if (!store || !status) return null;

  const nowIso = () => new Date().toISOString();
  const doExport = async (pageKey: string, k: number, sha: string) => {
    if (!reader) return;
    setBusy(true);
    try {
      const r = await buildRefineExport(await reader.read(sha), { rootRevision: 1, pageKey, pageLabel: labelOf(pageKey), k, date: new Date(), fetchImage: null });
      if (!r.ok) { toast(T.exportFailed, 'error'); return; }
      const blob = new Blob([r.text], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = r.fileName; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNotice(T.exportDone(r.fileName));
    } finally { setBusy(false); }
  };
  const doRevert = async (pageKey: string, toRev: number) => {
    const page = status.pages.find((x) => x.pageKey === pageKey);
    const cur = storeRef.current;
    if (!page || !cur) return;
    const r = demoRefineRevert(cur, { pageKey, toRev, expectCurSha: page.curSha, at: nowIso() });
    if (!r.ok) { toast(T.importFailedFallback, 'error'); return; }
    setStore(r.store);
    setNotice(T.revertDone);
  };
  const submitImport = async (a: { html: string; confirmReviewed: true }): Promise<RefineImportOutcome> => {
    const cur = storeRef.current;
    if (!importPage || !cur) return { ok: false, reason: 'state-moved', codes: [], network: false };
    const r = await demoRefineImport(cur, { pageKey: importPage.pageKey, html: a.html, expectCurSha: importPage.curSha, at: nowIso() });
    if (!r.ok) return { ok: false, reason: r.reason, codes: r.codes, network: false };
    setStore(r.store);
    setNotice(r.unchanged ? T.importDoneSame : T.importDone(r.k));
    return { ok: true, k: r.k, unchanged: r.unchanged };
  };
  const request = () => {
    const acked = refineAckList(changed, acks);
    if (!acked) return;
    setPending({ changedCount: changed.length });
    setNotice(T.requestDone);
    setAcks({});
  };
  const loadKnownImages = async (): Promise<string[]> => {
    if (!reader) return [];
    const shas = [...new Set(status.pages.flatMap((x) => [x.rootSha, x.curSha]))];
    const rs = await Promise.all(shas.map((s) => reader.read(s).catch(() => null)));
    return [...new Set(rs.flatMap((r) => (r && r.ok ? studioImageRefs(r.html) : [])))];
  };

  return (
    <>
      <RefinePanel
        viewer="write" admin status={status} pageLabelOf={labelOf}
        selectedKey={selectedKey} onSelect={setPicked} reader={reader} fetchImage={null} imageScope="demo-refine"
        busy={busy} revs={selectedKey ? demoRefineRevs(store, selectedKey) : []} revsBad={0} revsLoading={false} revsError={false}
        pending={pending ? { changedCount: pending.changedCount, customerVisible: true, demo: true } : null}
        request={{
          changed, contacts: infoNow?.contacts ?? null, unreadable: infoNow?.unreadable ?? [], acks,
          onAck: (pageKey, sha, on) => setAcks((a) => { const n = { ...a }; if (on) n[pageKey] = sha; else delete n[pageKey]; return n; }),
          onCompare: (pageKey) => setPicked(pageKey),
          onSubmit: request,
          onWithdraw: () => setAsk('withdraw'), onProxy: () => setAsk('proxy'),
        }}
        onExport={(pageKey, k, sha) => { void doExport(pageKey, k, sha); }}
        onImport={setImportKey}
        onRevert={doRevert}
        notice={notice ? `${notice}（デモ。保存されません）` : DEMO_NOTE}
      />
      {importPage && (
        <RefineImportDialog
          key={importPage.pageKey} label={labelOf(importPage.pageKey)} pageKey={importPage.pageKey} curSha={importPage.curSha} rootRevision={1}
          curHtml={importCur.state === 'done' && importCur.read.ok ? importCur.read.html : null} fetchImage={null} imageScope="demo-refine-imp"
          loadKnownImages={loadKnownImages} onSubmit={submitImport} onClose={() => setImportKey(null)}
        />
      )}
      {ask === 'withdraw' && (
        <DemoReasonDialog title={T.withdrawTitle} body={T.withdrawBody} label={T.withdrawLabel} go={T.withdrawGo} onClose={() => setAsk(null)}
          onConfirm={() => { setPending(null); setNotice(T.withdrawDone); setAsk(null); }} />
      )}
      {ask === 'proxy' && (
        <DemoReasonDialog title={T.proxyTitle} body={T.proxyBody} label={T.proxyLabel} go={T.proxyGo} onClose={() => setAsk(null)}
          onConfirm={() => { setPending(null); setNotice(T.proxyDone); setAsk(null); }} />
      )}
    </>
  );
}
