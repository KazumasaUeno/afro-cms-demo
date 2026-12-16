import { Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Popover, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, Check, ClipboardList, Download, ExternalLink, FilePlus2, Globe, Maximize2, Monitor, Play, RefreshCw, Smartphone, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { StatusPill, Surface } from '@/components/ui';
import { ChipSelect } from '@/features/requirements/AnswerInput';
import { tokens } from '@/theme/tokens';
import {
  PRESENT_D2_NO_STYLE_NOTE, PRESENT_NEW_SITE_INFO_NOTICE, PRESENT_NEW_SITE_LIMITS, PRESENT_SITE_TYPES, PRESENT_SITE_TYPE_LABELS, PRESENT_TEXT_LIMITS,
  PRESENT_AFTER_LIMITS, PRESENT_DESIGN_LIMITS, isPresentStartStepError, presentErrorMessage, presentRunKind, validatePresentDesign,
  type PresentAnswers, type PresentErrorCode, type PresentMobileDoc, type PresentQuestion, type PresentVariantDoc, type PresentVariantIndex,
} from '@/shared/ai/presentContract';
import { PRESENT_PRIMARY_SWATCHES } from '@/shared/ai/presentPalette';
import { avatarIdOf } from '@/shared/ai/siteAvatar';
import { SlideFrame } from '../PresentPage';
import { AFTER_MOBILE_WIDTH, AFTER_TEXT, afterPhotosKey, afterSrcDoc, hasAfterParts, shownAfterView, type AfterPhotos, type AfterView } from './afterImages';
import { AvatarDialog } from './AvatarDialog';
import { FreeDesignPanel, type FreeDesignState } from './FreeDesignPanel';
import { afterPhotosOf } from './freeDesignModel';
import { FullView } from './FullView';
import { LiveFrame } from './LiveFrame';
import { CompareSlider } from './showcase/CompareSlider';
import { PresentTheater } from './showcase/PresentTheater';
import { buildScenes, hotspotsOf, injectHotspotStyle, showPointsOf, type ShowPoint } from './showcase/showcaseModel';
import { useShotAvatarHtml } from './shotAvatarDoc';
import type { PresentRunView } from './presentPort';
import {
  LIVE_TEXT, NEW_SITE_ERROR_TEXT, avatarFrameKey, cleanDirections, improvementPoints, improvementTitle, RUN_STATE_LABEL, START_KIND_TEXT, checkMemoOf, checkNewSiteForm, customHexOf, cycleIndex, designPreviewOf, emptyNewSiteForm, infoExcerpt, liveErrorMessage, choiceLabels,
  missingRequired, NEW_SITE_INFO_FIELDS, composeNewSiteInfo, newSiteInfoPartsLength, newSiteOf, newSiteTitle, questionsOf, referenceLink, referencesLoadedText, runLabel, setChoices, setFreeText, showNoStyleNote,
  summarizeVariants, variantButtonLabel, variantButtonState, type DesignPickForm, type NewSiteForm, type ProgressRow, type StartKind, type VariantSummary,
  AFTER_DEVICE_LABEL, MOBILE_TEXT, afterDeviceFor, mobileAt, mobileViewState, showDeviceToggle, type AfterDevice,
  RATIONALE_TITLE, rationaleOf,
} from './presentLiveModel';

const c = tokens.color;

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
/** 最近のライブ提案の削除と続きの読み込み（0.68.0。無ければ「開く」だけ） */
export interface IntroRecentActions {
  canCall: boolean;
  /** 削除中の run（その行のボタンを止める） */
  deletingId: string | null;
  /** 削除の失敗（ErrorBanner。無ければ null） */
  error: ReactNode;
  onDelete: (r: PresentRunView) => void;
  hasMore: boolean;
  moreBusy: boolean;
  onMore: () => void;
}

export function IntroStep({ recent, disabled, onStart, onOpen, actions }: { recent: PresentRunView[]; disabled: boolean; onStart: () => void; onOpen: (r: PresentRunView) => void; actions?: IntroRecentActions }) {
  const [target, setTarget] = useState<PresentRunView | null>(null);
  return (
    <SlideFrame eyebrow="ライブ提案" title={LIVE_TEXT.introTitle} lead={LIVE_TEXT.introLead}>
      <Button variant="contained" size="large" startIcon={<Sparkles size={18} />} onClick={onStart} disabled={disabled}>{LIVE_TEXT.start}</Button>
      {recent.length > 0 && (
        <Surface padding={{ xs: 2, md: 2.5 }} sx={{ mt: 4, maxWidth: 760 }}>
          <Typography sx={{ fontWeight: 700, mb: 1 }}>最近のライブ提案</Typography>
          <Stack spacing={1}>
            {recent.map((r) => (
              <Stack key={r.id} direction="row" spacing={1.5} alignItems="center" sx={{ minHeight: 44 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>{runLabel(r) ?? 'URLなし'}・{fmtTime(r.createdAt)}</Typography>
                <StatusPill tone={r.state === 'ready' ? 'success' : r.state === 'failed' ? 'danger' : 'neutral'}>{RUN_STATE_LABEL[r.state]}</StatusPill>
                <Button size="small" variant="outlined" onClick={() => onOpen(r)}>開く</Button>
                {actions && (
                  <Button size="small" variant="outlined" color="error" onClick={() => setTarget(r)} disabled={!actions.canCall || actions.deletingId !== null} aria-label={`${runLabel(r) ?? 'URLなし'}・${fmtTime(r.createdAt)} を${LIVE_TEXT.recentDelete}`}>
                    {actions.deletingId === r.id ? <CircularProgress size={16} color="inherit" /> : LIVE_TEXT.recentDelete}
                  </Button>
                )}
              </Stack>
            ))}
          </Stack>
          {actions?.error && <Box sx={{ mt: 1.5 }}>{actions.error}</Box>}
          {actions?.hasMore && (
            <Button sx={{ mt: 1.5 }} variant="text" onClick={actions.onMore} disabled={actions.moreBusy || !actions.canCall} startIcon={actions.moreBusy ? <CircularProgress size={16} color="inherit" /> : undefined}>{LIVE_TEXT.recentMore}</Button>
          )}
        </Surface>
      )}
      {actions && (
        <Dialog open={target !== null} onClose={() => setTarget(null)} aria-labelledby="live-recent-delete-title">
          <DialogTitle id="live-recent-delete-title">{LIVE_TEXT.recentDeleteTitle}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>{target ? `${runLabel(target) ?? 'URLなし'}・${fmtTime(target.createdAt)}` : ''}</Typography>
            <Typography variant="body2">{LIVE_TEXT.recentDeleteNote}</Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setTarget(null)} autoFocus>やめる</Button>
            <Button variant="contained" color="error" onClick={() => { const r = target; setTarget(null); if (r) actions.onDelete(r); }}>{LIVE_TEXT.recentDelete}</Button>
          </DialogActions>
        </Dialog>
      )}
    </SlideFrame>
  );
}

/* ① URL（AC1・AC13） */
export function UrlStep({ busy, disabled, error, onSubmit, onBack }: { busy: boolean; disabled: boolean; error: ReactNode; onSubmit: (url: string) => void; onBack?: () => void }) {
  const [url, setUrl] = useState('');
  return (
    <SlideFrame eyebrow="① 今のページ" title="提案したいページのURLを入力" lead="ページを読み込みます（20秒ほど）。">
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
          {onBack && <Button startIcon={<ArrowLeft size={16} />} onClick={onBack} disabled={busy}>{CHOOSE_AGAIN}</Button>}
        </Stack>
      </Box>
    </SlideFrame>
  );
}

const CHOOSE_AGAIN = 'リニューアル／新設を選び直す';

/**
 * ①（0.63.0 AC1）: 最初に「リニューアル（今のサイトがある）」「新設（サイトがまだない）」を選ぶ。
 * リニューアル → UrlStep（今までと同じ）／新設 → NewSiteStep。選び直すと onKindChange（前のエラーを消す）
 */
export function StartStep({ busy, disabled, error, errorCode, onSubmitUrl, onSubmitNew, onKindChange }: {
  busy: boolean; disabled: boolean; error: ReactNode; errorCode: PresentErrorCode | null;
  onSubmitUrl: (url: string) => void; onSubmitNew: (form: NewSiteForm) => void; onKindChange?: () => void;
}) {
  const [kind, setKind] = useState<StartKind | null>(null);
  const pick = (k: StartKind | null) => { setKind(k); onKindChange?.(); };
  if (kind === 'renewal') return <UrlStep busy={busy} disabled={disabled} error={error} onSubmit={onSubmitUrl} onBack={() => pick(null)} />;
  if (kind === 'new') return <NewSiteStep busy={busy} disabled={disabled} error={error} errorCode={errorCode} onSubmit={onSubmitNew} onBack={() => pick(null)} />;
  return (
    <SlideFrame eyebrow="① はじめに" title="どちらの提案をしますか" lead="今のサイトを新しくするか、これから新しく作るかを選びます。">
      <Box role="group" aria-label="提案の種類" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, maxWidth: 760 }}>
        {(['renewal', 'new'] as const).map((k) => (
          <ButtonBase
            key={k} onClick={() => pick(k)}
            sx={{
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', gap: 1, p: { xs: 2, md: 2.5 }, minHeight: 132, borderRadius: 4,
              border: `1px solid ${c.border}`, bgcolor: c.surface, boxShadow: tokens.shadow.xs, transition: `all .16s ${tokens.motion.easeCss}`,
              '&:hover': { borderColor: c.primary, transform: 'translateY(-1px)' },
              '&.Mui-focusVisible': { outline: `2px solid ${c.primary}`, outlineOffset: 2 },
            }}
          >
            <Box sx={{ width: 40, height: 40, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: c.primarySoft, color: c.primary }} aria-hidden>
              {k === 'renewal' ? <RefreshCw size={20} /> : <FilePlus2 size={20} />}
            </Box>
            <Typography component="span" sx={{ fontWeight: 700, fontSize: 18 }}>{START_KIND_TEXT[k].title}（{START_KIND_TEXT[k].sub}）</Typography>
            <Typography component="span" variant="body2" sx={{ color: c.muted }}>{START_KIND_TEXT[k].lead}</Typography>
          </ButtonBase>
        ))}
      </Box>
      {error && <Box sx={{ mt: 2, maxWidth: 760 }}>{error}</Box>}
    </SlideFrame>
  );
}

