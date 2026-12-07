import { Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Popover, Stack, TextField, Typography } from '@mui/material';
import { ArrowRight, Check, ClipboardList, Download, ExternalLink, Globe, Maximize2, RefreshCw, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { AiBadge, StatusPill, Surface } from '@/components/ui';
import { ChipSelect } from '@/features/requirements/AnswerInput';
import { tokens } from '@/theme/tokens';
import {
  PRESENT_TEXT_LIMITS, presentErrorMessage,
  type PresentAnswers, type PresentErrorCode, type PresentQuestion, type PresentVariantDoc, type PresentVariantIndex,
} from '@/shared/ai/presentContract';
import { SlideFrame } from '../PresentPage';
import { AFTER_MOBILE_WIDTH, AFTER_TEXT, afterSrcDoc, hasAfterParts, shownAfterView, type AfterView } from './afterImages';
import { FullView } from './FullView';
import { LiveFrame } from './LiveFrame';
import type { PresentRunView } from './presentPort';
import {
  LIVE_TEXT, RUN_STATE_LABEL, checkMemoOf, cycleIndex, liveErrorMessage, choiceLabels, missingRequired, questionsOf, setChoices, setFreeText, summarizeVariants,
  variantButtonLabel, variantButtonState, type ProgressRow, type VariantSummary,
} from './presentLiveModel';

const c = tokens.color;

/** PDF の Before に使う画像（PdfStep）が使えないとき */
export const LIVE_TEXT_BEFORE_SHOT_ERROR = 'PNG・JPEG・WebP の 4MB までの画像を選んでください。';

/** エラー（種別のコードの日本語。AC13〜AC18）。0.59.1: お客様の前で金額を出さない（cap でも金額は添えない） */
export function ErrorBanner({ code, message, children }: { code: PresentErrorCode; message?: string; children?: ReactNode }) {
  return (
    <Box role="alert" sx={{ p: 2, borderRadius: 3, bgcolor: c.dangerSoft, color: c.dangerInk, border: `1px solid ${c.dangerLine}`, display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
      <Box sx={{ flex: 1, minWidth: 200 }}>
        <Typography sx={{ fontWeight: 700 }}>{message ?? liveErrorMessage(code)}</Typography>
      </Box>
      {children}
    </Box>
  );
}

export function OfflineBanner() {
  return (
    <Box role="status" sx={{ maxWidth: 1120, mx: 'auto', mb: 2, p: 1.5, borderRadius: 3, bgcolor: c.warningSoft, color: c.warningInk, fontWeight: 700 }}>
      {presentErrorMessage('offline')}
    </Box>
  );
}

const fmtTime = (ms: number): string => new Date(ms).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/* はじめに（AC1・AC9） */
export function IntroStep({ recent, disabled, onStart, onOpen }: { recent: PresentRunView[]; disabled: boolean; onStart: () => void; onOpen: (r: PresentRunView) => void }) {
  return (
    <SlideFrame eyebrow="ライブ提案" title={LIVE_TEXT.introTitle} lead={LIVE_TEXT.introLead}>
      <Button variant="contained" size="large" startIcon={<Sparkles size={18} />} onClick={onStart} disabled={disabled}>{LIVE_TEXT.start}</Button>
      {recent.length > 0 && (
        <Surface padding={{ xs: 2, md: 2.5 }} sx={{ mt: 4, maxWidth: 760 }}>
          <Typography sx={{ fontWeight: 700, mb: 1 }}>最近のライブ提案</Typography>
          <Stack spacing={1}>
            {recent.map((r) => (
              <Stack key={r.id} direction="row" spacing={1.5} alignItems="center" sx={{ minHeight: 44 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>{r.targetHost ?? 'URLなし'}・{fmtTime(r.createdAt)}</Typography>
                <StatusPill tone={r.state === 'ready' ? 'success' : r.state === 'failed' ? 'danger' : 'neutral'}>{RUN_STATE_LABEL[r.state]}</StatusPill>
                <Button size="small" variant="outlined" onClick={() => onOpen(r)}>開く</Button>
              </Stack>
            ))}
          </Stack>
        </Surface>
      )}
    </SlideFrame>
  );
}

/* ① URL（AC1・AC13） */
export function UrlStep({ busy, disabled, error, onSubmit }: { busy: boolean; disabled: boolean; error: ReactNode; onSubmit: (url: string) => void }) {
  const [url, setUrl] = useState('');
  return (
    <SlideFrame eyebrow="① 今のページ" title="提案したいページのURLを入力" lead="ページを読み込んで、AIが今のページの気づきをまとめます（20秒ほど）。">
      <Box component="form" noValidate onSubmit={(e) => { e.preventDefault(); if (!disabled) onSubmit(url); }} sx={{ maxWidth: 760 }}>
        <TextField
          label="ページのURL" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.co.jp/recruit" fullWidth autoFocus
          inputProps={{ maxLength: 2048, inputMode: 'url', autoComplete: 'off' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><Globe size={16} /></InputAdornment> }}
        />
        {error && <Box sx={{ mt: 2 }}>{error}</Box>}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2.5 }}>
          <Button type="submit" variant="contained" size="large" disabled={disabled || !url.trim()} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <ArrowRight size={18} />}>
            {busy ? '読み込み中…' : 'ページを読み込む'}
          </Button>
        </Stack>
      </Box>
    </SlideFrame>
  );
}

/**
 * 今のページを新しいタブで開く（0.57.4 F1。0.59.0 で文言を「ページを開く」に）。url は openPageUrl で http(s) に限ったもの。無い（開き直した run）ときは出さない。
 * noopener noreferrer: 開いたページから window.opener でこの画面に触れさせない・Referer を送らない
 */
export function OpenPageButton({ url }: { url: string | null | undefined }) {
  if (!url) return null;
  return (
    <Button size="small" variant="outlined" component="a" href={url} target="_blank" rel="noopener noreferrer" startIcon={<ExternalLink size={14} />} aria-label="ページを開く（新しいタブ）" sx={{ flexShrink: 0 }}>
      ページを開く
    </Button>
  );
}

/** 今のページ（Before）。HTML（画像はサーバーが data: に埋め込み済み）→ outline のカードの順（0.59.0: 担当者のスクリーンショットは Before に出さない） */
function BeforeView({ run, beforeHtml, height }: { run: PresentRunView; beforeHtml: string | null; height: number | string | Record<string, number> }) {
  if (beforeHtml) return <Box sx={{ height, borderRadius: 3, overflow: 'hidden', border: `1px solid ${c.border}` }}><LiveFrame html={beforeHtml} title="現在のページ" /></Box>;
  const o = run.outline;
  return (
    <Box sx={{ height, overflowY: 'auto', p: 2, borderRadius: 3, bgcolor: c.bgSubtle, border: `1px solid ${c.border}` }}>
      <Typography sx={{ fontWeight: 700 }}>{o?.title || (run.targetHost ? run.targetHost : 'URLなしで進めています')}</Typography>
      {(o?.headings ?? []).slice(0, 8).map((h) => <Typography key={h} variant="body2" sx={{ mt: 0.5, color: c.inkSoft }}>・{h}</Typography>)}
    </Box>
  );
}

/* ② ヒアリング（AC2）。要件 5 問 + デザイン 5 問。気づきは届いたら出す（待たせない） */
export function HearingStep({ run, beforeHtml, pageUrl, answers, onChange, canSubmit, busy, onSubmit, error, onRetryAnalyze, canRetry }: {
  run: PresentRunView; beforeHtml: string | null; pageUrl?: string | null; answers: PresentAnswers; onChange: (a: PresentAnswers) => void;
  canSubmit: boolean; busy: boolean; onSubmit: () => void; error: ReactNode; onRetryAnalyze: () => void; canRetry: boolean;
}) {
  const missing = missingRequired(answers);
  // 部品（<Q />）にすると描画のたびに作り直されて入力のフォーカスが外れるので、関数として呼ぶ
  const renderQ = (q: PresentQuestion) => (
    <Box key={q.id}>
      <Typography component="div" sx={{ fontWeight: 700, fontSize: 14, mb: 0.75 }}>{q.text}</Typography>
      {q.kind !== 'text' && <ChipSelect label={q.text} options={q.options.map((o) => o.label)} value={choiceLabels(answers, q)} multiple={q.kind === 'multi'} onChange={(v) => onChange(setChoices(answers, q, v))} />}
      <TextField
        size="small" fullWidth value={answers[q.id]?.text ?? ''} onChange={(e) => onChange(setFreeText(answers, q, e.target.value))} placeholder={q.freeTextHint}
        inputProps={{ maxLength: PRESENT_TEXT_LIMITS.answerFreeText, 'aria-label': `${q.text}（自由記述）` }} sx={{ mt: q.kind === 'text' ? 0 : 1 }} multiline={q.kind === 'text'} minRows={q.kind === 'text' ? 2 : 1}
      />
    </Box>
  );
  return (
    <SlideFrame eyebrow="② ヒアリング" title="10の質問で、要件とデザインの方向を決めます">
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.2fr 1fr' }, gap: 2.5 }}>
        <Surface padding={{ xs: 2, md: 2.5 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 1 }}>
            <Typography sx={{ fontWeight: 700, minWidth: 0 }} noWrap>現在のページ{run.targetHost ? `（${run.targetHost}）` : ''}</Typography>
            <OpenPageButton url={pageUrl} />
          </Stack>
          <BeforeView run={run} beforeHtml={beforeHtml} height={{ xs: 240, md: 320 }} />
        </Surface>
        <Surface padding={{ xs: 2, md: 2.5 }} aria-live="polite">
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography sx={{ fontWeight: 700 }}>今のページの気づき</Typography>
            <AiBadge label={LIVE_TEXT.insightsBadge} tooltip={LIVE_TEXT.insightsBadgeTooltip} />
          </Stack>
          {run.insightsStatus === 'pending' && <Stack direction="row" spacing={1} alignItems="center"><CircularProgress size={16} /><Typography variant="body2" color="text.secondary">分析しています（回答を先に進めて大丈夫です）</Typography></Stack>}
          {run.insightsStatus === 'failed' && (
            <Stack spacing={1} alignItems="flex-start">
              <Typography variant="body2" sx={{ color: c.dangerInk }}>{presentErrorMessage('analyze-failed')}</Typography>
              <Button size="small" startIcon={<RefreshCw size={14} />} onClick={onRetryAnalyze} disabled={!canRetry}>もう一度</Button>
            </Stack>
          )}
          {run.insightsStatus === 'ok' && (
            <Stack spacing={1}>
              {(run.insights ?? []).map((t) => (
                <Box key={t} sx={{ p: 1.5, borderRadius: 3, bgcolor: '#fff', border: `1px solid ${c.border}` }}><Typography variant="body2" sx={{ fontWeight: 600 }}>{t}</Typography></Box>
              ))}
            </Stack>
          )}
        </Surface>
        <Surface padding={{ xs: 2, md: 2.5 }}>
          <Typography variant="overline" sx={{ display: 'block', mb: 1 }}>要件</Typography>
          <Stack spacing={2.5}>{questionsOf('requirements').map(renderQ)}</Stack>
        </Surface>
        <Surface padding={{ xs: 2, md: 2.5 }}>
          <Typography variant="overline" sx={{ display: 'block', mb: 1 }}>デザイン</Typography>
          <Stack spacing={2.5}>{questionsOf('design').map(renderQ)}</Stack>
        </Surface>
      </Box>
      {error && <Box sx={{ mt: 2 }}>{error}</Box>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="flex-end" sx={{ mt: 2.5 }}>
        {missing > 0 && <Typography variant="body2" sx={{ color: c.muted }}>あと {missing} 問（チップを選んでください）</Typography>}
        <Button variant="contained" size="large" startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <Sparkles size={18} />} onClick={onSubmit} disabled={!canSubmit}>この内容で3案をつくる</Button>
      </Stack>
    </SlideFrame>
  );
}

const ROW_ICON: Record<ProgressRow['status'], ReactNode> = {
  waiting: <Box sx={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${c.borderStrong}` }} />,
  running: <CircularProgress size={22} />,
  done: <Box sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: c.success, color: '#fff', display: 'grid', placeItems: 'center' }}><Check size={13} strokeWidth={3} /></Box>,
  failed: <Box sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: c.danger, color: '#fff', display: 'grid', placeItems: 'center' }}><X size={13} strokeWidth={3} /></Box>,
};
const ROW_TEXT: Record<ProgressRow['status'], string> = { waiting: '待機中', running: '作成中…', done: '完了', failed: '失敗' };

/* ③ 作成中（AC3・AC14・AC20）。0.59.1: 費用の行は出さない（お客様の前で見せるため。2026-12-04 ユーザー指示） */
export function GeneratingStep({ rows, summary, error, canRetry, onRetryVariants, onShow }: {
  rows: ProgressRow[]; summary: VariantSummary; error: ReactNode; canRetry: boolean; onRetryVariants: () => void; onShow: () => void;
}) {
  return (
    <SlideFrame eyebrow="③ デザイン案を作成" title="AIが3つのデザイン案をつくっています" lead="要件を整理し、デザインAIが3案を同時に作ります。できた案から見られます（4分ほど）。">
      <Surface padding={{ xs: 2, md: 3 }} sx={{ maxWidth: 760 }} aria-live="polite">
        <Stack spacing={1.5}>
          {rows.map((r) => (
            <Stack key={r.key} direction="row" spacing={1.5} alignItems="center" sx={{ minHeight: 44 }}>
              {ROW_ICON[r.status]}
              <Typography sx={{ fontWeight: 700, minWidth: 88 }}>{r.label}</Typography>
              <Typography variant="body2" sx={{ flex: 1, color: r.status === 'failed' ? c.dangerInk : c.muted }}>
                {r.status === 'failed' && r.errorCode ? liveErrorMessage(r.errorCode) : ROW_TEXT[r.status]}
              </Typography>
              {r.status === 'failed' && r.index !== undefined && (
                <Button size="small" startIcon={<RefreshCw size={14} />} onClick={onRetryVariants} disabled={!canRetry}>作り直す</Button>
              )}
            </Stack>
          ))}
        </Stack>
      </Surface>
      {error && <Box sx={{ mt: 2, maxWidth: 760 }}>{error}</Box>}
      {summary.ready.length > 0 && (
        <Button variant="contained" size="large" endIcon={<ArrowRight size={18} />} onClick={onShow} sx={{ mt: 2.5 }}>
          できた案を見る（{summary.ready.length}案）
        </Button>
      )}
    </SlideFrame>
  );
}

/** 画像が無いときの表示（失敗・画像なし・作成中） */
function ShotPlaceholder({ v }: { v: PresentVariantDoc | undefined }) {
  const text = v?.status === 'failed' ? '作成できませんでした' : v?.status === 'ready' && !v.screenshot ? LIVE_TEXT.noShot : LIVE_TEXT.notReady;
  return <Box sx={{ height: '100%', display: 'grid', placeItems: 'center', bgcolor: c.bgSubtle, color: c.muted, fontSize: 13 }}>{text}</Box>;
}

/** 全体表示（縦に長いページはスクロールで見る） */
function ShotView({ v, shot, title }: { v: PresentVariantDoc | undefined; shot: string | null; title: string }) {
  if (!shot) return <ShotPlaceholder v={v} />;
  return (
    <Box tabIndex={0} aria-label={`${title}（スクロールできます）`} sx={{ height: '100%', overflowY: 'auto', bgcolor: '#fff' }}>
      <Box component="img" src={shot} alt={title} sx={{ width: '100%', height: 'auto', display: 'block' }} />
    </Box>
  );
}

/** 0.58.0: After の材料（run.beforeImages・Before HTML・描画幅）。どれか欠けても afterSrcDoc が null を返し、スクリーンショット表示になる */
export interface AfterParts {
  beforeHtml: string | null;
  beforeImages: unknown;
  device: 'mobile' | 'desktop';
}

export const afterPartsOf = (run: Pick<PresentRunView, 'beforeImages' | 'brief'>, beforeHtml: string | null): AfterParts => ({
  beforeHtml, beforeImages: run.beforeImages ?? null, device: run.brief?.device === 'mobile' ? 'mobile' : 'desktop',
});

/** 表示する案だけ組み立てる（画像を埋めた HTML は数 MB になりうる。§4 画面のメモリ）。beforeImages は購読のたびに別の配列になるので中身で比べる */
function useAfterView(v: PresentVariantDoc | undefined, parts: AfterParts | undefined): AfterView | null {
  const afterHtml = v?.afterHtml;
  const beforeHtml = parts?.beforeHtml ?? null;
  const imagesKey = JSON.stringify(parts?.beforeImages ?? null);
  return useMemo(() => shownAfterView(afterSrcDoc(afterHtml, beforeHtml, parts?.beforeImages)), [afterHtml, beforeHtml, imagesKey]);
}

/**
 * After の HTML を実際に組み立てられる案の番号（afterSrcDoc が null でない案）。材料が欠けた・中身が検査に通らない案は入れない。
 * 組み立てた HTML は持たずに捨てる（数 MB になりうる。表示する案は useAfterView が別に持つ）。材料が変わったときだけ数え直す
 */
function useAfterViewable(variants: PresentVariantDoc[], parts: AfterParts | undefined): ReadonlySet<PresentVariantIndex> {
  const beforeHtml = parts?.beforeHtml ?? null;
  const imagesKey = JSON.stringify(parts?.beforeImages ?? null);
  // 案は 3 つまで（番号で固定の長さにする。文字列は値で比べられる）
  const [h0, h1, h2] = ([0, 1, 2] as const).map((i) => variants.find((x) => x.index === i)?.afterHtml ?? null);
  const hasParts = !!parts;
  return useMemo(() => {
    const out = new Set<PresentVariantIndex>();
    if (!hasParts) return out;
    const images = JSON.parse(imagesKey) as unknown;
    ([h0, h1, h2] as const).forEach((h, i) => {
      if (hasAfterParts(h, beforeHtml, images) && shownAfterView(afterSrcDoc(h, beforeHtml, images)) !== null) out.add(i as PresentVariantIndex);
    });
    return out;
  }, [h0, h1, h2, beforeHtml, imagesKey, hasParts]);
}

/** その案を出せるか（スクリーンショットか、実際に組み立てられる After の HTML がある）。全画面が空にならないように、材料の有無ではなく組み立ての結果で決める */
const canShowAfter = (i: PresentVariantIndex, shot: string | null | undefined, afterViewable: ReadonlySet<PresentVariantIndex>): boolean =>
  !!shot || afterViewable.has(i);

/**
 * After の本体。組み立てられて画像を 1 枚以上入れられれば（shownAfterView）今のサイトの画像を入れた HTML の iframe（sandbox="" ＋ PRESENT_AFTER_CSP）、作れなければ今までのスクリーンショット。
 * 0.59.0: 「今のサイトの画像 ⇔ 元のデザイン」の切り替えはなくした（2026-12-04 ユーザー指示）
 */
function AfterDesign({ v, shot, title, view, device }: {
  v: PresentVariantDoc | undefined; shot: string | null; title: string; view: AfterView | null; device: AfterParts['device'];
}) {
  if (view) {
    return <LiveFrame kind="after" html={view.html} title={`${title}（${AFTER_TEXT.site}）`} fixedWidth={device === 'mobile' ? AFTER_MOBILE_WIDTH : undefined} />;
  }
  return <ShotView v={v} shot={shot} title={title} />;
}

/** AIチェック（AC4。失敗しても案は出す）。0.60.0: 本文には並べず「確認メモ」の popover の中だけ（UI r1 M2・M3） */
export function CheckView({ v }: { v: PresentVariantDoc }) {
  if (v.checkStatus === 'pending') return <Typography variant="caption" sx={{ display: 'block', mt: 1 }}>AIチェック中…</Typography>;
  if (v.checkStatus === 'failed' || !v.check) return <Typography variant="caption" sx={{ display: 'block', mt: 1 }}>{presentErrorMessage('check-failed')}</Typography>;
  const k = v.check;
  return (
    <Box sx={{ mt: 1 }}>
      <StatusPill tone={k.reflects === 'ok' ? 'success' : 'warning'}>要件の反映 {k.reflects === 'ok' ? '○' : '△'}</StatusPill>
      {k.concerns.map((t) => <Typography key={t} variant="caption" sx={{ display: 'block', mt: 0.5 }}>気になる点：{t}</Typography>)}
      {k.unknownFacts.map((t) => <Typography key={t} variant="caption" sx={{ display: 'block', mt: 0.5, color: c.warningInk }}>入力に無い数字・連絡先：{t}</Typography>)}
    </Box>
  );
}

const VARIANT_ORDER: readonly PresentVariantIndex[] = [0, 1, 2];

/**
 * 案1/案2/案3 のボタン（0.60.0 C1。UI r1 M4）: 順と位置は固定。押せない案も「案2 作成中」「案2 失敗」の文字で出す（地に対して 3:1 以上の色）。
 * 選んでいる案に aria-pressed="true"
 */
function VariantButtons({ summary, chosen, onChoose }: { summary: Pick<VariantSummary, 'ready' | 'failed'>; chosen: PresentVariantIndex | null; onChoose: (i: PresentVariantIndex) => void }) {
  return (
    <Box role="group" aria-label="比べる案" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      {VARIANT_ORDER.map((i) => {
        const state = variantButtonState(i, summary);
        const ok = state === 'ready';
        const on = ok && chosen === i;
        return (
          <ButtonBase
            key={i} aria-pressed={on} disabled={!ok} onClick={() => ok && onChoose(i)}
            sx={{
              gap: 0.75, px: 1.75, minHeight: 44, minWidth: 88, borderRadius: '12px', fontSize: 14, fontWeight: 600,
              border: `1px solid ${on ? c.primary : c.border}`,
              bgcolor: on ? c.primarySoft : ok ? c.surface : c.bgSubtle,
              color: on ? c.primary : state === 'failed' ? c.dangerInk : ok ? c.inkSoft : c.muted,
              boxShadow: on ? `0 0 0 3px ${c.primarySoft}` : 'none',
              transition: `all .16s ${tokens.motion.easeCss}`,
              '&:hover': ok ? { borderColor: on ? c.primary : c.borderStrong } : undefined,
            }}
          >
            {state === 'pending' && <CircularProgress size={12} color="inherit" aria-hidden />}
            {on && <Check size={14} strokeWidth={3} aria-hidden />}
            {variantButtonLabel(i, state)}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** 案ボタンの下の 1 行（失敗か partial のときだけ。UI r1 M1）。GeneratingStep と同じ retry('variants') */
function VariantRetryRow({ variants, summary, canRetry, onRetryVariants }: { variants: PresentVariantDoc[]; summary: VariantSummary; canRetry: boolean; onRetryVariants: () => void }) {
  if (summary.failed.length === 0) return null;
  const text = summary.failed.map((i) => `案${i + 1}: ${liveErrorMessage(variants.find((x) => x.index === i)?.errorCode ?? 'stitch-failed')}`).join(' / ');
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1, minHeight: 36 }}>
      <Typography variant="body2" role="status" title={text} noWrap sx={{ flex: 1, minWidth: 0, color: c.dangerInk, fontWeight: 600 }}>{text}</Typography>
      <Button size="small" startIcon={<RefreshCw size={14} />} onClick={onRetryVariants} disabled={!canRetry} sx={{ flexShrink: 0 }}>
        {summary.partial ? '残りを作り直す' : '作り直す'}
      </Button>
    </Stack>
  );
}

/** After のヘッダーの「確認メモ N件」→ popover で AIチェック（UI r1 M2・M3。既定は閉じる。入力に無い数字・連絡先があれば warning の色） */
function CheckMemo({ v }: { v: PresentVariantDoc }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const id = useId();
  const memo = checkMemoOf(v);
  return (
    <>
      <Button
        size="small" variant="outlined" startIcon={<ClipboardList size={14} />} onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="dialog" aria-expanded={!!anchor} aria-controls={anchor ? id : undefined} data-warn={memo.warn ? 'true' : undefined}
        sx={memo.warn ? { color: c.warningInk, bgcolor: c.warningSoft, borderColor: c.warningInk, '&:hover': { bgcolor: c.warningSoft, borderColor: c.warningInk } } : undefined}
      >
        {memo.label}
        {memo.warn && <Box component="span" sx={{ ml: 0.75, fontWeight: 700 }}>要確認</Box>}
      </Button>
      <Popover
        open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { id, role: 'dialog', 'aria-label': 'AIチェックの確認メモ', sx: { p: 2, maxWidth: 360, borderRadius: 3 } } }}
      >
        <Typography sx={{ fontWeight: 700, fontSize: 14 }}>AIチェック</Typography>
        <CheckView v={v} />
      </Popover>
    </>
  );
}

/* ④ ビフォーアフター（AC5。デモの BeforeAfter の見た目）。0.60.0 C1: 3 案の一覧の段の代わりに、ここで案1/2/3 を選ぶ */
export function BeforeAfterStep({ run, beforeHtml, pageUrl, variants, shots, chosen, ready, onChoose, onNext, canRetry = false, onRetryVariants }: {
  run: PresentRunView; beforeHtml: string | null; variants: PresentVariantDoc[]; shots: Partial<Record<PresentVariantIndex, string | null>>;
  chosen: PresentVariantIndex | null; ready: PresentVariantIndex[]; onChoose: (i: PresentVariantIndex) => void; onNext: () => void;
  /** 0.57.4: 今のページの URL（「ページを開く」。この画面で入力した run だけ） */
  pageUrl?: string | null;
  /** 0.60.0: 失敗した案の作り直し（④ の段から移した。無ければ作り直しの行は出さない） */
  canRetry?: boolean;
  onRetryVariants?: () => void;
}) {
  const v = variants.find((x) => x.index === chosen);
  const h = { xs: 360, md: 520 };
  const summary = useMemo(() => summarizeVariants(variants), [variants]);
  // 全画面（0.57.3）: 'before' か案の番号。After は前後の案へ動ける（選んでいる案は変えない）
  const [full, setFull] = useState<'before' | PresentVariantIndex | null>(null);
  // 0.58.0: After は今のサイトの画像を入れた HTML（作れれば）。作れない案は Stitch のスクリーンショット（0.59.0: 切り替えはなし）
  const after = afterPartsOf(run, beforeHtml);
  const shot = chosen === null ? null : shots[chosen] ?? null;
  const view = useAfterView(v, after);
  const afterViewable = useAfterViewable(variants, after);
  const showable = (i: PresentVariantIndex) => canShowAfter(i, shots[i], afterViewable);
  // 全画面の前後は案ボタンと同じ順（案1→2→3。UI r1 M4）
  const viewable = VARIANT_ORDER.filter((i) => ready.includes(i) && showable(i));
  const fullShot = typeof full === 'number' ? shots[full] ?? null : null;
  const fullV = typeof full === 'number' ? variants.find((x) => x.index === full) : undefined;
  const fullOwn = useAfterView(full === chosen ? undefined : fullV, after);
  const fullView = full === chosen ? view : fullOwn;
  const step = typeof full === 'number' && viewable.length > 1 ? (dir: 1 | -1) => setFull((cur) => (typeof cur === 'number' ? cycleIndex(viewable, cur, dir) : cur)) : null;
  const directions = run.brief?.directions ?? [];
  const direction = chosen === null ? '' : directions[chosen] ?? '';
  const fullBtn = (label: string, onClick: () => void, disabled = false) => (
    <Button size="small" variant="outlined" startIcon={<Maximize2 size={14} />} onClick={onClick} disabled={disabled} aria-label={label}>全画面</Button>
  );
  return (
    <SlideFrame eyebrow="④ ビフォーアフター" title="今のページと、新しいデザインを並べて">
      <Box sx={{ mb: 2 }}>
        <VariantButtons summary={{ ready, failed: summary.failed }} chosen={chosen} onChoose={onChoose} />
        {onRetryVariants && <VariantRetryRow variants={variants} summary={summary} canRetry={canRetry} onRetryVariants={onRetryVariants} />}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2.5 }}>
        <Box sx={{ p: 2.5, borderRadius: 4, bgcolor: c.bgSubtle, border: `1px solid ${c.border}` }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <StatusPill tone="neutral">Before：現在のページ</StatusPill>
            {fullBtn('今のページを全画面で見る', () => setFull('before'))}
          </Stack>
          {pageUrl && (
            <Stack direction="row" alignItems="center" sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
              <OpenPageButton url={pageUrl} />
            </Stack>
          )}
          <Box sx={{ mt: 2 }}><BeforeView run={run} beforeHtml={beforeHtml} height={h} /></Box>
        </Box>
        <Box sx={{ p: 2.5, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.primary}` }}>
          <Stack direction="row" alignItems="center" sx={{ flexWrap: 'wrap', gap: 1 }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ flex: '1 1 160px', minWidth: 0 }}>
              <Box sx={{ flexShrink: 0 }}><StatusPill tone="primary">After：{chosen === null ? '案' : `案${chosen + 1}`}</StatusPill></Box>
              {direction && <Typography variant="body2" title={direction} noWrap sx={{ minWidth: 0, color: c.inkSoft }}>{direction}</Typography>}
            </Stack>
            <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
              {v && summary.ready.includes(v.index) && <CheckMemo key={v.index} v={v} />}
              {fullBtn('新しいデザインを全画面で見る', () => setFull(chosen), chosen === null || !showable(chosen))}
            </Stack>
          </Stack>
          <Box sx={{ mt: 2, height: h, borderRadius: 3, overflow: 'hidden', border: `1px solid ${c.border}` }}>
            <AfterDesign v={v} shot={shot} title={chosen === null ? 'After' : `案${chosen + 1}`} view={view} device={after.device} />
          </Box>
        </Box>
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="flex-end" sx={{ mt: 2.5 }}>
        <Button variant="contained" size="large" endIcon={<ArrowRight size={18} />} onClick={onNext} disabled={chosen === null || !ready.includes(chosen)}>PDFにまとめる</Button>
      </Stack>
      <FullView open={full === 'before' || (typeof full === 'number' && showable(full))} title={full === 'before' ? `Before：現在のページ${run.targetHost ? `（${run.targetHost}）` : ''}` : `After：案${(typeof full === 'number' ? full : 0) + 1}${typeof full === 'number' && directions[full] ? `：${directions[full]}` : ''}`}
        onClose={() => setFull(null)} onPrev={step && (() => step(-1))} onNext={step && (() => step(1))}
        actions={full === 'before' ? <OpenPageButton url={pageUrl} /> : null}>
        {full === 'before' && <BeforeView run={run} beforeHtml={beforeHtml} height="100%" />}
        {typeof full === 'number' && <AfterDesign key={full} v={fullV} shot={fullShot} title={`案${full + 1}`} view={fullView} device={after.device} />}
      </FullView>
    </SlideFrame>
  );
}

