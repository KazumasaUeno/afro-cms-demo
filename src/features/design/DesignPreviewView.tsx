import { Box, Stack, Typography } from '@mui/material';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tokens } from '@/theme/tokens';
import type { DesignId } from '@/types';
import type { DesignContext } from '@/shared/ai/designRules';
import { DeviceFrameView } from './DeviceFrameView';
import { FloatingDeviceSwitch, ScreenToggle } from './DesignControls';
import type { DesignMeta, Device } from './previews/shared';
import type { DesignPinBinding } from './pins/types';
import { usePinUi } from './pins/usePinUi';
import { PinLayer } from './pins/PinLayer';
import { PinDock, PinPanel, usePinDockWide, PIN_DOCK_WIDTH } from './pins/PinPanel';
import { PinListButton, PinModeBanner, PinModeButton } from './pins/PinButtons';
import { pinCounts } from './pins/pinModel';
import { screenLabelOf } from './DesignControls';

const BAR_H = 56;

export interface DesignPreviewViewProps {
  /** 描く案・その案の中身（ctx）と配色（meta）。demo は useDesignContext＋personalize、live は版文書の variants[案] */
  variant: DesignId;
  ctx: DesignContext;
  meta: DesignMeta;
  reducedMotion: boolean;
  screen: number;
  device: Device;
  /** 帯の見出し（「{siteName} の{subject}」） */
  siteName: string;
  subject: string;
  /** 帯の右の説明 */
  note: string;
  /** タブの名前（document.title） */
  title: string;
  /** 端末の見本の名前（aria） */
  frameLabel: string;
  onScreen: (n: number) => void;
  onDevice: (d: Device) => void;
  /** ピンメモ（第 2 段階）。無ければ今と同じ（designDemoSame）。案は切り替えない（11-19 指示）ので variant の分だけ押せる */
  pins?: DesignPinBinding;
  pinsSeenKey?: string;
  onPinsRetry?: () => void;
  onPinsReload?: () => void;
}

/**
 * デザイン案の全画面プレビューの View（LIVE_DESIGN_IMPL_PLAN U4）。props だけで描く（useDemo・ストア・DESIGN_VARIANTS を読まない）。
 * demo の入れ物は DesignPreviewPage.tsx（URL とストアから値を作る）、live は src/live/pages/LiveDesignPreviewPage.tsx（版文書だけから作る）。
 * 出力は分ける前の DesignPreviewPage と 1 文字も変えない（designDemoSame）
 */
export function DesignPreviewView({ variant, ctx, meta, reducedMotion, screen, device, siteName, subject, note, title, frameLabel, onScreen, onDevice, pins, pinsSeenKey, onPinsRetry, onPinsReload }: DesignPreviewViewProps) {
  // 窓の高さに合わせて見本の高さを決める（上の操作バー・ブラウザ風の枠・余白を除く）
  const [winH, setWinH] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setWinH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // 上の操作バーの実際の高さ（折り返し・枠線で BAR_H より高くなる。決め打ちだとページが数 px はみ出し、
  // ページと見本の両方にスクロールバーが出る。2026-11-19「右側にあるバーが２つある」）
  const barRef = useRef<HTMLDivElement>(null);
  const [barH, setBarH] = useState(BAR_H);
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBarH(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pageKey = screen === 0 ? 'top' : ctx.pages[screen - 1]?.key ?? 'top';
  const pinUi = usePinUi({ binding: pins, variant, device, pageKey, seenKey: pinsSeenKey });
  const wide = usePinDockWide();
  const [listOpen, setListOpen] = useState<boolean | null>(null);
  const dockOpen = listOpen ?? wide; // 初期: 900px 以上は開く・未満は閉じる（UX §6.1）
  const total = pins ? pinCounts({ pins: pinUi.pins, variant, device, screen }).total : 0;

  const overlay = pins ? (f: Parameters<NonNullable<React.ComponentProps<typeof DeviceFrameView>['overlay']>>[0]) => <PinLayer frame={f} ui={pinUi} binding={pins} variant={variant} device={device} pageKey={pageKey} pageLabel={screenLabelOf(ctx, screen)} onReload={onPinsReload} /> : undefined;

  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: tokens.color.bgSubtle }}>
      <Stack
        ref={barRef}
        direction="row"
        alignItems="center"
        spacing={1.5}
        useFlexGap
        sx={{ minHeight: BAR_H, px: 2, py: 1, flexWrap: 'wrap', bgcolor: tokens.color.surface, borderBottom: `1px solid ${tokens.color.border}`, position: 'sticky', top: 0, zIndex: 1 }}
      >
        {/* 他の案へ切り替えるボタンは出さない。開いた案だけを見る（2026-11-19 ユーザー指示「全画面表示、他のデザインに切り替えるボタンをなくす」）。案を変えるのは元の画面で */}
        <Typography variant="body2" sx={{ fontWeight: 650, mr: 1 }} noWrap>{siteName} の{subject}</Typography>
        {ctx.pages.length > 0 && <ScreenToggle ctx={ctx} value={screen} onChange={onScreen} />}
        {pins && pins.canWrite && <PinModeButton active={pinUi.mode} onToggle={() => pinUi.setMode(!pinUi.mode)} loading={pins.loading} />}
        {pins && <PinListButton count={total} open={dockOpen} onClick={() => setListOpen(!dockOpen)} />}
        <Typography variant="caption" sx={{ ml: 'auto' }}>{note}</Typography>
      </Stack>
      {/* 端末の切り替えは帯の下の右端に、アイコンだけで浮かせる（2026-11-18 ユーザー指示）。サイトをスクロールしても同じ位置 */}
      <FloatingDeviceSwitch value={device} onChange={onDevice} top={barH + 12} right={pins && dockOpen && wide ? 16 + PIN_DOCK_WIDTH : 16} />
      {/* PC 表示は枠なしで画面いっぱい（制作中のサイトは 2026-11-18、デザイン案も 2026-11-19 ユーザー指示「全画面表示した時は PC 画面いっぱいに」）。タブレット・スマホは端末の幅で中央に出す */}
      {(() => { const body = (
      <Box sx={{ p: device === 'pc' ? 0 : { xs: 1, sm: 2 } }}>
        <DeviceFrameView
          bare
          variant={variant}
          ctx={ctx}
          meta={meta}
          reducedMotion={reducedMotion}
          device={device}
          screen={screen}
          viewportHeight={device === 'pc' ? Math.max(400, winH - barH) : Math.max(400, winH - barH - 48)}
          label={frameLabel}
          overlay={overlay}
        />
      </Box>
      );
      return pins ? (
        <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {pinUi.mode && <Box sx={{ px: 2, pt: 1 }}><PinModeBanner onCancel={() => pinUi.setMode(false)} /></Box>}
            {body}
          </Box>
          <PinDock open={dockOpen} onClose={() => setListOpen(false)}>
            <PinPanel ui={pinUi} binding={pins} device={device} onStartMode={() => pinUi.setMode(true)} onRetry={onPinsRetry}
              onGoto={(o) => { onDevice(o.device); const i = ctx.pages.findIndex((pg) => pg.key === o.pageKey); onScreen(o.pageKey === 'top' ? 0 : i + 1); }} />
          </PinDock>
        </Box>
      ) : body; })()}
    </Box>
  );
}