const SITE_TYPE_OPTIONS = PRESENT_SITE_TYPES.map((t) => PRESENT_SITE_TYPE_LABELS[t]);

/** 欄の見出し（2026-12-15: 「必須」は見出しの横にはっきり出す） */
function FieldHeading({ children, required, note }: { children: ReactNode; required?: boolean; note?: ReactNode }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 0.75 }}>
      <Typography component="div" sx={{ fontWeight: 700, fontSize: 14 }}>{children}</Typography>
      {required && <StatusPill tone="danger" dot={false}>必須</StatusPill>}
      {note && <Typography component="span" variant="caption" sx={{ color: c.muted }}>{note}</Typography>}
    </Stack>
  );
}

/** 入力前の欄はグレーの地・入れたら通常の地（2026-12-15 ユーザー決定） */
const fillSx = (value: string) => ({ '& .MuiInputBase-root': { bgcolor: value.trim() ? c.surface : c.bgSubtle, transition: 'background-color .15s' } });

/**
 * ① 新設（0.63.0 AC2〜AC4）: サイトの種類（必須）・参考サイトの URL 3 行（3 件とも必須）・追加情報（20〜4,000 字・文字数・注意書き）。
 * 2026-12-15: 種類は 5 つ・追加情報は 求人概要／サービスの特徴／会社の特徴 の 3 欄（合計 20 文字以上。どれか 1 つでもよい）。
 * 検査は契約の validateNewSiteInput（サーバーと同じ）。押したときに通らなければ理由を出して送らない。
 * 開始のエラー（refs-unreachable 等。isPresentStartStepError）は URL の欄を赤くし、error（ErrorBanner）で文言を出す
 */
export function NewSiteStep({ busy, disabled, error, errorCode, onSubmit, onBack }: {
  busy: boolean; disabled: boolean; error: ReactNode; errorCode: PresentErrorCode | null; onSubmit: (form: NewSiteForm) => void; onBack?: () => void;
}) {
  const [form, setForm] = useState<NewSiteForm>(emptyNewSiteForm);
  const [invalid, setInvalid] = useState<keyof typeof NEW_SITE_ERROR_TEXT | null>(null);
  const baseId = useId();
  const { infoMin, infoMax, urlMax, refsMax } = PRESENT_NEW_SITE_LIMITS;
  const n = newSiteInfoPartsLength(form.infoParts);
  // 上限は見出し込みの合成後の文字数で検査する（contract）。表示が 4,000 未満でも合成後が超えたら赤くする（CR m1）
  const countBad = composeNewSiteInfo(form.infoParts).length > infoMax || n > infoMax || (n > 0 && n < infoMin);
  const set = (p: Partial<NewSiteForm>) => { setForm((f) => ({ ...f, ...p })); setInvalid(null); };
  const refsError = (errorCode !== null && isPresentStartStepError(errorCode)) || invalid === 'refs-count' || invalid === 'url-invalid' || invalid === 'url-duplicate';
  const infoError = invalid === 'info-length' || invalid === 'control-char';
  const submit = () => {
    if (disabled) return;
    const chk = checkNewSiteForm(form);
    if (!chk.ok) { setInvalid(chk.reason); return; }
    setInvalid(null);
    onSubmit(form);
  };
  return (
    <SlideFrame eyebrow="① 新設" title="新しいサイトの内容を入力" lead="参考サイトからは色と書体の種類だけを使います（文章・画像は使いません）。読み込みに20秒ほどかかります。">
      <Box component="form" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} sx={{ maxWidth: 760 }}>
        <Stack spacing={3}>
          <Box>
            <FieldHeading required>サイトの種類</FieldHeading>
            <ChipSelect
              label="サイトの種類" options={SITE_TYPE_OPTIONS} multiple={false} value={form.siteType ? [PRESENT_SITE_TYPE_LABELS[form.siteType]] : []}
              onChange={(v) => set({ siteType: PRESENT_SITE_TYPES.find((t) => PRESENT_SITE_TYPE_LABELS[t] === v[v.length - 1]) ?? null })}
            />
          </Box>
          <Box>
            <FieldHeading required note={`${refsMax}件すべて入力してください`}>参考サイトのURL（{refsMax}件）</FieldHeading>
            <Stack spacing={1.5}>
              {form.references.map((r, i) => (
                <TextField
                  key={i} label={`参考サイト${i + 1}`} type="url" value={r} placeholder="https://example.co.jp/" fullWidth error={refsError} sx={fillSx(r)}
                  onChange={(e) => set({ references: form.references.map((x, j) => (j === i ? e.target.value : x)) })}
                  inputProps={{ maxLength: urlMax, inputMode: 'url', autoComplete: 'off' }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Globe size={16} /></InputAdornment> }}
                />
              ))}
            </Stack>
          </Box>
          <Box>
            <FieldHeading required note={`3つの欄の合計で${infoMin}文字以上（すべて埋める必要はありません）`}>追加情報</FieldHeading>
            <Stack spacing={1.5}>
              {NEW_SITE_INFO_FIELDS.map(({ key, label, placeholder }) => (
                <TextField
                  key={key} label={label} multiline minRows={3} fullWidth value={form.infoParts[key]} error={infoError} placeholder={placeholder} InputLabelProps={{ shrink: true }} sx={fillSx(form.infoParts[key])}
                  onChange={(e) => set({ infoParts: { ...form.infoParts, [key]: e.target.value } })}
                  inputProps={{ maxLength: infoMax * 2, 'aria-describedby': `${baseId}-count ${baseId}-notice` }}
                />
              ))}
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" sx={{ mt: 0.75, gap: 0.5 }}>
              <Typography id={`${baseId}-notice`} variant="caption" sx={{ color: c.muted }}>{PRESENT_NEW_SITE_INFO_NOTICE}</Typography>
              <Typography id={`${baseId}-count`} variant="caption" sx={{ flexShrink: 0, fontWeight: 600, color: countBad ? c.dangerInk : c.muted }}>
                合計 {n.toLocaleString('ja-JP')} / {infoMax.toLocaleString('ja-JP')}文字（{infoMin}文字以上）
              </Typography>
            </Stack>
          </Box>
        </Stack>
        {invalid && <Box sx={{ mt: 2 }}><ErrorBanner code="bad-request" message={NEW_SITE_ERROR_TEXT[invalid]} /></Box>}
        {error && <Box sx={{ mt: 2 }}>{error}</Box>}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2.5 }}>
          <Button type="submit" variant="contained" size="large" disabled={disabled} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <ArrowRight size={18} />}>
            {busy ? '読み込み中…' : '参考サイトを読み込んで始める'}
          </Button>
          {onBack && <Button startIcon={<ArrowLeft size={16} />} onClick={onBack} disabled={busy}>{CHOOSE_AGAIN}</Button>}
        </Stack>
      </Box>
    </SlideFrame>
  );
}

/**
 * 今のページを新しいタブで開く（0.57.4 F1。0.59.0 で文言を「ページを開く」に）。url は openPageUrl で http(s) に限ったもの。無い（開き直した run）ときは出さない。
 * noopener noreferrer: 開いたページから window.opener でこの画面に触れさせない・Referer を送らない
 */
