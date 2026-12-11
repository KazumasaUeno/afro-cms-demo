import { Box, ButtonBase, Tab, Tabs, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { Monitor, Smartphone, Tablet } from 'lucide-react';
import type { ComponentProps } from 'react';
import { tokens } from '@/theme/tokens';
import type { DesignContext } from '@/shared/ai/designRules';
import type { Device } from './previews/shared';

// デザインの画面の操作部品（端末・画面・ページの切り替え）。demo のストア（useDemo）に依らない（LIVE_DESIGN_IMPL_PLAN Q-13・U-P）。
// DesignStudioPage から移しただけ（見た目・文言は変えない）。live の画面（U3・U4）もここから import する

/**
 * タブレットは横向きに描く（2026-11-18 ユーザー指示「スマホとタブレットが一緒のアイコン」。lucide の Tablet と Smartphone は
 * どちらも縦長の角丸で見分けにくい）。縦長のスマホと形で区別する
 */
const TabletLandscape = ((props: ComponentProps<typeof Tablet>) => <Tablet {...props} style={{ ...props.style, transform: 'rotate(90deg)' }} />) as typeof Monitor;

export const DEVICES: { id: Device; label: string; icon: typeof Monitor }[] = [
  { id: 'pc', label: 'PC', icon: Monitor },
  { id: 'tablet', label: 'タブレット', icon: TabletLandscape },
  { id: 'phone', label: 'スマホ', icon: Smartphone },
];

/** 表示する画面（トップ＋改善後サイトマップの主要ページ 1 つ。2026-11-19。お客様ポータルの承認でも使う。0.39.3） */
export function ScreenToggle({ ctx, value, onChange }: { ctx: DesignContext; value: number; onChange: (n: number) => void }) {
  const screens = ['トップ', ...ctx.pages.map((p) => p.label)];
  return (
    <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, v) => v !== null && onChange(v)} aria-label="表示する画面" sx={{ flexWrap: 'wrap' }}>
      {screens.map((label, i) => (
        <ToggleButton key={label} value={i} sx={{ maxWidth: 200 }}>
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Box>
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

/** ページの名前（0 = トップ、1〜 = 主要ページ） */
export const screenLabelOf = (ctx: DesignContext, screen: number) => (screen === 0 ? 'トップ' : ctx.pages[screen - 1]?.label ?? 'トップ');

/**
 * 先にページを選ぶタブ（2026-11-17 会議: 人は左上から Z・F の順に見るので、ページの選択を最初に目に入る位置に置き、
 * そのページについてデザイン案を並べて比べる）。デザインスタジオとお客様ポータルの承認で使う
 */
export function PageTabs({ ctx, value, onChange, heading = 'ページを選ぶ' }: { ctx: DesignContext; value: number; onChange: (n: number) => void; heading?: string }) {
  const screens = ['トップ', ...ctx.pages.map((p) => p.label)];
  return (
    <Box>
      <Typography variant="overline" component="p" sx={{ color: tokens.color.primary, mb: 0.25 }}>{heading}</Typography>
      <Tabs
        value={Math.min(value, screens.length - 1)}
        onChange={(_, v: number) => onChange(v)}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        aria-label="表示するページ"
        sx={{ borderBottom: `1px solid ${tokens.color.border}`, '& .MuiTab-root': { minHeight: 56, alignItems: 'flex-start', textAlign: 'left', textTransform: 'none', px: 2 } }}
      >
        {screens.map((label, i) => (
          <Tab
            key={`${i}-${label}`}
            value={i}
            label={
              <Box component="span" sx={{ display: 'block', maxWidth: 220 }}>
                <Box component="span" sx={{ display: 'block', fontSize: 12, fontWeight: 600, color: tokens.color.muted }}>{i === 0 ? 'トップページ' : '下層ページ'}</Box>
                <Box component="span" sx={{ display: 'block', fontSize: 16, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Box>
              </Box>
            }
          />
        ))}
      </Tabs>
    </Box>
  );
}

/**
 * 端末の切り替え（帯の下の右端に浮かせる。2026-11-18 ユーザー指示「帯の下に浮かせる」「アイコンのボタンデザインを変えて」）。
 * サイトの上に重なるので、濃い半透明の縦長のカプセル（同日「縦にして」）にアイコンだけ。選んでいる端末だけ白く抜く。名前はツールチップと読み上げで出す
 * 全画面プレビューとデザインスタジオの「大きくプレビュー」で共通（2026-11-19 ユーザー指示「帯の下に縦表示」）。top は帯の下端＋余白。
 * right は右端からの距離（既定 16。ピンの一覧の列を右に開いたときは列の左へずらす）
 */
export function FloatingDeviceSwitch({ value, onChange, top, right = 16 }: { value: Device; onChange: (d: Device) => void; top: number; right?: number }) {
  return (
    <Box
      role="radiogroup" aria-label="表示する端末"
      sx={{
        position: 'fixed', top, right, zIndex: 2, display: 'flex', flexDirection: 'column', gap: 0.5, p: 0.5,
        borderRadius: '999px', bgcolor: 'rgba(17, 17, 24, 0.72)', backdropFilter: 'blur(8px)', boxShadow: tokens.shadow.md,
      }}
    >
      {DEVICES.map(({ id, label, icon: Icon }) => {
        const on = id === value;
        return (
          <Tooltip key={id} title={label} placement="left">
            <ButtonBase
              role="radio" aria-checked={on} aria-label={label} onClick={() => onChange(id)}
              sx={{
                width: 40, height: 40, borderRadius: '50%',
                color: on ? 'rgba(17, 17, 24, 0.92)' : 'rgba(255, 255, 255, 0.82)', bgcolor: on ? '#fff' : 'transparent',
                transition: 'background-color .2s, color .2s',
                '&:hover': { bgcolor: on ? '#fff' : 'rgba(255, 255, 255, 0.14)' },
                '&.Mui-focusVisible': { outline: '2px solid #fff', outlineOffset: 2 },
              }}
            >
              <Icon size={18} aria-hidden />
            </ButtonBase>
          </Tooltip>
        );
      })}
    </Box>
  );
}
