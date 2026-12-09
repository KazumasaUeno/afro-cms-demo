import { Box, Tooltip } from '@mui/material';
import { Sparkles } from 'lucide-react';
import { tokens } from '@/theme/tokens';
import { DATA_MODE } from '@/repositories/mode';

/**
 * AI シミュレーションであることの明示。
 * 本デモの AI 結果はすべて事前に用意したデータであり、外部 API には送信していない。
 */
const DEMO_TOOLTIP = 'デモ用に事前に用意した結果を表示しています。実際のAI生成・外部送信は行っていません。';

/** live の既定: 「シミュレーション」「デモ用」は事実と違うので使わない（live は実際の AI の結果。QA 2026-12-09） */
const LIVE_TOOLTIP = 'AI が作成した内容です。担当者が確認してからお客様に出します。';

/** tooltip: 既定はデモの説明（live は LIVE_TOOLTIP）。AI 下書き（v2・フラグ on）は事実どおりの文を渡す（DEC lead F4） */
export function AiBadge({ label = 'AIシミュレーション', tooltip = DEMO_TOOLTIP }: { label?: string; tooltip?: string }) {
  // 既定の文言のままなら live では事実に合う文言へ（明示された label / tooltip はそのまま）
  const live = DATA_MODE === 'live';
  return (
    <Tooltip title={live && tooltip === DEMO_TOOLTIP ? LIVE_TOOLTIP : tooltip}>
      <Box
        component="span"
        tabIndex={0}
        sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, height: 24, borderRadius: '8px',
          bgcolor: tokens.color.accentSoft, color: tokens.color.accentInk, fontSize: 12, fontWeight: 650, whiteSpace: 'nowrap',
          flexShrink: 0,
        }}
      >
        <Sparkles size={13} />
        {live && label === 'AIシミュレーション' ? 'AI' : label}
      </Box>
    </Tooltip>
  );
}

/** AI の印として使う小さなアイコンタイル */
export function AiMark({ size = 32 }: { size?: number }) {
  return (
    <Box sx={{ width: size, height: size, borderRadius: `${size / 3.2}px`, background: tokens.aiGradient, display: 'grid', placeItems: 'center', color: '#fff', flexShrink: 0 }}>
      <Sparkles size={size * 0.5} />
    </Box>
  );
}