export function OpenPageButton({ url, ariaLabel }: { url: string | null | undefined; ariaLabel?: string }) {
  if (!url) return null;
  return (
    <Button size="small" variant="outlined" component="a" href={url} target="_blank" rel="noopener noreferrer" startIcon={<ExternalLink size={14} />} aria-label={ariaLabel ?? 'ページを開く（新しいタブ）'} sx={{ flexShrink: 0 }}>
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

/**
 * 0.63.0 新設の run の参考サイトと追加情報（ヒアリングの左側・比較の Before の枠。AC6・AC9・AC10）。
 * 参考サイトはホスト名＋（読めたものだけ）「ページを開く」。行き先は referenceLink で http(s) を検査し直す。追加情報は冒頭 120 字
 */
function NewSiteSummary({ run, height }: { run: PresentRunView; height?: number | string | Record<string, number> }) {
  const ns = newSiteOf(run.newSite);
  const refs = ns?.references ?? [];
  return (
    <Box sx={{ height, overflowY: 'auto', p: 2, borderRadius: 3, bgcolor: c.bgSubtle, border: `1px solid ${c.border}` }}>
      <Typography variant="body2" sx={{ fontWeight: 700 }}>{referencesLoadedText(refs)}</Typography>
      <Box component="ul" aria-label="参考サイト" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {refs.map((r, i) => {
          const link = referenceLink(r);
          return (
            <Stack component="li" key={`${i}:${r.url}`} direction="row" alignItems="center" spacing={1} sx={{ minHeight: 44 }}>
              <Box component="span" aria-hidden sx={{ display: 'grid', color: c.muted }}><Globe size={16} /></Box>
              <Typography variant="body2" title={r.host} noWrap sx={{ fontWeight: 600, flex: 1, minWidth: 0 }}>{r.host}</Typography>
              {link
                ? <OpenPageButton url={link} ariaLabel={`${r.host} のページを開く（新しいタブ）`} />
                : <Typography variant="caption" sx={{ color: c.dangerInk, fontWeight: 600, flexShrink: 0 }}>{r.ok ? '' : '読み込めませんでした'}</Typography>}
            </Stack>
          );
        })}
      </Box>
      {ns?.info && (
        <Box sx={{ mt: 1.5 }}>
          <Typography variant="overline" sx={{ display: 'block' }}>追加情報</Typography>
          <Typography variant="body2" sx={{ color: c.inkSoft, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{infoExcerpt(ns.info)}</Typography>
        </Box>
      )}
    </Box>
  );
}

const VARIANT_MOOD_LABEL = ['ミニマル', 'クリエイティブ', 'リッチ'] as const;

/**
 * 1208 U4: d2 の下の「主の色」と「スタイルの補足」（2026-12-08 ユーザー決定）。
 * 色は 8 色の見本・その他（#RRGGBB）・指定なし。3 案の配色の見本はサーバと同じ resolvePresentVariantPalettes（presentLiveModel designPreviewOf。
 * 担当者の色 → d2 の回答の色 → 今のサイトの色。AI が選ぶ色は submit の後に決まるので、そのときは一言で伝える）
 */
function DesignPicker({ run, answers, value, onChange }: { run: PresentRunView; answers: PresentAnswers; value: DesignPickForm; onChange: (v: DesignPickForm) => void }) {
  const { set, note } = designPreviewOf(value, answers, run);
  const customBad = value.customText.trim() !== '' && customHexOf(value.customText) === null;
  // 見えない文字・NFKC で 80 字を超える補足は送れない（designForSubmit が null → 送信ボタンが押せない）ので、理由を出す
  const noteBad = value.styleNote.trim() !== '' && !validatePresentDesign({ primaryColor: null, styleNote: value.styleNote }).ok;
  const swatch = (hex: string | null, label: string) => {
    const selected = value.primaryColor === hex && (hex !== null || value.customText.trim() === '');
    return (
      <ButtonBase
        key={label} role="radio" aria-checked={selected} aria-label={hex ? `${label}（${hex}）` : label} title={hex ?? label}
        onClick={() => onChange({ ...value, primaryColor: hex, customText: '' })}
        sx={{ minWidth: 44, minHeight: 44, px: hex ? 0 : 1.25, borderRadius: 2, border: `2px solid ${selected ? c.ink : c.border}`, bgcolor: hex ?? c.bgSubtle, fontSize: 12, fontWeight: 700, color: c.inkSoft }}
      >
        {hex
          ? (selected
            ? <Box component="span" aria-hidden sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: c.surface, color: c.ink, border: `1px solid ${c.borderStrong}`, display: 'grid', placeItems: 'center' }}><Check size={14} strokeWidth={3} /></Box>
            : null)
          : label}
      </ButtonBase>
    );
  };
  return (
    <Box sx={{ mt: 1.5 }}>
      <Typography component="div" sx={{ fontWeight: 700, fontSize: 13, mb: 0.75 }}>主の色（その場で選べます）</Typography>
      <Stack direction="row" role="radiogroup" aria-label="主の色" flexWrap="wrap" useFlexGap spacing={0.75}>
        {PRESENT_PRIMARY_SWATCHES.map((sw) => swatch(sw.hex, sw.label))}
        {swatch(null, '指定なし')}
      </Stack>
      <TextField
        size="small" value={value.customText} placeholder="その他の色（例：#4FB3E8）" error={customBad} helperText={customBad ? '#RRGGBB の形で入力してください' : ' '}
        onChange={(e) => { const t = e.target.value; const h = customHexOf(t); onChange({ ...value, customText: t, primaryColor: h ?? (t.trim() ? value.primaryColor : null) }); }}
        inputProps={{ maxLength: 7, 'aria-label': 'その他の色（#RRGGBB）' }} sx={{ mt: 1, width: 220 }}
      />
      <Box aria-label="3案の配色の見本" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {set
          && set.palettes.map((p, i) => (
            <Box key={i} title={`案${i + 1}：背景 ${p.background}・文字 ${p.text}・主 ${p.primary}・差し色 ${p.accent}`}
              sx={{ display: 'flex', alignItems: 'center', gap: 0.75, px: 1, py: 0.5, borderRadius: 2, bgcolor: p.background, color: p.text, border: `1px solid ${c.border}`, fontSize: 12, fontWeight: 700 }}>
              案{i + 1} {VARIANT_MOOD_LABEL[i]}
              <Box component="span" aria-hidden sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: p.primary }} />
              <Box component="span" aria-hidden sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: p.accent }} />
            </Box>
          ))}
      </Box>
      {note && <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: c.muted }}>{note}</Typography>}
      <TextField
        size="small" fullWidth value={value.styleNote} onChange={(e) => onChange({ ...value, styleNote: e.target.value.replace(/[\r\n]/g, ' ') })}
        placeholder="スタイルの補足（例：背景は青空のように）" error={noteBad}
        helperText={noteBad ? '使えない文字が含まれているか、長すぎます' : '案1 だけに反映します（80字まで）。名前・連絡先は書かない'}
        inputProps={{ maxLength: PRESENT_DESIGN_LIMITS.styleNoteMax, 'aria-label': 'スタイルの補足（案1 だけ）' }} sx={{ mt: 1.5 }}
      />
    </Box>
  );
}

