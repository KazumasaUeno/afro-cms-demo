import { Box, Button, ButtonBase, Dialog, IconButton, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, BadgeCheck, Check, Expand, LayoutTemplate, Network, Palette, Wand2, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { AiBadge, PageHeader, Reveal, StatusPill, Surface } from '@/components/ui';
import { formatDateTime } from '@/services/time';
import { tokens } from '@/theme/tokens';
import type { DesignContext } from '@/shared/ai/designRules';
import type { DesignId, DesignVariant, ISODate } from '@/types';
import { BuildSequence } from './BuildSequence';
import { paletteOf, type Device } from './previews/shared';
import { DESIGN_REQUIRED } from './designReq';
import { DesignMemoPanel, type DesignMemoBinding } from './DesignMemoPanel';
import type { DeviceFrameOverlay } from './pins/types';
import { DEVICES, FloatingDeviceSwitch, PageTabs, ScreenToggle, screenLabelOf } from './DesignControls';

/** 表示する端末の切替（営業プレゼンのプチ要件定義でも使う。0.32.0） */
/** iconOnly: アイコンだけ（名前はツールチップと読み上げ。2026-11-18 全画面プレビューの右端用） */
export function DeviceToggle({ value, onChange, iconOnly }: { value: Device; onChange: (d: Device) => void; iconOnly?: boolean }) {
  return (
    <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, v) => v && onChange(v)} aria-label="表示する端末">
      {DEVICES.map(({ id, label, icon: Icon }) => (
        <ToggleButton key={id} value={id} aria-label={label} title={iconOnly ? label : undefined} sx={{ gap: 0.75 }}>
          <Icon size={15} />{!iconOnly && <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>{label}</Box>}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

/** 見本 1 枚を描くための値（demo は DeviceFrame、live は版の中身を持つ DeviceFrameView へ渡す） */
export interface StudioFrameProps {
  design: DesignId;
  device: Device;
  screen: number;
  thumbnail?: boolean;
  viewportHeight?: number;
  label?: string;
  bare?: boolean;
  /** ピンの層（U1 で凍結。渡すのは大きいプレビュー・拡大 Dialog・/design-preview だけ。thumbnail では描かない） */
  overlay?: DeviceFrameOverlay;
}

/** 全ページの構築（demo のシミュレーション）。live では null（ボタンも出さない。OQ-S6） */
export interface StudioBuild {
  /** 構築するページ数 */
  pageCount: number;
  completedAt?: ISODate;
  /** 構築の演出の色 */
  accent: string;
  /** 構築を始める（押した直後に演出を出す） */
  onStart: () => void;
  /** 演出が終わった */
  onDone: () => void;
  /** 構築の完了後の移動ボタン */
  doneActions: ReactNode;
}

export interface DesignStudioViewProps {
  /** 戻る先（プロジェクト詳細）。省略時は戻る導線を出さない */
  backTo?: string;
  /** 制作フローの段階ナビ */
  nav: ReactNode;
  ctx: DesignContext;
  /** 出す案（A・B・C。案件の値を反映済み） */
  variants: DesignVariant[];
  /** お客様が選んだ案 */
  selected: DesignId | null;
  /** 承認日時（あれば採用済み・閲覧のみ） */
  approvedAt?: ISODate;
  /** サイトマップのお客様承認（採用済みなら true 扱いにして渡す） */
  sitemapOk: boolean;
  /** サイトマップが承認済みか（採用待ちの説明文の出し分け） */
  sitemapApproved: boolean;
  /** デザイン要件定義の必須がそろったか */
  reqOk: boolean;
  /** 必須の残り問数 */
  missing: number;
  /** 見出しの AI バッジ（既定 true） */
  aiBadge?: boolean;
  description?: string;
  /** お客様へ採用・承認を依頼するボタン */
  requestAction?: ReactNode;
  /** 見出しの下のお知らせ */
  banner?: ReactNode;
  /** 採用待ちの右側（既定は「お客様の採用待ち」の札） */
  pendingAction?: ReactNode;
  /** 採用済み（未構築）の右側（既定は build があれば「全ページ構築へ進む」） */
  approvedAction?: ReactNode;
  build: StudioBuild | null;
  onOpenRequirements: () => void;
  onOpenSitemap: () => void;
  frame: (p: StudioFrameProps) => ReactNode;
  /** 案ごとのメモ（承認済み・採用待ちのどちらでも出す。無ければ出さない） */
  memo?: DesignMemoBinding;
}

const DEFAULT_DESCRIPTION = 'ヒアリング・要件定義書・サイトマップ・デザイン要件定義をもとに、AI が 3 つのデザイン案（各 2 画面: トップと主要ページ）を作ります。先にページを選び、そのページで案を並べて比べます';

function ScoreBar({ label, value }: { label: string; value: number }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1}>
      <Typography sx={{ fontSize: 12, color: tokens.color.muted, width: 64, flexShrink: 0 }}>{label}</Typography>
      <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: tokens.color.bgSubtle }}>
        <Box sx={{ width: `${value}%`, height: '100%', borderRadius: 2, bgcolor: tokens.color.primary, transition: 'width .6s' }} />
      </Box>
      <Typography sx={{ fontSize: 12, fontWeight: 700, width: 22, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Stack>
  );
}

function VariantCard({ v, selected, adopted, locked, screen, onSelect, frame }: { v: DesignVariant; selected: boolean; adopted: boolean; locked: boolean; screen: number; onSelect: () => void; frame: DesignStudioViewProps['frame'] }) {
  return (
    <ButtonBase
      onClick={onSelect}
      disabled={locked && !selected}
      aria-pressed={selected}
      aria-label={`${v.label} ${v.name}を表示`}
      sx={{
        display: 'block', textAlign: 'left', width: '100%', borderRadius: `${tokens.radius.lg}px`, p: 1.25, bgcolor: tokens.color.surface,
        border: `1.5px solid ${selected ? tokens.color.primary : tokens.color.border}`,
        boxShadow: selected ? `0 0 0 4px ${tokens.color.primarySoft}` : tokens.shadow.xs,
        transition: `transform .24s ${tokens.motion.easeCss}, box-shadow .24s, border-color .24s`,
        '&:hover': { transform: 'translateY(-2px)', boxShadow: selected ? `0 0 0 4px ${tokens.color.primarySoft}, ${tokens.shadow.md}` : tokens.shadow.md },
        '&.Mui-disabled': { opacity: 0.55 },
      }}
    >
      <Box sx={{ position: 'relative', borderRadius: '10px', overflow: 'hidden', bgcolor: tokens.color.bgSubtle }}>
        {/* 選んだページの見本（2026-11-17 会議: ページを先に選び、そのページで案を比べる） */}
        {frame({ design: v.id, device: 'pc', screen, thumbnail: true, viewportHeight: 760 })}
        {/* チェック印は採用済みの案だけ（表示中の案は青枠のみ） */}
        {adopted && (
          <Box sx={{ position: 'absolute', top: 8, right: 8, width: 26, height: 26, borderRadius: '50%', bgcolor: tokens.color.primary, color: tokens.color.onPrimary, display: 'grid', placeItems: 'center', boxShadow: tokens.shadow.sm }}>
            <Check size={15} strokeWidth={3} />
          </Box>
        )}
      </Box>
      <Box sx={{ px: 0.75, pt: 1.5, pb: 0.5 }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
          <Typography variant="overline" sx={{ color: tokens.color.primary }}>{v.label}</Typography>
          {adopted && <StatusPill tone="success">採用</StatusPill>}
        </Stack>
        <Typography variant="h4" component="h3">{v.name}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{v.tagline}</Typography>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <Stack direction="row" sx={{ '& > *:not(:first-of-type)': { ml: -0.5 } }}>
            {/* DS-13: 版の色は hex だけ（違えば既定の色。style の url() などにさせない） */}
            {paletteOf(v).map((c, i) => <Box key={`${i}-${c}`} sx={{ width: 18, height: 18, borderRadius: '50%', bgcolor: c, border: '2px solid #fff', boxShadow: `0 0 0 1px ${tokens.color.border}` }} />)}
          </Stack>
          <Typography sx={{ fontSize: 12, color: tokens.color.muted }} noWrap>{v.fonts}</Typography>
        </Stack>
        <Stack spacing={0.6}>
          <ScoreBar label="ブランド" value={v.score.brand} />
          <ScoreBar label="成約導線" value={v.score.conversion} />
          <ScoreBar label="読みやすさ" value={v.score.readability} />
        </Stack>
      </Box>
    </ButtonBase>
  );
}

/**
 * デザインスタジオの画面（props だけで描く。demo の入れ物は DesignStudioPage、live は LiveDesignStudioPage。LIVE_DESIGN U3a）。
 * ストア（useDemo）を読まない（designViewSplit）。案を選んでも表示を切り替えるだけで、お客様の選択（selected）は変えない（2026-11-12）
 */
export function DesignStudioView({
  backTo, nav, ctx, variants, selected, approvedAt, sitemapOk, sitemapApproved, reqOk, missing, aiBadge = true, description = DEFAULT_DESCRIPTION,
  requestAction, banner, pendingAction, approvedAction, build, onOpenRequirements, onOpenSitemap, frame, memo,
}: DesignStudioViewProps) {
  const [focus, setFocus] = useState<DesignId>(selected ?? 'creative');
  const [device, setDevice] = useState<Device>('pc');
  const [expanded, setExpanded] = useState(false);
  const [building, setBuilding] = useState(false);
  const [screenNo, setScreen] = useState(0);
  const locked = !!approvedAt;
  const screen = Math.min(screenNo, ctx.pages.length);
  const current = variants.find((v) => v.id === focus) ?? variants[0];
  const selectedVariant = variants.find((v) => v.id === selected);
  const ready = sitemapOk && reqOk;
  const badge = aiBadge ? <AiBadge /> : null;

  // 案を選ぶのはお客様（ポータル）。ここでは表示を切り替えるだけ（2026-11-12）
  const choose = (id: DesignId) => setFocus(id);

  return (
    <Box>
      {/* 戻る導線（2026-11-16 ユーザー指示）。制作フローの段階ナビと同じ行に並ばないよう Box で包む */}
      {backTo && (
        <Box>
          <Button component={RouterLink} to={backTo} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>
            プロジェクト詳細
          </Button>
        </Box>
      )}
      {nav}
      <PageHeader
        eyebrow="④ 制作"
        icon={<Wand2 size={14} />}
        title="ページごとに、3つのデザイン案を比べる"
        description={description}
        actions={!ready ? badge : (
          <>
            <Button variant="outlined" size="small" startIcon={<Palette size={15} />} onClick={onOpenRequirements}>デザイン要件定義</Button>
            {badge}
            {/* デザイン案ができたらお客様へ採用・承認を依頼する（2026-11-17 会議） */}
            {requestAction}
          </>
        )}
      />
      {banner}

      {!sitemapOk ? (
        <Reveal>
          <Surface sx={{ textAlign: 'center', py: { xs: 5, md: 7 }, px: { xs: 2.5, md: 4 }, maxWidth: 600, mx: 'auto' }}>
            <Stack alignItems="center" spacing={1.5}>
              <Network size={36} color={tokens.color.faint} aria-hidden />
              <Typography variant="h3" component="h2">サイトマップのお客様承認の後に作成します</Typography>
              <Typography variant="body2" color="text.secondary">
                {/* この案内は未承認のときだけ出るので「承認済み」と書かない（0.39.1。2026-11-16） */}
                トップ以外の画面は、サイトマップが承認された後に、その主要ページから選びます。{!reqOk && `デザイン要件定義の必須（A）の質問もあと ${missing} 問あります。`}
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ pt: 1 }}>
                <Button variant="contained" endIcon={<ArrowRight size={16} />} onClick={onOpenSitemap}>サイトマップへ</Button>
                {!reqOk && <Button variant="outlined" startIcon={<Palette size={16} />} onClick={onOpenRequirements}>デザイン要件定義へ</Button>}
              </Stack>
            </Stack>
          </Surface>
        </Reveal>
      ) : !ready ? (
        <Reveal>
          <Surface sx={{ textAlign: 'center', py: { xs: 5, md: 7 }, px: { xs: 2.5, md: 4 }, maxWidth: 600, mx: 'auto' }}>
            <Stack alignItems="center" spacing={1.5}>
              <Palette size={36} color={tokens.color.faint} aria-hidden />
              <Typography variant="h3" component="h2">先にデザイン要件定義を入力してください</Typography>
              <Typography variant="body2" color="text.secondary">
                必須（A）の {DESIGN_REQUIRED.length} 問に答えると、3つのデザイン案を作れます（あと {missing} 問）。
              </Typography>
              <Box sx={{ pt: 1 }}>
                <Button variant="contained" endIcon={<ArrowRight size={16} />} onClick={onOpenRequirements}>デザイン要件定義へ</Button>
              </Box>
            </Stack>
          </Surface>
        </Reveal>
      ) : (<>

      {/* 1. ページを選ぶ（2026-11-17 会議: 左上から見るので最初に置く。トップ／下層ページ） */}
      <Surface padding={{ xs: 1.5, md: 2 }} sx={{ mb: 2.5 }}>
        <PageTabs ctx={ctx} value={screen} onChange={setScreen} heading="1. ページを選ぶ" />
      </Surface>

      {/* 2. 選んだページについて、案を比べる */}
      <Typography variant="overline" component="p" sx={{ color: tokens.color.primary, mb: 1 }}>2. 「{screenLabelOf(ctx, screen)}」のデザイン案を比べる</Typography>
      <Box sx={{ display: { xs: 'flex', md: 'grid' }, gridTemplateColumns: `repeat(${variants.length}, minmax(0, 1fr))`, gap: 2, mb: 3, overflowX: { xs: 'auto', md: 'visible' }, scrollSnapType: 'x mandatory', mx: { xs: -2, md: 0 }, px: { xs: 2, md: 0 }, pb: { xs: 1, md: 0 } }}>
        {variants.map((v, i) => (
          <Box key={v.id} sx={{ flex: { xs: '0 0 78%', sm: '0 0 46%' }, scrollSnapAlign: 'start', minWidth: 0 }}>
            <Reveal delay={i * 0.07}>
              <VariantCard v={v} selected={focus === v.id} adopted={locked && selected === v.id} locked={locked} screen={screen} onSelect={() => choose(v.id)} frame={frame} />
            </Reveal>
          </Box>
        ))}
      </Box>

      {/* プレビュー: 上のカードで選んだ案を大きく見る（2026-11-19 ユーザー指示） */}
      <Surface padding={{ xs: 1.5, md: 2.5 }} sx={{ mb: 3, bgcolor: tokens.color.surfaceMuted }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} sx={{ mb: 2 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h4" component="h2">{current.label}：{current.name}（{screenLabelOf(ctx, screen)}）</Typography>
            <Typography variant="body2" color="text.secondary">{current.description}</Typography>
            {/* 案に使った案件の情報（ブランド色・イメージ） */}
            <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
              {ctx.siteName}
              {ctx.brandNote && ` · ブランド色「${ctx.brandNote}」を各案に反映`}
              {ctx.mood && ` · イメージ「${ctx.mood}」`}
            </Typography>
            {/* 案ごとのメモ（お客様のポータルにも出る）。承認済み（locked）でも隠さない */}
            {memo && <DesignMemoPanel variant={current.id} variantName={current.name} memo={memo} />}
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap' }}>
            {/* ページの選択は上のタブ（2026-11-17 会議）。ここは端末だけ */}
            <DeviceToggle value={device} onChange={setDevice} />
            <Tooltip title="大きくプレビュー">
              <IconButton aria-label="大きくプレビュー" onClick={() => setExpanded(true)}><Expand size={18} /></IconButton>
            </Tooltip>
          </Stack>
        </Stack>

        {frame({ design: current.id, device, screen, viewportHeight: device === 'pc' ? 720 : undefined, label: `${current.name}のプレビュー` })}
      </Surface>

      {/* 採用・構築 */}
      {locked ? (
        <Reveal>
          <Surface>
            {build?.completedAt ? (
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
                <Box sx={{ width: 48, height: 48, borderRadius: 3, bgcolor: tokens.color.successSoft, color: tokens.color.success, display: 'grid', placeItems: 'center', flexShrink: 0 }}><BadgeCheck size={24} /></Box>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="h4" component="h2">全 {build.pageCount} ページの構築が完了しました</Typography>
                  <Typography variant="body2" color="text.secondary">{selectedVariant?.name}デザインで構築 · {formatDateTime(build.completedAt)}（シミュレーション）。次は品質チェックとページ編集へ。</Typography>
                </Box>
                {build.doneActions}
              </Stack>
            ) : build && building ? (
              <BuildSequence
                accent={build.accent}
                onDone={() => { build.onDone(); setBuilding(false); }}
              />
            ) : (
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="h4" component="h2">{selectedVariant?.label}「{selectedVariant?.name}」を採用しました</Typography>
                  <Box role="status" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, mt: 1, px: 1.25, py: 0.5, borderRadius: 2, bgcolor: tokens.color.successSoft, color: tokens.color.successInk, fontSize: 13, fontWeight: 650 }}>
                    <BadgeCheck size={15} /> 承認済み {formatDateTime(approvedAt)}
                  </Box>
                </Box>
                {approvedAction ?? (build && (
                <Button size="large" variant="contained" endIcon={<ArrowRight size={18} />} onClick={() => { build.onStart(); setBuilding(true); }}
                  sx={{ background: tokens.aiGradient, '&:hover': { background: tokens.aiGradient, filter: 'brightness(1.06)' } }}>
                  全ページ構築へ進む
                </Button>
                ))}
              </Stack>
            )}
          </Surface>
        </Reveal>
      ) : (
        // 採用・承認はお客様ポータルだけ（管理者・開発者は承認しない。2026-11-12 ユーザー判断）。ここでは案の比較だけ
        <Surface role="status" padding={{ xs: 2, md: 2.5 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.5, md: 2 }} alignItems={{ md: 'center' }}>
            <Box sx={{ width: 48, height: 48, borderRadius: 3, bgcolor: tokens.color.primarySoft, color: tokens.color.primary, display: { xs: 'none', md: 'grid' }, placeItems: 'center', flexShrink: 0 }}><LayoutTemplate size={22} /></Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="h4" component="h2" sx={{ fontSize: { xs: 16, md: undefined } }}>デザイン案の採用</Typography>
              <Typography variant="body2" color="text.secondary">
                {sitemapApproved
                  ? 'お客様がお客様ポータルで 3 案から選んで承認します。承認されると、このデザインで全ページを構築できます。'
                  : 'サイトマップの承認の後に、お客様がお客様ポータルで選びます（ここでは案の比較だけできます）。'}
              </Typography>
            </Box>
            {pendingAction ?? (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, minHeight: 40, borderRadius: 3, bgcolor: tokens.color.warningSoft, color: tokens.color.warningInk, fontWeight: 650, fontSize: 14, flexShrink: 0 , py: 0.75, whiteSpace: { sm: 'nowrap' } }}>
              お客様の採用待ち（お客様ポータルで選びます）
            </Box>
            )}
          </Stack>
        </Surface>
      )}
      </>)}

      <Dialog open={expanded} onClose={() => setExpanded(false)} fullScreen PaperProps={{ sx: { bgcolor: tokens.color.bgSubtle, borderRadius: 0, border: 'none' } }} aria-label="大きくプレビュー">
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ px: { xs: 2, md: 3 }, py: 1.5, bgcolor: tokens.color.surface, borderBottom: `1px solid ${tokens.color.border}` }}>
          <Typography variant="h5" sx={{ flex: 1, minWidth: 0, lineHeight: 1.3 }}>{current.label}<Box component="br" sx={{ display: { sm: 'none' } }} /><Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>：</Box>{current.name}</Typography>
          <Box sx={{ display: { xs: 'none', md: 'block' } }}><ScreenToggle ctx={ctx} value={screen} onChange={setScreen} /></Box>
          <IconButton aria-label="閉じる" onClick={() => setExpanded(false)}><X size={20} /></IconButton>
        </Stack>
        {/* 端末の切り替えは帯の下の右端に縦に浮かせる（全画面プレビューと同じ。2026-11-19 ユーザー指示） */}
        <FloatingDeviceSwitch value={device} onChange={setDevice} top={80} />
        {/* PC は枠なしで画面いっぱい（2026-11-19 ユーザー指示）。見本の中だけをスクロールさせ、高さは窓に収める */}
        <Box sx={{ p: device === 'pc' ? 0 : { xs: 1.5, md: 3 }, overflow: { xs: 'auto', md: 'hidden' }, flex: 1, minHeight: 0 }}>
          <Box sx={{ display: { md: 'none' }, m: device === 'pc' ? 1.5 : 0, mb: 1.5 }}><ScreenToggle ctx={ctx} value={screen} onChange={setScreen} /></Box>
          {frame({ bare: true, design: current.id, device, screen, viewportHeight: Math.max(400, window.innerHeight - 70 - (device === 'pc' ? 0 : 50)), label: `${current.name}の拡大プレビュー` })}
        </Box>
      </Dialog>
    </Box>
  );
}
