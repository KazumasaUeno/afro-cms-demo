import { Box, Stack, Typography } from '@mui/material';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tokens } from '@/theme/tokens';
import type { DesignId } from '@/types';
import type { DesignContext } from '@/shared/ai/designRules';
import { DeviceFrameView } from './DeviceFrameView';
import { FloatingDeviceSwitch, ScreenToggle } from './DesignControls';
import type { DesignMeta, Device } from './previews/shared';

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
}

/**
 * デザイン案の全画面プレビューの View（LIVE_DESIGN_IMPL_PLAN U4）。props だけで描く（useDemo・ストア・DESIGN_VARIANTS を読まない）。
 * demo の入れ物は DesignPreviewPage.tsx（URL とストアから値を作る）、live は src/live/pages/LiveDesignPreviewPage.tsx（版文書だけから作る）。
 * 出力は分ける前の DesignPreviewPage と 1 文字も変えない（designDemoSame）
 */
export function DesignPreviewView({ variant, ctx, meta, reducedMotion, screen, device, siteName, subject, note, title, frameLabel, onScreen, onDevice }: DesignPreviewViewProps) {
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
        <Typography variant="caption" sx={{ ml: 'auto' }}>{note}</Typography>
      </Stack>
      {/* 端末の切り替えは帯の下の右端に、アイコンだけで浮かせる（2026-11-18 ユーザー指示）。サイトをスクロールしても同じ位置 */}
      <FloatingDeviceSwitch value={device} onChange={onDevice} top={barH + 12} />
      {/* PC 表示は枠なしで画面いっぱい（制作中のサイトは 2026-11-18、デザイン案も 2026-11-19 ユーザー指示「全画面表示した時は PC 画面いっぱいに」）。タブレット・スマホは端末の幅で中央に出す */}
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
        />
      </Box>
    </Box>
  );
}