/* ② ヒアリング（AC2）。要件 5 問 + デザイン 5 問。2026-12-08: AI による今のページの分析結果（気づき）は画面に出さない（分析の結果に関係なく答えられる） */
export function HearingStep({ run, beforeHtml, pageUrl, answers, onChange, design, onDesignChange, free, canSubmit, busy, onSubmit, error }: {
  run: PresentRunView; beforeHtml: string | null; pageUrl?: string | null; answers: PresentAnswers; onChange: (a: PresentAnswers) => void;
  /** 1208 U4: d2 の主の色とスタイルの補足（無ければ出さない） */
  design?: DesignPickForm; onDesignChange?: (d: DesignPickForm) => void;
  /** 0.66.0: 自由設計（自由記述＋写真）。無ければ列を出さない（戻すときは渡さない） */
  free?: FreeDesignState;
  canSubmit: boolean; busy: boolean; onSubmit: () => void; error: ReactNode;
}) {
  // 0.63.0: 新設は r2・d2 の文言と選択肢が違う（契約の presentQuestionsFor）。左側は参考サイトと追加情報（AC10。気づきは出さない）
  const kind = presentRunKind(run);
  const missing = missingRequired(answers, kind);
  // 部品（<Q />）にすると描画のたびに作り直されて入力のフォーカスが外れるので、関数として呼ぶ
  const renderQ = (q: PresentQuestion) => (
    <Box key={q.id}>
      <Typography component="div" sx={{ fontWeight: 700, fontSize: 14, mb: 0.75 }}>{q.text}</Typography>
      {q.kind !== 'text' && <ChipSelect label={q.text} options={q.options.map((o) => o.label)} value={choiceLabels(answers, q)} multiple={q.kind === 'multi'} onChange={(v) => onChange(setChoices(answers, q, v))} />}
      <TextField
        size="small" fullWidth value={answers[q.id]?.text ?? ''} onChange={(e) => onChange(setFreeText(answers, q, e.target.value))} placeholder={q.freeTextHint}
        inputProps={{ maxLength: PRESENT_TEXT_LIMITS.answerFreeText, 'aria-label': `${q.text}（自由記述）` }} sx={{ mt: q.kind === 'text' ? 0 : 1 }} multiline={q.kind === 'text'} minRows={q.kind === 'text' ? 2 : 1}
      />
      {showNoStyleNote(q, run) && <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: c.muted }}>{PRESENT_D2_NO_STYLE_NOTE}</Typography>}
      {q.id === 'd2-color' && design && onDesignChange && <DesignPicker run={run} answers={answers} value={design} onChange={onDesignChange} />}
    </Box>
  );
  return (
    <SlideFrame eyebrow="② ヒアリング" title="10の質問で、要件とデザインの方向を決めます">
      {/* 0.69.1: md 以上は 要件｜デザイン の 2 列・自由設計は下に全幅。xs は縦積み（要件→デザイン→自由設計） */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2.5 }}>
        <Surface padding={{ xs: 2, md: 2.5 }} sx={{ gridColumn: { md: '1 / -1' } }}>
          {kind === 'new' ? (
            <>
              <Typography sx={{ fontWeight: 700, minWidth: 0, mb: 1 }} noWrap>{newSiteTitle(run.newSite)}</Typography>
              <NewSiteSummary run={run} />
            </>
          ) : (
            <>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <Typography sx={{ fontWeight: 700, minWidth: 0 }} noWrap>現在のページ{run.targetHost ? `（${run.targetHost}）` : ''}</Typography>
                <OpenPageButton url={pageUrl} />
              </Stack>
              {/* 2026-12-08 ユーザー決定: 今のページの表示を約 1.5 倍の高さに（240/320 → 360/480） */}
              <BeforeView run={run} beforeHtml={beforeHtml} height={{ xs: 360, md: 480 }} />
            </>
          )}
        </Surface>
        <Surface padding={{ xs: 2, md: 2.5 }}>
          <Typography variant="overline" sx={{ display: 'block', mb: 1 }}>要件</Typography>
          <Stack spacing={2.5}>{questionsOf('requirements', kind).map(renderQ)}</Stack>
        </Surface>
        <Surface padding={{ xs: 2, md: 2.5 }}>
          <Typography variant="overline" sx={{ display: 'block', mb: 1 }}>デザイン</Typography>
          <Stack spacing={2.5}>{questionsOf('design', kind).map(renderQ)}</Stack>
        </Surface>
        {free && (
          <Surface padding={{ xs: 2, md: 2.5 }} sx={{ gridColumn: { md: '1 / -1' } }}>
            <Typography variant="overline" sx={{ display: 'block', mb: 1 }}>自由設計</Typography>
            <FreeDesignPanel free={free} disabled={busy} />
          </Surface>
        )}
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
/** 画像の表示に要る案の項目（PC 案・スマホ案で共通） */
type ShotDoc = Pick<PresentVariantDoc, 'status' | 'screenshot'>;

function ShotPlaceholder({ v }: { v: ShotDoc | undefined }) {
  const text = v?.status === 'failed' ? '作成できませんでした' : v?.status === 'ready' && !v.screenshot ? LIVE_TEXT.noShot : LIVE_TEXT.notReady;
  return <Box sx={{ height: '100%', display: 'grid', placeItems: 'center', bgcolor: c.bgSubtle, color: c.muted, fontSize: 13 }}>{text}</Box>;
}

/** 全体表示（縦に長いページはスクロールで見る） */
function ShotView({ v, shot, title, maxWidth }: { v: ShotDoc | undefined; shot: string | null; title: string; maxWidth?: number }) {
  if (!shot) return <ShotPlaceholder v={v} />;
  return (
    <Box tabIndex={0} aria-label={`${title}（スクロールできます）`} sx={{ height: '100%', overflowY: 'auto', bgcolor: '#fff' }}>
      <Box component="img" src={shot} alt={title} sx={{ width: '100%', maxWidth, mx: 'auto', height: 'auto', display: 'block' }} />
    </Box>
  );
}

/** 0.58.0: After の材料（run.beforeImages・Before HTML・描画幅）。どれか欠けても afterSrcDoc が null を返し、スクリーンショット表示になる */
export interface AfterParts {
  beforeHtml: string | null;
  beforeImages: unknown;
  device: 'mobile' | 'desktop';
  /** 0.66.0: お客様の写真（run.photos ＋ 画面が読み込んだ画像 photoSrcs。無ければ null。新設でも写真があれば After を組み立てる） */
  photos: AfterPhotos | null;
}

export const afterPartsOf = (run: Pick<PresentRunView, 'beforeImages' | 'brief' | 'photos' | 'photoSrcs'>, beforeHtml: string | null): AfterParts => ({
  beforeHtml, beforeImages: run.beforeImages ?? null, device: run.brief?.device === 'mobile' ? 'mobile' : 'desktop', photos: afterPhotosOf(run.photos, run.photoSrcs),
});

/** 表示する案だけ組み立てる（画像を埋めた HTML は数 MB になりうる。§4 画面のメモリ）。beforeImages は購読のたびに別の配列になるので中身で比べる */
function useAfterView(v: Pick<PresentVariantDoc, 'afterHtml'> | undefined, parts: AfterParts | undefined): AfterView | null {
  const afterHtml = v?.afterHtml;
  const beforeHtml = parts?.beforeHtml ?? null;
  const imagesKey = JSON.stringify(parts?.beforeImages ?? null);
  // 写真は src が数 MB になりうるので、ID と長さの鍵で比べる（中身が変われば長さか ID が変わる）
  const photos = parts?.photos ?? null;
  const photosKey = afterPhotosKey(photos);
  return useMemo(() => shownAfterView(afterSrcDoc(afterHtml, beforeHtml, parts?.beforeImages, photos)), [afterHtml, beforeHtml, imagesKey, photosKey]);
}

/**
 * After の HTML を実際に組み立てられる案の番号（afterSrcDoc が null でない案）。材料が欠けた・中身が検査に通らない案は入れない。
 * 組み立てた HTML は持たずに捨てる（数 MB になりうる。表示する案は useAfterView が別に持つ）。材料が変わったときだけ数え直す
 */
function useAfterViewable(variants: PresentVariantDoc[], parts: AfterParts | undefined): ReadonlySet<PresentVariantIndex> {
  const beforeHtml = parts?.beforeHtml ?? null;
  const imagesKey = JSON.stringify(parts?.beforeImages ?? null);
  const photos = parts?.photos ?? null;
  const photosKey = afterPhotosKey(photos);
  // 案は 3 つまで（番号で固定の長さにする。文字列は値で比べられる）
  const [h0, h1, h2] = ([0, 1, 2] as const).map((i) => variants.find((x) => x.index === i)?.afterHtml ?? null);
  const hasParts = !!parts;
  return useMemo(() => {
    const out = new Set<PresentVariantIndex>();
    if (!hasParts) return out;
    const images = JSON.parse(imagesKey) as unknown;
    ([h0, h1, h2] as const).forEach((h, i) => {
      if (hasAfterParts(h, beforeHtml, images, photos) && shownAfterView(afterSrcDoc(h, beforeHtml, images, photos)) !== null) out.add(i as PresentVariantIndex);
    });
    return out;
  }, [h0, h1, h2, beforeHtml, imagesKey, photosKey, hasParts]);
}

/** その案を出せるか（スクリーンショットか、実際に組み立てられる After の HTML がある）。全画面が空にならないように、材料の有無ではなく組み立ての結果で決める */
const canShowAfter = (i: PresentVariantIndex, shot: string | null | undefined, afterViewable: ReadonlySet<PresentVariantIndex>): boolean =>
  !!shot || afterViewable.has(i);

/**
 * After の本体。組み立てられて画像を 1 枚以上入れられれば（shownAfterView）今のサイトの画像を入れた HTML の iframe（sandbox="" ＋ PRESENT_AFTER_CSP）、作れなければ今までのスクリーンショット。
 * 0.59.0: 「今のサイトの画像 ⇔ 元のデザイン」の切り替えはなくした（2026-12-04 ユーザー指示）
 */
