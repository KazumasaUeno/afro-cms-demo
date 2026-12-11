import { Box } from '@mui/material';
import { LightThemeOnly } from '@/theme/ThemeMode';
import { useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import type { DesignId } from '@/types';
import { tokens } from '@/theme/tokens';
import { copyFor, type DesignContext } from '@/shared/ai/designRules';
import { DEVICE_HEIGHT, DEVICE_WIDTH, type DesignMeta, type Device, type PreviewCtx, type PreviewProps } from './previews/shared';
import { MinimalPreview } from './previews/MinimalPreview';
import { CreativePreview } from './previews/CreativePreview';
import { PremiumPreview } from './previews/PremiumPreview';
import type { DeviceFrameOverlay } from './pins/types';
import { keepPreview } from './pins/keepPreview';

// デザイン案の端末枠（View。LIVE_DESIGN_IMPL_PLAN U-P・Q-5）。props の ctx・meta だけから描く（useDemo・ストア・DESIGN_VARIANTS を読まない）。
// demo の入れ物は DeviceFrame.tsx（useDesignContext から同じ値を作って渡す）。live の画面はこちらを直接使う

export const PREVIEWS: Record<DesignId, ComponentType<PreviewProps>> = {
  minimal: MinimalPreview,
  creative: CreativePreview,
  premium: PremiumPreview,
};

/**
 * 見本は「props の参照が同じなら描き直さない」形で包んで描く（ピンの状態・入力中の文字の変化で見本を描き直さない。PLAN §4.4・R-10）。
 * 比較は props の参照の同一性（既定）だけ。ctx・meta は呼ぶ側が useMemo で作る（DeviceFrame・live の入れ物）。出力（HTML）は包む前と同じ
 */
const KEPT_PREVIEWS: Record<DesignId, ComponentType<PreviewProps>> = {
  minimal: keepPreview(MinimalPreview),
  creative: keepPreview(CreativePreview),
  premium: keepPreview(PremiumPreview),
};

export interface DeviceFrameViewProps {
  /** 描く案 */
  variant: DesignId;
  /** 案件ごとの中身（案ごとの文言は variantCopy から解決する） */
  ctx: DesignContext;
  /** 案の配色・書体（demo は personalize の結果、live は版の meta） */
  meta: DesignMeta;
  device: Device;
  /** 動きを減らす（呼ぶ側が useReducedMotion の結果を渡す。View はストアの設定を読まない） */
  reducedMotion: boolean;
  /** サムネイル（操作不可・スクロールなし） */
  thumbnail?: boolean;
  /** 表示する高さ（論理 px）。省略時は端末の画面高さ */
  viewportHeight?: number;
  label?: string;
  /** 表示する画面（0 = トップ、1・2 = 改善後サイトマップの主要ページ。0.29.5） */
  screen?: number;
  /**
   * 枠なしで描く（2026-11-18 ユーザー指示「制作中のサイトは全画面で」）。
   * PC は角丸・影・枠線も付けず置き場所の幅いっぱいに描き、広い画面では等倍より大きくもする（最大 1.5 倍）
   */
  bare?: boolean;
  /**
   * ピンの層（見本の拡大縮小する箱の中・見本の兄弟として描く。docs/design/PLAN_DESIGN_PINS.md §4.4）。
   * 渡さないときの出力は 1 文字も変わらない。thumbnail のときは渡されても描かない
   */
  overlay?: DeviceFrameOverlay;
}
type ViewProps = DeviceFrameViewProps;

/**
 * 実寸（1280/820/390px）でレンダリングし、置き場所の幅に合わせて縮小表示する。
 * プレビュー自体は device によってレイアウトを切り替える（実際の HTML/CSS）。
 */
export function DeviceFrameView({ variant, ctx: baseCtx, meta, device, reducedMotion: reduced, thumbnail, viewportHeight, label, screen = 0, bare, overlay }: ViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(0);
  // 拡大縮小する箱の要素（ピンの層の座標変換・スクロールの基準。overlay を渡したときだけ持つ）
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  // 案ごとの文言を解決する（props の ctx だけから。ストア・DESIGN_VARIANTS は読まない）
  const ctx: PreviewCtx = useMemo(() => ({ ...baseCtx, copy: copyFor(baseCtx, variant) }), [baseCtx, variant]);
  const page = screen > 0 ? ctx.pages[screen - 1] : undefined;
  const w = DEVICE_WIDTH[device];
  // 枠なしは、拡大しても見える高さ（viewportHeight）が変わらないよう、描く高さを倍率で割る（下の useLayoutEffect の後で決める）
  const baseH = viewportHeight ?? DEVICE_HEIGHT[device];

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setAvail(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // PC は画面いっぱい（拡大も可）、タブレット・スマホは端末の幅のまま中央（アドレスバーだけ外す。2026-11-18「アドレスバーもいらない」）
  const fill = !!bare && device === 'pc';
  const scale = avail ? Math.min(fill ? 1.5 : 1, avail / w) : 0;
  const h = fill && scale > 0 ? Math.round(baseH / scale) : baseH;
  const Preview = KEPT_PREVIEWS[variant];
  // ブラウザ風の上の帯（アドレスバー）はどの表示でも付けない（2026-11-19 ユーザー指示「上のアドレスバーは要らない」。11-18 は制作中のサイトだけ外していた）

  return (
    // 顧客サイトの見本なので、アプリの配色（ダーク）に関わらずライトで描く
    <LightThemeOnly>
    <Box ref={ref} data-theme="light" sx={{ width: '100%' }}>
      <Box
        sx={{
          width: w * scale, height: h * scale, mx: 'auto', overflow: 'hidden', bgcolor: '#fff',
          borderRadius: fill ? 0 : device === 'phone' && !thumbnail ? '28px' : thumbnail ? '10px' : '14px',
          border: fill ? 'none' : `1px solid ${tokens.color.border}`, boxShadow: thumbnail || fill ? 'none' : tokens.shadow.md,
          // 最初の採寸の前（幅 0）から広がる動きと、画面いっぱい（fill）の表示の伸び縮みは見せない（2026-11-19「最大画面を開いたら変な動き」）
          transition: reduced || fill || !avail ? 'none' : `width .34s ${tokens.motion.easeCss}, height .34s ${tokens.motion.easeCss}`,
        }}
      >
        {scale > 0 && (
          <Box
            key={page?.key ?? 'top'}
            ref={overlay && !thumbnail ? setBox : undefined}
            role={thumbnail ? undefined : 'region'}
            aria-label={label}
            aria-hidden={thumbnail || undefined}
            tabIndex={thumbnail ? -1 : 0}
            sx={{
              width: w, height: h, transform: `scale(${scale})`, transformOrigin: 'top left',
              overflowY: thumbnail ? 'hidden' : 'auto', overflowX: 'hidden', pointerEvents: thumbnail ? 'none' : 'auto',
            }}
          >
            <Preview device={device} still={thumbnail || reduced} ctx={ctx} meta={meta} page={page} />
            {overlay && !thumbnail && box && overlay({ scale, width: w, height: h, box })}
          </Box>
        )}
      </Box>
    </Box>
    </LightThemeOnly>
  );
}
