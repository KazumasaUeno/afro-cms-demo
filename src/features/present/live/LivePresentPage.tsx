import { Box, Button, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { ArrowLeft, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrandLogoPlate } from '@/components/layout/BrandLogoPlate';
import { useLiveSession } from '@/live/session';
import { useForceLightMode } from '@/theme/ThemeMode';
import { tokens } from '@/theme/tokens';
import { LANDSCAPE_PHONE } from '@/theme/media';
import { presentErrorMessage, presentRunKind, PRESENT_RECENT_PAGE, sniffImageMime, type PresentAnswers, type PresentErrorCode, type PresentMobileDoc, type PresentRetryTarget, type PresentVariantDoc, type PresentVariantIndex } from '@/shared/ai/presentContract';
import { exportPresentPdf, PRESENT_PDF_ERROR_MESSAGE } from './pdf';
import type { PresentLivePort, PresentRunView } from './presentPort';
import {
  LIVE_STEP_LABEL, PDF_SHOT_WAIT_MS, buildPdfInput, pendingShots, canCall, canGenerate, checkNewSiteForm, checkUrlInput, autoChooseTarget, hearingReady, imageBlob, initialLiveState,
  liveReducer, newRequestId, presentErrorFrom, progressRows, recentRuns, retryFailuresFrom, retryTargetFor, STALL_TICK_MS, stalledTarget, summarizeVariants, typedUrlFor,
  designForSubmit, emptyDesignPick, introVideoPhase, introVideoShouldOpen, introVideoError, type DesignPickForm, type NewSiteForm,
} from './presentLiveModel';
import { liveReturnPath } from '../slideLink';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { IntroVideoModal } from './IntroVideoModal';
import { useFreeDesign } from './FreeDesignPanel';
import { freeDesignForSubmit } from './freeDesignModel';
import { BeforeAfterStep, ClosingStep, ErrorBanner, GeneratingStep, HearingStep, IntroStep, OfflineBanner, StartStep, afterPartsOf } from './LiveSteps';

const c = tokens.color;

/** 通信口: 本番は callable（presentApi.ts）。dev サーバーで VITE_PRESENT_UI_MOCK=1 のときだけ見本（本番のビルドでは分岐ごと消える） */
function loadPort(): Promise<PresentLivePort> {
  const env = import.meta.env as Record<string, string | boolean | undefined>;
  if (import.meta.env.DEV && env.VITE_PRESENT_UI_MOCK === '1') return import('./mockPresentPort').then((m) => m.createMockPresentPort());
  return import('./presentApi').then((m) => m.livePresentPort);
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

/**
 * ライブ提案（/present/live。管理者だけ。PRESENT_LIVE_PLAN §2・§8 U6）。
 * Intro → URL → ヒアリング → 作成中 → ビフォーアフター（案1/2/3 をここで選ぶ。0.60.0 で 3 案の一覧の段はなくした。PDF のダウンロードと削除もここ。2026-12-08 で PDF の段はなくした）→ おわりに。見た目は営業プレゼン（PresentPage）と同じ枠・部品。
 * サーバの状態は onSnapshot で受け、段は liveReducer で進める（再接続すると続きから。AC17）
 */
export default function LivePresentPage() {
  useForceLightMode();
  const navigate = useNavigate();
  const { account } = useLiveSession();
  const online = useOnline();
  const [port, setPort] = useState<PresentLivePort | null>(null);
  const [s, dispatch] = useReducer(liveReducer, initialLiveState);
  const [run, setRun] = useState<PresentRunView | null>(null);
  const [variants, setVariants] = useState<PresentVariantDoc[]>([]);
  /** 最近のライブ提案（0.68.0 期限なし。1 ページ PRESENT_RECENT_PAGE 件ずつ読み、「もっと見る」で続ける） */
  const [recentRaw, setRecentRaw] = useState<PresentRunView[]>([]);
  const [recentMore, setRecentMore] = useState(false);
  const [recentMoreBusy, setRecentMoreBusy] = useState(false);
  const [recentDeletingId, setRecentDeletingId] = useState<string | null>(null);
  const [recentError, setRecentError] = useState<PresentErrorCode | null>(null);
  const recent = useMemo(() => recentRuns(recentRaw, Date.now()), [recentRaw]);
  const [beforeHtml, setBeforeHtml] = useState<string | null>(null);
  const [answers, setAnswers] = useState<PresentAnswers>({});
  /** 1208 U4: d2 の主の色とスタイルの補足（run ごとに初期化） */
  const [design, setDesign] = useState<DesignPickForm>(emptyDesignPick);
  /** スクリーンショットの生のバイト（PDF へ）。表示は確かめた blob: URL（shotUrls） */
  const [shots, setShots] = useState<Partial<Record<PresentVariantIndex, Uint8Array | null>>>({});
  /** 0.66.0: スマホ案（brief.device が both のときだけ）とその画像 */
  const [mobiles, setMobiles] = useState<PresentMobileDoc[]>([]);
  const [mobileShots, setMobileShots] = useState<Partial<Record<PresentVariantIndex, Uint8Array | null>>>({});
  /** この画面で入力した URL（「ページを開く」。サーバーは host しか持たないので、開き直した run では出さない。0.57.4） */
  const [typedUrl, setTypedUrl] = useState<{ runId: string; url: string } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  /** retry で積めなかった案（応答に案ごとの失敗が入るとき。契約の文言で出す） */
  const [retryFailures, setRetryFailures] = useState<{ index: PresentVariantIndex; code: PresentErrorCode }[]>([]);
  /** 止まった段（lease 切れ）を見直す時計（AC20。読み取りは増やさない） */
  const [clock, setClock] = useState(() => Date.now());
  /** 3 案の作成待ちの紹介動画（U8）。ヒアリングを送った押下で開く。開き直した run では開かない（音ありで始められる操作が無いため） */
  const [videoOpen, setVideoOpen] = useState(false);
  /** 0.66.0 自由設計（自由記述＋写真）。run ごとに保存済みの値から作り直す */
  const free = useFreeDesign(port, run);
  /** After と PDF の材料に写真の画像を足した run（BeforeAfterStep の中は変えない＝afterPartsOf が読む） */
  const runView = useMemo(() => (run && free.srcs.size ? { ...run, photoSrcs: free.srcs } : run), [run, free.srcs]);
  const reduced = useReducedMotion();
  const loadedShots = useRef(new Set<string>());
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let alive = true;
    void loadPort().then((p) => { if (alive) setPort(p); }, () => { if (alive) dispatch({ type: 'failed', code: 'feature-disabled' }); });
    return () => { alive = false; };
  }, []);
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }); }, [s.step]);

  // 最近のライブ提案（AC9）。読めない（Rules・index 未作成）ときは出さない
  useEffect(() => {
    if (!port || s.step !== 'intro') return;
    let alive = true;
    setRecentError(null);
    port.listRecent(account.uid).then((r) => { if (alive) { setRecentRaw(r); setRecentMore(r.length >= PRESENT_RECENT_PAGE); } }, () => { if (alive) { setRecentRaw([]); setRecentMore(false); } });
    return () => { alive = false; };
  }, [port, s.step, account.uid]);

  // run と 3 案の購読（runId ごと）
  useEffect(() => {
    if (!port || !s.runId) return;
    const id = s.runId;
    setRun(null);
    setVariants([]);
    setBeforeHtml(null);
    setShots({});
    setMobiles([]);
    setMobileShots({});
    loadedShots.current = new Set();
    const u1 = port.watchRun(id, (r) => { setRun(r); dispatch({ type: 'run', run: r }); }, (e) => dispatch({ type: 'failed', ...presentErrorFrom(e) }));
    const u2 = port.watchVariants(id, (v, m) => { setVariants(v); setMobiles(m); }, () => undefined);
    port.loadBefore(id).then(setBeforeHtml, () => setBeforeHtml(null));
    return () => { u1(); u2(); };
  }, [port, s.runId]);

  // 止まった段の見直し（run を開いている間だけ STALL_TICK_MS ごと）
  useEffect(() => {
    if (!s.runId) return;
    setClock(Date.now());
    const t = window.setInterval(() => setClock(Date.now()), STALL_TICK_MS);
    return () => window.clearInterval(t);
  }, [s.runId]);
  useEffect(() => { setRetryFailures([]); }, [s.runId]);
  useEffect(() => { setVideoOpen(false); }, [s.runId]);

  // スクリーンショット（できた案ごとに 1 回。先頭のバイトを確かめて表示。§7）
  useEffect(() => {
    if (!port || !s.runId) return;
    const id = s.runId;
    for (const v of variants) {
      if (v.status !== 'ready' || !v.screenshot) continue;
      const key = `${id}:${v.index}:${v.attempt}`;
      if (loadedShots.current.has(key)) continue;
      loadedShots.current.add(key);
      port.loadScreenshot(id, v.index, v.screenshot.chunks).then(
        (b) => setShots((cur) => ({ ...cur, [v.index]: b && sniffImageMime(b) ? b : null })),
        () => setShots((cur) => ({ ...cur, [v.index]: null })),
      );
    }
    // 0.66.0: スマホ案の画像（presentBlobs/m{i}-{n}）
    for (const m of mobiles) {
      if (m.status !== 'ready' || !m.screenshot) continue;
      const key = `${id}:m${m.index}:${m.attempt}`;
      if (loadedShots.current.has(key)) continue;
      loadedShots.current.add(key);
      port.loadScreenshot(id, m.index, m.screenshot.chunks, 'mobile').then(
        (b) => setMobileShots((cur) => ({ ...cur, [m.index]: b && sniffImageMime(b) ? b : null })),
        () => setMobileShots((cur) => ({ ...cur, [m.index]: null })),
      );
    }
  }, [port, s.runId, variants, mobiles]);

  // 表示用の blob: URL（useBlobUrls。PC 案・スマホ案）
  const shotUrls = useBlobUrls(shots);
  const mobileShotUrls = useBlobUrls(mobileShots);

  const pageUrl = typedUrlFor(typedUrl, s.runId);

  const summary = useMemo(() => summarizeVariants(variants), [variants]);
  const rows = useMemo(() => (run ? progressRows(run, variants, mobiles) : []), [run, variants, mobiles]);
  const stalled = useMemo(() => stalledTarget(run, variants, clock, mobiles), [run, variants, clock, mobiles]);
  const callable = canCall(online, s.busy);
  const generatable = canGenerate(online, s.busy, s.capped);

  /** callable を 1 回呼ぶ（押している間は二重に送らない。失敗は種別のコード） */
  const act = useCallback(async <T,>(f: () => Promise<T>): Promise<T | null> => {
    if (s.busy) return null;
    dispatch({ type: 'request' });
    try {
      const r = await f();
      dispatch({ type: 'done' });
      return r;
    } catch (e) {
      dispatch({ type: 'failed', ...presentErrorFrom(e) });
      return null;
    }
  }, [s.busy]);

  // URL は必須（0.57.2 で URL を入れずに進む選択肢を外した。2026-12-02 ユーザー指示）
  const start = (input: string) => {
    if (!port) return;
    const chk = checkUrlInput(input);
    if (!chk.ok) { dispatch({ type: 'failed', code: chk.code }); return; }
    const url = chk.url;
    const requestId = newRequestId(randomBytes);
    void act(() => port.start({ requestId, url })).then((r) => {
      if (r) { setAnswers({}); setDesign(emptyDesignPick()); setTypedUrl({ runId: r.runId, url }); dispatch({ type: 'started', runId: r.runId }); }
    });
  };
  /**
   * 0.63.0 新設（AC1〜AC4）: URL なしで始める経路はこれだけ（url: null ＋ newSite。0.57.2 で外した「URL を入れずに進む」は戻さない）。
   * 検査は契約の validateNewSiteInput（サーバーも同じ関数で検査する）
   */
  const startNew = (form: NewSiteForm) => {
    if (!port) return;
    const chk = checkNewSiteForm(form);
    if (!chk.ok) { dispatch({ type: 'failed', code: 'bad-request' }); return; }
    const newSite = chk.value;
    const requestId = newRequestId(randomBytes);
    void act(() => port.start({ requestId, url: null, newSite })).then((r) => {
      if (r) { setAnswers({}); setDesign(emptyDesignPick()); dispatch({ type: 'started', runId: r.runId }); }
    });
  };
  // 0.63.0: 新設の run は設問が違う（r2・d2）。kind が無い run はリニューアル
  const kind = presentRunKind(run);
  const submit = () => {
    const ok = hearingReady(answers, kind);
    const d = designForSubmit(design);
    if (!port || !s.runId || !ok || d === null || free.textError) return;
    const runId = s.runId;
    const runStateAtSubmit = run?.state;
    // 0.66.0: 自由記述は空なら付けない（今まで通りの送信）。写真の種類・使い方で送っていない変更は先に送る（失敗したら止める＝枠に理由が出る）
    const freeDesign = freeDesignForSubmit(free.text);
    // 1208 U4: 色も補足も無ければ design を付けない（今まで通りの送信）
    void act(async () => {
      if (!(await free.flush())) return null;
      return port.submitHearing({ runId, answers: ok, ...(d ? { design: d } : {}), ...(freeDesign ? { freeDesign } : {}) });
    }).then((r) => { if (r && introVideoShouldOpen(runStateAtSubmit)) setVideoOpen(true); });
  };
  /**
   * 作り直す（AC14・AC20）。stalled は lease 切れの段から押したとき: サーバの expireStale が先に切るので、
   * 時計のずれ等で切れなかった（bad-state）ときはエラーを出さない（購読の更新を待つ）
   */
  const retry = (target: PresentRetryTarget, stalledRetry = false) => {
    if (!port || !s.runId) return;
    const runId = s.runId;
    setRetryFailures([]);
    void act(() => port.retry({ runId, target }).catch((e: unknown) => {
      if (stalledRetry && presentErrorFrom(e).code === 'bad-state') return null;
      throw e;
    })).then((r) => { if (r) setRetryFailures(retryFailuresFrom(r)); });
  };
  const remove = () => {
    if (!port || !s.runId) return;
    const runId = s.runId;
    void act(() => port.remove({ runId })).then((r) => { if (r) dispatch({ type: 'deleted' }); });
  };
  /** 最近のライブ提案の続き（最後に読んだ createdAt の次から 1 ページ） */
  const recentLoadMore = () => {
    if (!port || recentMoreBusy || recentRaw.length === 0) return;
    const after = recentRaw[recentRaw.length - 1].createdAt;
    setRecentMoreBusy(true);
    port.listRecent(account.uid, after).then(
      (r) => { setRecentRaw((cur) => [...cur, ...r.filter((x) => !cur.some((c) => c.id === x.id))]); setRecentMore(r.length >= PRESENT_RECENT_PAGE); setRecentMoreBusy(false); },
      () => { setRecentMore(false); setRecentMoreBusy(false); },
    );
  };
  /** 最近のライブ提案から 1 件削除（確認はダイアログで済み。deletePresentRun を使う＝予約の精算・子の削除は今までどおり。管理者だけ） */
  const recentRemove = (r: PresentRunView) => {
    if (!port || recentDeletingId) return;
    setRecentDeletingId(r.id);
    setRecentError(null);
    port.remove({ runId: r.id }).then(
      () => { setRecentRaw((cur) => cur.filter((x) => x.id !== r.id)); setRecentDeletingId(null); },
      (e) => {
        const { code } = presentErrorFrom(e);
        // もう無い（別の画面で削除済み）なら一覧から外す。それ以外は残して失敗を出す
        if (code === 'not-found') setRecentRaw((cur) => cur.filter((x) => x.id !== r.id));
        else setRecentError(code);
        setRecentDeletingId(null);
      },
    );
  };
  /** AI アバターの紐づけ（作った管理者だけ。失敗は例外のままダイアログが種別の文言にする。busy は共有しない＝ダイアログ内で押下中を持つ） */
  const saveAvatar = useCallback(async (publicId: string | null) => {
    if (!port || !s.runId) return;
    await port.setPresentAvatar({ runId: s.runId, publicId });
  }, [port, s.runId]);
  // PDF を押した時点でまだ読み込み中のスクリーンショットを待つため、最新の値を ref で読む（C-2）
  const latest = useRef({ variants, shots, mobiles, mobileShots });
  latest.current = { variants, shots, mobiles, mobileShots };
  const pdf = () => {
    if (!run || pdfBusy) return;
    setPdfBusy(true);
    setPdfError(false);
    const until = Date.now() + PDF_SHOT_WAIT_MS;
    const ready = async () => {
      while (pendingShots(latest.current.variants, latest.current.shots, { docs: latest.current.mobiles, shots: latest.current.mobileShots }).length && Date.now() < until) await new Promise((r) => window.setTimeout(r, 200));
      return latest.current;
    };
    // 2026-12-08: PDF は 3 案の After だけ（画面と同じ材料で組み立てる）。0.66.0: できたスマホ案は各案の PC の後ろ
    ready().then((cur) => exportPresentPdf(buildPdfInput(runView ?? run, cur.variants, cur.shots, afterPartsOf(runView ?? run, beforeHtml), { docs: cur.mobiles, shots: cur.mobileShots }))).then(
      () => { setPdfBusy(false); dispatch({ type: 'pdfDone' }); },
      () => { setPdfBusy(false); setPdfError(true); },
    );
  };
  // 削除・もう一度のときは、入力した URL も消す（code-review Minor 3）
  useEffect(() => {
    if (s.runId === null) setTypedUrl(null);
  }, [s.runId]);
  const choose = (i: PresentVariantIndex) => dispatch({ type: 'choose', index: i });
  // Before/After で比べる案（0.60.0 C1。UI r1 M4）: 選んでいないか、選んだ案が出せない（失敗・作成中）ときだけ最初にできた案へ。有効な選択からは動かさない
  useEffect(() => {
    const next = autoChooseTarget(s.step, s.chosen, summary.ready);
    if (next !== null) dispatch({ type: 'choose', index: next });
  }, [s.step, s.chosen, summary.ready]);

  const error = s.error ? (
    <ErrorBanner code={s.error}>
      <Button onClick={() => dispatch({ type: 'clearError' })}>閉じる</Button>
    </ErrorBanner>
  ) : null;
  const runFailed = run && run.state === 'failed' ? retryTargetFor(run) : null;
  const runError = run && run.state === 'failed' && runFailed !== 'variants' && run.errorCode ? (
    <ErrorBanner code={run.errorCode}>{runFailed && <Button variant="contained" onClick={() => retry(runFailed)} disabled={!generatable}>もう一度</Button>}</ErrorBanner>
  ) : null;

  // lease を過ぎて止まった段（AC20）。failed の表示（runError）が無いときだけ
  const stallError = stalled && !runError ? (
    <ErrorBanner code="lease-expired"><Button variant="contained" onClick={() => retry(stalled, true)} disabled={!generatable}>もう一度</Button></ErrorBanner>
  ) : null;
  const failuresError = retryFailures.length ? (
    <ErrorBanner code={retryFailures[0].code} message={retryFailures.map((f) => `案${f.index + 1}: ${presentErrorMessage(f.code)}`).join(' / ')}>
      <Button onClick={() => setRetryFailures([])}>閉じる</Button>
    </ErrorBanner>
  ) : null;
  const stageError = (target: PresentRetryTarget[]) => error ?? (stalled && target.includes(stalled) ? stallError : null) ?? failuresError;

  // ビフォーアフター以降は、スライド「④ 制作 — サイト構成」へ戻る（slideLink.ts）
  const back = () => navigate(liveReturnPath(s.step));
  const videoError = introVideoError({ error: !!s.error, runError: !!runError, stalled: !!stalled, failures: retryFailures.length });
  const videoPhase = introVideoPhase({ open: videoOpen, runState: run?.state, error: videoError });
  // エラー・止まった段・案ごとの失敗が出たら、動画は閉じて「もう一度」を隠さない（一度閉じたら、エラーが消えても開き直さない）
  useEffect(() => { if (videoError) setVideoOpen(false); }, [videoError]);

  return (
    <Box sx={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', bgcolor: c.bg, backgroundImage: `radial-gradient(60% 50% at 100% 0%, ${c.accentSoft} 0%, transparent 70%), radial-gradient(50% 50% at 0% 100%, ${c.primarySoft} 0%, transparent 70%)` }}>
      <Stack component="header" direction="row" alignItems="center" spacing={1.5} sx={{ px: { xs: 2, md: 4 }, height: 64, flexShrink: 0, [LANDSCAPE_PHONE]: { height: 52 } }}>
        <BrandLogoPlate />
        <Typography sx={{ fontWeight: 700, fontSize: 14 }} noWrap>ライブ提案</Typography>
        <Typography variant="caption" sx={{ display: { xs: 'none', sm: 'block' } }} noWrap>{LIVE_STEP_LABEL[s.step]}</Typography>
        <Box sx={{ flex: 1 }} />
        <Button startIcon={<ArrowLeft size={16} />} onClick={back} sx={{ display: { xs: 'none', sm: 'inline-flex' } }}>スライドに戻る</Button>
        <Tooltip title="スライドに戻る">
          <IconButton onClick={back} aria-label="スライドに戻る"><X size={20} /></IconButton>
        </Tooltip>
      </Stack>

      <Box component="main" ref={mainRef} aria-label={`ライブ提案：${LIVE_STEP_LABEL[s.step]}`} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', px: { xs: 2, md: 6 }, py: { xs: 2, md: 4 } }}>
        {!online && <OfflineBanner />}
        {s.step === 'intro' && (
          <>
            {error && <Box sx={{ maxWidth: 1120, mx: 'auto', mb: 2 }}>{error}</Box>}
            <IntroStep
              recent={recent} disabled={!port} onStart={() => dispatch({ type: 'begin' })} onOpen={(r) => dispatch({ type: 'reopen', runId: r.id, state: r.state })}
              actions={port ? {
                canCall: callable, deletingId: recentDeletingId, hasMore: recentMore, moreBusy: recentMoreBusy, onMore: recentLoadMore, onDelete: recentRemove,
                error: recentError ? <ErrorBanner code={recentError}><Button onClick={() => setRecentError(null)}>閉じる</Button></ErrorBanner> : null,
              } : undefined}
            />
          </>
        )}
        {s.step === 'url' && (
          <StartStep
            busy={s.busy} disabled={!callable || !port} error={error} errorCode={s.error}
            onSubmitUrl={(u) => start(u)} onSubmitNew={startNew} onKindChange={() => dispatch({ type: 'clearError' })}
          />
        )}
        {s.step === 'hearing' && run && (
          <HearingStep
            run={run} beforeHtml={beforeHtml} pageUrl={pageUrl} answers={answers} onChange={setAnswers} design={design} onDesignChange={setDesign} busy={s.busy} error={stageError([])}
            free={free}
            canSubmit={generatable && !!hearingReady(answers, kind) && designForSubmit(design) !== null && !free.textError && !free.busy} onSubmit={submit}
          />
        )}
        {s.step === 'generating' && run && (
          <GeneratingStep
            rows={rows} summary={summary} canRetry={generatable} onRetryVariants={() => retry('variants')} onShow={() => dispatch({ type: 'go', step: 'beforeAfter' })}
            error={runError ? (error ?? runError) : stageError(['brief', 'variants'])}
          />
        )}
        {s.step === 'beforeAfter' && run && (
          <>
            {stageError(['variants']) && <Box sx={{ maxWidth: 1120, mx: 'auto', mb: 2 }}>{stageError(['variants'])}</Box>}
            <BeforeAfterStep
              run={runView ?? run} beforeHtml={beforeHtml} pageUrl={pageUrl}
              variants={variants} shots={shotUrls} chosen={s.chosen} ready={summary.ready} onChoose={choose}
              mobiles={mobiles} mobileShots={mobileShotUrls}
              canRetry={generatable} onRetryVariants={() => retry('variants')}
              onSlides={back} avatar={port ? { canCall: callable, onSave: saveAvatar } : undefined}
              pdf={{ busy: pdfBusy || s.busy, done: s.pdfDone, error: pdfError, errorMessage: PRESENT_PDF_ERROR_MESSAGE, canCall: callable, onPdf: pdf, onDelete: remove }}
            />
          </>
        )}
        {s.step === 'closing' && <ClosingStep onSlides={back} onAgain={() => dispatch({ type: 'reset' })} />}
        {s.runId && !run && s.step !== 'closing' && s.step !== 'intro' && s.step !== 'url' && (
          <Typography sx={{ textAlign: 'center', color: c.muted, mt: 6 }}>読み込んでいます…</Typography>
        )}
      </Box>
      <IntroVideoModal phase={videoPhase} readyCount={summary.ready.length} reducedMotion={reduced} onClose={() => setVideoOpen(false)} />
    </Box>
  );
}

/**
 * 表示用の blob: URL（§15 決定 C。live の CSP は img-src 'self' data: blob:）。作り直すとき・画面を離れるときに revoke する。
 * useMemo ではなく effect の中で作る（StrictMode の 2 回目の mount で、revoke 済みの URL を使い回さないため）。0.66.0: PC 案・スマホ案で共用
 */
function useBlobUrls(shots: Partial<Record<PresentVariantIndex, Uint8Array | null>>): Partial<Record<PresentVariantIndex, string | null>> {
  const [urls, setUrls] = useState<Partial<Record<PresentVariantIndex, string | null>>>({});
  useEffect(() => {
    const out: Partial<Record<PresentVariantIndex, string | null>> = {};
    const made: string[] = [];
    for (const [k, b] of Object.entries(shots)) {
      const blob = imageBlob(b);
      const url = blob ? URL.createObjectURL(blob) : null;
      if (url) made.push(url);
      out[Number(k) as PresentVariantIndex] = url;
    }
    setUrls(out);
    return () => { for (const u of made) URL.revokeObjectURL(u); };
  }, [shots]);
  return urls;
}