function AfterDesign({ v, shot, title, view, device, agentId }: {
  v: ShotDoc | undefined; shot: string | null; title: string; view: AfterView | null; device: AfterParts['device'];
  /** AI アバター（avatarIdOf を通した値）。見えている 1 枠にだけ渡す（P-8）。案・端末幅が変わったら枠ごと作り直す（key） */
  agentId?: string | null;
}) {
  // 描画のたびに数 MB の html を走査しない（CR r2 Minor）。hooks は条件分岐より前
  // 0.68.2: HTML の After が無く（Gemini 案など）スクリーンショット表示のときも、アバターがあれば画像を包んだ HTML を枠へ渡す
  const shotHtml = useShotAvatarHtml(shot, !!agentId && !view, title);
  const html = view?.html ?? shotHtml;
  const frameKey = useMemo(() => (html ? avatarFrameKey(agentId, title, device, html) : undefined), [agentId, title, device, html]);
  if (html) {
    return (
      <LiveFrame kind="after" html={html} title={`${title}（${AFTER_TEXT.site}）`} fixedWidth={device === 'mobile' ? AFTER_MOBILE_WIDTH : undefined} agentId={agentId} key={frameKey} />
    );
  }
  return <ShotView v={v} shot={shot} title={title} maxWidth={device === 'mobile' ? AFTER_MOBILE_WIDTH : undefined} />;
}

/**
 * 0.66.0 PC / スマホの切り替え（brief.device が both のときだけ出す。既定は PC＝先にできる）。
 * 押した値は After の枠と全画面で共通。選び直しは無い（exclusive で null を返したときは変えない）
 */
function DeviceToggle({ value, onChange, mobileState }: { value: AfterDevice; onChange: (d: AfterDevice) => void; mobileState: ReturnType<typeof mobileViewState> }) {
  return (
    <ToggleButtonGroup
      size="small" exclusive value={value} aria-label="After の表示（PC／スマホ）"
      onChange={(_, d: AfterDevice | null) => { if (d) onChange(d); }}
      sx={{ '& .MuiToggleButton-root': { minHeight: 36, px: 1.25, gap: 0.5, fontWeight: 600, textTransform: 'none' } }}
    >
      <ToggleButton value="desktop" aria-label="PC の表示"><Monitor size={14} aria-hidden />{AFTER_DEVICE_LABEL.desktop}</ToggleButton>
      <ToggleButton value="mobile" aria-label={`スマホの表示${mobileState === 'pending' ? '（作成中）' : mobileState === 'failed' ? '（失敗）' : ''}`}>
        {mobileState === 'pending' ? <CircularProgress size={12} color="inherit" aria-hidden /> : <Smartphone size={14} aria-hidden />}{AFTER_DEVICE_LABEL.mobile}
      </ToggleButton>
    </ToggleButtonGroup>
  );
}

/**
 * 0.66.0 スマホ版の After（390px）。できていれば PC 案と同じ組み立て（同じ写真・同じ画像）の HTML、無ければスクリーンショット。
 * 作成中は「スマホ版を作成中…」（購読で ready になれば切り替わる。PC 案は見られる）、失敗は文言＋作り直し（retry('variants')＝失敗したスマホ案も積み直す）
 */