/* ⑥ PDF → 削除（AC6・AC7・AC18） */
export function PdfStep({ busy, pdfDone, pdfError, pdfErrorMessage, deleteError, canCall, beforeImageName, beforeImageError, onPickImage, onPdf, onDelete, onBack }: {
  busy: boolean; pdfDone: boolean; pdfError: boolean; pdfErrorMessage: string; deleteError: ReactNode; canCall: boolean; beforeImageName: string | null; beforeImageError?: boolean;
  onPickImage: (f: File | null) => void; onPdf: () => void; onDelete: () => void; onBack: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  // PDF ができたら削除の確認を開く（AC7。既定は削除）
  useEffect(() => { if (pdfDone) setConfirmOpen(true); }, [pdfDone]);
  return (
    <SlideFrame eyebrow="PDF" title="提案をPDFにまとめる" lead="表紙・ヒアリング要約・今のページの気づき・3案・ビフォーアフター・AIチェック・次の一歩を1つのPDFにします。">
      <Surface padding={{ xs: 2, md: 2.5 }} sx={{ maxWidth: 760 }}>
        <Typography sx={{ fontWeight: 700, mb: 0.5 }}>今のページのスクリーンショット（任意）</Typography>
        <Typography variant="body2" sx={{ color: c.muted, mb: 1.5 }}>PDFのBeforeに使います。この端末の中だけで使い、サーバーへは送りません。無ければ概要のカードになります。</Typography>
        <Button component="label" variant="outlined" startIcon={<Upload size={16} />}>
          画像を選ぶ
          <input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { onPickImage(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        </Button>
        {beforeImageName && <Typography variant="body2" sx={{ mt: 1 }}>{beforeImageName}</Typography>}
        {beforeImageError && <Typography variant="body2" role="alert" sx={{ mt: 1, color: c.dangerInk }}>{LIVE_TEXT_BEFORE_SHOT_ERROR}</Typography>}
      </Surface>
      {pdfError && <Box sx={{ mt: 2, maxWidth: 760 }}><ErrorBanner code="pdf-failed" message={pdfErrorMessage}><Button variant="contained" onClick={onPdf} disabled={busy}>もう一度</Button></ErrorBanner></Box>}
      {deleteError && <Box sx={{ mt: 2, maxWidth: 760 }}>{deleteError}</Box>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2.5 }} alignItems={{ sm: 'center' }}>
        <Button variant="contained" size="large" startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <Download size={18} />} onClick={onPdf} disabled={busy}>PDFをダウンロード</Button>
        {pdfDone && <Button variant="contained" color="error" size="large" startIcon={<Trash2 size={18} />} onClick={() => setConfirmOpen(true)} disabled={!canCall}>提案データを削除して終了</Button>}
        {!pdfDone && <Button color="error" onClick={() => setConfirmOpen(true)} disabled={!canCall}>保存せず削除</Button>}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onBack}>ビフォーアフターに戻る</Button>
      </Stack>
      <DeleteDialog open={confirmOpen} pdfDone={pdfDone} busy={busy} onClose={() => setConfirmOpen(false)} onDelete={() => { setConfirmOpen(false); onDelete(); }} />
    </SlideFrame>
  );
}

