import { Box, Button, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { ArrowLeft, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogoMark } from '@/components/layout/Logo';
import { useLiveSession } from '@/live/session';
import { useForceLightMode } from '@/theme/ThemeMode';
import { tokens } from '@/theme/tokens';
import { LANDSCAPE_PHONE } from '@/theme/media';
import { presentErrorMessage, presentMonthKey, sniffImageMime, type PresentAnswers, type PresentErrorCode, type PresentRetryTarget, type PresentUsageDoc, type PresentVariantDoc, type PresentVariantIndex } from '@/shared/ai/presentContract';
import { exportPresentPdf, PRESENT_PDF_ERROR_MESSAGE } from './pdf';
import type { PresentLivePort, PresentRunView } from './presentPort';
import {
  LIVE_STEP_LABEL, acceptBeforeImage, buildPdfInput, canCall, canGenerate, checkUrlInput, costView, hearingReady, imageBlob, initialLiveState,
  liveReducer, newRequestId, presentErrorFrom, progressRows, recentRuns, retryFailuresFrom, retryTargetFor, STALL_TICK_MS, stalledTarget, summarizeVariants, typedUrlFor,
} from './presentLiveModel';
import { afterPartsOf, BeforeAfterStep, ClosingStep, DesignsStep, ErrorBanner, GeneratingStep, HearingStep, IntroStep, OfflineBanner, PdfStep, UrlStep } from './LiveSteps';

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
 * Intro → URL → ヒアリング → 作成中 → 3 案 → ビフォーアフター → PDF → 削除 → おわりに。見た目は営業プレゼン（PresentPage）と同じ枠・部品。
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
  const [usage, setUsage] = useState<PresentUsageDoc | null>(null);
  const [recent, setRecent] = useState<PresentRunView[]>([]);
  const [beforeHtml, setBeforeHtml] = useState<string | null>(null);
  const [answers, setAnswers] = useState<PresentAnswers>({});
  /** スクリーンショットの生のバイト（PDF へ）。表示は確かめた blob: URL（shotUrls） */
  const [shots, setShots] = useState<Partial<Record<PresentVariantIndex, Uint8Array | null>>>({});
  /** Before のスクリーンショット（担当者が選ぶ・貼る。端末の中だけ・サーバーへ送らない）。Before の表示（0.57.4）と PDF の Before に使う */
  const [beforeImage, setBeforeImage] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [beforeImageError, setBeforeImageError] = useState(false);
  /** この画面で入力した URL（「本物のページを開く」。サーバーは host しか持たないので、開き直した run では出さない。0.57.4） */
  const [typedUrl, setTypedUrl] = useState<{ runId: string; url: string } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  /** retry で積めなかった案（応答に案ごとの失敗が入るとき。契約の文言で出す） */
  const [retryFailures, setRetryFailures] = useState<{ index: PresentVariantIndex; code: PresentErrorCode }[]>([]);
  /** 止まった段（lease 切れ）を見直す時計（AC20。読み取りは増やさない） */
  const [clock, setClock] = useState(() => Date.now());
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
    port.listRecent(account.uid).then((r) => { if (alive) setRecent(recentRuns(r, Date.now())); }, () => { if (alive) setRecent([]); });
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
    setBeforeImage(null);
    setBeforeImageError(false);
    loadedShots.current = new Set();
    const u1 = port.watchRun(id, (r) => { setRun(r); dispatch({ type: 'run', run: r }); }, (e) => dispatch({ type: 'failed', ...presentErrorFrom(e) }));
    const u2 = port.watchVariants(id, setVariants, () => undefined);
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

  // 月の使用量（AC11）
  useEffect(() => {
    if (!port) return;
    return port.watchMonthUsage(presentMonthKey(Date.now()), setUsage, () => setUsage(null));
  }, [port]);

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
  }, [port, s.runId, variants]);

  // 表示用の blob: URL（§15 決定 C。live の CSP は img-src 'self' data: blob:）。作り直すとき・画面を離れるときに revoke する。
  // useMemo ではなく effect の中で作る（StrictMode の 2 回目の mount で、revoke 済みの URL を使い回さないため）
  const [shotUrls, setShotUrls] = useState<Partial<Record<PresentVariantIndex, string | null>>>({});
  useEffect(() => {
    const out: Partial<Record<PresentVariantIndex, string | null>> = {};
    const made: string[] = [];
    for (const [k, b] of Object.entries(shots)) {
      const blob = imageBlob(b);
      const url = blob ? URL.createObjectURL(blob) : null;
      if (url) made.push(url);
      out[Number(k) as PresentVariantIndex] = url;
    }
    setShotUrls(out);
    return () => { for (const u of made) URL.revokeObjectURL(u); };
  }, [shots]);

  // Before のスクリーンショットの blob: URL（shotUrls と同じ作り。替えるとき・離れるときに revoke）
  const [beforeShotUrl, setBeforeShotUrl] = useState<string | null>(null);
  useEffect(() => {
    const blob = imageBlob(beforeImage?.bytes);
    const url = blob ? URL.createObjectURL(blob) : null;
    setBeforeShotUrl(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [beforeImage]);
  const pageUrl = typedUrlFor(typedUrl, s.runId);

  const summary = useMemo(() => summarizeVariants(variants), [variants]);
  const rows = useMemo(() => (run ? progressRows(run, variants) : []), [run, variants]);
  const stalled = useMemo(() => stalledTarget(run, variants, clock), [run, variants, clock]);
  const cost = costView(run, usage);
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
      if (r) { setAnswers({}); setTypedUrl({ runId: r.runId, url }); dispatch({ type: 'started', runId: r.runId }); }
    });
  };
  const submit = () => {
    const ok = hearingReady(answers);
    if (!port || !s.runId || !ok) return;
    const runId = s.runId;
    void act(() => port.submitHearing({ runId, answers: ok }));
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
  const pdf = () => {
    if (!run || pdfBusy) return;
    setPdfBusy(true);
    setPdfError(false);
    exportPresentPdf(buildPdfInput(run, variants, shots, s.chosen, beforeImage?.bytes ?? null)).then(
      () => { setPdfBusy(false); dispatch({ type: 'pdfDone' }); },
      () => { setPdfBusy(false); setPdfError(true); },
    );
  };
  // 読み込みの途中で run が替わったら、前の run の画像を新しい run に入れない（code-review Minor 2）
  const runIdRef = useRef<string | null>(s.runId);
  runIdRef.current = s.runId;
  const pickImage = useCallback((f: File | null) => {
    if (!f) return;
    const forRun = runIdRef.current;
    void f.arrayBuffer().then((buf) => {
      if (runIdRef.current !== forRun) return;
      const b = new Uint8Array(buf);
      const ok = acceptBeforeImage(b);
      // 使えない画像は、選び済みの画像を消さずに知らせるだけ
      if (ok) setBeforeImage({ name: f.name || 'スクリーンショット', bytes: b });
      setBeforeImageError(!ok);
    }, () => setBeforeImageError(true));
  }, []);
  const clearImage = () => { setBeforeImage(null); setBeforeImageError(false); };
  // 削除・もう一度のときは、端末の中のスクリーンショットと入力した URL も消す（code-review Minor 3）
  useEffect(() => {
    if (s.runId === null) { setBeforeImage(null); setBeforeImageError(false); setTypedUrl(null); }
  }, [s.runId]);
  const choose = (i: PresentVariantIndex) => dispatch({ type: 'choose', index: i });
  const toCompare = () => {
    if (s.chosen === null && summary.ready.length) choose(summary.ready[0]);
    dispatch({ type: 'go', step: 'beforeAfter' });
  };

  const error = s.error ? (
    <ErrorBanner code={s.error} cost={s.errorCost}>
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

  const back = () => navigate('/present');

  return (
    <Box sx={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', bgcolor: c.bg, backgroundImage: `radial-gradient(60% 50% at 100% 0%, ${c.accentSoft} 0%, transparent 70%), radial-gradient(50% 50% at 0% 100%, ${c.primarySoft} 0%, transparent 70%)` }}>
      <Stack component="header" direction="row" alignItems="center" spacing={1.5} sx={{ px: { xs: 2, md: 4 }, height: 64, flexShrink: 0, [LANDSCAPE_PHONE]: { height: 52 } }}>
        <LogoMark size={28} />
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
            <IntroStep recent={recent} disabled={!port} onStart={() => dispatch({ type: 'begin' })} onOpen={(r) => dispatch({ type: 'reopen', runId: r.id, state: r.state })} />
          </>
        )}
        {s.step === 'url' && <UrlStep busy={s.busy} disabled={!callable || !port} error={error} onSubmit={(u) => start(u)} />}
        {s.step === 'hearing' && run && (
          <HearingStep
            run={run} beforeHtml={beforeHtml} beforeShot={beforeShotUrl} pageUrl={pageUrl} answers={answers} onChange={setAnswers} busy={s.busy} error={stageError(['analyze'])}
            canSubmit={generatable && !!hearingReady(answers)} onSubmit={submit} onRetryAnalyze={() => retry('analyze')} canRetry={generatable}
          />
        )}
        {s.step === 'generating' && run && (
          <GeneratingStep
            rows={rows} cost={cost} summary={summary} canRetry={generatable} onRetryVariants={() => retry('variants')} onShow={() => dispatch({ type: 'go', step: 'designs' })}
            error={runError ? (error ?? runError) : stageError(['brief', 'variants'])}
          />
        )}
        {s.step === 'designs' && run && (
          <>
            {stageError(['variants']) && <Box sx={{ maxWidth: 1120, mx: 'auto', mb: 2 }}>{stageError(['variants'])}</Box>}
            <DesignsStep
              variants={variants} directions={run.brief?.directions ?? []} shots={shotUrls} chosen={s.chosen} summary={summary} canRetry={generatable}
              onChoose={choose} onRetryVariants={() => retry('variants')} onCompare={toCompare} after={afterPartsOf(run, beforeHtml)}
            />
          </>
        )}
        {s.step === 'beforeAfter' && run && (
          <BeforeAfterStep
            run={run} beforeHtml={beforeHtml} beforeShot={beforeShotUrl} pageUrl={pageUrl} beforeImageError={beforeImageError} onPickImage={pickImage} onClearImage={clearImage}
            variants={variants} shots={shotUrls} chosen={s.chosen} ready={summary.ready} onChoose={choose}
            onNext={() => dispatch({ type: 'go', step: 'pdf' })} onBack={() => dispatch({ type: 'go', step: 'designs' })}
          />
        )}
        {s.step === 'pdf' && run && (
          <PdfStep
            busy={pdfBusy || s.busy} pdfDone={s.pdfDone} pdfError={pdfError} pdfErrorMessage={PRESENT_PDF_ERROR_MESSAGE} deleteError={error} canCall={callable}
            beforeImageName={beforeImage?.name ?? null} beforeImageError={beforeImageError} onPickImage={pickImage} onPdf={pdf} onDelete={remove} onBack={() => dispatch({ type: 'go', step: 'beforeAfter' })}
          />
        )}
        {s.step === 'closing' && <ClosingStep onSlides={back} onAgain={() => dispatch({ type: 'reset' })} />}
        {s.runId && !run && s.step !== 'closing' && s.step !== 'intro' && s.step !== 'url' && (
          <Typography sx={{ textAlign: 'center', color: c.muted, mt: 6 }}>読み込んでいます…</Typography>
        )}
      </Box>
    </Box>
  );
}