function MobileAfter({ m, shot, title, view, agentId, canRetry, onRetry }: {
  m: PresentMobileDoc | undefined; shot: string | null; title: string; view: AfterView | null; agentId?: string | null; canRetry: boolean; onRetry?: () => void;
}) {
  const state = mobileViewState(m);
  if (state === 'ready') return <AfterDesign v={m} shot={shot} title={`${title}（スマホ）`} view={view} device="mobile" agentId={agentId} />;
  return (
    <Stack role="status" spacing={1.5} alignItems="center" justifyContent="center" sx={{ height: '100%', bgcolor: c.bgSubtle, color: c.muted, px: 2, textAlign: 'center' }}>
      {state === 'pending' ? (
        <>
          <CircularProgress size={24} aria-hidden />
          <Typography variant="body2">{MOBILE_TEXT.pending}</Typography>
        </>
      ) : (
        <>
          <Typography variant="body2" sx={{ color: c.dangerInk, fontWeight: 600 }}>{MOBILE_TEXT.failed}</Typography>
          {m?.errorCode && <Typography variant="caption">{liveErrorMessage(m.errorCode)}</Typography>}
          {onRetry && <Button size="small" startIcon={<RefreshCw size={14} />} onClick={onRetry} disabled={!canRetry}>{MOBILE_TEXT.retry}</Button>}
        </>
      )}
    </Stack>
  );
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
 * 案1/案2/案3 のカード（0.60.0 C1。UI r1 M4。0.71.0: サムネイル・PLAN 番号・役割名つきのカードに）: 順と位置は固定。
 * 押せない案も「案2 作成中」「案2 失敗」の文字で出す（地に対して 3:1 以上の色）。選んでいる案に aria-pressed="true"。
 * サムネイルは PC の screenshot（shots）。無ければ枠と案の名前。ボタンの中は span だけ（div を入れない）
 */
function VariantButtons({ summary, chosen, onChoose, shots }: { summary: Pick<VariantSummary, 'ready' | 'failed'>; chosen: PresentVariantIndex | null; onChoose: (i: PresentVariantIndex) => void; shots?: Partial<Record<PresentVariantIndex, string | null>> }) {
  return (
    <Box role="group" aria-label="比べる案" sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: { xs: 1, md: 1.5 }, maxWidth: 760 }}>
      {VARIANT_ORDER.map((i) => {
        const state = variantButtonState(i, summary);
        const ok = state === 'ready';
        const on = ok && chosen === i;
        const thumb = shots?.[i] ?? null;
        const label = variantButtonLabel(i, state);
        return (
          <ButtonBase
            key={i} aria-pressed={on} disabled={!ok} onClick={() => ok && onChoose(i)} data-label={label}
            sx={{
              display: 'flex', flexDirection: 'column', alignItems: 'stretch', textAlign: 'left', gap: 0.75, p: 1, minHeight: 44, borderRadius: '16px', fontSize: 14, fontWeight: 600,
              border: `1px solid ${on ? c.primary : c.border}`,
              bgcolor: on ? c.primarySoft : ok ? c.surface : c.bgSubtle,
              color: on ? c.primary : state === 'failed' ? c.dangerInk : ok ? c.inkSoft : c.muted,
              boxShadow: on ? `0 0 0 3px ${c.primarySoft}` : 'none',
              transition: `all .16s ${tokens.motion.easeCss}`,
              '&:hover': ok ? { borderColor: on ? c.primary : c.borderStrong } : undefined,
            }}
          >
            <Box component="span" sx={{ display: 'grid', placeItems: 'center', width: '100%', aspectRatio: '16 / 10', borderRadius: '10px', overflow: 'hidden', bgcolor: c.bgSubtle, border: `1px solid ${c.border}`, fontSize: 12, color: c.muted }}>
              {thumb
                ? <Box component="img" src={thumb} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', display: 'block' }} />
                : <Box component="span" sx={{ px: 0.5, textAlign: 'center' }}>{state === 'pending' ? <CircularProgress size={14} color="inherit" aria-hidden /> : `案${i + 1}`}</Box>}
            </Box>
            <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.75, px: 0.5, flexWrap: 'wrap' }}>
              {on && <Check size={14} strokeWidth={3} aria-hidden />}
              <Box component="span" sx={{ fontSize: 11, letterSpacing: '0.08em', color: 'inherit', opacity: 0.8 }}>PLAN 0{i + 1}</Box>
              <Box component="span">{VARIANT_MOOD_LABEL[i]}</Box>
            </Box>
            <Box component="span" sx={{ px: 0.5, pb: 0.25, fontSize: 13 }}>{label}</Box>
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

/** ④ の PDF と削除（2026-12-08 ユーザー決定: PDF の段をなくし、ビフォーアフターから直接ダウンロードする。AC6・AC7・AC18） */
export interface BeforeAfterPdfProps {
  busy: boolean; done: boolean; error: boolean; errorMessage: string; canCall: boolean;
  onPdf: () => void; onDelete: () => void;
}

/** AI アバターの設定（IMPL_PLAN_SITE_AVATAR U5。作った管理者の画面だけ渡す。無ければボタンは出さない） */
export interface BeforeAfterAvatarProps {
  canCall: boolean;
  onSave: (publicId: string | null) => Promise<void>;
}

/** 比較ステージの表示（0.71.0）: 左右（既定）／スライダー（PC・リニューアルだけ）／新デザインのみ */
type CompareMode = 'side' | 'slider' | 'after';

/* ④ デザインのご提案（AC5。デモの BeforeAfter の見た目）。0.60.0 C1: 3 案の一覧の段の代わりに、ここで案1/2/3 を選ぶ。
   2026-12-08: 「PDFをダウンロード」はこの段に置き、「次へ」はおわりにへ（PDF の段はなくした）。2026-12-10: 「次へ」をやめ、主ボタンは「スライドに戻る」（おわりには削除の後だけ）。
   0.71.0 showcase: 3 案のカード → AI デザイナーのコメント（常時）→ 比較ツールバー → 比較ステージ → 改善ポイント（ホットスポット）。部品は ./showcase/ */
export function BeforeAfterStep({ run, beforeHtml, pageUrl, variants, shots, chosen, ready, onChoose, onSlides, canRetry = false, onRetryVariants, pdf, avatar, mobiles, mobileShots }: {
  run: PresentRunView; beforeHtml: string | null; variants: PresentVariantDoc[]; shots: Partial<Record<PresentVariantIndex, string | null>>;
  /** 0.66.0: スマホ案と画像（brief.device が both のときだけ。無ければ PC だけ＝今までどおり） */
  mobiles?: PresentMobileDoc[];
  mobileShots?: Partial<Record<PresentVariantIndex, string | null>>;
  chosen: PresentVariantIndex | null; ready: PresentVariantIndex[]; onChoose: (i: PresentVariantIndex) => void;
  /** 2026-12-09: スライド「④ 制作 — サイト構成」へ戻る。2026-12-10: この段の主ボタン（必須） */
  onSlides: () => void;
  /** 0.57.4: 今のページの URL（「ページを開く」。この画面で入力した run だけ） */
  pageUrl?: string | null;
  /** 0.60.0: 失敗した案の作り直し（④ の段から移した。無ければ作り直しの行は出さない） */
  canRetry?: boolean;
  onRetryVariants?: () => void;
  /** 2026-12-08: PDF のダウンロードと提案データの削除（無ければ出さない） */
  pdf?: BeforeAfterPdfProps;
  /** AI アバターの設定（無ければボタンなし） */
  avatar?: BeforeAfterAvatarProps;
}) {
  const v = variants.find((x) => x.index === chosen);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  // 0.71.0: 比較の表示・選んでいる改善ポイントの番号・プレゼンモード
  const [mode, setMode] = useState<CompareMode>('side');
  const [selected, setSelected] = useState<number | null>(null);
  const [theater, setTheater] = useState(false);
  // 描画時に再検査した紐づけ（V-04）。見えている 1 枠にだけ渡す（P-8: 全画面・プレゼンを開いている間はそちら、閉じていればインライン）
  const avatarId = avatarIdOf(run);
  // PDF ができたら削除の確認を開く（AC7。0.68.0: 既定は「残しておく」。削除は押したときだけ）
  const pdfDone = pdf?.done ?? false;
  useEffect(() => { if (pdfDone) setConfirmOpen(true); }, [pdfDone]);
  const h = { xs: 360, md: 520 };
  const summary = useMemo(() => summarizeVariants(variants), [variants]);
  // 全画面（0.57.3）: 'before' か案の番号。After は前後の案へ動ける（選んでいる案は変えない）
  const [full, setFull] = useState<'before' | PresentVariantIndex | null>(null);
  // 0.58.0: After は今のサイトの画像を入れた HTML（作れれば）。作れない案は Stitch のスクリーンショット（0.59.0: 切り替えはなし）
  const after = afterPartsOf(run, beforeHtml);
  const shot = chosen === null ? null : shots[chosen] ?? null;
  // 0.66.0 PC / スマホ（切り替えが出ないときは常に PC）。組み立てるのは見えている端末の案だけ（数 MB になりうる）
  const toggleShown = showDeviceToggle(run.brief, mobiles);
  const [deviceSel, setDeviceSel] = useState<AfterDevice>('desktop');
  const device = afterDeviceFor(deviceSel, toggleShown);
  const isMobile = device === 'mobile';
  const m = mobileAt(mobiles, chosen);
  const mShot = chosen === null ? null : mobileShots?.[chosen] ?? null;
  const mViewPlain = useAfterView(isMobile ? m : undefined, after);
  const viewPlain = useAfterView(isMobile ? undefined : v, after);
  const afterViewable = useAfterViewable(variants, after);
  const showable = (i: PresentVariantIndex) => canShowAfter(i, shots[i], afterViewable);
  // 全画面の前後は案ボタンと同じ順（案1→2→3。UI r1 M4）
  const viewable = VARIANT_ORDER.filter((i) => ready.includes(i) && showable(i));
  const fullShot = typeof full === 'number' ? shots[full] ?? null : null;
  const fullV = typeof full === 'number' ? variants.find((x) => x.index === full) : undefined;
  const fullOwn = useAfterView(full === chosen || isMobile ? undefined : fullV, after);
  const fullM = typeof full === 'number' ? mobileAt(mobiles, full) : undefined;
  const fullMOwn = useAfterView(full === chosen || !isMobile ? undefined : fullM, after);
  const fullMShot = typeof full === 'number' ? mobileShots?.[full] ?? null : null;
  // スマホ版の全画面は、できていて出せるもの（HTML か画像）があるときだけ
  const mobileShowable = mobileViewState(m) === 'ready' && (!!mViewPlain || !!mShot);
  const deviceToggle = toggleShown ? <DeviceToggle value={device} onChange={setDeviceSel} mobileState={mobileViewState(m)} /> : null;
  const retryMobile = onRetryVariants;
  const step = typeof full === 'number' && viewable.length > 1 ? (dir: 1 | -1) => setFull((cur) => (typeof cur === 'number' ? cycleIndex(viewable, cur, dir) : cur)) : null;
  const directions = cleanDirections(run.brief?.directions);
  const direction = chosen === null ? '' : directions[chosen] ?? '';
  // 0.63.0 新設: Before の枠は参考サイトの一覧（After は Before の画像が無いのでスクリーンショット表示＝afterSrcDoc が null）
  const isNew = presentRunKind(run) === 'new';
  // 2026-12-10: 選んでいる案の「改善ポイント」（AI を呼ばない。run の保存済みの値だけで組む）。0.71.0: afterHtml に data-hs があればそれを番号つきで（無ければこれを番号つきで）
  const points = useMemo(() => (chosen === null ? [] : improvementPoints(run, chosen)), [run, chosen]);
  const spots = hotspotsOf((isMobile ? m : v)?.afterHtml);
  const showPoints = useMemo(() => showPointsOf(spots, points), [spots, points]);
  const hasMarks = spots.length > 0;
  // 案・端末が変わったら選択を戻す
  useEffect(() => { setSelected(null); }, [chosen, isMobile]);
  // After の中の番号（afterSrcDoc の後に style を足す）。アバターの枠は選択なしの固定版（選択で枠を作り直さない＝R1）
  const styled = (vw: AfterView | null, sel: number | null): AfterView | null => (vw && hasMarks ? { ...vw, html: injectHotspotStyle(vw.html, sel, true, PRESENT_AFTER_LIMITS.srcdocBytes) } : vw);
  const inlineSel = avatarId ? null : selected;
  const view = useMemo(() => styled(viewPlain, inlineSel), [viewPlain, inlineSel, hasMarks]); // eslint-disable-line react-hooks/exhaustive-deps
  const mView = useMemo(() => styled(mViewPlain, inlineSel), [mViewPlain, inlineSel, hasMarks]); // eslint-disable-line react-hooks/exhaustive-deps
  const viewFixed = useMemo(() => styled(viewPlain, null), [viewPlain, hasMarks]); // eslint-disable-line react-hooks/exhaustive-deps
  const mViewFixed = useMemo(() => styled(mViewPlain, null), [mViewPlain, hasMarks]); // eslint-disable-line react-hooks/exhaustive-deps
  const fullView = full === chosen ? viewFixed : fullOwn;
  const fullMView = full === chosen ? mViewFixed : fullMOwn;
  // 2026-12-15: 選んでいる案の「なぜこのデザインにしたか」（brief.rationales）。rationales の無い前の run は directions の文になるが、
  // それは見出しの下（lead）に既に出ているのでコメント欄は出さない（12-08 決定「説明は 1 回だけ」）。0.71.0: コメント欄は枠の外で常時表示
  const whyOf = rationaleOf(run.brief, chosen);
  const why = whyOf && !whyOf.fromDirection ? whyOf : null;
  const beforeTitle = isNew ? `参考サイト（${runLabel(run)}）` : `Before：現在のページ${run.targetHost ? `（${run.targetHost}）` : ''}`;
  // スライダー（R7）: PC・リニューアル・Before が LiveFrame の HTML・After が view.html のときだけ
  const canSlider = !isNew && !isMobile && !!beforeHtml && !!view;
  const effMode: CompareMode = mode === 'slider' && !canSlider ? 'side' : mode;
  const afterTitle = chosen === null ? 'After' : `案${chosen + 1}`;
  // プレゼンのシーン（データが無いシーンは飛ばす）
  const afterHtmlPlain = (isMobile ? mViewPlain : viewPlain)?.html ?? null;
  const afterShotNow = isMobile ? mShot : shot;
  const scenes = useMemo(
    () => buildScenes({ hasBefore: !!beforeHtml || !!run.outline || isNew, hasAfter: !!afterHtmlPlain || !!afterShotNow, concept: why?.text ?? null, points: showPoints }),
    [beforeHtml, run.outline, isNew, afterHtmlPlain, afterShotNow, why?.text, showPoints],
  );
  const fullBtn = (label: string, onClick: () => void, disabled = false) => (
    <Button size="small" variant="outlined" startIcon={<Maximize2 size={14} />} onClick={onClick} disabled={disabled} aria-label={label}>全画面</Button>
  );
  const pending = !!v && (v.status === 'queued' || v.status === 'generating');
  const afterPanel = (
    <Box sx={{ p: 2.5, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.primary}` }}>
      <Box sx={{ flexShrink: 0 }}><StatusPill tone="primary">After：{chosen === null ? '案' : `案${chosen + 1}`}{isMobile ? '（スマホ）' : ''}</StatusPill></Box>
      <Box sx={{ mt: 2, height: h, borderRadius: 3, overflow: 'hidden', border: `1px solid ${c.border}` }}>
        {isMobile
          ? <MobileAfter m={m} shot={mShot} title={afterTitle} view={mView} agentId={typeof full === 'number' ? null : avatarId} canRetry={canRetry} onRetry={retryMobile} />
          : <AfterDesign v={v} shot={shot} title={afterTitle} view={view} device={after.device} agentId={typeof full === 'number' ? null : avatarId} />}
      </Box>
    </Box>
  );
  const beforePanel = (
    <Box sx={{ p: 2.5, borderRadius: 4, bgcolor: c.bgSubtle, border: `1px solid ${c.border}` }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <StatusPill tone="neutral">{isNew ? '参考サイト' : 'Before：現在のページ'}</StatusPill>
        {!(isNew && why) && fullBtn(isNew ? '参考サイトを全画面で見る' : '今のページを全画面で見る', () => setFull('before'))}
      </Stack>
      {pageUrl && !isNew && (
        <Stack direction="row" alignItems="center" sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
          <OpenPageButton url={pageUrl} />
        </Stack>
      )}
      <Box sx={{ mt: 2 }}>{isNew ? <NewSiteSummary run={run} height={h} /> : <BeforeView run={run} beforeHtml={beforeHtml} height={h} />}</Box>
    </Box>
  );
  return (
    <SlideFrame
      eyebrow="④ デザインのご提案" title={isNew ? '参考サイトと、新しいデザインを並べて' : '今のページと、新しいデザインを並べて'}
      // 2026-12-08 ユーザー決定: 選んでいる案の説明は見出しのすぐ下に大きめで全文（案1/2/3 で切り替わる。After の枠の中には出さない）
      lead={direction ? <Box component="span" data-testid="ba-direction" sx={{ display: 'block', color: c.ink, fontSize: { xs: 17, md: 21 }, fontWeight: 500, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{direction}</Box> : undefined}
    >
      <Box sx={{ mb: 2 }}>
        <VariantButtons summary={{ ready, failed: summary.failed }} chosen={chosen} onChoose={onChoose} shots={shots} />
        {pdf?.error && <Box sx={{ mt: 1.5 }}><ErrorBanner code="pdf-failed" message={pdf.errorMessage}><Button variant="contained" onClick={pdf.onPdf} disabled={pdf.busy}>もう一度</Button></ErrorBanner></Box>}
        {onRetryVariants && <VariantRetryRow variants={variants} summary={summary} canRetry={canRetry} onRetryVariants={onRetryVariants} />}
        <Typography variant="caption" sx={{ display: 'block', mt: 1, color: c.muted }}>{LIVE_TEXT.remakeNote}</Typography>
      </Box>
      {/* AI デザイナーのコメント（0.71.0: 枠の外で常時表示。rationales がある run だけ。作成中の案は「作成中」） */}
      {chosen !== null && why && (pending
        ? <Typography role="status" data-testid="ba-why-pending" variant="body2" sx={{ mb: 2, color: c.muted }}>案{chosen + 1}のコメントは作成中です</Typography>
        : <Box sx={{ mb: 2.5, p: 2, borderRadius: 4, bgcolor: c.bgSubtle, border: `1px solid ${c.border}` }}><DesignerNote key={chosen} index={chosen} text={why.text} /></Box>)}
      <Stack direction="row" alignItems="center" data-testid="ba-toolbar" sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <ToggleButtonGroup
          size="small" exclusive value={effMode} aria-label="比較の表示"
          onChange={(_, next: CompareMode | null) => { if (next) setMode(next); }}
          sx={{ '& .MuiToggleButton-root': { minHeight: 36, px: 1.25, fontWeight: 600, textTransform: 'none' } }}
        >
          <ToggleButton value="side" aria-label="左右に並べる">左右</ToggleButton>
          <ToggleButton value="slider" disabled={!canSlider} aria-label={canSlider ? 'スライダーで比べる' : 'スライダー（PC のリニューアルだけ）'}>スライダー</ToggleButton>
          <ToggleButton value="after" aria-label="新デザインだけ見る">新デザインのみ</ToggleButton>
        </ToggleButtonGroup>
        {deviceToggle}
        {avatar && <Button size="small" variant="outlined" onClick={() => setAvatarOpen(true)} aria-label="AI アバターの設定">AI アバター{avatarId ? '（設定済み）' : ''}</Button>}
        {!isMobile && v && summary.ready.includes(v.index) && <CheckMemo key={v.index} v={v} />}
        {fullBtn('新しいデザインを全画面で見る', () => setFull(chosen), chosen === null || (isMobile ? !mobileShowable : !showable(chosen)))}
        <Button size="small" variant="contained" startIcon={<Play size={14} />} onClick={() => setTheater(true)} disabled={chosen === null || scenes.length === 0} aria-label="プレゼンモードで見る">プレゼン</Button>
        <Box sx={{ flex: 1 }} />
        {pdf && (
          <Button
            variant="outlined" startIcon={pdf.busy ? <CircularProgress size={16} color="inherit" /> : <Download size={18} />}
            onClick={pdf.onPdf} disabled={pdf.busy || ready.length === 0} sx={{ minHeight: 44 }}
          >PDFをダウンロード</Button>
        )}
      </Stack>
      {/* 比較ステージ（プレゼンを開いている間は空にして、見えている枠を 1 つにする＝P-8） */}
      {theater ? <Box sx={{ height: h }} /> : effMode === 'slider' && canSlider && beforeHtml && view ? (
        <Box sx={{ p: 2.5, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.primary}` }}>
          <Stack direction="row" spacing={1} alignItems="center"><StatusPill tone="neutral">Before</StatusPill><StatusPill tone="primary">After：{afterTitle}</StatusPill></Stack>
          <Box sx={{ mt: 2 }}><CompareSlider beforeHtml={beforeHtml} afterHtml={view.html} agentId={avatarId} height={h} afterTitle={afterTitle} /></Box>
        </Box>
      ) : effMode === 'after' ? afterPanel : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '2fr 3fr' }, gap: 2.5 }}>
          {beforePanel}
          {afterPanel}
        </Box>
      )}
      {showPoints.length > 0 && <ImprovementList kind={isNew ? 'new' : 'renewal'} points={showPoints} selected={selected} onSelect={(n) => setSelected((cur) => (cur === n ? null : n))} />}
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mt: 2.5 }}>
        {pdf && (pdf.done
          ? <Button color="error" startIcon={<Trash2 size={18} />} onClick={() => setConfirmOpen(true)} disabled={!pdf.canCall || pdf.busy}>提案データを削除して終了</Button>
          : <Button color="error" onClick={() => setConfirmOpen(true)} disabled={!pdf.canCall || pdf.busy}>保存せず削除</Button>)}
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" size="large" startIcon={<ArrowLeft size={18} />} onClick={onSlides} disabled={pdf?.busy} sx={{ minHeight: 48 }}>スライドに戻る</Button>
      </Stack>
      {avatar && <AvatarDialog open={avatarOpen} current={avatarId} canCall={avatar.canCall} onClose={() => setAvatarOpen(false)} onSave={avatar.onSave} />}
      {pdf && <DeleteDialog open={confirmOpen} pdfDone={pdfDone} busy={pdf.busy} onClose={() => setConfirmOpen(false)} onDelete={() => { setConfirmOpen(false); pdf.onDelete(); }} />}
      <FullView open={full === 'before' || (typeof full === 'number' && (isMobile || showable(full)))} title={full === 'before' ? beforeTitle : `After：案${(typeof full === 'number' ? full : 0) + 1}${isMobile ? '（スマホ）' : ''}${typeof full === 'number' && directions[full] ? `：${directions[full]}` : ''}`}
        onClose={() => setFull(null)} onPrev={step && (() => step(-1))} onNext={step && (() => step(1))}
        actions={full === 'before' ? (!isNew ? <OpenPageButton url={pageUrl} /> : null) : deviceToggle}>
        {full === 'before' && (isNew ? <NewSiteSummary run={run} height="100%" /> : <BeforeView run={run} beforeHtml={beforeHtml} height="100%" />)}
        {typeof full === 'number' && (isMobile
          ? <MobileAfter key={`m${full}`} m={fullM} shot={fullMShot} title={`案${full + 1}`} view={fullMView} agentId={avatarId} canRetry={canRetry} onRetry={retryMobile} />
          : <AfterDesign key={full} v={fullV} shot={fullShot} title={`案${full + 1}`} view={fullView} device={after.device} agentId={avatarId} />)}
      </FullView>
      {/* プレゼンモード（0.71.0）。開いている間、通常画面の枠は空（アバターは見えている 1 枠だけ＝P-8） */}
      <PresentTheater
        open={theater} onClose={() => setTheater(false)} scenes={scenes} points={showPoints}
        beforeHtml={beforeHtml && !isNew ? beforeHtml : null}
        beforeNode={isNew ? <NewSiteSummary run={run} height="100%" /> : <BeforeView run={run} beforeHtml={beforeHtml} height="100%" />}
        afterHtml={afterHtmlPlain} afterShot={afterShotNow} canSlider={canSlider} device={device} agentId={avatarId} title={afterTitle}
      />
    </SlideFrame>
  );
}

