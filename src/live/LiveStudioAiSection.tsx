import { Button, Dialog, DialogActions, DialogContent, TextField, Typography } from '@mui/material';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useToast } from '@/hooks/useToast';
import { studioNodeHash } from '@/shared/ai/studioAiPage';
import { presentMonthKey } from '@/shared/ai/presentContract';
import { STUDIO_AI_VARIANT_IDS } from '@/shared/ai/studioAiVariants';
import { validateStudioSavedVariant } from '@/shared/ai/studioAiSaved';
import { StudioAiSectionView, type StudioAiVariantShown } from '@/features/studioAi/StudioAiSectionView';
import { STUDIO_AI_VARIANT_NAME } from '@/features/studioAi/studioAiUi';
import {
  studioAiCallError, studioAiCanPurge, studioAiPurgeConfirmOk, studioAiHtmlRenderable, studioAiPageRows, studioAiPageState, studioAiRunButtons, studioAiStitchLevel, startRunInput, studioAiTerminalKey, STUDIO_AI_TEXT as T,
  fillMissingCurShas, studioAiWorkHash, studioPageBlocks, type StudioAiPageRow,
  type StudioAiAfterEdge, type StudioAiAfterNode, type StudioAiNowBasis, type StudioAiVariantDoc,
} from '@/features/studioAi/studioAiUi';
import { useLiveSession } from './session';
import { useDesignPinsPort, usePinStats } from './designPinsApi';
import { PinsSection } from '@/features/studioAi/pins/PinsSection';
import { pinAccess } from '@/features/studioAi/pins/pinGeometry';
import { pinRoleOf } from '@/features/studioAi/pins/pinDocs';
import { studioImageView } from '@/features/studioAi/studioImages';
import { fetchWorkImage, useLoadedStudioImages, fetchSlotHtml, deleteStudioAiPage, purgeStudioAiProject, resetStudioAiStyle, startStudioAiRun, useNow, useStudioAiSection, useStudioAiStatus, useStudioAiTargets } from './studioAiApi';

type Confirm = null | { kind: 'recreate' } | { kind: 'delete' } | { kind: 'reset' } | { kind: 'purge' };

/**
 * 承認の区画へ渡す AI 側の状況（依頼の前提の理由・今の作業状態の目印）。承認の区画は AI の状態取得と別の読み込みで、
 * AI が使えない（フラグ off・許可リスト外・状態取得の失敗）ときも出す（REQ-SO §6.4・C-SO-08）。出さないのは生成ボタンだけ
 */
export interface StudioAiApprovalCtx {
  /** getStudioAiStatus が有効で、ページの購読も読めている */
  aiEnabled: boolean;
  /** 状態を確認中 */
  aiLoading: boolean;
  /** ページごとの「まだ依頼できない」理由（ページ名つき。AI が使えないときは空） */
  pageBlocks: string[];
  /** 今の作業状態の目印（依頼の expectWorkHash）。undefined＝AI が使えず分からない／null＝3 案がそろっていない */
  workHash: string | null | undefined;
  rows: StudioAiPageRow[];
}

/**
 * live のデザインスタジオの AI 区画（U6。管理者・担当の開発者の画面だけ。LiveDesignStudioPage の下に置く）。
 * getStudioAiStatus が無効（フラグ off・許可リスト外・呼べない）なら何も出さない＝今のスタジオ（テンプレートの 3 案・メモ）は変わらない（AC-01・AC-40）。
 * 生成・削除・案の型の作り直しは管理者だけ（担当の開発者は見るだけ）。書き込みはすべて callable。承認済みサイトマップのページだけを対象にする
 */

/** 検査結果の鍵: 検査の入力そのもの（案 id・variant・slot・gen・自己申告の sha・bytes・HTML 全文）。どれか 1 つでも変われば検査し直す（Codex studio-fix-r1 P1。ハッシュで短くしない＝衝突しない） */
function checkKey(id: string, doc: { htmlSha256: string; html: string; bytes?: unknown; variant?: unknown; slot?: unknown; gen?: unknown }): string {
  return JSON.stringify([id, doc.variant ?? null, doc.slot ?? null, doc.gen ?? null, doc.htmlSha256, doc.bytes ?? null, doc.html]);
}

