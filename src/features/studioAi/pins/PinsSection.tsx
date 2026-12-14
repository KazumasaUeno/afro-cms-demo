import { Box, Button, Chip, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { MapPin } from 'lucide-react';
import { useState } from 'react';
import type { PinDeviceId, PinVariant } from '@/shared/ai/designPins';
import { PinWorkspace } from './PinWorkspace';
import type { PinAccess } from './pinGeometry';
import type { DesignPinsPort } from './pinPort';

/** ピンの入り口の文言（スタジオ・承認欄・ポータルで同じ。U10） */
export const PINS_TEXT = {
  open: 'ピンを見る / 置く',
  close: 'ピンを閉じる',
  unresolved: (n: number) => `未解決のピン ${n} 件`,
  pickVariant: 'ピンを見る案',
  noHtml: 'この案はまだ表示できないため、ピンは使えません。',
} as const;

export interface PinsSectionVariant {
  id: PinVariant;
  name: string;
  /** 画像を差し込み済みの HTML（読めない案は null） */
  html: string | null;
  /** その HTML の保存形の sha（work は curSha・版は目録の sha） */
  curSha: string | null;
}

export interface PinsSectionProps {
  port: DesignPinsPort;
  projectId: string;
  /** `work` または `r{N}` */
  ctx: string;
  pageKey: string;
  variants: readonly PinsSectionVariant[];
  access: PinAccess;
  /** 未解決の件数（社内だけ。null なら出さない） */
  unresolved?: number | null;
  showPrevious?: boolean;
  testId?: string;
}

/** 「ピンを見る / 置く」の入り口と、開いたときのピン画面（U9 の PinWorkspace を配線する。開くまで読み込まない） */
export function PinsSection(p: PinsSectionProps) {
  const [open, setOpen] = useState(false);
  const firstId = (p.variants.find((v) => v.html) ?? p.variants[0])?.id ?? 'minimal';
  const [variant, setVariant] = useState<PinVariant>(firstId);
  const [device, setDevice] = useState<PinDeviceId>('pc1280');
  const cur = p.variants.find((v) => v.id === variant) ?? p.variants[0];
  return (
    <Box data-testid={p.testId ?? 'pins-section'} sx={{ mt: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
        <Button variant="outlined" size="small" startIcon={<MapPin size={16} />} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? PINS_TEXT.close : PINS_TEXT.open}
        </Button>
        {typeof p.unresolved === 'number' && <Chip size="small" color={p.unresolved > 0 ? 'warning' : 'default'} label={PINS_TEXT.unresolved(p.unresolved)} data-testid="pins-unresolved" />}
      </Stack>
      {open && cur && (
        <Box sx={{ mt: 1.5 }}>
          <ToggleButtonGroup exclusive size="small" value={cur.id} aria-label={PINS_TEXT.pickVariant} onChange={(_, v: PinVariant | null) => v && setVariant(v)} sx={{ mb: 1.5, flexWrap: 'wrap' }}>
            {p.variants.map((v) => <ToggleButton key={v.id} value={v.id} sx={{ textTransform: 'none' }}>{v.name}</ToggleButton>)}
          </ToggleButtonGroup>
          {cur.html ? (
            <PinWorkspace
              port={p.port} projectId={p.projectId} ctx={p.ctx} pageKey={p.pageKey} variant={cur.id} html={cur.html} curSha={cur.curSha}
              access={p.access} device={device} onDeviceChange={setDevice} title={`${cur.name}のピン`} {...(p.showPrevious ? { showPrevious: true } : {})}
            />
          ) : <Typography variant="body2" role="status">{PINS_TEXT.noHtml}</Typography>}
        </Box>
      )}
    </Box>
  );
}