/** 「AI デザイナー」の顔（外部画像・依存なしのインライン SVG。ベレー帽と丸い顔。色はトークン） */
function DesignerAvatar() {
  return (
    <Box component="svg" viewBox="0 0 56 56" aria-hidden sx={{ width: 56, height: 56, flexShrink: 0, display: 'block' }}>
      <circle cx="28" cy="28" r="28" fill={c.primarySoft} />
      <circle cx="28" cy="31" r="14" fill={DESIGNER_SKIN} />
      <path d="M13 24c1-8 8-13 16-13 7 0 13 4 14 10-6-2-12-1-17 1-5 2-9 3-13 2z" fill={c.primary} />
      <circle cx="40" cy="14" r="2.5" fill={c.primary} />
      <circle cx="23" cy="31" r="1.8" fill={c.ink} />
      <circle cx="33" cy="31" r="1.8" fill={c.ink} />
      <path d="M23.5 36.5c2.6 2.4 6.4 2.4 9 0" stroke={c.ink} strokeWidth="1.6" strokeLinecap="round" fill="none" />
      <path d="M17 50c2-5 6-7 11-7s9 2 11 7" fill={c.primary} />
    </Box>
  );
}

/** AI デザイナーの絵の肌の色（tokens に肌色が無い。この絵だけで使う固定の色） */
const DESIGNER_SKIN = '#FBE3D1';