export function LiveStudioAiSection(props: {
  projectId: string; role: string; archived: boolean;
  sitemapApproved: boolean; sitemapRevision: number | null;
  sitemapAfter: { nodes: readonly StudioAiAfterNode[]; edges: readonly StudioAiAfterEdge[] } | null;
  reqRevision: number | null; answersSeq: number | null;
  /** 今の版の番号（design 要約の revision。「前の版のピン」を読む範囲。版が無ければ null。U10） */
  pinsRev?: number | null;
  /** 承認の区画（常に描く。AI の区画より下） */
  renderApproval: (ctx: StudioAiApprovalCtx) => ReactNode;
}) {
  const { projectId: pid, role, archived, sitemapApproved, sitemapRevision, sitemapAfter, reqRevision, answersSeq, renderApproval } = props;
  const toast = useToast();
  const { uid, account } = useLiveSession();
  const wanted = role === 'admin' || role === 'developer';
  // 使用量は、作成が終わったとき・月が変わったときに取り直す（AC-29。ポーリングしない）。作成の終わりは下の sec（ページの購読）から bump に入れる
  const [bump, setBump] = useState<{ pid: string; key: string } | null>(null);
  const refreshKey = `${presentMonthKey(Date.now())}|${bump && bump.pid === pid ? bump.key : ''}`;
  const { status, loading: statusLoading } = useStudioAiStatus(pid, wanted, refreshKey);
  const on = wanted && status.enabled;
  const targets = useStudioAiTargets(pid, on);
  const [picked, setPicked] = useState<string | null>(null);
  const sec = useStudioAiSection(pid, on, picked);
  const terminalKey = useMemo(() => studioAiTerminalKey(sec.pages), [sec.pages]);
  const baseline = useRef<{ pid: string; key: string } | null>(null);
  useEffect(() => {
    if (!on || sec.loading) return;
    if (!baseline.current || baseline.current.pid !== pid) { baseline.current = { pid, key: terminalKey }; return; } // 最初の読み込みは取り直さない
    if (baseline.current.key !== terminalKey) { baseline.current = { pid, key: terminalKey }; setBump({ pid, key: terminalKey }); }
  }, [on, sec.loading, pid, terminalKey]);

  const pinPort = useDesignPinsPort(pid, uid, props.pinsRev ?? null);
  const pinStats = usePinStats(pid, on);
  const rows = useMemo(
    () => studioAiPageRows(sitemapAfter, targets.data.overrides, sec.pages.map((p) => p.pageKey)),
    [sitemapAfter, targets.data.overrides, sec.pages],
  );
  const selectedKey = picked && rows.some((r) => r.pageKey === picked) ? picked : rows[0]?.pageKey ?? null;
  // 購読は選んだページの案。picked が無いまま先頭を出すときも、その先頭の案を購読する
  useEffect(() => { if (picked === null && selectedKey) setPicked(selectedKey); }, [picked, selectedKey]);

  // 前提の今の値: ページごとの nodeHash（承認版のサイトマップから。サーバーと同じ共有の関数）
  const [hashes, setHashes] = useState<Record<string, string | null>>({});
  const rowKeys = rows.map((r) => r.pageKey).join(',');
  useEffect(() => {
    let alive = true;
    const keys = rowKeys ? rowKeys.split(',') : [];
    void Promise.all(keys.map(async (k) => [k, sitemapAfter ? await studioNodeHash(sitemapAfter, k) : null] as const)).then((es) => {
      if (alive) setHashes(Object.fromEntries(es));
    });
    return () => { alive = false; };
  }, [rowKeys, sitemapAfter]);

  const deadlines = useMemo(
    () => [sec.lockUntil, ...sec.pages.flatMap((p) => STUDIO_AI_VARIANT_IDS.map((id) => p.variants[id]?.leaseUntil ?? null))],
    [sec.lockUntil, sec.pages],
  );
  const nowMs = useNow(deadlines);
  const styleVersion = sec.style?.version ?? null;
  const stateOf = (key: string) => {
    const basis: StudioAiNowBasis = { sitemapApproved, nodeHash: hashes[key] ?? null, reqRevision, answersSeq, styleVersion };
    return studioAiPageState(sec.pages.find((p) => p.pageKey === key) ?? null, nowMs, sec.lockUntil, basis);
  };

  // 依頼した人が見ていた作業状態の目印（承認の区画が依頼に送る・「依頼後に作り直した」の判定に使う）
  const [workHash, setWorkHash] = useState<string | null | undefined>(undefined);
  const shaMemo = useRef<{ pid: string; m: Map<string, string> }>({ pid, m: new Map() });
  if (shaMemo.current.pid !== pid) shaMemo.current = { pid, m: new Map() };
  useEffect(() => {
    if (!on || sec.loading) return undefined;
    let alive = true;
    void fillMissingCurShas(sec.pages, fetchSlotHtml(pid), shaMemo.current.m).then((pg) => studioAiWorkHash(rows, pg)).then((h) => { if (alive) setWorkHash(h); }, () => { if (alive) setWorkHash(null); });
    return () => { alive = false; };
  }, [on, sec.loading, rows, sec.pages]);

  const page = sec.pages.find((p) => p.pageKey === selectedKey) ?? null;
  const sel = rows.find((r) => r.pageKey === selectedKey) ?? null;

  // 保存された案は、表示の前に必ず検査し直す（T-09 C-09a。保存時の検査を信用しない）。通らなければ出さない
  const docs = useMemo(() => {
    const out: { id: (typeof STUDIO_AI_VARIANT_IDS)[number]; doc: StudioAiVariantDoc | null }[] = [];
    for (const id of STUDIO_AI_VARIANT_IDS) {
      const cur = page?.variants[id]?.cur;
      out.push({ id, doc: cur ? sec.variants[`${id}-${cur}`] ?? null : null });
    }
    return out;
  }, [page, sec.variants]);
  // 作業中の案の画像（U7）: 参照された sha を studioAiImages から読み、画面で検査して差し込む（読めない枠はプレースホルダー）
  const workHtmls = useMemo(() => docs.map(({ doc }) => doc?.html ?? null), [docs]);
  const workImages = useLoadedStudioImages(workHtmls, selectedKey ? fetchWorkImage(pid, selectedKey) : null, `${pid}:${selectedKey}`);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  // 検査し直すのは「案の id と htmlSha256 の組」が変わったときだけ（docs の参照では回さない＝読み込み中の空の値で回り続けて固まらない）
  const docsKey = docs.map(({ id, doc }) => (doc ? checkKey(id, doc) : `${id}:-`)).join('|');
  const docsRef = useRef(docs);
  docsRef.current = docs;
  useEffect(() => {
    let alive = true;
    void Promise.all(docsRef.current.map(async ({ id, doc }) => {
      if (!doc) return [id, false] as const;
      const r = await validateStudioSavedVariant(doc);
      return [checkKey(id, doc), r.ok && studioAiHtmlRenderable(doc.html)] as const;
    })).then((es) => {
      if (!alive) return;
      const next = Object.fromEntries(es);
      // 同じ結果なら state を変えない（無用な描き直しをしない）
      setChecked((prev) => {
        const pk = Object.keys(prev), nk = Object.keys(next);
        return pk.length === nk.length && nk.every((k) => prev[k] === next[k]) ? prev : next;
      });
    });
    return () => { alive = false; };
  }, [docsKey]);

  const shown: StudioAiVariantShown[] = docs.map(({ id, doc }) => {
    const meta = page?.variants[id];
    const ok = doc ? checked[checkKey(id, doc)] : undefined;
    const iv = doc && ok === true ? studioImageView(doc.html, workImages.loaded) : null;
    return {
      id, last: meta?.last ?? null, errorCode: meta?.errorCode ?? null,
      html: iv ? iv.html : null,
      imageLabel: iv?.label ?? null, imageNotes: doc && ok === true ? doc.imageNotes ?? [] : [],
      invalid: !!doc && ok === false,
      hasPrev: !!meta?.prev,
      check: doc && ok === true ? { checkStatus: doc.checkStatus, checkCodes: doc.checkCodes, check: doc.check } : null,
    };
  });
  const pendingCheck = docs.some(({ id, doc }) => doc && checked[checkKey(id, doc)] === undefined);

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
      toast(done);
      return true;
    } catch (e) {
      toast(studioAiCallError(e), 'error');
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [typed, setTyped] = useState('');
  const closeConfirm = () => { setConfirm(null); setTyped(''); };

  const usable = on && !sec.error;
  const approvalCtx: StudioAiApprovalCtx = {
    aiEnabled: usable && !sec.loading, aiLoading: wanted && (statusLoading || (on && sec.loading)),
    pageBlocks: usable && !sec.loading ? studioPageBlocks(rows, stateOf, sec.pages) : [],
    workHash: usable && !sec.loading ? workHash : undefined, rows,
  };
  // AI が使えない（off・許可リスト外・取得の失敗）ときも承認の区画は出す。生成の区画だけを出さない
  if (!usable) return <>{renderApproval(approvalCtx)}</>;

  const state = sel ? stateOf(sel.pageKey) : { status: 'none' as const, stale: false, expired: false };
  const anyRunning = rows.some((r) => stateOf(r.pageKey).status === 'running') || sec.pages.some((p) => stateOf(p.pageKey).status === 'running');
  const buttons = studioAiRunButtons({
    role, archived, enabled: status.enabled, canGenerate: status.canGenerate, sitemapApproved,
    targetOn: sel?.target === 'on', state, stitchFull: studioAiStitchLevel(status.stitch) === 'full', anyRunning: anyRunning && state.status !== 'running', busy, nodeExists: !!sel && sel.target !== 'orphan',
  });

  const start = async (scope: 'all' | 'failed') => {
    if (!sel || sitemapRevision === null) return;
    const input = startRunInput({ projectId: pid, pageKey: sel.pageKey, requestId: crypto.randomUUID(), scope, sitemapRevision, styleVersion });
    const ok = await run(() => startStudioAiRun(input), 'AI が 3 案を作り始めました');
    if (ok) setConfirm(null);
  };
  const onCreate = (scope: 'all' | 'failed') => {
    if (scope === 'all' && buttons.kind === 'recreate') setConfirm({ kind: 'recreate' });
    else void start(scope);
  };

  const dlg = confirm ? {
    recreate: { title: T.confirmRecreateTitle, body: T.confirmRecreateBody, go: '作り直す', busyGo: '送っています…', danger: false, act: () => start('all') },
    delete: { title: T.confirmDeleteTitle, body: T.confirmDeleteBody, go: '消す', busyGo: '消しています…', danger: true,
      act: async () => { if (sel && await run(() => deleteStudioAiPage(pid, sel.pageKey), 'このページの AI 案を消しました')) setConfirm(null); } },
    reset: { title: T.confirmResetTitle, body: T.confirmResetBody, go: '作り直す', busyGo: '送っています…', danger: true,
      act: async () => { if (styleVersion !== null && await run(() => resetStudioAiStyle(pid, styleVersion), '案の型を作り直す設定にしました')) setConfirm(null); } },
    purge: { title: T.confirmPurgeTitle, body: T.confirmPurgeBody, go: 'すべて削除する', busyGo: '消しています…', danger: true,
      act: async () => { if (studioAiPurgeConfirmOk(typed, pid) && await run(() => purgeStudioAiProject(pid, typed.trim()), 'この案件の AI デザイン案をすべて削除しました')) closeConfirm(); } },
  }[confirm.kind] : null;

  return (
    <>
      <StudioAiSectionView
        rows={rows} selectedKey={selectedKey} onSelect={setPicked} stateOf={stateOf}
        variants={shown} variantsLoading={sec.loading || sec.variantsLoading || pendingCheck || workImages.loading}
        siteText={page?.basis.siteText ?? null}
        buttons={buttons} busy={busy}
        usage={role === 'admin' ? { monthJpy: status.monthJpy, stitch: status.stitch } : null}
        canResetStyle={role === 'admin' && !archived && styleVersion !== null && status.canGenerate}
        onCreate={onCreate}
        onDelete={() => setConfirm({ kind: 'delete' })}
        canPurge={studioAiCanPurge(role)}
        onResetStyle={() => setConfirm({ kind: 'reset' })}
        onPurge={() => { setTyped(''); setConfirm({ kind: 'purge' }); }}
        pins={sel && shown.some((v) => v.html !== null) ? (
          <PinsSection
            port={pinPort} projectId={pid} ctx="work" pageKey={sel.pageKey} testId="studio-work-pins" showPrevious
            variants={shown.map((v) => ({ id: v.id, name: STUDIO_AI_VARIANT_NAME[v.id], html: v.html, curSha: page?.variants[v.id]?.curSha ?? null }))}
            access={pinAccess({ role: pinRoleOf(account), mode: 'on', ctx: 'work', archived })}
            unresolved={pinStats.error || pinStats.loading ? null : pinStats.stats.byPage[sel.pageKey]?.open ?? 0}
          />
        ) : null}
      />
      {confirm && dlg && (
        <Dialog open onClose={() => !busy && closeConfirm()} maxWidth="xs" fullWidth aria-labelledby="studio-ai-confirm-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="studio-ai-confirm-title" variant="h3" sx={{ mb: 1 }}>{dlg.title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{dlg.body}</Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>{T.stitchRemains}</Typography>
            {confirm.kind === 'purge' && (
              <TextField
                fullWidth size="small" sx={{ mt: 2 }} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)}
                label={T.purgeInputLabel} helperText={T.purgeInputHelp(pid)} disabled={busy}
              />
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" disabled={busy} onClick={closeConfirm}>キャンセル</Button>
            <Button variant="contained" color={dlg.danger ? 'error' : 'primary'} disabled={busy || (confirm.kind === 'purge' && !studioAiPurgeConfirmOk(typed, pid))} onClick={() => { void dlg.act(); }}>{busy ? dlg.busyGo : dlg.go}</Button>
          </DialogActions>
        </Dialog>
      )}
      {renderApproval(approvalCtx)}
    </>
  );
}