function DeleteDialog({ open, pdfDone, busy, onClose, onDelete }: { open: boolean; pdfDone: boolean; busy: boolean; onClose: () => void; onDelete: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} aria-labelledby="live-delete-title">
      <DialogTitle id="live-delete-title">{pdfDone ? LIVE_TEXT.deleteConfirm : 'PDFを保存せずに削除しますか'}</DialogTitle>
      <DialogContent><Typography variant="body2">{pdfDone ? LIVE_TEXT.deleteNote : '削除すると、この提案（今のページ・回答・デザイン案）は戻せません。'}</Typography></DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{pdfDone ? '残しておく' : 'やめる'}</Button>
        <Button variant="contained" color="error" onClick={onDelete} disabled={busy} autoFocus>削除して終了</Button>
      </DialogActions>
    </Dialog>
  );
}

/* おわりに（AC7。4か月ごとの自動改善） */
export function ClosingStep({ onSlides, onAgain }: { onSlides: () => void; onAgain: () => void }) {
  const cycles = ['リニューアル', '4か月後', '8か月後', '12か月後'];
  return (
    <Box sx={{ maxWidth: 820, mx: 'auto', textAlign: 'center' }}>
      <Typography component="h2" sx={{ fontSize: { xs: 30, md: 52 }, fontWeight: 750, letterSpacing: '-0.035em', lineHeight: 1.2 }}>
        {LIVE_TEXT.closingTitle}<br />{LIVE_TEXT.closingTitle2}
      </Typography>
      <Typography sx={{ fontSize: { xs: 15, md: 18 }, color: c.muted, mt: 3 }}>{LIVE_TEXT.closingLead}</Typography>
      <Stack direction="row" sx={{ mt: 4 }}>
        {cycles.map((t, i) => (
          <Box key={t} sx={{ flex: 1, textAlign: 'center' }}>
            <Stack direction="row" alignItems="center">
              <Box sx={{ flex: 1, height: 2, bgcolor: i === 0 ? 'transparent' : c.accent }} />
              <Box sx={{ width: 14, height: 14, borderRadius: '50%', bgcolor: c.accent, boxShadow: `0 0 0 4px ${c.accentSoft}` }} />
              <Box sx={{ flex: 1, height: 2, bgcolor: i === cycles.length - 1 ? 'transparent' : c.accent }} />
            </Stack>
            <Typography variant="caption" sx={{ display: 'block', mt: 1, fontWeight: 600 }}>{t}</Typography>
          </Box>
        ))}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="center" sx={{ mt: 4 }}>
        <Button variant="contained" size="large" onClick={onSlides}>スライドに戻る</Button>
        <Button variant="outlined" size="large" onClick={onAgain}>新しいライブ提案</Button>
      </Stack>
    </Box>
  );
}