/**
 * ④ の左の枠: 「AI デザイナー」が選んでいる案を「なぜこのデザインにしたか」を吹き出しで話す（2026-12-15 打合せ: お客様が案を決める決め手）。
 * 文は brief.rationales[index]（AI を呼ばない。rationales の無い前の run は吹き出しを出さない＝上の説明と重ねない）。案1/2/3 で切り替わる（key で読み上げ直す）
 */
function DesignerNote({ index, text }: { index: PresentVariantIndex; text: string }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="flex-start" data-testid="ba-why" sx={{ mt: 2 }}>
      <Stack alignItems="center" spacing={0.5} sx={{ flexShrink: 0, width: 64 }}>
        <DesignerAvatar />
        <Typography sx={{ fontSize: 11, fontWeight: 700, color: c.muted, whiteSpace: 'nowrap' }}>AI デザイナー</Typography>
      </Stack>
      <Box
        role="note" aria-live="polite" aria-label={`案${index + 1}：${RATIONALE_TITLE}`}
        sx={{
          position: 'relative', flex: 1, minWidth: 0, p: 1.75, borderRadius: 3, bgcolor: '#fff', border: `1px solid ${c.border}`,
          // 吹き出しのしっぽ（顔の側）
          '&::before': { content: '""', position: 'absolute', left: -7, top: 20, width: 12, height: 12, bgcolor: '#fff', borderLeft: `1px solid ${c.border}`, borderBottom: `1px solid ${c.border}`, transform: 'rotate(45deg)' },
        }}
      >
        <Typography sx={{ fontSize: 12, fontWeight: 700, color: c.primary, letterSpacing: '0.04em' }}>案{index + 1}：{RATIONALE_TITLE}</Typography>
        <Typography sx={{ mt: 0.5, fontSize: { xs: 14, md: 15 }, lineHeight: 1.7, color: c.ink, overflowWrap: 'anywhere' }}>{text}</Typography>
      </Box>
    </Stack>
  );
}

/**
 * 選んでいる案の改善ポイント（番号つき）。0.71.0: After の data-hs 由来（marked）は押すと選択して After の中の同じ番号を強調（aria-pressed）。
 * data-hs の無い案（前の run・gemini/stitch）は improvementPoints を番号つきで出すだけ（After 上の番号なし・押せない）。値は React のテキストで出す
 */
function ImprovementList({ kind, points, selected, onSelect }: { kind: 'renewal' | 'new'; points: ShowPoint[]; selected?: number | null; onSelect?: (n: number) => void }) {
  return (
    <Box data-testid="ba-points" sx={{ mt: 3, mb: 1, maxWidth: 760 }}>
      <Typography component="h3" sx={{ fontSize: 13, fontWeight: 700, color: c.primary, letterSpacing: '0.04em' }}>{improvementTitle(kind)}</Typography>
      <Box component="ol" sx={{ m: 0, mt: 1, p: 0, listStyle: 'none', display: 'grid', gap: 0.75, color: c.ink, fontSize: { xs: 14, md: 15 }, lineHeight: 1.6 }}>
        {points.map((p) => {
          const on = p.marked && selected === p.n;
          const body = (
            <>
              <Box component="span" aria-hidden sx={{ flexShrink: 0, width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700, bgcolor: on ? c.primary : c.primarySoft, color: on ? c.onPrimary : c.primary }}>{p.n}</Box>
              <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Box component="span" sx={{ fontWeight: 700 }}>{p.title}</Box>
                {p.reason && <Box component="span">：{p.reason}</Box>}
              </Box>
            </>
          );
          return (
            <Box component="li" key={p.n} sx={{ m: 0 }}>
              {p.marked && onSelect ? (
                <ButtonBase
                  aria-pressed={on} aria-label={`改善ポイント ${p.n}：${p.title}`} onClick={() => onSelect(p.n)}
                  sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.25, width: '100%', textAlign: 'left', p: 1, minHeight: 44, borderRadius: '12px', border: `1px solid ${on ? c.primary : c.border}`, bgcolor: on ? c.primarySoft : c.surface, font: 'inherit', color: 'inherit' }}
                >{body}</ButtonBase>
              ) : (
                <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.25, p: 1 }}>{body}</Box>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

/** 0.68.0: PDF の後は「残しておく」が既定（主ボタン・初期フォーカス）。削除は押したときだけ。PDF 前の削除はこれまでどおり（やめる＝何も起きない） */
export function DeleteDialogActions({ pdfDone, busy, onClose, onDelete }: { pdfDone: boolean; busy: boolean; onClose: () => void; onDelete: () => void }) {
  return (
    <DialogActions>
      <Button variant={pdfDone ? 'contained' : 'text'} onClick={onClose} autoFocus={pdfDone}>{pdfDone ? LIVE_TEXT.keep : 'やめる'}</Button>
      <Button variant={pdfDone ? 'outlined' : 'contained'} color="error" onClick={onDelete} disabled={busy} autoFocus={!pdfDone}>削除して終了</Button>
    </DialogActions>
  );
}

function DeleteDialog({ open, pdfDone, busy, onClose, onDelete }: { open: boolean; pdfDone: boolean; busy: boolean; onClose: () => void; onDelete: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} aria-labelledby="live-delete-title">
      <DialogTitle id="live-delete-title">{pdfDone ? LIVE_TEXT.deleteConfirm : 'PDFを保存せずに削除しますか'}</DialogTitle>
      <DialogContent><Typography variant="body2">{pdfDone ? LIVE_TEXT.deleteNote : '削除すると、この提案（読み込んだページ・回答・デザイン案）は戻せません。'}</Typography></DialogContent>
      <DeleteDialogActions pdfDone={pdfDone} busy={busy} onClose={onClose} onDelete={onDelete} />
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
